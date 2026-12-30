import { openAppFolder } from "@/shared/api/system";

/**
 * Open the OS Downloads folder. Only meaningful under Tauri; callers should
 * gate on `window.__TAURI_INTERNALS__` before offering this action.
 */
export async function openDownloadsFolder(): Promise<void> {
  await openAppFolder("downloads");
}
