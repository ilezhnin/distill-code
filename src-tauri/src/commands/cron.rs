use tauri::{AppHandle, State};

use crate::services::cron_runner::{CronCommandRequest, CronCommandResult, CronRunnerState};

#[tauri::command]
pub async fn cron_run_command(
    app: AppHandle,
    state: State<'_, CronRunnerState>,
    request: CronCommandRequest,
) -> Result<CronCommandResult, String> {
    crate::services::cron_runner::run_command(&app, &state, request).await
}

#[tauri::command]
pub fn cron_cancel_run(state: State<'_, CronRunnerState>, run_id: String) -> bool {
    state.cancel_run(&run_id)
}
