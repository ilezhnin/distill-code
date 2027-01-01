# Model, effort and fast mode

A chat runs on four selections:

1. **Provider** — the harness (`claude-acp`, `codex-acp`, `grok-acp`, …).
2. **Model** — the bridge's own base id (`opus[1m]`, `gpt-6.2-sol`,
   `grok-4.6`). A model id names a model and nothing else.
3. **Reasoning effort** — the harness's own value id for that model
   (`xhigh`, `default`, `ultra`). There is no app-wide effort ladder.
4. **Fast mode** — on or off, for a model that has it.

Fast has an immediate toggle after the reasoning control in both composers,
available from the inventory before a session opens and from the acknowledged
option afterward. Codex and Grok keep the newest generation of each tier
present in their inventory on the main page (GPT-6.1 Sol beside GPT-6 Astra,
Grok 4.7 beside Grok 4.7 Fast) and file a model under More models once a
newer major generation is listed or a newer generation of its own tier; a
model that names no tier is filed there once any newer generation is. Unknown
model IDs stay on the main page. This grouping never removes a model or
changes the current selection.

The picker shows one row per model. Claude Code lists Opus 5.6 as
`claude-opus-5-6`, `opus`, `opus[1m]` and `default`; the inventory keeps every
id, and a chat, a role or `session create` may name any of them. The rows whose
`aliasOf` target is listed, and a `default` that carries a listed model's name,
are folded into that model's row (`modelAliases.ts`): a chat on `opus` shows
the Opus 5.6 row selected, and choosing the row pins the release id. An alias
whose model is not listed keeps its own row.

