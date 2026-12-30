# flockctl architecture

flockctl is the app-bundled CLI agents use to control the Flock desktop app:

```sh
flockctl session list --json
flockctl project create --name demo
```

The implementation has three layers:

1. CLI: `src-tauri/crates/flockctl/`
   Parses flags with clap, prints help, reads the app discovery file, and sends
   JSON calls. CLI validation is convenience only.
2. Broker: `src-tauri/plugins/flockctl/`
   Runs a localhost server inside the app, rejects browser-origin requests,
   enforces in-flight and timeout limits, and forwards calls to the renderer
   without command-specific logic.
3. Renderer registry: `src/features/flockctl/commands/`
   Strict-parses args with zod, runs guards, executes through app state, and
   returns JSON results. This is the trust boundary because any same-user
   process can bypass the CLI and POST to the broker directly.

## Layer rules

- Broker stays transport-only: host/origin checks, discovery/version handshake,
  in-flight cap, timeouts, request correlation. No command nouns, verbs, action
  names, or command-specific policy.
- Registry owns policy: zod strict parse, bounds, command safety metadata,
  running-session guards, and app mutations.
- CLI owns agent UX: stable flag names, local parse errors, exit codes, and
  hand-authored help. Agents should be able to rely on `--help`.

## Command source of truth

Each command module owns:

- zod schema with `.strict()` and `.describe()` on every field
- inferred TypeScript input type
- guardrail bounds
- `summary`, `description`, and `helpFooter`
- safety metadata: `effect`, `visibility`, `destructive`
- `precheck` and `execute`

Descriptors must be import-pure. Static imports should stay limited to zod,
flockctl command types, and pure helpers. Stores, Tauri APIs, providers,
navigation, and caches load dynamically from `execute` or `precheck` via domain
runtime modules.

## Contract generation

`pnpm generate:flockctl-contract` reads command descriptors and writes embedded
artifacts for the Rust CLI:

- `api-surface.json`: client-neutral protocol version, groups/actions, field
  model, bounds, descriptions, and JSON Schema for args.
- `cli-surface.json`: noun/verb tree, CLI summaries, noun prose, and help
  footers.

The flockctl crate embeds these files with `include_str!` and builds its clap
tree at startup from them. `wire.rs` walks the same specs to map flags back to
wire args. `validate.rs` and crate tests catch stale artifacts, missing prose,
unbuildable flag shapes, and contract/CLI mismatches.

## CLI shape

The CLI is generated from the wire field model and intentionally stays simple:
lower_snake_case fields become `--kebab-case` flags, required wire fields become
required flags, optional fields may be omitted, and numeric bounds come from
zod. Shapes the generic CLI cannot express safely, such as explicit null, should
be modeled as explicit actions instead of Rust-side command exceptions. Example:
`session move --project-id <id>` moves into a project, while
`session clear-project` moves out of any project.

## Help

Help is product surface. Author it in the command module, not in generated
prose:

- `registry.ts` group `cli.about` for noun lines
- command `summary`, `description`, `helpFooter`
- `.describe()` on every field
- top-level help and exit-code text in `tree.rs`

Tests fail on empty/TODO prose and stale rendered-help pins. Error remediation
belongs in error messages, not generic help text.

## Safety model

The broker accepts loopback requests with one verified credential. Rust
binds the principal, command and arguments to a pending request ID. The
renderer checks that receipt before dispatch and again after asynchronous
work. Replies, timeouts, cancellation and failed delivery retire it.
The registry rejects undeclared fields and unclassified mutations. Only the
app's in-process adapter accepts local deep links and memory review requests.

On Windows the operator directory and files have protected DACLs granting
only the owner SID and SYSTEM access. The separate agent directory and
descriptors also grant read access. Publishing stops on an ownership or ACL
error. An unsandboxed process running as the operator still has that user's
filesystem rights. These controls cannot isolate code under the same OS identity.

Required command properties:

- no destructive work: the broker cannot tell the operator from any other
  same-user process, so no flag may let a call discard local files or
  changes (`session archive` refuses with `cleanup_requires_discard` and the
  user confirms the loss in the app; its `--discard-changes` flag is kept on
  the wire for compatibility and has no effect)
- no killing the operator's processes: archiving a chat in the app also stops
  that chat's terminals, because a shell under a chat that has left the sidebar
  has no UI left to stop it. Ending a dev server, a build or a migration is
  unrecoverable — unarchive restores no shell — so the stop is gated to an
  operator-initiated archive (`AppShell.archiveChat`'s `stopTerminals` option,
  set only by the Archive action), and `session archive` refuses with
  `session_has_terminals` while the chat still has live shells. Both halves are
  needed: the gate keeps the stop out of reach, the refusal keeps flockctl from
  leaving orphaned shells behind an archived chat
