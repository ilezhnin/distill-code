# AI Providers

## Z.ai Coding Plan

In Settings > AI providers, install Z.ai Coding Plan, add an account, and enter
a key from `https://z.ai/manage-apikey/apikey-list`; signing in to chat.z.ai
alone is not enough. Z.ai bills by the key: a key from the Personal Coding Plan
tab spends your GLM Coding Plan, a key from the Standard tab spends your
pay-as-you-go balance. When the key has nothing to spend, Z.ai answers
"Insufficient balance or no resource package" (code 1113) and Flock marks the
account "Requests refused" with those words; top up the balance or use a Coding
Plan key, whichever you intend, and send again. Flock runs OpenCode over ACP
with the Coding Plan endpoint and loads its GLM model list. Keys are encrypted
locally, accounts have separate storage, and quota limits remain unknown when
unavailable.

## Kimi Code

In Settings > AI providers, install Kimi Code and choose Sign in on its
account row. Flock runs the official `@moonshot-ai/kimi-code` CLI
(`kimi login`); follow the verification URL and device code in the setup
output to authorize your Kimi account in a browser. The CLI owns credentials under `~/.kimi-code` (or `KIMI_CODE_HOME`).
Flock verifies readiness and signs out through ACP without reading tokens.
Google accounts may be redirected from kimi.com to kimi.ai by Kimi's sign-in
page. Complete the same device authorization flow there; do not restart login
if the CLI has already confirmed success.

The status bar uses the same provider catalog as Settings and model selection.
Every installed provider appears, including providers without a quota API.
Provider setup, diagnostics, authentication, chats, and usage share the same
CLI environment and executable lookup. Flock-managed installations and their
Node runtime take precedence over the host PATH, so a private installation
does not need to be added to the system PATH.
Kimi Code's managed accounts expose 5-hour, weekly, monthly total, and monthly
coding limits when the service supplies them. The usage adapter briefly starts
the CLI's authenticated loopback API with `kimi web --port 0 --no-open`, reads
its structured quota response, and shuts it down. Kimi renews expired tokens
itself; Flock does not read or rewrite OAuth files, open a browser, or send
a chat message to obtain usage. Both official regions are supported. Custom
endpoints show connection status without subscription limits.

After sign-in, select Kimi Code and a model in the composer or agent settings.
Models and thinking options come from the installed CLI's live ACP inventory;
Flock does not pin model names. Existing API-key provider configuration in
Kimi Code also works when the CLI's default model passes its auth gate.
Use the current Kimi Code CLI, not the archived Python `kimi-cli` package.
On Windows, Kimi Code also requires Git for Windows; a custom Git Bash path
can be set with `KIMI_SHELL_PATH`.

Reference: https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started

## Google Antigravity

Google Antigravity (`antigravity-acp`) connects Flock to the official `agy` CLI over ACP and discovers live Google models dynamically from the installed CLI: **Gemini Neon**, **Gemini Carbon**, **Gemini Helium**, **Gemini Hydrogen**, **Orchestrator (Neon)**, and **Orchestrator (Carbon)** (along with any partner models the account exposes). Standard Gemini models offer selectable reasoning effort (`low`, `medium`, `high`, `xhigh`); Orchestrator models run with fixed harness-managed orchestration and expose no effort selector.

In Settings > AI providers or Doctor, Flock checks the installed `agy` version against the official release manifest and provides an update fix (`agy update`) when a newer release is available.

Antigravity sessions expose native CLI slash commands in the composer's `/` menu under the **Google Antigravity** group: `/swarm`, `/boost`, `/teamwork`, `/run-workflow`, `/plan`, `/grill-me`, `/browser`, `/learn`, `/compact`, `/schedule`, `/usage`, and `/antigravity:goal` (namespaced because bare `/goal`, `/loop`, and `/cron` always belong to Flock). Submit native commands as standalone messages without attachments or skill chips.

Google counts Gemini and the Claude models it serves against separate five-hour and weekly limits; a spent Claude limit leaves Gemini usable. When Google's model service is down, a chat says that the service did not answer: the sign-in and the chat's model are unchanged, and the message stays first in the queue. Flock sends it again by itself after 15 seconds and then at growing intervals of up to five minutes, and shows the time of the next try. It does the same for every provider whose service is down or overloaded before the reply begins; to stop waiting, choose another model or remove the message from the queue.

Any agent or session can delegate a task to Google Antigravity (including Gemini Helium or an Orchestrator) with `flockctl session create --harness-id antigravity-acp --model-id <model-id> --prompt "<task>"`.

## Connection troubleshooting

A provider connects a session's chosen model to Flock. After credentials are
saved, Flock fetches the provider's live model list as a side effect — that
request doubles as connection verification (it validates the key, URL, and
network in one shot). Raw provider errors are mapped to a stable set of
actionable causes worth knowing directly, since this mapping is a
deliberate, documented behavior rather than an implementation detail likely
to move:

- **401/403 or "unauthorized"/"invalid API key"** → the credential itself
  was rejected. Have the user re-check the key.
- **404 / "not found"** → the server was reachable but the path was wrong.
  Most often a missing `/v1` suffix on a custom provider URL.
- **Connection refused, timeout, DNS failure, "network error"** → nothing
  answered at all. Check the URL, network, and whether the provider's
  service is up.
- **429 / "rate limit" / "too many requests"** → the key works; the
  provider is throttling. Not a configuration problem.

For provider setup that runs through a CLI installer (some providers install
a local binary), a different, narrower failure taxonomy applies — an
existing file at the target path, or an unsupported OS/architecture
combination — see `src/features/providers/lib/agentSetupTroubleshooting.ts`.
Do not guess at which specific providers are available, curated, or
custom-only from memory; verify against `src/features/providers/`
(`curatedProviders.ts`, `providerCatalog.ts`) since the provider list and
setup flow are active areas of change.
