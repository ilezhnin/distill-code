import { beforeEach, describe, expect, it, vi } from "vitest";

import cliSurface from "../../../../src-tauri/crates/flockctl/cli-surface.json";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
}));

import {
  FLOCKCTL_PREAMBLE,
  formatFlockctlPreamble,
  getFlockctlPreamble,
  __resetFlockctlPreambleForTests,
} from "@/features/flockctl/appPreamble";
const grant = `v9.${"a".repeat(32)}.${"b".repeat(64)}`;
const SESSION_ID = "20260913_4";
const SESSION_PREAMBLE = formatFlockctlPreamble(SESSION_ID);

describe("getFlockctlPreamble", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.invoke
      .mockReset()
      .mockImplementation((name) =>
        Promise.resolve(
          name === "flockctl_session_grant"
            ? { sessionToken: grant }
            : { running: true },
        ),
      );
    __resetFlockctlPreambleForTests();
    window.__TAURI_INTERNALS__ = {};
  });

  it("goes inert after a plugin-unavailable rejection (no repeat IPC)", async () => {
    mocks.invoke.mockRejectedValue(
      new Error(
        "flockctl.status not allowed. Permissions associated with this command: flockctl:default",
      ),
    );

    await expect(getFlockctlPreamble(SESSION_ID)).resolves.toBeNull();
    await expect(getFlockctlPreamble(SESSION_ID)).resolves.toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("explains a transient status failure but retries next call", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.invoke.mockRejectedValueOnce(new Error("ipc glitch"));
    await expect(getFlockctlPreamble(SESSION_ID)).resolves.toContain(
      "unavailable",
    );
    expect(warnSpy).toHaveBeenCalled();

    mocks.invoke.mockResolvedValueOnce({ running: true });
    await expect(getFlockctlPreamble(SESSION_ID)).resolves.toBe(
      formatFlockctlPreamble(SESSION_ID, true, grant),
    );
  });

  it("tells a session that may start others the token that proves its calls", async () => {
    const preamble = (await getFlockctlPreamble(SESSION_ID)) as string;
    const token = /--session-token (\S+)`/.exec(preamble)?.[1];
    expect(token).toBe(grant);
    expect(preamble).toContain(
      `pass \`--parent-session-id ${SESSION_ID} --session-token ${token}\` to \`flockctl session create\``,
    );
    // The token is the session's to hand to its own scripts, and it is
    // told how: a conductor that read the token as untouchable refused
    // to give it to its own dispatcher and sent the operator to a
    // terminal instead.
    expect(preamble).toContain(`\`FLOCK_SESSION_TOKEN=${token}\``);
    expect(preamble).toContain("yours to delegate");
    // The token also opens what else is the session's own, and the text
    // says so: a conductor that is not told would have its own `wave steer`
    // refused and learn why from the refusal.
    expect(preamble).toContain("stop a session you started (`session stop`)");
    expect(preamble).toContain(
      "change a wave you conduct (`wave cancel`, `steer`, `amend`, `skip`, `restart`)",
    );
    expect(preamble).toContain(
      "manage `cron`, `loop`, `goal` and `session configure`",
    );
    expect(preamble).toContain(
      "Never ask the user to run something from their own terminal",
    );
    expect(preamble).not.toContain("no other session's to use");
  });
});

describe("formatFlockctlPreamble", () => {
  it("invites a session that may start others to name itself as their parent", () => {
    expect(SESSION_PREAMBLE).toContain(
      `pass \`--parent-session-id ${SESSION_ID}\` to \`flockctl session create\``,
    );
  });

  it("tells a session that may start others to hand work to them, not to subagents nobody can reach", () => {
    const sessionsFirst =
      "Give a substantial part of the work to such a session or to a wave step";
    for (const token of [undefined, "s.tok"]) {
      expect(formatFlockctlPreamble(SESSION_ID, true, token)).toContain(
        sessionsFirst,
      );
      expect(formatFlockctlPreamble(SESSION_ID, false, token)).not.toContain(
        sessionsFirst,
      );
    }
  });

  it("tells a session that starts nobody so, while giving it its own token for cron/loop/goal/configure", () => {
    const worker = formatFlockctlPreamble(SESSION_ID, false, "s.tok");
    // Its own id is still the one thing nothing else tells it.
    expect(worker).toContain(`Your own session id is ${SESSION_ID}.`);
    // The line that invited it to spawn is gone: it contradicted the spawn
    // rule the same session reads, and the worker learned which one held
    // from a refusal.
    expect(worker).not.toContain("--parent-session-id");
    // Workers receive their own session token so they can manage cron/loop/goal
    // and settings on themselves while still forbidden from spawning sessions.
    expect(worker).toContain("--session-token s.tok");
    expect(worker).toContain("FLOCK_SESSION_TOKEN=s.tok");
    expect(worker).toContain("disposable probes");
    expect(worker).toContain(
      "verification logs and resume or handoff material",
    );
    expect(worker).toContain("This session starts no other sessions");
    expect(worker).toContain(
      "Nor are `flockctl session stop` and the `wave` verbs that change a wave",
    );
    expect(worker).toContain("`needsOperator`, `nextSuggestedTask`");
    expect(formatFlockctlPreamble(SESSION_ID, false)).not.toContain(
      "--session-token",
    );
  });

  it("includes concise Antigravity native-command guidance only for antigravity-acp sessions", () => {
    const agy = formatFlockctlPreamble(
      SESSION_ID,
      true,
      undefined,
      "antigravity-acp",
    );
    expect(agy).toContain("Google Antigravity native tools and slash commands");
    expect(agy).toContain("/swarm");
    expect(agy).toContain("/antigravity:goal");
    expect(
      formatFlockctlPreamble(SESSION_ID, true, undefined, "claude-acp"),
    ).not.toContain("Google Antigravity native tools");
  });
});

describe("FLOCKCTL_PREAMBLE content", () => {
  /**
   * Drift protection: every noun and verb the preamble names must exist in
   * the generated CLI surface. The listing is intentionally non-exhaustive
   * (niche verbs are omitted to save tokens), so new verbs never fail this
   * test — only renames and removals do.
   */
  it("only names nouns and verbs that exist in cli-surface.json", () => {
    const nouns = cliSurface.nouns as Record<
      string,
      { verbs: Record<string, unknown> }
    >;
    const listedLines = FLOCKCTL_PREAMBLE.split("\n").filter((line) =>
      line.startsWith("- "),
    );
    expect(listedLines.length).toBeGreaterThan(0);

    for (const line of listedLines) {
      const match = line.match(/^- (\S+): (.+)$/);
      expect(match, `unparseable preamble line: ${line}`).not.toBeNull();
      const [, noun, verbList] = match as RegExpMatchArray;
      expect(
        nouns[noun],
        `preamble names unknown noun "${noun}"`,
      ).toBeDefined();
      for (const verb of verbList.split(", ")) {
        expect(
          nouns[noun].verbs[verb],
          `preamble names unknown verb "${noun} ${verb}"`,
        ).toBeDefined();
      }
    }
  });
});
