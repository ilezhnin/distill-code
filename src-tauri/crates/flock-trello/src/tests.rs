use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    thread,
    time::Duration,
};

use sha2::{Digest, Sha256};

use super::*;

fn request(name: &'static str, args: Value) -> CallToolRequestParams {
    CallToolRequestParams::new(name).with_arguments(args.as_object().unwrap().clone())
}

fn fixture() -> (tempfile::TempDir, Server, Client, TcpListener) {
    let root = tempfile::tempdir().unwrap();
    let server = Server {
        root: root.path().into(),
        workspace: root.path().join("chat"),
    };
    fs::create_dir(&server.workspace).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/1/", listener.local_addr().unwrap());
    let http = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .unwrap();
    let credentials = Credentials::new("fixture-id".into(), "fixture-value".into()).unwrap();
    let client = Client::with_http(http, url.parse().unwrap(), credentials).unwrap();
    (root, server, client, listener)
}

fn receive(listener: &TcpListener, target: &str) -> (TcpStream, Vec<u8>) {
    let (stream, _) = listener.accept().unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    let mut reader = BufReader::new(stream);
    let mut headers = String::new();
    while !headers.ends_with("\r\n\r\n") {
        assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
    }
    assert!(headers.starts_with(target));
    assert!(headers.to_lowercase().contains(
        "authorization: oauth oauth_consumer_key=\"fixture-id\", oauth_token=\"fixture-value\""
    ));
    let length = headers
        .lines()
        .find_map(|line| {
            line.to_lowercase()
                .strip_prefix("content-length: ")?
                .parse::<usize>()
                .ok()
        })
        .unwrap_or_default();
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    (reader.into_inner(), body)
}

