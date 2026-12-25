# Sessions

A session is a single conversation with an agent — what a user casually
calls a "chat." It's the object `flockctl session` and `sessions.json`'s
strings name it as; "chat" is the informal word for the same thing, not a
separate object. A session runs on a harness — `claude-acp`, `codex-acp`,
`grok-acp`, `kimi-acp`, `zai-acp`, `antigravity-acp`, `copilot-acp`, or `amp-acp` — chosen per
session; a question about a specific harness's own behavior is out of scope
for this skill (see the Scope section in `SKILL.md`). Within a session, a
user can attach workspaces (folders/repos), tag in skills and agents, and
open artifacts (rendered files) in a side viewer. A session can also be
forked, renamed, moved into a project, or archived.

This is the largest and fastest-changing surface in the app — do not
describe specific composer behavior, artifact viewer capabilities, or
transcript UI from memory. Verify against `src/features/chat/` (particularly
`hooks/useChat*.ts` for session behavior and `ui/ArtifactViewer.tsx` for the
artifact viewer), `src/shared/i18n/locales/en/sessions.json` for session
history/archive/fork/import behavior, or the live UI before answering
anything specific.

## Messages sent while the agent works

A message sent while the agent is on a turn waits in the queue above the
composer and goes out when the turn ends. What the user typed goes first;
what monitors and other sessions sent follows, and those arrive together as
one turn that numbers them and names each sender, instead of a turn per
message.

To deliver a queued message without waiting: on Claude Code, Codex and Kimi
Code the first queued row has **Steer** (an empty composer plus the send
shortcut does the same), which puts it into the running turn at the agent's
next step. On the other harnesses the row has **Stop and send** (Esc does the
same): it stops the turn, and the queue then sends by itself. Each queued row
can also be edited or removed.

A Codex goal keeps Codex starting turns by itself, each the moment the last
one ends, so a queue that waited for the end of the turn would never send. On
Codex the queue steers its messages into a turn the agent started by itself
within seconds, in queue order, without a click; **Steer** works there too.
On the other harnesses such a turn is a single one, and the queue sends when
it ends.
Verify specifics against `LAWS/CHAT.md`, `src/features/chat/ui/ChatInput.tsx`
and `src/features/chat/lib/selfStartedTurnQueue.ts`.

## Agents a harness starts by itself

Inside a chat, the harness can start agents of its own: subagents, and
workflows of many at a time. Each gets its own chat in Flock, under the chat
that started it in the sidebar: its task, its steps and its replies, live
while it works and kept afterwards. Agents that an agent started hang under
that agent. The message that started them carries their chips, and a chip
opens the agent's chat. This holds for Claude Code, Codex, Grok, Antigravity,
Kimi Code and Z.ai. Other harnesses show such an agent as a step of the chat.

Codex encrypts what its agents are told, so the chat of a Codex agent shows
only what the agent did and said; a command appears there once it has ended.

Such an agent works inside the session of the other chat, so nothing can be
sent to its own chat. The panel at the bottom of it says what can be done
instead: write to the chat that started it, which can pass the message on or
stop the agent; stop the whole workflow, when the agent is part of one of
Claude Code's (a single agent of a workflow takes no messages and cannot be
stopped alone); or continue the agent's conversation in a new chat.

Thirty minutes after an agent ended, its chat moves to the archive; the chip
still opens it. Agents that ran before Flock kept them appear when the chat
that started them is opened, if the harness still has its records of them.
Verify specifics against
`src-tauri/src/services/agent_host/router/harness_agents.rs` and
`src/features/chat/ui/HarnessAgentFooter.tsx`.

## Computer use

A chat can let its agent operate Windows apps in the background — find a
window, read its controls, click, type, scroll — without taking the user's
mouse, keyboard or focus. It is off for every chat until the user turns it on
with the composer's computer switch, and benchmark runs never have it. The
first time, Flock downloads the Cua Driver release it pins and checks its
checksum; the driver's telemetry and update checks are turned off. The change
applies from the chat's next turn, so the switch waits while a turn runs.

Flock gives the agent a short set of window tools and refuses foreground
input, desktop-wide input, and the driver's other tools (scripts, clipboard,
recordings, closing apps). Apps that only accept foreground input — many
Chromium and Electron windows — answer `background_unavailable`; the agent is
told to try another route or ask the user. Several chats with computer use on
share one desktop, so they can still interfere with each other's windows.
Verify specifics against `src-tauri/src/services/computer_use/` before
answering.

## The right rail (context, changes, files, terminal)

A session's right rail has three tabs and a dockable terminal that can open
at a specific path.

- **Context** shows how full the chat's context window is and, when the chat
  started agents or was started by one, the same figure for every agent of
  that team — whatever harness and model each runs on. A row opens that
  agent's chat. The figure is what the harness reports (tokens in the window
  and the window's size), so a harness that reports neither shows a dash, and
  one that reports tokens without a size shows a count and no percentage.
  There is no per-category breakdown: no bridge sends one.
- **Changes** is scoped to whatever workspace(s) (folders, repos, worktrees)
  are attached to the session — the same attachment concept named above, not
  a separate feature. It holds the workspace list with its branch and
  worktree controls, the uncommitted files of each repository, and, for a
  folder that is not a repository, the files the session produced.
- **Files** browses the attached folders.

"Where did my files go" or "what's the changes tab" questions are almost
always about the attached workspace(s) — ask which workspace/project the user
means if it's ambiguous. This is one of the most actively-changing parts of
the app; verify specifics against `src/features/chat/ui/ContextPanel.tsx`,
`src/features/chat/ui/widgets/ContextUsageWidget.tsx` and
`src/features/terminal/` rather than describing widget behavior from memory.
