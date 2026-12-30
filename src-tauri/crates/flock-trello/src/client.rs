use std::time::Duration;

use reqwest::{header, Method, RequestBuilder, Response, Url};
use serde_json::Value;

use crate::credentials::Credentials;

const API: &str = "https://api.trello.com/1/";
const MAX_JSON_BYTES: usize = 16 * 1024 * 1024;

/// The only authenticated origin. Binary redirects are fetched separately
/// without credentials. Never relay an upstream error body or request URL.
pub(super) struct Client {
    http: reqwest::Client,
    base: Url,
    authorization: header::HeaderValue,
    pub credentials: Credentials,
}

impl Client {
    pub fn new(credentials: Credentials) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(|_| "Could not start the Trello HTTP client.")?;
        Self::with_http(
            http,
            Url::parse(API).expect("fixed Trello API URL"),
            credentials,
        )
    }

    pub(super) fn with_http(
        http: reqwest::Client,
        base: Url,
        credentials: Credentials,
    ) -> Result<Self, String> {
        let mut authorization = header::HeaderValue::from_str(&format!(
            "OAuth oauth_consumer_key=\"{}\", oauth_token=\"{}\"",
            credentials.key, credentials.token
        ))
        .map_err(|_| "Invalid Trello API credentials.")?;
        authorization.set_sensitive(true);
        Ok(Self {
            http,
            base,
            authorization,
            credentials,
        })
    }

    pub fn request(&self, method: Method, path: &[&str]) -> Result<RequestBuilder, String> {
        let mut url = self.base.clone();
        url.path_segments_mut()
            .map_err(|_| "Invalid Trello API address.")?
            .pop_if_empty()
            .extend(path);
        Ok(self
            .http
            .request(method, url)
            .header(header::AUTHORIZATION, self.authorization.clone()))
    }

    pub fn storage_request(&self, target: Url) -> RequestBuilder {
        self.http.get(target)
    }

    pub async fn json(
        &self,
        method: Method,
        path: &[&str],
        query: &[(String, String)],
        body: Option<Value>,
    ) -> Result<Value, String> {
        let mut request = self
            .request(method, path)?
            .header(header::ACCEPT, "application/json")
            .query(query);
        if let Some(body) = body {
            request = request.json(&body);
        }
        Self::read_json(Self::send(request).await?).await
    }

    pub async fn send(request: RequestBuilder) -> Result<Response, String> {
        request.send().await.map_err(|error| {
            if error.is_timeout() {
                "Trello did not answer in time."
            } else {
                "Could not reach Trello."
            }
            .into()
        })
    }

    pub fn require_ok(response: Response) -> Result<Response, String> {
        match response.status().as_u16() {
            200..=299 => Ok(response),
            401 => Err("Trello refused the credentials. Reconnect in Extensions.".into()),
            403 => {
                Err("Trello denied access. Check board membership and token permissions.".into())
            }
            404 => Err("Trello could not find the requested resource.".into()),
            429 => Err("Trello rate limited the request. Wait before retrying.".into()),
            status => Err(format!("Trello refused the request (HTTP {status}).")),
        }
    }

    pub async fn read_json(response: Response) -> Result<Value, String> {
        let mut response = Self::require_ok(response)?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Could not read the Trello response.")?
        {
            if bytes.len() + chunk.len() > MAX_JSON_BYTES {
                return Err(
                    "Trello returned too much data. Narrow the query or reduce the page size."
                        .into(),
                );
            }
            bytes.extend_from_slice(&chunk);
        }
        if bytes.is_empty() {
            return Ok(serde_json::json!({"ok": true}));
        }
        serde_json::from_slice(&bytes).map_err(|_| "Trello returned an unreadable response.".into())
    }

    pub fn redact(&self, input: &str) -> String {
        if input.contains("oauth_consumer_key=") || input.contains("oauth_token=") {
            return "[redacted Trello authorization data]".into();
        }
        let mut secrets = [&self.credentials.key, &self.credentials.token];
        secrets.sort_unstable_by_key(|s| std::cmp::Reverse(s.len()));
        secrets.into_iter().fold(input.to_owned(), |text, secret| {
            text.replace(secret, "[redacted]")
        })
    }
}
