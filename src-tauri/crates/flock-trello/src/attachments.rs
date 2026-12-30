use std::{
    fs,
    path::{Component, Path, PathBuf},
};

use percent_encoding::percent_decode_str;
use reqwest::{header, multipart, Method, Response, Url};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use super::Client;

pub(super) const DOWNLOAD: &str = "trello_download_attachment";
pub(super) const UPLOAD: &str = "trello_upload_attachment";

pub(super) fn definitions() -> [Value; 2] {
    let card = json!({"type":"string","description":"Card ID or short link"});
    [
        json!({
            "name":DOWNLOAD,
            "description":"Stream a Trello-hosted file to disk with authentication. Returns path, size in bytes, SHA-256 and content type. Use trello_list_attachments for IDs.",
            "inputSchema":{
                "type":"object", "additionalProperties":false,
                "properties":{
                    "cardId":card,
                    "attachmentId":{"type":"string"},
                    "path":{"type":"string","description":"New file in an existing folder inside the chat working directory. Relative or absolute. Existing files are never overwritten."}
                },
                "required":["cardId","attachmentId","path"]
            },
            "annotations":{"readOnlyHint":false,"destructiveHint":false,"openWorldHint":true}
        }),
        json!({
            "name":UPLOAD,
            "description":"Stream a local file to a Trello card. For a web link use trello_attach_url.",
            "inputSchema":{
                "type":"object", "additionalProperties":false,
                "properties":{
                    "cardId":card,
                    "path":{"type":"string","description":"Existing file inside the chat working directory. Relative or absolute."},
                    "name":{"type":"string","description":"Optional display name"},
                    "setCover":{"type":"boolean","description":"Use as card cover if supported"}
                },
                "required":["cardId","path"]
            },
            "annotations":{"readOnlyHint":false,"destructiveHint":false,"openWorldHint":true}
        }),
    ]
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Download {
    card_id: String,
    attachment_id: String,
    path: PathBuf,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Upload {
    card_id: String,
    path: PathBuf,
    name: Option<String>,
    set_cover: Option<bool>,
}

pub(super) async fn call(
    client: &Client,
    workspace: &Path,
    name: &str,
    args: Map<String, Value>,
) -> Result<Value, String> {
    match name {
        DOWNLOAD => {
            let args = serde_json::from_value(Value::Object(args))
                .map_err(|_| "Expected cardId, attachmentId and path.")?;
            download(client, workspace, args).await
        }
        UPLOAD => {
            let args = serde_json::from_value(Value::Object(args))
                .map_err(|_| "Expected cardId, path and optional name and setCover.")?;
            upload(client, workspace, args).await
        }
        _ => Err("Unknown Trello transfer.".into()),
    }
}

fn id(input: &str) -> Result<&str, String> {
    if input.is_empty()
        || input.len() > 128
        || !input.bytes().all(|byte| byte.is_ascii_alphanumeric())
    {
        return Err("Invalid Trello card or attachment ID.".into());
    }
    Ok(input)
}

const INVALID_PATH: &str = "Choose a regular file inside the chat working directory, with no parent traversal, links or reserved names.";

fn safe_name(name: &str) -> bool {
    let base = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    !name.is_empty()
        && !name.ends_with(['.', ' '])
        && !name.contains([':', '/', '\\', '<', '>', '"', '|', '?', '*'])
        && !name.chars().any(char::is_control)
        && !matches!(
            base.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$"
        )
        && !["COM", "LPT"].iter().any(|prefix| {
            base.strip_prefix(prefix).is_some_and(|n| {
                n.chars().count() == 1
                    && n.starts_with([
                        '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '¹', '²', '³',
                    ])
            })
        })
        && !name.eq_ignore_ascii_case(".git")
        && !name.eq_ignore_ascii_case(".distill")
        && !name.eq_ignore_ascii_case(".flock")
}

/// Keep the Windows parent directories open without delete sharing during
/// the transfer, so a checked directory cannot be swapped for a junction.
struct LocalFile {
    path: PathBuf,
    #[cfg(windows)]
    _parents: Vec<fs::File>,
}

impl LocalFile {
    fn resolve(workspace: &Path, input: &Path) -> Result<Self, String> {
        if !workspace.is_absolute() || input.as_os_str().is_empty() || input.ends_with("..") {
            return Err(INVALID_PATH.into());
        }
        let relative = if input.is_absolute() {
            input.strip_prefix(workspace).map_err(|_| INVALID_PATH)?
        } else {
            input
        };
        let mut path = dunce::canonicalize(workspace)
            .map_err(|_| "Could not open the chat working directory.")?;
        #[cfg(windows)]
        if !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
        {
            return Err(INVALID_PATH.into());
        }
        #[cfg(windows)]
        let mut parents = path
            .ancestors()
            .skip(1)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .map(pin_directory)
            .collect::<Result<Vec<_>, _>>()?;
        if relative.file_name().is_none() {
            return Err(INVALID_PATH.into());
        }
        for component in relative.components() {
            match component {
                Component::CurDir => continue,
                Component::Normal(name) if name.to_str().is_some_and(safe_name) => {
                    #[cfg(windows)]
                    parents.push(pin_directory(&path)?);
                    #[cfg(not(windows))]
                    if !fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_dir()) {
                        return Err(INVALID_PATH.into());
                    }
                    path.push(name);
                }
                _ => return Err(INVALID_PATH.into()),
            }
        }
        Ok(Self {
            path,
            #[cfg(windows)]
            _parents: parents,
        })
    }
}

#[cfg(windows)]
fn pin_directory(path: &Path) -> Result<fs::File, String> {
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_SHARE_READ, FILE_SHARE_WRITE,
    };
    let directory = fs::OpenOptions::new()
        .access_mode(windows_sys::Win32::Storage::FileSystem::FILE_LIST_DIRECTORY)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|_| "Cannot open the file folder. Choose an existing folder.")?;
    let meta = directory.metadata().map_err(|_| INVALID_PATH)?;
    if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(INVALID_PATH.into());
    }
    Ok(directory)
}

