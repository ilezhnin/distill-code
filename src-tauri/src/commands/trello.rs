use super::flock_store::FlockRootState;
use serde::Serialize;
use tauri::State;
use tokio::sync::Mutex;

static CONNECTION_CHANGE: Mutex<()> = Mutex::const_new(());

#[derive(Serialize)]
pub struct Connection {
    connected: bool,
}

#[tauri::command]
pub async fn trello_connection(state: State<'_, FlockRootState>) -> Result<Connection, String> {
    Ok(Connection {
        connected: flock_trello::connected(&state.root)?,
    })
}

#[tauri::command]
pub async fn trello_connect(
    state: State<'_, FlockRootState>,
    api_key: String,
    token: String,
) -> Result<Connection, String> {
    let _guard = CONNECTION_CHANGE.lock().await;
    flock_trello::connect(&state.root, api_key, token).await?;
    Ok(Connection { connected: true })
}

#[tauri::command]
pub async fn trello_disconnect(state: State<'_, FlockRootState>) -> Result<Connection, String> {
    let _guard = CONNECTION_CHANGE.lock().await;
    flock_trello::disconnect(&state.root)?;
    Ok(Connection { connected: false })
}
