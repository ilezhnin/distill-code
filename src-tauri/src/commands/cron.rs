use tauri::{AppHandle, State};

use crate::services::cron_runner::{
    CommandApproval, CronCommandRequest, CronCommandResult, CronRunnerState,
};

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

#[tauri::command]
pub fn cron_command_approved(state: State<'_, CronRunnerState>, approval: CommandApproval) -> bool {
    state.approved(&approval)
}

/// The main composer calls this directly for a typed /cron. Terminal calls
/// must also present the live operator request which admitted the mutation.
#[tauri::command]
pub fn cron_approve_command(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, CronRunnerState>,
    approval: CommandApproval,
    request_id: Option<String>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Use the main window to approve a shell job.".into());
    }
    if let Some(id) = request_id {
        #[cfg(not(feature = "flockctl"))]
        {
            let _ = (id, app);
            return Err("Broker unavailable".into());
        }
        #[cfg(feature = "flockctl")]
        {
            let (principal, group, args) = tauri_plugin_flockctl::checked_request(&app, &id)?;
            let field = |key: &str| args[key].as_str().map(str::trim);
            let bound = match field("action") {
                Some("create") => {
                    field("session_id") == Some(approval.owner_session_id.as_str())
                        && field("command") == Some(approval.command.as_str())
                        && field("cwd").is_none_or(|cwd| Some(cwd) == approval.cwd.as_deref())
                        && args["timeout_seconds"].as_u64().unwrap_or(300)
                            == approval.timeout_seconds
                }
                Some("resume") => field("job_id").is_some_and(|prefix| {
                    !prefix.is_empty() && approval.job_id.starts_with(prefix)
                }),
                _ => false,
            };
            if principal != tauri_plugin_flockctl::Principal::Operator || group != "cron" || !bound
            {
                return Err("Missing operator approval for this command.".into());
            }
        }
    }
    state.approve(approval)
}