fn reply(stream: &mut TcpStream, status: u16, body: &str) {
    write!(stream, "HTTP/1.1 {status} Result\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len()).unwrap();
}

#[cfg(windows)]
#[tokio::test]
async fn stdio_registration_preserves_servers_and_never_passes_secrets() {
    let root = tempfile::tempdir().unwrap();
    let cwd = root.path().to_str().unwrap();
    let other = json!({"name":"flock_trello","command":"example","args":[],"env":[]});
    let mut servers = vec![other.clone()];
    add_server(&mut servers, root.path(), "chat", cwd).unwrap();
    assert_eq!(servers, std::slice::from_ref(&other));
    assert!(command_hint(root.path(), "chat", cwd).unwrap().is_none());

    let path = credentials::path(root.path());
    fs::create_dir(path.parent().unwrap()).unwrap();
    fs::write(path, "fixture-content").unwrap();
    let _lease = add_server(&mut servers, root.path(), "chat", cwd)
        .unwrap()
        .unwrap();
    assert_eq!(servers[0], other);
    assert_eq!(servers[1]["name"], "flock_trello_2");
    assert_eq!(servers[1]["args"].as_array().unwrap().len(), 2);
    assert_eq!(servers[1]["args"][0], FLAG);
    let launch = servers[1]["args"][1].as_str().unwrap();
    assert!(Helper::open(launch, true).await.is_err());
    let _opened = Helper::open(launch, false).await.unwrap();
    assert!(Helper::open(launch, false).await.is_err());
    assert!(servers[1].get("type").is_none());
    assert_eq!(servers[1]["env"], json!([]));
    assert!(!servers[1].to_string().contains("fixture-content"));
    assert!(connected(root.path()).is_err());
    let (hint, turn) = command_hint(root.path(), "chat", cwd).unwrap().unwrap();
    let path = turn._file.as_ref().unwrap().path();
    let context = fs::read_to_string(path).unwrap();
    assert!(Helper::open(&context, false).await.is_err());
    let helper = Helper::open(&context, true).await.unwrap();
    let fresh = fs::read_to_string(path).unwrap();
    assert_ne!(context, fresh);
    assert!(Helper::open(&context, true).await.is_err());
    drop(helper);
    let active = Helper::open(&fresh, true).await.unwrap();
    let next = fs::read_to_string(path).unwrap();
    drop(turn);
    assert!(active
        .execute(request("unavailable_fixture_tool", json!({})))
        .await
        .is_err());
    assert!(Helper::open(&next, true).await.is_err());
    assert!(!hint.to_string().contains(&context));
    assert!(!hint.to_string().contains("fixture-content"));
    let tools = definitions().unwrap();
    assert!(tools.iter().any(|tool| tool.name == attachments::DOWNLOAD));
    assert!(tools
        .iter()
        .any(|tool| tool.name == "trello_add_card_member"));
}

#[test]
fn powershell_paths_escape_all_single_quote_delimiters() {
    for ch in ['\'', '\u{2018}', '\u{2019}', '\u{201a}', '\u{201b}'] {
        let path = format!("C:\\Team{ch}s workspace");
        assert_eq!(
            powershell_literal(Path::new(&path)).unwrap(),
            format!("'C:\\Team'{ch}s workspace'")
        );
    }
    assert!(powershell_literal(Path::new("bad\npath")).is_err());
}

#[tokio::test]
async fn streams_large_binary_and_returns_only_file_metadata() {
    const CHUNK: usize = 64 * 1024;
    const SIZE: usize = 64 * 1024 * 1024;
    let (_root, server, client, listener) = fixture();
    let producer = thread::spawn(move || {
        let (mut metadata, _) = receive(&listener, "GET /1/cards/abc/attachments/def ");
        reply(
            &mut metadata,
            200,
            &json!({"isUpload":true,"bytes":SIZE,"fileName":"test replay.swreplay.part"})
                .to_string(),
        );
        let (mut file, _) = receive(
            &listener,
            "GET /1/cards/abc/attachments/def/download/test%20replay.swreplay.part ",
        );
        write!(file, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {SIZE}\r\n\r\n").unwrap();
        let chunk = vec![0xa5; CHUNK];
        for _ in 0..SIZE / CHUNK {
            file.write_all(&chunk).unwrap();
        }
    });
    let path = server.workspace.join("saved.swreplay.part");
    let args = json!({"cardId":"abc","attachmentId":"def","path":path});
    let output = server
        .call(&client, request(attachments::DOWNLOAD, args.clone()))
        .await
        .unwrap();
    producer.join().unwrap();
    assert!(output.len() < 1024);
    let value: Value = serde_json::from_str(&output).unwrap();
    let mut hash = Sha256::new();
    let mut saved = fs::File::open(&path).unwrap();
    assert_eq!(std::io::copy(&mut saved, &mut hash).unwrap(), SIZE as u64);
    assert_eq!(value["contentType"], "application/octet-stream");
    assert_eq!(value["path"], json!(path));
    assert_eq!(value["sha256"], hex::encode(hash.finalize()));
    assert_eq!(value["bytes"], SIZE);
    assert!(server
        .call(&client, request(attachments::DOWNLOAD, args))
        .await
        .unwrap_err()
        .contains("exists"));
}

#[tokio::test]
async fn upload_is_multipart_and_does_not_echo_credentials() {
    let (_root, server, client, listener) = fixture();
    fs::write(server.workspace.join("video.mp4"), [0, 0xff, 0x42]).unwrap();
    let receiver = thread::spawn(move || {
        let (mut stream, body) = receive(&listener, "POST /1/cards/abc/attachments ");
        assert!(body.windows(3).any(|bytes| bytes == [0, 0xff, 0x42]));
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"file\"; filename=\"video.mp4\""));
        assert!(text.contains("video/mp4"));
        assert!(text.contains("name=\"setCover\""));
        reply(
            &mut stream,
            200,
            r#"{"id":"uploaded","name":"fixture-id fixture-value"}"#,
        );
    });
    let output = server
        .call(
            &client,
            request(
                attachments::UPLOAD,
                json!({"cardId":"abc","path":"video.mp4","setCover":false}),
            ),
        )
        .await
        .unwrap();
    receiver.join().unwrap();
    assert!(output.contains("uploaded"));
    assert!(!output.contains("fixture-"));
}

#[tokio::test]
async fn rejected_and_interrupted_transfers_never_publish_partial_files() {
    for status in [401, 200] {
        let (_root, server, client, listener) = fixture();
        let producer = thread::spawn(move || {
            let (mut metadata, _) = receive(&listener, "GET /1/cards/abc/attachments/def ");
            if status == 401 {
                reply(&mut metadata, 401, "fixture-id fixture-value");
                return;
            }
            reply(
                &mut metadata,
                200,
                r#"{"url":"https://trello.com/download/example.png","bytes":128}"#,
            );
            let (mut file, _) = receive(
                &listener,
                "GET /1/cards/abc/attachments/def/download/example.png ",
            );
            write!(file, "HTTP/1.1 200 OK\r\nContent-Length: 128\r\n\r\nshort").unwrap();
        });
        let error = server
            .call(
                &client,
                request(
                    attachments::DOWNLOAD,
                    json!({"cardId":"abc","attachmentId":"def","path":"example.png"}),
                ),
            )
            .await
            .unwrap_err();
        if status == 401 {
            assert!(error.contains("refused the credentials"), "{error}");
        } else {
            assert!(error.contains("interrupted"), "{error}");
        }
        producer.join().unwrap();
        assert!(!error.contains("fixture-"));
        assert_eq!(fs::read_dir(&server.workspace).unwrap().count(), 0);
    }
}