async fn upload(client: &Client, workspace: &Path, args: Upload) -> Result<Value, String> {
    let card = id(&args.card_id)?;
    let source = LocalFile::resolve(workspace, &args.path)?;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options
        .open(&source.path)
        .map_err(|_| "Could not open the file to upload.")?;
    let metadata = file.metadata().map_err(|_| INVALID_PATH)?;
    if !metadata.is_file() {
        return Err(INVALID_PATH.into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
        };
        let mut info = std::mem::MaybeUninit::<BY_HANDLE_FILE_INFORMATION>::uninit();
        // The open handle pins the actual file, including any existing hard links.
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), info.as_mut_ptr()) } == 0
            || unsafe { info.assume_init() }.nNumberOfLinks != 1
        {
            return Err(INVALID_PATH.into());
        }
        if metadata.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
        {
            return Err(INVALID_PATH.into());
        }
    }
    let filename = source
        .path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or(INVALID_PATH)?;
    let part = multipart::Part::stream_with_length(tokio::fs::File::from_std(file), metadata.len())
        .file_name(filename.to_owned())
        .mime_str(
            mime_guess::from_path(&source.path)
                .first_or_octet_stream()
                .as_ref(),
        )
        .map_err(|_| "Invalid attachment media type.")?;
    let mut form = multipart::Form::new().part("file", part);
    if let Some(name) = args.name {
        form = form.text("name", name);
    }
    if let Some(cover) = args.set_cover {
        form = form.text("setCover", cover.to_string());
    }
    let request = client
        .request(Method::POST, &["cards", card, "attachments"])?
        .multipart(form);
    Client::read_json(Client::send(request).await?).await
}