- no invisible non-read mutations
- mutations are visible immediately or discoverable in normal app UI
- one-way verbs are limited to visible product actions the caller explicitly
  asked for, such as creating a session or sending a prompt
- broker protects app availability with in-flight caps and timeouts
- agents can rename and configure their own chat and descendants. Archive and
  stop require a descendant. Spawn also checks the live role, hold and persona.
  Opening or moving a chat and changing project, workspace, skill or role
  definitions require the operator.
- agents can send attributed text to other chats. Caller-supplied labels
  cannot confer operator status or run slash commands, including on replay.
- only the operator can enable computer use or create, resume or run shell jobs.
  The native scheduler binds approval to the job ID, owner, command, working
  directory and timeout in memory. After restart unapproved jobs stay paused
  for review and explicit operator resume. Prompt automation, goals and loops
  stay within the creator's subtree. The built-in 30-minute child archiver
  uses internal `mode=cleanup` and never evaluates shell text.

## Session identity

The shared harness exports only routing information. The trusted preamble
asks the agent host for the current attachment's grant. Its wire form is
`v9.<32 lowercase hex grant ID>.<64 lowercase hex tag>`. Rust uses a separate
random process key and HMAC-SHA-256 over `flockctl/session/v9`, a zero byte,
the big-endian u64 generation, the big-endian u32 session ID byte length,
the UTF-8 ID and the 16 raw grant ID bytes. Retirement, replacement or
broker shutdown invalidates the grant and pending authority.

Every agent call uses the global `--session-token` or `FLOCK_SESSION_TOKEN`
in the calling script. The explicit option wins. Scripts act as their issuing
session. In `info context`, `active_*` describes the viewed chat and
`session` defaults to the verified agent. Session IDs alone convey no authority.

## Waves

The `wave` noun is the conductor's view of its own brigade: `list` and
`get` read the wave engine's state (`src/features/conductor/waveStore.ts`)
with the session running each step; `cancel` is the operator's stop control
(a live wave is parked and its executors told to stop, a queued wave is
dropped); `steer` sends one message to every running executor through the
same `session send` path; `amend` and `skip` change a step that has not
been dispatched yet; `roadmap` reads the goal a conductor published with a
`distill-roadmap` block. Every mutation posts a notice in the conductor chat.
From an agent's shell `cancel`, `steer`, `amend`, `skip` and `restart` are
reserved for the wave's verified conductor. Reads also require authentication.
`session list` and `session get` carry `parent_session_id`, `wave_id` and
`wave_step` from the conductor graph, so a conductor can tell its own workers
apart from the operator's chats.

## Jobs

The `job` noun is how the app learns about the producers `flock-monitor`
runs. The monitor reports a job itself with `flockctl job report` when the
producer starts, every minute while it runs and once when it ends; each
report carries the whole state (owner session, state key, label, monitor and
producer pids, start and last-output times as epoch seconds), so a missed
report is repaired by the next. Reports go from the monitor's own thread and
never hold up delivery; a refusal that is not transient turns reporting off
for that monitor, and the end report is retried while the monitor lives.
The job id is the monitor's launch token.

The monitor keeps the unacknowledged stream in `pending.txt` with a durable
delivery cursor. It reads up to two chunks into memory and backs off after
failures even if new output arrives. After producer exit it schedules retries
of buffered delivery and the end report for at most ten minutes. Without a
control path there is no broker to retry. A later run with the same session
and state key resumes delivery from the saved cursor. An explicit stop
discards undelivered output.

A job outlives the app. An agent's shell runs in the job object Flock keeps
each agent bridge in, which kills its members when Flock exits, so the
monitor starts its detached self with `CREATE_BREAKAWAY_FROM_JOB`. When a
job around the launcher refuses that, the monitor starts inside it anyway and
says so on stderr and in `watcher.log`. Such a monitor still ends with the
app. Its producer sits in the monitor's own kill-on-close job, so stopping
or killing the monitor still ends the producer's whole tree.

