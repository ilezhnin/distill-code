import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { sessionTokenFor } from "../sessionToken";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("only uses the current Rust session grant and retires the browser key", async () => {
  const token = `v9.${"a".repeat(32)}.${"b".repeat(64)}`;
  localStorage.setItem("flock:flockctl:sessionTokenKey", "obsolete");
  vi.mocked(invoke)
    .mockResolvedValueOnce({ sessionToken: token })
    .mockResolvedValueOnce({ sessionToken: "old.0123456789abcdef" })
    .mockRejectedValueOnce(new Error("Detached"));
  await expect(sessionTokenFor("chat")).resolves.toBe(token);
  expect(invoke).toHaveBeenCalledWith("flockctl_session_grant", {
    sessionId: "chat",
  });
  expect(localStorage.getItem("flock:flockctl:sessionTokenKey")).toBeNull();
  await expect(sessionTokenFor("chat")).rejects.toThrow(/refresh/i);
  await expect(sessionTokenFor("chat")).rejects.toThrow("Detached");
});