#[tokio::test]
async fn blocks_unsafe_file_paths_and_foreign_redirects() {
    let (_root, server, client, _listener) = fixture();
    for path in [
        "../outside",
        ".git/config",
        "nul.txt",
        "x:stream",
        "folder/../x",
        "bad.",
        r"\\host\share\file",
    ] {
        let args = json!({"cardId":"abc","attachmentId":"def","path":path});
        assert!(server
            .call(&client, request(attachments::DOWNLOAD, args))
            .await
            .is_err());
    }
    #[cfg(windows)]
    {
        fs::write(server.root.join("private"), "fixture").unwrap();
        fs::hard_link(server.root.join("private"), server.workspace.join("link")).unwrap();
        let args = json!({"cardId":"abc","path":"link"});
        assert!(server
            .call(&client, request(attachments::UPLOAD, args))
            .await
            .unwrap_err()
            .contains("regular file"));
    }
    for url in [
        "http://trello.com/data",
        "https://trello.com.attacker.invalid/download",
        "https://localhost/file",
        "https://user:pass@trello-attachments.s3.amazonaws.com/file",
    ] {
        assert!(!attachments::redirect_allowed(&url.parse().unwrap()));
    }
    assert!(attachments::redirect_allowed(
        &"https://trello-attachments.s3.amazonaws.com/file"
            .parse()
            .unwrap()
    ));
}