Each is chosen on its own, stored on its own, and applied in a fixed order.
Flock used to fold the effort into the model id (`gpt-5.6-sol[low]`); that
shape survives only as legacy input that is read, never written (see
[Legacy folded ids](#legacy-folded-ids)).

## Where each selection lives

### Agent host (Rust, `src-tauri/src/services/agent_host/`)

- **Sessions table.** `sessions.harness` and `sessions.model_id` hold provider
  and model; `reasoning_effort` (TEXT) and `fast_mode` (INTEGER 0/1) were added
  by `migrations_agent_host/20260914000000_session_selection.sql`, together
  with `legacy_model_id`, the pre-split original of a folded id. NULL means
  nobody chose. The host persists what the **bridge acknowledged**, not what
  was asked, and also updates the columns when a bridge changes an option on
  its own (`config_option_update`).
- **Inventory.** `providers/supported_models/list` rows carry `group`
  (`main`/`more`), `order`, `aliasOf`, `efforts`, `defaultEffort`,
  `supportsFast`, `opensOnModel` and `capabilitySource`
  (`probed`/`declared`/`unknown`), with a `schemaVersion` and a `revision` on
  the answer. Bridge rows are probed (kv scope `harness_models_v2`) and the
  record remembers which harness executable listed them (`probedOn`: path,
  size, mtime); a list is probed again when the executable that answers for
  the harness — the running bridge's, or the one on disk — is another file,
  so a CLI updated in place serves its new models without a reinstall.
  Claude's extra models are declared in `harness.rs` because each needs its
  own bridge session to read.
- **Models granted to an account alone.** A provider can serve a model to
  the accounts it has approved: Claude serves Mythos that way, and Claude
  Code lists it only for such an account, or not at all in an older build.
  Such a model is declared `granted_only`, and a model probe of a Claude
  subscription account also reads the provider's own model list
  (`/v1/models`, with the account's sign-in) and adds a `granted` row for
  each of them the bridge left out. The lane stands where Claude's own app
  lists the model, at the end of More models, and only where the account's
  list names it; a read that fails keeps the rows of the last one.
- **One catalogue across a provider's accounts.** The list a chat picks its
  model from (`providers/supported_models/list`) is its account's own
  models and, among them, the models the provider's other enabled accounts
  of the same billing serve that this one does not, each row naming that
  account in `accountId`. Choosing such a model moves the chat to that
  account, as an account change does (the transcript goes with the next
  prompt), and puts it on the model; the picker says which account it runs
  on and holds the row back while a turn runs. A new chat that names no
  account opens on the account that serves its model. Another account's
  list is read from its last probe and probed again behind the request
  when it is missing or over an hour old. Benchmark candidates read one
  account's own list.
- **Session answers.** `session/new`, `session/load`, `session/fork` and
  session info carry `_meta.modelId`, `_meta.reasoningEffort` and
  `_meta.fastMode`.

### Renderer (`src/`)

- **Target: `ChatSession.executionTarget`** — provider and model identity only
  (`sessionExecutionTarget.ts`).
- **Intent: `ChatSession.desiredRunSettings`** — `{ effort?, fast? }`
  (`sessionRunSettings.ts`). What the operator (or an agent, a ranking, a wave
  step, flockctl) asked for. It survives model switches.
- **Observed menus: `ChatSession.reasoningEffort` / `ChatSession.fastMode`** —
  the live options for the **current** model, as the bridge last reported
  them. Cleared on a model change; intent is not.
- **`ChatSession.runSettingsNotice`** — shown when the current model cannot
  honour the intent.
- **Preferences** — `flock:preferredModelsByAgent` (localStorage) keeps
  `reasoningEffort`, `fastMode` and a per-model `byModel` map beside the
  model, because effort menus differ per model on every harness.
- **Queued messages** — `payload.runSettings` records the values in force when
  the message was queued. Dispatch still reads the chat's intent at send time;
  the record is not an instruction.

### Agents, rankings, waves, flockctl

- **Personas** — frontmatter `effort` and `fast_mode` beside `model`.
- **Model rankings** — each entry stores a base `modelId` plus `effort` and
  `fastMode` (ranking version unchanged). A ranking's effort the chosen model
  does not offer still runs the model, with a notice (`effortApplied: false`).
- **Wave steps** — `effort` and `fast` fields next to `model` and `class`. A
  step naming an effort or fast mode its model does not offer refuses the
  whole plan. Run journals, telemetry and the conductor graph record `effort`
  and `fast` beside the model; old records stay as written.
- **flockctl** (protocolVersion 6) — `session create --effort/--fast-mode`,
  `agent create --effort/--fast-mode`; `info models` lists `efforts`,
  `default_effort`, `supports_fast` and `group`; `session get`, `session list`
  and `session fork` report `effort` and `fast_mode`. Refusals are
  `effort_not_available` (naming what is offered) and `fast_not_supported`.

## Apply order: mode → model → effort → fast

Every path that puts a session on a selection applies it in this order:
`session/new` (including a fork), attach, reopen on another model, and the
renderer's model apply (`acpSessionRegistry` runs model, effort and fast in one
serialized mutation). Order matters because an effort or fast option belongs
to a model: the options a bridge answers the model write with are the only
truthful menu for the next step.

Each step is skipped when the previous answer does not advertise that option
or list that value, and nothing in the sequence fails an attach: a refused
value becomes a substitution (below) and the stored intent stays, so the next
model that offers it gets it back.

Flock re-applies effort and fast after **every** model change instead of
trusting the bridge to keep them, because the three bridges disagree: Claude
loses the effort after a session passes through Haiku (it reports `default`),
codex clamps to the new model's default effort, and grok keeps an effort per
model. Acknowledgement comes from the write's response — the Claude and codex
bridges send no `config_option_update` for a client's own write, grok does —
so the reconciler (`runSettingsReconciler.ts`) is idempotent against the
duplicate.

## Why effort and fast are a sibling record, not target fields

`SessionRunSettings` sits next to `SessionExecutionTarget`, never inside it:

- `withExecutionTarget` in the session store returns the same session object
  when identity, model name and source are unchanged, so an effort-only change
  written onto the target would be silently discarded.
- `normalizeSessionExecutionTarget` rebuilds the target field by field and
  `materializeSessionExecutionModel` spreads it through, so any added field is
  one call site away from being dropped.
- The target means identity. An effort click is not a target change, so it
  cannot supersede a queued send or reset session state.

## Why the host does not rename bridge option ids

The host classifies an option by role (model, effort, fast) to route and
persist writes, and forwards the bridge's own id and value shape verbatim.
The renderer already finds effort by the `thought_level` category (Claude's
`effort`, codex's and grok's `reasoning_effort`) and fast by id `fast` /
`fast-mode` or an on/off `model_config` option. Canonical ids would need a
per-harness mapping table, and a gap in it makes a control disappear rather
than degrade. It would also switch Ultracode on for codex, which stays
Claude-only because it is gated on the `effort` config id.

## `_meta.substitutions`

Every presented snapshot the host returns — from `session/new`,
`session/load`, `session/set_config_option` and a reopen — carries a record of
what a bridge would not take:

```json
"_meta": { "substitutions": [
  { "role": "effort", "requested": "xhigh", "applied": "high", "reason": "not offered by claude-opus-4-6" }
] }
```

An entry is written when a read-back value differs from the request or an
option the host meant to apply was absent. It is the only machine-readable
record of a downgrade, and it feeds `runSettingsNotice`.

A `model` entry on the `session/new` answer means the bridge would not run the
model the chat was asked to open on — typically a remembered preference the
harness has since retired, or one its API would not confirm. The session
exists all the same, on the harness's own model, and `acpCreateSession`
reports it as `rejectedModel` instead of asking the bridge a second time or
archiving the session. The caller (`rejectedCreationModel.ts`) then puts the
chat's target on the model the host named, drops the stored preference that
failed, and says so in a toast — the same words a switch that left its model
behind uses. A draft whose creation fails for any other reason stays a draft
with no host session, so the picker never writes to it over the wire: choosing
another agent or model records the choice on the draft and hands it back to
the app shell to be created again (`draftSessionRetry.ts`).

## Per-model asymmetries

The live inventory is authoritative; this is what the harnesses offered when
the split was built.

- **Haiku** has neither an effort control nor fast mode; the effort pill is
  hidden.
- **Opus 4.6** has no `xhigh`. **Sonnet 4.6** has no effort control since
  Claude Code 2.1.355 dropped it from the menu: a session opened on it offers
  none.
- **Fast mode on Claude** exists on `opus[1m]`, Fable 5.2, Opus 5 and
  Opus 4.8 — not on Fable 5 / 5.1, Sonnet, Haiku, Opus 4.7, Opus 4.6 or
  Sonnet 4.6 (probed 2026-11-10 on Claude ACP 0.104.1). `default` has it when
  the model it names does.
- **Fast mode on codex** exists on every model except GPT-5.3-Codex-Spark.
  codex offers `ultra` on some models (not all), and Luna tops out at `max`.
- **grok** has a real `reasoning_effort` option and no fast toggle;
  Grok 4.7 Fast is a separate model (`grok-4.7-build-fast`). flockctl answers
  `fast_not_supported` for a toggle. grok accepts an effort a model
  does not advertise, so Flock validates against the advertised menu.
- **Claude's unlisted extra models** (Opus 4.8, 4.7, 4.6, Sonnet 4.6, or a
  Fable version absent from the bridge's menu) open a
  bridge session on the model and are then asserted with
  `set_config_option model=<id>`; without the assert the session describes
  the alias's options. Switching to one mid-turn is refused, so those rows are
  disabled while a turn runs.
  A model advertised by the bridge is selectable directly, including Fable
  5.1 in Claude ACP 0.81.0; the declared fallback must not disable that row.
- `[1m]` is a context lane, not an effort: `opus[1m]`, `claude-fable-5[1m]`,
  `claude-fable-5-1[1m]`, `claude-fable-5-2[1m]` and the Mythos lanes
  (`claude-mythos-5-2[1m]`, `claude-mythos-5-1[1m]`) are whole ids and are
  never split.

## Harness pins: snapshot of 2026-09-22

The current managed pins live in `acp-tools.lock.json` and the managed Node
runtime in `node-runtime.lock.json`; this section records the state that the
September 2026 rework was verified against. At that point the managed pins and
their complete install graphs moved together:
Claude ACP **0.81.0** (Claude Agent SDK **0.3.280**) and Codex ACP **1.13.0**
(Codex CLI **0.155.1**), with ACP SDK **1.5.0** in the renderer. Grok CLI
**1.0.40** is managed by its own installer.

An authenticated ACP probe, without sending prompts, verified this account's
current menu and accepted every advertised effort/Fast selection:

| Model | Efforts | Fast |
| --- | --- | --- |
| GPT-6 Astra / Sol | low, medium, high, xhigh, max, ultra | toggle |
| GPT-6 Luna | low, medium, high, xhigh, max | toggle |
| Claude Opus 5.5 (`opus[1m]`) | default, low, medium, high, xhigh, max | toggle |
| Claude Fable 5.1 / Sonnet 5 | default, low, medium, high, xhigh, max | none |
| Grok 4.7 / 4.7 Fast / 4.6 | low, medium, high, xhigh | separate 4.7 Fast model |
| Grok 4.5 | low, medium, high | none |

This is a verification snapshot, not an allowlist. Moving aliases keep the
bridge's name. The host inventory expires after five minutes even when the
executable has not changed, because account/server rollouts can change the
menu independently. Explicit inventory refresh bypasses the cache. A missing
harness retains its last known inventory. Codex's recommended effort metadata
is retained only when that value is actually offered.

Flock advertises and handles ACP notices, compaction updates/summary chunks,
and terminal output deltas. Notices are live toasts and never enter history.
Compaction entities patch in place and replay from SQLite; their completion
does not complete a prompt or drain its queue. Terminal bytes remain visible
while a command runs and survive replay. Current protocol tool names take
precedence over legacy metadata names. Usage and session history continue
through the existing ACP paths, including the updated bridge's pagination.

Native CLI voice/TUI/daemon controls are not ACP session options. These bridge
releases expose no new memory transfer contract: Flock's operator-controlled
memory scopes and `distill-memory` write protocol remain authoritative.

Upstream changes: [Claude ACP 0.81.0](https://github.com/agentclientprotocol/claude-agent-acp/releases/tag/v0.81.0),
[Codex ACP 1.13.0](https://github.com/agentclientprotocol/codex-acp/releases/tag/v1.13.0),
[Grok CLI reference](https://docs.x.ai/build/cli/reference).

## Harness pins: 2026-11-10

The managed pins moved to Claude ACP **0.104.1** (Claude Agent SDK
**0.3.322**, Claude Code 2.1.322) and Codex ACP **2.6.0** (Codex CLI
**0.166.0**). Flock still negotiates ACP v1 with both.

- **Codex models are served by client version.** The Codex backend lists
  GPT-6.1 Sol and GPT-6.1 Terra for a CLI from 0.160 on and withholds them
  from 0.155.1, whatever the account. A model missing from the Codex menu is
  first a question about the pinned CLI.
- **Claude Code's `fable` names Fable 5.2** since 2.1.322, with a fast toggle,
  and Fable 5.1 is listed as `claude-fable-5-1`. Both are declared in
  `harness.rs` as other names for their `[1m]` lanes; `claude-fable-5-2`, the
  id 2.1.312 listed, still names the 5.2 lane.
- **Codex ACP 2 reports tool calls to an AIR client by its own contract**, and
  Flock is one because it declares the AIR extensions it needs
  (`sessionFailure`, `asyncTasks`). A shell command still streams through
  `terminal_output_delta` and ends with `terminal_exit`, now often in one
  update. A command Codex classifies as a file read sends no output, and a
  search or a listing sends its output once in `rawOutput`.
- **Two bridge features that spend tokens on their own are off.** Codex ACP
  asks the model to predict the next prompt after every turn of an AIR client
  (`CODEX_ACP_PROMPT_SUGGESTIONS=false` in the harness environment), and
  Claude ACP compacts a session that sat idle for 54 minutes on a context of
  200,000 tokens or more (`CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS` set out of
  reach, because the bridge reads its own switch only from Claude Code's
  settings files).

The benchmark lane pins the same builds: the sandbox runtime pins, the Claude
and Codex policy adapters and the Codex policy entry moved with them, and both
loopback policy probes pass. Codex 0.166.0 sends its base instructions as a
leading developer message in both wire shapes and, with incremental tool
windows on, repeats them in a turn that has no tools, so the Codex policy
turns `incremental_tools` off.

Upstream changes: [Claude ACP 0.104.1](https://github.com/agentclientprotocol/claude-agent-acp/releases/tag/v0.104.1),
[Codex ACP 2.6.0](https://github.com/agentclientprotocol/codex-acp/releases/tag/v2.6.0).

## Harness pins: 2026-12-11

The managed pins moved to Claude ACP **0.117.1** (Claude Agent SDK
**0.3.341**) and Codex ACP **2.14.0** with `@openai/codex` overridden to
**0.177.1** in `acp-tools.lock.json` (`2.14.0` shipped against `^0.176.0`;
OpenAI's **GPT-6.3 Astra** requires Codex CLI `>= 0.177.0`). External pins in
the benchmark sandbox moved to OpenCode **1.19.6** (final v1 release; v2
`@opencode/cli` dropped `experimental.chat.system.transform` and
`OPENCODE_DISABLE_DEFAULT_PLUGINS`) and Antigravity CLI **1.5.29**. Grok stays
pinned at **1.0.40** because `1.0.106` treats `GROK_MODELS_BASE_URL` and
`GROK_MODELS_LIST_URL` as API-key-only custom endpoints and refuses OIDC
session tokens when `GROK_CLI_CHAT_PROXY_BASE_URL` is closed.

- **Fast mode moved to ACP `category: "speed"` and gained neighbours.**
  `claude-agent-acp` 0.117.1 emits `fast` under `category: "speed"` and also
  exposes `ultracode` under `category: "model_config"` (`on`/`off`).
  `codex-acp` 2.14.0 emits both `fast-mode` and `ultrafast-mode` under
  `category: "speed"`. Both `router/inventory.rs` (`is_fast_option`) and
  `acpSessionConfigSnapshots.ts` (`readFastModeOption`) match `fast` and
  `fast-mode` directly, keep the legacy `model_config` on/off fallback while
  excluding `ultracode`, and never match `ultrafast-mode`.
- **Codex ACP 2.14.0 adds `persistent` effort on GPT-6.3 Astra** (ranked
  above `ultra` in `effortOrder.ts`, surfaced as the final top-tier stop on the
  reasoning effort dropdown matching Anthropic's `ultracode`, and accented in
  `effectiveReasoningEffort.ts`) and bundles `@agentclientprotocol/sdk`
  2.14.0, so `bridge.rs` applies the 32 MiB `ndJsonStream` message limit to
  both `claude-acp` and `codex-acp`. Because `persistent` injects
  `<persistent_mode>` instructions, adds a `clock` tool namespace and sends
  `reasoning.effort: "disabled"` on the wire, `benchmark-native-policies.json`
  excludes it alongside `ultra` for benchmark runs.
- **Claude autonomous prompt suggestions are off.** `claude-agent-acp`
  0.109.0+ enables next-prompt prediction for AIR clients; Flock sets
  `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false` and
  `_meta.claudeCode.options.promptSuggestions: false` across interactive and
  benchmark sessions.
- **Benchmark lane:** `benchmark-claude-policy.mjs`,
  `benchmark-codex-policy.mjs`, `benchmark-repository-codex.mjs`,
  `benchmark-native-policies.json`, `runtime-sources.json`, and
  `runtime-pins.json` moved to these builds, and loopback policy probes pass
  for Claude 0.117.1, Codex 2.14.0 + 0.177.1, and OpenCode 1.19.6.

Upstream changes: [Claude ACP 0.117.1](https://github.com/agentclientprotocol/claude-agent-acp/releases/tag/v0.117.1),
[Codex ACP 2.14.0](https://github.com/agentclientprotocol/codex-acp/releases/tag/v2.14.0).

## Claude Code update, 2026-12-22

Chats and benchmark workers use Claude ACP **0.119.2**, Claude Agent SDK
**0.3.355** and Claude Code **2.1.355**.

- A versioned entry in the account's menu makes Opus 5.6, Sonnet 5.6 or
  Haiku 5.5 available by release ID. Family aliases remain valid for saved
  chats and roles. Wave selection prefers the release ID when both entries
  match. A benchmark receipt bearing a family alias must also name the
  requested release before it can confirm a versioned pin.
- Opus and Sonnet 5.6 start at medium effort. Flock uses the bridge's
  recommendation when the model offers that level. The available levels
  and fast toggle follow the account's menu. Benchmarks keep fast mode off.
- A chat with custom Claude Code agents can switch its main agent while
  idle. The choice survives resume and stays separate from Flock's role.
  Claude Code's system prompt snapshot is disabled so switching or resetting
  the agent updates the next request. The loopback policy probe checks
  both transitions against the actual prompt.
- Live commands and skills come from the session. If both Flock and Claude
  offer a command such as `/goal`, use `/claude:goal` for Claude's command.
  Native text benchmarks still exclude tools, skills and project context.

See the [Claude Code changelog](https://code.claude.com/docs/en/changelog)
and [Claude ACP 0.119.2](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp/v/0.119.2).

## Claude Code update, 2027-01-01

Chats and benchmark workers use [Claude ACP 0.120.1](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp/v/0.120.1)
with Claude Agent SDK **0.3.355** and Claude Code **2.1.355**.

- Account status reads recognize `planDisplayName` from `.claude.json` and
  `"Claude Ultra"` from `initialize` so subscription plans and usage limits
  keep reporting when Anthropic updates plan labels.
- Every Claude bridge, status probe, and benchmark launch sets
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `DISABLE_TELEMETRY=1`,
  `DISABLE_ERROR_REPORTING=1`, `DISABLE_AUTOUPDATER=1`,
  `DISABLE_FEEDBACK_COMMAND=1`, `DISABLE_BUG_COMMAND=1`,
  `CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY=1`, and `DO_NOT_TRACK=1`.

## Codex update, 2026-12-22

Chats and benchmark workers use [Codex ACP 2.17.0](https://github.com/agentclientprotocol/codex-acp/releases/tag/v2.17.0)
with [Codex CLI 0.179.0](https://developers.openai.com/codex/changelog/).
The CLI's bundled list can include models absent from an account's menu.
Check `flockctl info models --harness-id codex-acp` before pinning a release.
A wave can request `Sol` for the current family member. A pin for an absent
release still refuses the plan.

- Codex model probes and title generation use ephemeral sessions.
  Ordinary chats keep their history.
- The live speed selector lists the tiers the model offers under
  `fast-mode` (Standard, Fast and, where available, Ultrafast).
  A boolean request for Fast cannot select Ultrafast. A chat can resume
  its acknowledged Ultrafast choice on the same model. Changing models
  clears that choice. Drafts and the global composer only offer speeds
  a new session can inherit. Benchmark policies disable both accelerated tiers.
- Reasoning efforts come from the model menu. Ultra and Persistent can
  delegate work and remain excluded from native text measurements.
- Use the live command menu for Codex actions. If Flock owns `/goal`,
  `/codex:goal` reaches the Codex command. Native skill mentions use
  `$name` in the regular prompt and retain attachments and context.

## Legacy folded ids

Folded ids are still read, never written:

- `src/shared/lib/foldedModelId.ts` — the renderer's only reader
  (`splitLegacyFoldedModelId`, `baseModelId`, `sameModelIdentity`). It has no
  compose function on purpose.
- `split_effort_model` in `router/options.rs` — the host's inbound path inside
  `apply_model`, for a folded id from an old renderer, an old `distillctl` client or
  a stored value the lazy split skipped.
- The host's lazy per-session split (kv flag `migrations/selection_split`):
  on first load, a stored `model_id` whose suffix the harness advertises as an
  effort becomes base id plus `reasoning_effort`, with the original kept in
  `legacy_model_id`.
- `resolveRequestedModelSelection` in `src/features/flockctl/commands/runtime/providers.ts`
  — serves both `session create` and `agent create`: an exact listed id wins,
  otherwise a folded id is split and answered with a `deprecated` note.
- Preferences, persona files, ranking entries, wave plans, journals,
  telemetry, the facts ledger, the usage ledger and queued messages all read a
  folded id tolerantly and are never rewritten on read.

**Sunset condition, not a date.** All of these readers — including both
callers of `resolveRequestedModelSelection` — may be removed once **no
`sessions.legacy_model_id` rows remain and no pre-protocolVersion-6 `distillctl`
clients are in use** (every client of that age carried the old name). Removing
them earlier breaks operator history, imported personas and external agents.

Behavioral tests cover legacy folded-id reads, separate model and effort
updates, authoritative model selection, and queued-message intent. Target
provenance remains a review rule: a module's name cannot establish where its
model choice came from.

## Warning: do not reopen codex through `availableModels`

codex's `options.settings.availableModels` looks like a cheaper alternative to
Claude's reopen-on-model seam. It is not. Inside such a session an alias the
list does not contain is fuzzy-resolved to a sibling model without an error —
a silent model substitution happening below Flock, where no notice can
report it. Keep codex on its own model option.