fn filename(metadata: &Value) -> Result<String, String> {
    if metadata["isUpload"] == false {
        return Err(
            "This attachment is an external link. Trello only hosts uploaded files.".into(),
        );
    }
    let from_url = || {
        let url = Url::parse(metadata["url"].as_str()?).ok()?;
        let last = url.path_segments()?.next_back()?;
        percent_decode_str(last)
            .decode_utf8()
            .ok()
            .map(|s| s.into_owned())
    };
    let name = metadata["fileName"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .or_else(from_url)
        .or_else(|| metadata["name"].as_str().map(str::to_owned))
        .ok_or("The attachment has no file name.")?;
    if name.is_empty() || matches!(name.as_str(), "." | "..") || name.contains(['/', '\\']) {
        return Err("Invalid Trello attachment name.".into());
    }
    Ok(name)
}

pub(super) fn redirect_allowed(url: &Url) -> bool {
    let Some(host) = url.domain() else {
        return false;
    };
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && (host.ends_with(".trello.com")
            || host.ends_with(".atlassian.com")
            || host.ends_with(".amazonaws.com")
            || host.ends_with(".cloudfront.net"))
}

async fn file_response(client: &Client, path: &[&str]) -> Result<Response, String> {
    let mut response = Client::send(client.request(Method::GET, path)?).await?;
    for _ in 0..5 {
        if !response.status().is_redirection() {
            break;
        }
        let target = response
            .headers()
            .get(header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|location| response.url().join(location).ok())
            .filter(redirect_allowed)
            .ok_or("Trello returned an untrusted attachment redirect.")?;
        // Signed storage URLs get a fresh request, never the Trello header.
        response = Client::send(client.storage_request(target)).await?;
    }
    let response = Client::require_ok(response)?;
    if response.status() != 200 {
        return Err("Trello did not return a complete file.".into());
    }
    Ok(response)
}

const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const SIZE_MISMATCH: &str = "Trello attachment size does not match its declared length.";

fn check_size(bytes: u64, expected: Option<u64>) -> Result<(), String> {
    if bytes > MAX_DOWNLOAD_BYTES {
        return Err("Trello attachments cannot exceed 512 MiB.".into());
    }
    if expected.is_some_and(|limit| bytes > limit) {
        return Err(SIZE_MISMATCH.into());
    }
    Ok(())
}

async fn download(client: &Client, workspace: &Path, args: Download) -> Result<Value, String> {
    let card = id(&args.card_id)?;
    let attachment = id(&args.attachment_id)?;
    let destination = LocalFile::resolve(workspace, &args.path)?;
    let path = &destination.path;
    match fs::symlink_metadata(path) {
        Ok(_) => return Err("Destination already exists. Choose a new file name.".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return Err(INVALID_PATH.into()),
    }
    let metadata = client
        .json(
            Method::GET,
            &["cards", card, "attachments", attachment],
            &[],
            None,
        )
        .await?;
    let expected = match &metadata["bytes"] {
        Value::Null => None,
        size => Some(size.as_u64().ok_or(SIZE_MISMATCH)?),
    };
    if let Some(size) = expected {
        check_size(size, None)?;
    }
    let filename = filename(&metadata)?;
    let mut response = file_response(
        client,
        &[
            "cards",
            card,
            "attachments",
            attachment,
            "download",
            &filename,
        ],
    )
    .await?;
    let declared = response
        .headers()
        .get(header::CONTENT_LENGTH)
        .map(|value| {
            value
                .to_str()
                .ok()
                .and_then(|s| s.parse::<u64>().ok())
                .ok_or(SIZE_MISMATCH)
        })
        .transpose()?;
    if let Some(size) = declared {
        check_size(size, None)?;
        if expected.is_some_and(|n| n != size) {
            return Err(SIZE_MISMATCH.into());
        }
    }
    let expected = declared.or(expected);
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .or_else(|| metadata["mimeType"].as_str())
        .unwrap_or("application/octet-stream")
        .to_owned();
    let temp = tempfile::NamedTempFile::new_in(path.parent().ok_or(INVALID_PATH)?)
        .map_err(|_| "Could not create a temporary attachment file.")?;
    let (file, temp_path) = temp.into_parts();
    let mut output = tokio::fs::File::from_std(file);
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Trello attachment stream was interrupted.")?
    {
        let next = bytes.saturating_add(chunk.len() as u64);
        check_size(next, expected)?;
        output
            .write_all(&chunk)
            .await
            .map_err(|_| "Could not write the attachment.")?;
        hash.update(&chunk);
        bytes = next;
    }
    if expected.is_some_and(|size| bytes != size) {
        return Err(SIZE_MISMATCH.into());
    }
    output
        .flush()
        .await
        .map_err(|_| "Could not finish writing the attachment.")?;
    drop(output);
    temp_path
        .persist_noclobber(path)
        .map_err(|_| "Could not save the attachment. Choose a new writable file name.")?;
    Ok(
        json!({"path":path,"bytes":bytes,"sha256":hex::encode(hash.finalize()),"contentType":content_type}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_f7_chunk_budget() {
        assert!(check_size(MAX_DOWNLOAD_BYTES, None).is_ok());
        assert!(check_size(MAX_DOWNLOAD_BYTES + 1, None).is_err());
        assert!(check_size(6, Some(5)).is_err());
        assert!(check_size(5, Some(5)).is_ok());
    }
}