#[cfg(windows)]
#[tokio::test]
async fn audit_f4_regression() {
    let (root, server, client, listener) = fixture();
    credentials::save(root.path(), &client.credentials).unwrap();
    let dpapi = hex::encode(fs::read(credentials::path(root.path())).unwrap());
    assert!(Helper::open(&dpapi, false).await.is_err());
    let mut servers = Vec::new();
    let cwd = server.workspace.to_str().unwrap();
    let lease = add_server(&mut servers, root.path(), "chat", cwd)
        .unwrap()
        .unwrap();
    let reference = servers[0]["args"][1].as_str().unwrap();
    for private in ["fixture-value", "fixture-id", cwd] {
        assert!(!reference.contains(private));
    }
    assert!(Helper::open(reference, true).await.is_err());
    let helper = Helper::open(reference, false).await.unwrap();
    assert!(Helper::open(reference, false).await.is_err());
    assert!(lease.activate("other", cwd).is_err());
    assert!(lease
        .activate("chat", root.path().to_str().unwrap())
        .is_err());
    assert!(helper
        .execute(request("unavailable_fixture_tool", json!({})))
        .await
        .unwrap_err()
        .contains("expired"));
    lease.activate("chat", cwd).unwrap();
    assert!(lease.activate("chat", cwd).is_err());
    let outside = root.path().join("private");
    let args = json!({"cardId":"abc","path":outside});
    assert!(helper
        .execute(request(attachments::UPLOAD, args))
        .await
        .unwrap_err()
        .contains("working directory"));
    disconnect(root.path()).unwrap();
    credentials::save(root.path(), &client.credentials).unwrap();
    assert!(helper
        .execute(request("unavailable_fixture_tool", json!({})))
        .await
        .unwrap_err()
        .contains("closed"));
    drop(lease);
    assert!(Helper::open(reference, false).await.is_err());
    listener.set_nonblocking(true).unwrap();
    assert_eq!(
        listener.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[cfg(windows)]
#[tokio::test]
async fn audit_f4_control() {
    for once in [false, true] {
        let (_root, server, _client, listener) = fixture();
        let mut writer = once.then(|| tempfile::tempfile().unwrap());
        let pending = channel::Pending::new(writer.as_mut()).unwrap();
        let reference = hex::encode(pending.ticket);
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let url = format!("http://{}/1/", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            channel::serve(pending, writer, &server, || {
                Client::with_http(
                    http.clone(),
                    url.parse().unwrap(),
                    Credentials::new("fixture-id".into(), "fixture-value".into())?,
                )
            })
            .await
        });
        let helper = Helper::open(&reference, once).await.unwrap();
        let producer = thread::spawn(move || {
            let (mut stream, _) = receive(&listener, "GET /1/cards/abc/attachments/def ");
            reply(&mut stream, 200, r#"{"fileName":"sample.bin","bytes":3}"#);
            let (mut stream, _) = receive(
                &listener,
                "GET /1/cards/abc/attachments/def/download/sample.bin ",
            );
            reply(&mut stream, 200, "abc");
        });
        let args = json!({"cardId":"abc","attachmentId":"def","path":"sample.bin"});
        let output = helper
            .execute(request(attachments::DOWNLOAD, args))
            .await
            .unwrap();
        producer.join().unwrap();
        assert_eq!(serde_json::from_str::<Value>(&output).unwrap()["bytes"], 3);
        assert_eq!(
            fs::read(_root.path().join("chat/sample.bin")).unwrap(),
            b"abc"
        );
        assert!(Helper::open(&reference, once).await.is_err());
        task.abort();
        let _ = task.await;
    }
}

#[tokio::test]
async fn audit_f7_regression() {
    let (_root, server, client, listener) = fixture();
    let producer = thread::spawn(move || {
        let (mut metadata, _) = receive(&listener, "GET /1/cards/abc/attachments/def ");
        reply(&mut metadata, 200, r#"{"fileName":"file"}"#);
        let (mut file, _) = receive(&listener, "GET /1/cards/abc/attachments/def/download/file ");
        write!(file, "HTTP/1.1 200 OK\r\nContent-Length: 536870913\r\n\r\n").unwrap();
    });
    let args = json!({"cardId":"abc","attachmentId":"def","path":"file"});
    let error = server
        .call(&client, request(attachments::DOWNLOAD, args))
        .await
        .unwrap_err();
    assert!(error.contains("512 MiB"), "{error}");
    producer.join().unwrap();
    assert_eq!(fs::read_dir(&server.workspace).unwrap().count(), 0);
}

async fn download_fixture(size: Option<u64>, response: &'static str) -> Result<Vec<u8>, String> {
    let (_root, server, client, listener) = fixture();
    let producer = thread::spawn(move || {
        let (mut metadata, _) = receive(&listener, "GET /1/cards/abc/attachments/def ");
        reply(
            &mut metadata,
            200,
            &json!({"fileName":"file","bytes":size}).to_string(),
        );
        let (mut file, _) = receive(&listener, "GET /1/cards/abc/attachments/def/download/file ");
        file.write_all(response.as_bytes()).unwrap();
    });
    let args = json!({"cardId":"abc","attachmentId":"def","path":"file"});
    let result = server
        .call(&client, request(attachments::DOWNLOAD, args))
        .await;
    producer.join().unwrap();
    assert_eq!(
        fs::read_dir(&server.workspace).unwrap().count(),
        usize::from(result.is_ok())
    );
    result.map(|_| fs::read(server.workspace.join("file")).unwrap())
}

const CHUNKED: &str =
    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nab\r\n1\r\nc\r\n0\r\n\r\n";

#[tokio::test]
async fn audit_f7_stream_errors() {
    for size in [2, 4] {
        assert!(download_fixture(Some(size), CHUNKED)
            .await
            .unwrap_err()
            .contains("declared length"));
    }
    assert!(download_fixture(
        None,
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nab\r\n"
    )
    .await
    .unwrap_err()
    .contains("interrupted"));
    assert!(download_fixture(
        None,
        "HTTP/1.1 302 Found\r\nLocation: https://example.invalid/file\r\nContent-Length: 0\r\n\r\n"
    )
    .await
    .unwrap_err()
    .contains("untrusted"));
    assert!(
        download_fixture(Some(3), "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nab")
            .await
            .unwrap_err()
            .contains("declared length")
    );
}

#[tokio::test]
async fn audit_f7_control() {
    for size in [None, Some(3)] {
        assert_eq!(download_fixture(size, CHUNKED).await.unwrap(), b"abc");
    }
    let (_root, _, client, _) = fixture();
    let target = "https://trello-attachments.s3.amazonaws.com/file"
        .parse()
        .unwrap();
    let request = client.storage_request(target).build().unwrap();
    assert!(!request
        .headers()
        .contains_key(reqwest::header::AUTHORIZATION));
}

#[tokio::test]
async fn audit_f7_chunked_without_length_stops_at_the_absolute_limit() {
    let (_root, server, client, listener) = fixture();
    let producer = thread::spawn(move || {
        let (mut metadata, _) = receive(&listener, "GET /1/cards/abc/attachments/def ");
        reply(&mut metadata, 200, r#"{"fileName":"file"}"#);
        let (mut file, _) = receive(&listener, "GET /1/cards/abc/attachments/def/download/file ");
        write!(
            file,
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"
        )
        .unwrap();
        let chunk = vec![0; 1024 * 1024];
        for _ in 0..512 {
            file.write_all(b"100000\r\n").unwrap();
            file.write_all(&chunk).unwrap();
            file.write_all(b"\r\n").unwrap();
        }
        file.write_all(b"1\r\nx\r\n0\r\n\r\n").unwrap();
    });
    let args = json!({"cardId":"abc","attachmentId":"def","path":"file"});
    let error = server
        .call(&client, request(attachments::DOWNLOAD, args))
        .await
        .unwrap_err();
    assert!(error.contains("512 MiB"), "{error}");
    producer.join().unwrap();
    assert_eq!(fs::read_dir(&server.workspace).unwrap().count(), 0);
}
