# Cron, goals, and loops

Flock has three built-in automation tools, usable both from the composer (`/` commands) and by agents through `flockctl` (`cron`, `loop`, `goal`):

- **`/cron` / `flockctl cron`**: Durable scheduled jobs (5-field cron expressions like `*/30 * * * *`, intervals like `30m`, or one-shot `in 2h` / ISO time). Supports `--command` (zero LLM tokens, runs scripts/commands natively with per-run logs and live `flockctl` shims) and `--prompt` (fresh isolated session or target chat). No 7-day auto-expiry. Displayed in the Jobs timeline above the composer with Pause/Resume and Stop controls, run history, and next-run marker.
- **`/loop` / `flockctl loop`**: Short-lived in-chat repeating prompt (minimum 1m, up to 5 per chat, 7-day expiry).
- **`/goal` / `flockctl goal`**: Autonomous multi-turn objective in a chat with turn and token caps.

Keep Flock running for automatic ticks. State survives restarts under the Flock root (`state/cron-jobs.json`, `state/chat-goals.json`, `state/chat-loops.json`), and overdue schedules coalesce into one catch-up run.

## Built-in cron

| Command | Result |
| --- | --- |
| `/cron 30m --cmd pwsh -File archive.ps1` | Runs the shell command every 30 minutes with zero LLM tokens. |
| `/cron */30 * * * * Check open PRs` | Runs an isolated LLM turn every 30 minutes and reports back. |
| `/cron` or `/cron list` | Lists active and paused cron jobs for this chat. |
| `/cron pause <id>` / `/cron resume <id>` | Pauses or resumes a cron job while keeping it visible in Jobs. |
| `/cron stop <id>` | Cancels any live run and stops the schedule. |
| `/cron run <id>` | Triggers one manual run immediately. |

Agents use `flockctl cron create|list|get|pause|resume|stop|run|runs`. Changes require `--session-token`. Agents can manage `cron`, `loop`, `goal`, and `session configure` only for their own session and descendants in their subtree. To affect a parent, sibling, or unrelated chat, they must send a request via `flockctl session send`.

## Work toward an objective

`/goal Review the draft and fix broken links --max-turns 8 --budget 40000` sets the objective and replaces any previous goal. Both options are optional. The turn allowance defaults to 30 and accepts 1 through 200. The token budget is a positive whole number and uses the usage reported by the provider.

Flock sends the objective when the chat is ready. After a reply, Flock checks whether the chat reports completion or needs help. If work remains and the allowance permits it, Flock queues another turn. Your queued messages go first. Reaching the allowance or encountering a provider failure pauses the goal. Stopping an automatic turn pauses its goal. This applies to Stop in the composer, brigade, and child panel, to `flockctl session stop`, and when the budget guard stops a session. A rate limit or a provider outage before the reply begins waits for the provider.

Use `/goal` or `/goal status` to inspect progress. The indicator above the composer shows progress and the reason for a pause. Use its controls or send `/goal pause`, `/goal resume`, or `/goal clear`. Resume renews the turn and token allowances. Total recorded tokens and active elapsed time carry over. Each command adds one confirmation to the chat. Automatic changes, such as a goal reaching its allowance or a loop expiring, also appear once.

## Repeat a task

| Command | Result |
| --- | --- |
| `/loop 5m Check the build` | Runs once when the chat is ready, then every five minutes. |
| `/loop Check the build every 2 hours` | Uses the same fixed schedule with the interval at the end. |
| `/loop Check the build` | Lets the chat choose the next delay after each run. |
| `/loop` or `/loop list` | Shows loop numbers, next runs and expiry. |
| `/loop pause 2` or `/loop resume 2` | Controls loop 2. Omit the number to apply to every loop in this chat. |
| `/loop stop 2` or `/loop stop all` | Ends the named loop or every loop in this chat. |

Use `s`, `m`, `h`, or `d` for seconds, minutes, hours, or days. The minimum interval is one minute. A self-paced loop can request one minute to 24 hours and defaults to ten minutes. After each reply Flock checks for completion, then schedules the next run if needed. Three consecutive failures pause the loop. The same Stop controls pause only the loop whose turn is running. A stopped turn does not count toward the failure limit.

A chat can have five loops, including paused ones. Each expires seven days after creation. If the chat is busy or Flock is closed, missed intervals coalesce into one run when the chat becomes ready, provided the loop is still active and unexpired. A fixed loop keeps its original cadence. A due loop runs before the next automatic goal turn.

## Conductors and wave workers

When a chat delegates work, Flock automatically starts one cleanup job for that parent chat. By default it checks every 30 minutes without using model tokens. It archives a wave's worker once the worker has sent its report, even while the wave runs. A worker that sent no report, is blocked or asks for you stays until the wave is accepted, revised, stopped or left for you to decide. A child chat started outside a wave is archived after its parent has received its report. Chats that still work or hold a draft, a queued message or a running terminal stay open, and so does the chat you are looking at. A child outside a wave also stays open while it is blocked or waits for an answer. Archived chats keep their history.

After an upgrade or restart, Flock checks local history for earlier delegations, even if their parent never had a job or its cleanup queue finished. If you restore a chat from the archive, or write in it after its work has ended, delegated cleanup leaves it alone.

Use Jobs to pause, resume or stop cleanup. To check the schedule and recent stops, run `flockctl cron list --session-id <your-session-id> --include-stopped`. No extra script or prompt is needed.

A conductor waits during a live wave or a hold. A hold on the root conductor also withholds automatic turns in its child chats. An active roadmap prevents starting a goal and defers an existing goal. Wave workers and subagents can create cron jobs, loops, and goals on their own sessions (honoring any conductor hold). Standing cron jobs do not block wave completion. When a worker chat is archived, its command and prompt schedules transfer to the live parent or root conductor. An independent child chat reports a pause or ending to its parent. Archiving or deleting a chat removes its goals and loops (and deleting a chat stops its cron jobs).
