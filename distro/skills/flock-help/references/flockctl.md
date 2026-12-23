# flockctl

`flockctl` is the CLI agents use to drive the visible app — it only exposes
verbs that map to something the user can also see happen in the UI. It is
organized as `flockctl <noun> <verb>` (for example `flockctl session list`,
`flockctl project create --name demo`).

- Discover what exists by asking the tool, not by reciting a memorized list:
  run `flockctl --help` for the noun tree, then `flockctl <noun> --help` for
  its verbs.
- Treat `flockctl <noun> <verb> --help` as the authoritative reference for
  that command's flags, bounds, and behavior — flags and bounds can change,
  and this skill does not restate them.
- Add `--json` to any command for machine-readable output, useful when you
  need to parse the result rather than read it.
- Prefer `flockctl` over describing a click path when the user wants
  something done now, when the task is repetitive, or when precision matters
  more than a screenshot-friendly walkthrough. Prefer describing the click
  path when the user is trying to learn the UI itself.
- Every `flockctl` verb corresponds to something visible in the app — if a
  command claims to do something the user can't also see reflected in the
  UI, that's a signal to double check with `--help` rather than trust
  recall.
- `distillctl` is an alias of `flockctl`, kept so older skills and transcripts
  keep working; use `flockctl` in anything new.

## Sessions you start for your own work

A session you start to take on part of your task belongs under your chat.
Pass your own session id and token, which the Flock preamble states, as
`flockctl session create --parent-session-id <your id> --session-token
<your token>`. The token proves the call is yours: from an agent's shell
`session create` and `session fork` are refused without it, and a session
that was told it starts no other sessions has none. A script or background
process you start to do your work — a dispatcher that starts many sessions —
needs no change: set `FLOCK_SESSION_TOKEN` to your token in its environment
and every `flockctl` it runs carries it. The sessions it starts are started
as you, and may hang under you or under a session you started. Do not ask
the user to run such a script from their own terminal. The new session is
then shown under your chat in the sidebar instead of as a chat of its own,
your chat shows it working, and its result is delivered back to your chat
when its turn ends, so it does not need to be told to report back. Leave
`--parent-session-id` out only when the user asks for an independent chat;
the token is still needed.

A message you give another session, as the first prompt of `session create`,
with `session send` or with `wave steer`, reaches its agent as text. Slash
commands (`/cron`, `/goal`, `/loop`) typed by the user run in the composer,
while agents manage them explicitly via `flockctl cron`, `flockctl loop`,
`flockctl goal`, and `flockctl session configure` using `--session-token`.
An agent may change settings or automation only on its own session and
descendants in its subtree — never on a parent, sibling, or unrelated chat.
If another session needs a change outside your subtree, send it a request via
`flockctl session send` explaining why so it can decide or ask the operator. Messages that sessions and tools
queue for a busy session reach its agent together when it is free, as one
turn that numbers them and names each sender; a message the user typed in
that chat goes first.

Several sessions started on one account at once can meet the provider's
rate limit (HTTP 429). A session whose first message the provider refused
that way has not failed: the message waits first in its queue, your chat
shows the agent waiting for the provider and when it tries next, and the
app sends the message again on its own, a little later after each refusal.
The same goes for a provider whose service is down or overloaded. Do not
start that agent again yourself; a second one would do the work twice.

A spent allowance is different: it lasts until the account resets, often
hours. `flockctl info models` and `flockctl info harnesses` give each
harness an `allowance` — `available`, `spent` with its `resets_at`, or
`unknown` when Flock reads none — so choose a harness that can run before
you start a session on it. `flockctl session create` checks the chosen
harness and model again and refuses a spent one with
`provider_limit_reached`, naming the reset time; no session is created, so
pick another harness or model. A message sent to an existing session whose
provider waits is answered `queued` with a `provider_wait` (`reason`
`allowance_spent`, `rate_limited` or `service_down`, and `until`): it does not
run before then. `flockctl session get` reports the same `provider_wait` and
its `queued_messages`, so an idle session with messages waiting is not read
as finished.

To stop one of those sessions, run `flockctl session stop --session-id <id>
--session-token <your token>` with `--from` and `--reason` saying who and
why; its chip shows both. From an agent's shell the stop is refused without
the token, and for any session not started by your chat or by a session it
started. Do not
try to stop it by sending it a message: a message to a running session waits
in its queue until the turn ends, and a turn stuck on a provider out of quota
never ends. The stop drops its queue and cancels its turn, and when the agent
does not answer the cancel the app ends the turn itself shortly after. Its
files and chat are kept. Only sessions started under another chat can be
stopped this way.

