# Composer queues and session dispatch

## Queue acceptance and dispatch

- The composer MUST queue every accepted message into the selected chat's queue, including before that chat's session is ready.
- The composer MUST queue accepted messages into the selected chat's queue in their acceptance order.
- The selected chat's queue MUST retain the message and persona intent most recently accepted from the composer or a user edit.
- A chat's queue MUST NOT dispatch a message to that chat's session before every message ahead of it in the queue.
- A message MUST NOT be dispatched from the queue until its session is ready.
- A session MUST be ready for dispatch from its queue only when it can begin processing that queue's first message.
- When a chat's session becomes ready, that chat's queue MUST resume dispatching its first message to that session.

## Messages from other sessions and tools

- A message accepted from the composer MUST be queued ahead of every queued message that another session or a tool sent to that chat.
- Messages that other sessions and tools send to a chat MUST be queued in the order they arrive.
- Text messages from other sessions and tools that stand together at the front of a chat's queue MUST share one user turn, in their queue order, as far as one turn can carry them.
- A message dispatched in a user turn shared with other messages MUST name its sender to the agent.

## Dispatch outcomes

- A chat's queue MUST NOT dequeue a message before that chat's session begins processing it.
- A user action to remove a message from a chat's queue MUST remove only the selected message from that queue.
- A chat's queue MUST NOT dispatch a message to that chat's session in a way that creates more than one user turn, including after a failed dispatch.
- A failed dispatch from a chat's queue to its session MUST leave the message first in that queue.
- A chat's queue MUST NOT dispatch a second copy of a message to that chat's session while the first dispatch is unresolved.
- A dispatch outcome from a chat's queue to its session MUST NOT change any message in that queue that was not dispatched with it.
- A message the provider refused as rate-limited, or could not take because its own service was failing, before its turn produced anything MUST be sent again from its queue after a wait, without the operator asking.
- While a message waits in a chat's queue for a provider that refused it as rate-limited or whose service was failing, the app MUST show that it is waiting for the provider and when it will be sent next.

## Queue editing and removal

- A user edit to a message in a chat's queue MUST NOT change that message's position in the queue.
- A user removal from a chat's queue MUST NOT change the order of messages remaining in that queue.
- A user cancellation of an edit MUST leave the selected message unchanged in that chat's queue.
- Dispatching a message from a chat's queue to its session MUST NOT alter text entered later in that chat's composer.

## Queue steering

- A message MUST NOT be steered from a chat's queue to that chat's session before every message ahead of it in the queue.
- Messages that a chat's queue would dispatch as one user turn MUST be steered from that queue together.
- A steering outcome from a chat's queue to its session MUST NOT change any message in that queue that was not steered with it.
- While a chat's session is running, an empty-composer shortcut MUST steer the first message from that chat's queue to that session when steering is available.
- A composer shortcut MUST NOT steer a message from a chat's queue to that chat's session while the composer contains draft text or a message in that queue is being edited.

## Session activity presentation

- A session's subagent activity MUST appear in the chat transcript with the subagent identity when known.
- A session's subagent activity MUST appear in the chat transcript with the delegated task when known.