A job also outlives an update. Windows refuses to overwrite a running
executable but lets it be renamed, so the NSIS installer's pre-install hook
(`src-tauri/windows/installer-hooks.nsh`) first closes the app, then moves
`flock-monitor.exe`, `flockctl.exe` and `flock-history.exe` into the install
folder's `superseded\` subfolder, under the tool's name and the time of the
install, before it copies the new files. A running monitor keeps its old binary there and
needs a fresh grant after broker restart. Every monitor started after the update
runs the new binary, and a monitor's next `flockctl` call runs the new
`flockctl`. A moved file nothing runs is deleted at once. A later install or
the uninstaller deletes the rest once their monitors have ended. No monitor
is stopped.

The same file's post-install hook rewrites the product's desktop shortcut,
where one exists, for the build just installed. An update otherwise leaves
that shortcut alone, and one pointing at an earlier copy of the app in
another folder went on opening that copy, with none of the update's changes.

The app keeps the record in `conductor/monitor-jobs.json` under the Flock
root (`src/features/conductor/monitorJobStore.ts`). After a restart, a
running job is still listed, the liveness check keeps it while its monitor
lives. An agent monitor reports only for its authenticated owner. On expiry,
undelivered output stays in `pending.txt`. Restart with the same session and
state key and a fresh grant to retry it. Agent retries never enumerate operator
descriptors. Every 30 seconds it checks each running job's monitor pid against
its start time (`processes_alive`, so a reused pid does not count) and marks
a job whose monitor is gone `lost`; a later report revives it. A session with
a running job counts as working on its sidebar row, above the composer and
in its conductor's footer (`withLiveJobStatus`), and the composer line lists
each job with its label, age and last output and a way into the owning chat.
A job silent for its threshold while its producer runs gets its owner one
message through `deliverEnvelope`, recorded before it is sent so it is said
once per silence (`monitorJobWatch.ts`). `job list` reads the record; there
is no verb that stops or forgets a job from the app (`flock-monitor stop`
stops it).

## Sessions started by a session

A session one chat starts to take on part of its work is that chat's child,
by the same rule whichever path started it: the conductor's own spawns and
wave steps (`spawnConductorChildSession`), and `flockctl session create
--parent-session-id <own id>` from any chat, conductor or ordinary. Both
record the link through `childSessionLink`
(`src/features/conductor/childSessionLink.ts`) as a node in the conductor
graph whose `parentSessionId` is the starting chat; an ordinary chat has no
node of its own and is its own root. From that one record:

- the sidebar draws the child under the chat that started it and keeps it out
  of the top-level list (`indexAgentChildren`, `SessionListCapability`);
- the starting chat shows the child on the message that started it, with a
  way into its chat (`footerAgentNodes`, `brigadeAnchors.ts`);
- when the child's run ends, its result is delivered back to the starting
  chat as one digest message (`publishGroups.ts`, `digestPublisher.ts`).

An agent's parent defaults to the authenticated caller. An explicit parent
must be the caller or one of its descendants. Workers cannot spawn.

## Names and compatibility

The CLIs were `distillctl` and `distill-monitor` while the product was called
Distill. Only the new names are built and shipped; the old ones stay available
to agents for one release, as input only:

- Binaries: `flockctl` and `flock-monitor` (`crates/flockctl`,
  `crates/flock-monitor`), staged as the app's sidecars.
- `PATH` shims: the agent host keeps a copy of each binary in the Flock
  folder, `cache/bin/flockctl.exe` and `cache/bin/flock-monitor.exe`
  (symlinks on Unix), and beside them the compatibility shims
  `distillctl.exe` and `distill-monitor.exe`, copies of the same binaries. A
  copy takes its arguments as they are given: the `.cmd` wrappers earlier
  builds wrote ran the binary through cmd.exe, which cut a prompt of several
  lines at its first, and are removed. The root adoption pass never retires
  the shims.
- Discovery uses `flockctl/control-<pid>.json` for the operator and
  `flockctl-agent/agent-<pid>.json` for agents. The shared harness sets
  `FLOCKCTL_LOCK` and `DISTILLCTL_LOCK` to the agent file and
  `FLOCK_AGENT_SHELL=1` as a routing hint. Without a hint a session token
  must prove exactly one matching agent descriptor.
- Binary overrides: `FLOCKCTL_BIN` and `FLOCK_MONITOR_BIN` name the binaries
  the app puts on `PATH`; `DISTILLCTL_BIN` and `DISTILL_MONITOR_BIN` are read
  when the new spelling is unset, and the app exports `DISTILLCTL_BIN` beside
  `FLOCKCTL_BIN` for one release. `flock-monitor` finds `flockctl` through
  `FLOCKCTL_BIN`, then `DISTILLCTL_BIN`, then `flockctl` or `distillctl` on
  `PATH`.