## Model, effort and speed are separate choices

A model id names a model and nothing else. Reasoning effort and fast mode
are separate choices, and each model offers its own set of them.

- `flockctl info models` lists every model's `efforts` and `supports_fast`.
  Choose an effort from that model's list; do not glue it onto the id.
  Ids like `gpt-5.6-sol[xhigh]` are an old spelling that is still accepted
  but answered with a `deprecated` note.
- `flockctl session create` takes the effort and fast mode as their own flags
  next to `--model-id`, and refuses a value the chosen model does not offer
  with `effort_not_available` (the message names what it does offer) or
  `fast_not_supported`.
- `flockctl agent create` takes `--effort` and `--fast-mode` next to `--model`,
  checks them the same way, and saves them on the agent, so its chats start on
  that model, effort and fast mode.
- `flockctl session get` and `flockctl session list` report the `effort` and
  `fast_mode` each session's model last acknowledged.

## A conductor reading its own waves

- `flockctl wave list --conductor-session-id <your id>` lists the waves a
  conductor chat planned — running, waiting for a digest or a verdict, queued
  behind a free slot, and with `--include-closed` those parked for the
  operator — with the session running each step and that step's report
  status. `flockctl wave get --wave-id <id>` adds the step briefs and the
  conductor's roadmap; an unambiguous prefix of the id is enough. A step
  whose executor is at work carries an `activity`: when it last sent
  anything (`last_event_at`, `quiet_seconds`), the tool calls it waits on
  (`tools_running`), the tokens used, and a `provider_wait` when its
  message waits for an allowance, a rate limit or a service that is down.
  Quiet for minutes with no tool running and no provider wait is a step that
  may be stuck.
- `flockctl wave validate --plan '<json>'` checks a plan the way the app
  would on receiving it, and runs nothing: it answers with the refusal the
  plan would get or with the executors it would start.
- `flockctl wave cancel` is the operator's stop control: a live wave is parked
  and its running executors are told to stop, a queued wave is dropped.
  `flockctl wave steer` sends one message to every running executor of a
  wave; a delivery marked `delivered_after_turn` is queued behind a turn in
  progress and has not been read yet. `flockctl wave amend` and
  `flockctl wave skip` change a step that has not been dispatched yet, and
  `flockctl wave restart` stops a dispatched step and runs it again in a new
  session, with a correction to its brief when one is given. Each posts a
  notice in the conductor chat. From an agent's shell these five verbs are
  the conductor's alone: pass `--session-token <your token>`, and expect a
  refusal for a wave your chat does not conduct.
- A wave step is not handed to a model whose accounts have all used up
  their allowance: another model the role ranks runs it, and a step that
  names a spent model fails saying until when, so name another. A step
  whose allowance runs out partway through goes on in the same chat —
  under a spare account at once, or on its own after the reset. While it
  waits the step shows as waiting and the conductor chat gets a notice
  with the reset time; `flockctl wave restart` runs it on another model
  now instead.
- `flockctl wave roadmap --conductor-session-id <id>` reads the goal a
  conductor published with a `distill-roadmap` block; the conductor changes
  it by publishing a new block.
- `flockctl session list` and `flockctl session get` report
  `parent_session_id`, `wave_id` and `wave_step`, so a conductor can tell its
  own workers from the operator's chats. `flockctl info context
  --session-id <your id>` describes your own session beside the chat the user
  is viewing.

## Jobs started with flock-monitor

- `flock-monitor` tells the app about every job it runs (`flockctl job
  report`, sent by the monitor itself): when the producer starts, about once
  a minute while it runs, and how it ended. While a job runs, its session
  reads as waiting on it in the sidebar, above the composer and in its
  conductor's row, with the job's label, age and last output. A job keeps
  running when Flock closes or restarts, and the app finds it again.
- `flockctl job list --session-id <your id>` lists your running jobs; add
  `--include-ended` for the ones that ended in the last three days. A job
  whose monitor process is gone without saying how it ended is `lost`.
- A job that prints nothing for its silence threshold while its producer still
  runs earns its session one message saying so, with the command that stops
  it. Set the threshold with `flock-monitor run --silence-minutes <n>` (0
  never); the default is 15 minutes.
