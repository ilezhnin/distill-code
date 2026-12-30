import { invoke } from "@tauri-apps/api/core";

/** Called only when building the host preamble. Never cache or persist a bearer. */
export async function sessionTokenFor(sessionId: string): Promise<string> {
  window.localStorage.removeItem("flock:flockctl:sessionTokenKey");
  const response = await invoke<{ sessionToken: string }>(
    "flockctl_session_grant",
    { sessionId },
  );
  if (
    typeof response?.sessionToken !== "string" ||
    !/^v9\.[0-9a-f]{32}\.[0-9a-f]{64}$/.test(response.sessionToken)
  ) {
    throw new Error("Session authentication unavailable. Refresh this chat.");
  }
  return response.sessionToken;
}