- `flock-monitor` state is persisted under the old names on purpose: the
  state folder (`%LOCALAPPDATA%\Distill\monitor` on Windows,
  `$XDG_STATE_HOME/distill/monitor` elsewhere), the
  `DISTILL_MONITOR_STATE_DIR`, `DISTILL_MONITOR_FOREGROUND` and
  `DISTILL_MONITOR_LAUNCH_TOKEN` variables, the `DISTILL_MONITOR_PENDING_V1`
  pending-file header and the `distill-monitor-` delivery-id prefix. So
  `flock-monitor stop` finds a monitor the old build started, its undelivered
  output is still flushed, and delivery dedupe survives the upgrade. Delivered
  agent messages identify the issuing session, including monitor output.
- The persisted queued-message keys `distillctl_cross_session`,
  `distillSenderLabel` and `distillDeliveryId` keep their names; the label
  they render is "Sent by Flock from another session".

## Versioning

Both descriptors carry `port`, `pid`, `generation` and `protocolVersion: 9`.
The operator file also carries a fresh random 32-byte token in hex. The agent
file adds only `mode: "agent"`. There is no downgrade path.

`GET /v1/ping` carries `x-flock-nonce` (32 random bytes in lowercase hex)
and, for agents, `x-flock-grant` (public grant ID). The client verifies
generation, version and the lowercase SHA-256 hex proof of the exact credential,
a colon and the nonce. A diagnostic ping without a nonce conveys no proof.
`POST /v1/call` uses the same connection, with exactly one of `x-flock-token`
or `x-flock-session-token` and a body containing `command`, `args` and optional
`timeout_ms`. Redirects and automatic reconnects are disabled. A new connection
requires a new proof. The server discards legacy caller claims.

Breaking wire reshapes must bump all three constants:

- `src-tauri/plugins/flockctl/src/discovery.rs`
- `src-tauri/crates/flockctl/src/discovery.rs`
- `src/features/flockctl/commands/contract.ts`

Tests only ensure the three constants are equal. They do not detect breaking
surface changes automatically; reviewers must identify reshapes and require the
bump. Adding a command or optional field is not a wire reshape.

## Enforcement

| Property | Enforced by |
|---|---|
| Contract artifacts fresh | `pnpm generate:flockctl-contract --check`, `just check` |
| Descriptors load without a browser | contract generator imports them in Node |
| Every action strict-parses and has fixtures | `commands.test.ts` |
| Bounds live in schemas | `bounds.test.ts` plus generated contract diff |
| Help fields complete | generator + `validate.rs` |
| clap tree matches CLI surface | flockctl crate tests |
| wire mapping matches CLI surface | flockctl crate tests |
| protocol constants equal | flockctl crate + plugin crate tests |
| rendered help reviewed | inline `EXPECTED_*_HELP` pins |
| broker command-agnostic | `broker_source_stays_free_of_command_literals` |
| safety metadata complete | flockctl command tests |
| spawn ACL on create/fork | `spawnGate.test.ts` + `commands.test.ts` |
| an agent's spawn proves its session | `sessionToken.test.ts` + `spawnGate.test.ts` + `commands.test.ts` |
| an agent's `session stop` and wave changes prove their session | `stopSession.test.ts` + `waves.test.ts` + `spawnGate.test.ts` |
| `/goal` and `/loop` from another session are text | `goalRuntime.test.ts` + `commands.test.ts` |
| anonymous spawns logged | `spawnGate.test.ts` |
| each session learns its own id | `appPreamble.test.ts` |

Review-only rules: single renderer dispatch point, detecting breaking wire
reshapes, and product judgment for no-auth command eligibility.


### Steering delivery

`session/steer` does not acknowledge an in-memory next-turn queue. The host
uses `_session/steering` only with an advertised capability and a supported
idle-race contract. Bridges with `promptRequired` opt-in (Claude, Codex 2.5+,
and Kimi via `kimi-acp-steering.mjs`) let the renderer retain input in its
durable queue if the active turn finishes before injection. Bridges without an
advertised steering capability fall back to the durable queue.

Native input is saved before dispatch. Provider echoes update its delivery
receipt instead of appending duplicate text. Transport uncertainty keeps the
saved input marked unconfirmed; it does not authorize automatic re-dispatch.
When the renderer loses the host response, it also saves a held review item
in the durable queue. Reopening the chat does not dispatch that item. The
user must review and edit it before a new send is admitted.
The message and its receipt replay together, including monitor provenance and
idempotency keys. An already queued input retains its place when injection is
unavailable. Queue admission and provider acceptance are distinct command
results.
