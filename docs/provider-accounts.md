# Provider accounts

Settings > AI providers shows one card per harness, and every card has the
same structure: the harness header (icon, name, description, install or
update state), the Auto-switch accounts switch and the Add account button,
and one row per account with its identity, Default chip, billing chip, plan,
usage windows with reset times, and its own Sign in or Sign out. The host
lists every provider in one account model (`list_provider_accounts`), and the
differences between providers are fields of that model, not separate
screens:

| Provider | Connection | Accounts | Usage reported | Sign out |
| --- | --- | --- | --- | --- |
| Claude Code, Codex | browser sign-in of the CLI, or an API key | any number, stored by Flock | yes | yes |
| Z.ai | an API key (Coding Plan or Standard) | any number, stored by Flock | yes | yes |
| Grok, Kimi Code | the CLI's own sign-in | one, named by Flock | yes | yes |
| Google Antigravity | personal Google browser sign-in through Antigravity CLI | one Flock-scoped CLI profile | five-hour and weekly limits when Google reports them, for Gemini and for the Claude models apart | yes |
| Copilot, Amp | the CLI's own sign-in | one, named by Flock | not reported | no sign-out flow |

Claude Code, Codex and Z.ai accounts are stored by Flock. Add each
subscription account in Flock and complete its initial browser authorization
once. API accounts accept a separate key. Switching uses that account's saved
credentials; it does not sign out another account. The provider CLI refreshes
OAuth credentials. Revoked authorization still requires a new sign-in.

For Google Antigravity, install the CLI from its provider card and choose
Sign in. The CLI opens Google's personal-account authorization and keeps
that sign-in under the Flock root. Chats and conductor roles use the models
and options the CLI advertises for the subscription. A model that Google
removes from the account is no longer available for new selections.

The CLI asks Google for its model list for every session, and Google's service
can go silent for minutes. During such an outage:

- A session that opens without a model list is closed and opened again, twice
  at most and not after 20 seconds; then the chat says that Google's model
  service did not answer. The chat keeps its model and its history, and the
  message that needed the session stays first in the chat's queue. A new chat
  or wave step still opens, on the model it was given, and its first message
  waits the same way.
- `agy` writes a failed turn into the reply as a message of its own
  (`⚠ <reason>`) and ends the turn normally. The host turns that message into
  the turn's error (`antigravity::failure_notice`). A prompt refused before the
  agent did anything is withdrawn from the history and goes back to the head of
  the chat's queue, with the reason, whoever sent it: the operator, another chat
  or a child's report.
- Flock sends a message the outage kept from starting again by itself, as it
  does for any provider whose own service fails before the turn began
  (overloaded, a passing HTTP 5xx such as 503): after 15 seconds, then at
  doubling intervals of up to 5 minutes, and at once when the chat moves to
  another model or account. The queue, the wave step and `flockctl` say that it
  waits and until when. A message refused for any other reason waits until the
  operator sends it again.
- A spent limit waits for its reset like any other provider's. The refusal
  marks the window of the refused model's family alone, so a spent Claude limit
  leaves Gemini chats running, and the other way round.
- A sign-in check that Google does not answer keeps the sign-in the CLI
  verified earlier in this run of the app. Only a refused sign-in reads as
  signed out.

For benchmarks, Antigravity can run both tool-free text tasks and protected
repository tasks as a candidate using its isolated Linux sandbox agent profiles
(`flock-benchmark-text` and `flock-benchmark`). By default Flock assumes
Antigravity may train on submissions and keeps it off judge panels. Each
attempt receives a short-lived access token; the refresh token stays in the
app's account profile and is renewed on demand without interrupting open chats.

Grok, Kimi Code, Copilot and Amp keep one sign-in in their own CLI. Flock
names that sign-in as the provider's one account (`cli-login-<provider>`),
shows it as the only row of the card, and runs the CLI's own sign-in and
sign-out from that row (`grok login --oauth` and `grok logout`, `kimi login`
and Kimi's ACP logout, `copilot login`, `amp login`), with the CLI's streamed
output in the card header as before. Flock never holds these credentials.
Because the CLI holds one sign-in, the card's switch and Add account button
are disabled, and the switch's tooltip says why; sign out of the sign-in to
connect another. A harness without a sign-out flow (Copilot, Amp) offers none, and
a harness without a usage source shows "Usage limits not reported" rather
than a claim.
Adding a subscription with the same name under the same provider reuses its
existing connection, ignoring surrounding whitespace and letter case. This
also resumes an unfinished sign-in without creating another account card or
replacing the account's saved credentials and chat references.

Each connected account offers Sign out. Stored subscription accounts use the
official logout command in that account's private home; API accounts clear only
their saved credentials; a CLI sign-in runs the CLI's own sign-out. Sign-out
keeps account IDs, defaults, and chat history, then shows Sign in on the same
row. Busy accounts reject credential changes. Signing back into an API account
requires a new key. Account rows do not offer editing or removal, and the
reported identity is shown only once.

Manage accounts only in Settings > AI providers: select a provider default for
new chats and configure automatic switching there. Chat composers have no account
selector or account-management dialog. Concurrent chats can use different
accounts. An automatic switch preserves the Flock transcript and selected
model; native CLI session state does not move between accounts.

## Limits and automatic switching

Browser sign-in can be cancelled from the account card and expires after five
minutes. Cancellation waits for the native login process to exit before releasing
the account and provider locks, so the callback port is free for retry. Other
accounts keep their credentials. Attempt IDs prevent delayed completion messages
from an earlier attempt from replacing the state of a new sign-in. Pending
sign-in shows its browser instruction and cancellation action without quota
errors caused by the temporary credential lock.
Codex signs in through its native app-server account protocol and uses the
provider's hosted completion page. Finishing sign-in no longer leaves the
browser on a short-lived localhost success page. Flock waits for the matching
login ID, verifies saved authorization, and reaps the account process before
allowing another attempt. OAuth URLs and provider error details are not logged
or sent to the renderer.

Flock reads each account's usage every five minutes and on request, and every
view shows the last reading. After a finished turn the next one waits for a new
read. Claude refuses reads that come this often, so a Claude account keeps to
the schedule until less than a tenth of a limit that applies to the turn's model
is left. The account panel shows reported subscription, quota windows,
reset times, account identity, reset-credit inventory, and freshness. Missing
provider telemetry is displayed as unknown, never as an unlimited allowance. API-key accounts do not expose a
subscription quota meter; their card reads "Billed per use". A Codex API key is
checked with OpenAI's model list, which spends nothing: a key OpenAI rejects
(401) asks to be entered again, and a failed check leaves the account usable and
stale. Such an account can also keep an OpenAI Admin key ("Track spend"), which
Flock uses only to read the organization's spend this calendar month (UTC) from
the Costs API; it is DPAPI-protected beside the API key, never given to Codex,
and cleared with the key on sign-out or removal. OpenAI offers no API for the
remaining credit balance. An isolated (E2E) run checks no key. Claude's `get_usage` reply omits reset grants, so
Flock reads quota and `cedar_ember` grants together through the native CLI's
first-party usage endpoint. Missing telemetry stays unknown. Failed reads retain the last known
values as stale. The limit chart goes on forecasting from the last good reading
and says when it was taken, until that reading is older than a tenth of its
window, at most two hours. A 429 pauses usage requests for at least one minute, increasing
to five minutes on repeated failures, or longer if requested by Retry-After.
One Refresh action at the top updates the panel; account cards have no duplicate.
Manual refresh respects this pause. Expired or removed OAuth authorization
invalidates the cached pause so it cannot hide the need to sign in; once the
CLI restores the token, the provider's pause and its escalation still apply.
During a valid authorization's pause, the monitor skips native CLI probes. The
account card shows a countdown instead of a red usage error; the stored error
carries no countdown, so no view shows a number frozen at the time of the 429.
The native account identity and plan survive a failed usage read, including the
first read after startup and a reply without quota. A malformed reset inventory
leaves reset credits unknown without discarding valid quota. Saved quota values
remain explicitly stale until a successful update.
Telemetry failures do not change a connected account into a signed-out account.

Plan labels use public product names instead of internal provider codes, and
leave out the brand the provider row already shows: the row reads Codex · Pro
100, not ChatGPT Pro 100. Codex `prolite`, `pro`, and `promax` map to Pro 100,
200, and 500; a reported usage plan takes precedence over the cached token's
plan. Claude uses the native profile's organization type and
individual/organization rate-limit tier for the same signed-in email: the 20x
tier shows as Ultra and the 5x tier as Max, the names Anthropic gave those
plans in October 2026, although the profile still reports both as Max with the
old tier codes. This profile takes precedence over the credential's
subscription type, which can retain the old plan after an upgrade. Missing tier
metadata falls back to the reported plan family without guessing a multiplier.
Z.ai shows its Coding Plan level (Lite, Pro or Max), Kimi its profile's level
name without the Kimi prefix, and Grok the tier its profile reports when asked
to include the subscription, as the Grok CLI asks (`SuperGrokPlus` reads as
Plus, plain SuperGrok as itself); Grok's billing endpoint does not name the
plan. These names are not invoice amounts or
renewal prices. Credit balances are rounded and grouped for display while the
original provider value remains unchanged.

Balances share one contract: label, remaining amount, optional total, currency,
expiry, and an explicit unlimited flag. Currency amounts use major units and
locale-aware currency precision; nonmonetary credits display as rounded counts.
Z.ai bills by the key, not the endpoint: since 16 October 2026 a key from
the Personal Coding Plan tab of its API Keys page spends the GLM Coding
Plan, and a key from the Standard tab spends the account's pay-as-you-go
balance. Flock cannot tell which the user means to use. A Standard key with
an empty balance gets code 1113, "Insufficient balance or no resource
package", while the quota endpoint still reports the account's plan with its
allowance untouched. The key dialog says how each kind is billed.

A provider that refuses an account's request for a reason no usage reset
lifts (that 1113, a billing error, an account on hold, no credit left) marks
the account "Requests refused" in the status bar, the usage menu and the
account card, with the provider's words and what can change them. The mark
outlasts usage reads that show room, and ends when a turn on the account is
served (after a top-up, say) or its key or sign-in changes; it is kept in
memory, so a restart clears it until the next refused request. Turns are
never held back for it: such an account gives way to a spare one, and is not
waited for. A chat says why the request was refused, and a benchmark run
stops at the first such refusal with that reason.

Claude usage includes credit grants and purchased usage balances when reported.
Kimi's local API supplies the profile's plan name and account identity, plus its
extra-usage wallet. Optional profile failure does not discard valid Kimi quotas.
Missing balances do not become zero. Grants do not count as blocking subscription
quotas, and reset actions appear only where a provider supports them.

One account monitor reads every account's status, whether Flock stores the
account or the provider's CLI keeps it: Claude and Codex through their native
account protocols, Z.ai through its quota endpoint, Grok through its CLI's
billing endpoint and profile, Kimi through the CLI's authenticated local API. The status
bar shows each provider's default account from that same read. One refresh
action updates everything, with one last-checked timestamp beside it. No
provider section starts another poller, and an isolated E2E run never
probes the machine's own CLI sign-ins.

Account cards and status details share the same usage
projection and quota row component. Reported durations identify the five-hour,
weekly, and monthly windows; provider field names are not display labels.
Only reported windows appear. The status bar selects the provider's default
account from the account monitor, without fetching a separate quota snapshot.

Automatic switching is controlled by one compact switch in each provider's
card. It applies to all saved accounts in that group; individual accounts have
no enable or inclusion switches. A provider whose CLI keeps one sign-in has
nothing to switch between, so its switch stays off and disabled. Legacy account-level opt-outs are cleared when
the account index is read, while each provider's saved switch stays unchanged.
The current account remains selected while usable. A quota failure can select
another available account for the same provider and billing mode; a subscription
chat does not automatically become a paid API chat. An API chat can switch to
another API account in its provider group. A spare whose own model list lacks
the chat's model is passed over: a model the provider grants to one account
(Claude's Mythos) runs only there, so such a chat waits for that account.

A chat's model menu covers every account of its provider and billing mode.
Choosing a model only another account serves moves the chat to that account,
whatever the switch says: the operator asked for the model, and that account
is the one that runs it.

**Purchased Codex credits keep an account usable**, as in the Codex app. A
spent plan window of a bucket whose credits snapshot reports credits (the
server's `hasCredits`, an unlimited flag, or a balance above zero) does not
block, and the account shows Running on credits. A spending allowance
(`spendControlReached`, a spent `individualLimit`, a credits-depleted or
workspace usage block) still blocks, and a zero balance leaves the account
limited. Plan usage goes first: the current account's, then a spare's with
automatic switching, and only then credits. Chats and application tasks may
run on credits. Benchmark turns may only within the credit limit set in
Settings > Benchmarks; judges never do. A provider refusal outranks the
credit balance it last reported.

When every eligible account is exhausted, the message stays queued. Flock
waits for the earliest time at which an account's blocking windows have all
reset. Unknown reset times are polled again. A manual account change or fresh
available quota wakes the queue. A partially executed turn is never replayed
automatically; transparent retry requires proof that the provider accepted no
prompt activity and the host removed its rejected turn.

**Reset tokens read the same for every provider.** An account card lists them
under Reset tokens, one row per kind of reset: its name, the number left when
there is more than one, its expiry, and Use where one can be used now. Spent
and expired resets are not listed, and an account without a usable or waiting
reset shows no list. Each status adapter maps its provider's types and states
onto one vocabulary (the kinds full, weekly, five-hour, Fable and usage; the
states available, queued, redeeming, paused, unavailable, used and expired),
so a provider's own identifiers never reach a label. Codex's one reset type is
a usage reset, named by the title Codex gives it, and the credit that expires
first is offered first; a count Codex reports without its credits is the same
row, and Codex picks the credit.

Claude's full, weekly, five-hour and Fable grants are named apart, as the
native CLI names them: a Fable reset only returns what Fable used to the weekly
limit, so it never reads as a full reset. As in the native CLI, one grant of
each kind can be claimed, so a weekly and a Fable reset on one account are
both offered. Within a kind the grant the provider takes by default
(`next_grant_id`) goes first, else the first usable one; it holds no other
kind back. Further grants of a kind wait behind it and count in its row. A
reset that cannot be used now says why where the provider does: kept for a
limit it refills, held at a limit it does not refill, no Fable usage to give
back, another reset used a moment ago, or not active yet. While a redemption
is under way, the other resets of its kind are not offered.

**Flock reminds the operator of a reset that is about to expire.** From seven
days before its expiry, a reset that is still unused raises an in-app reminder
once per local calendar day, naming the account, the reset and its expiry. One
reminder lists every such reset. It has no timer: it stays until the operator
closes it or opens the accounts from it, or until none of its resets is left.
The day's reminders are kept in `state/reset-expiry-reminder.json` in the Flock
folder, so a restart does not repeat them. Turning notifications off in
Settings > Notifications turns the reminder off.

**Reset credits are operator-only.** Polling, routing and queued retries never
consume them. The operator selects Use on a reset and confirms the specific
account. Both providers' operations carry an idempotency UUID. An operation
the provider did not confirm keeps its credit and UUID for ten minutes, as the
native CLI keeps them, whether or not the dialog stays open, so trying the same
reset again repeats the first attempt and cannot spend a second one. Claude uses the provider's grant eligibility
and `reset_rate_limits` response; an unconfirmed response is never success.
A cooldown answer spent nothing and is reported as that; when it answers a
repeated attempt it may be the first attempt going through, so the UUID is kept.
A previously reported, unexpired grant remains selectable during a telemetry
failure. Confirmation pins that grant's ID, and the provider checks its current
eligibility on redemption. An aggregate count without grant IDs still requires
fresh telemetry. Automatic routing continues to require fresh quota data.

## Storage and protocol

`provider-accounts/index.json` in the Flock folder stores account IDs, labels, provider
defaults and routing preferences. Each managed UUID has a separate home in this
directory. The provider runtime installed by Flock owns its OAuth token lifecycle. Windows account
directories are restricted to the current user and SYSTEM; API keys use Windows
DPAPI. Credentials are not returned to renderer stores or included in chat
metadata. Keep this directory private when copying or backing up a data root.

Host sessions persist `account_id` in SQLite. Processes, event routing, model
inventories and native session IDs are scoped to the provider and account.
Inherited credentials from a different account are removed for managed entries.
Updating credentials or removing an account is blocked while it runs a turn.

Benchmark sessions in the dedicated WSL sandbox run on leases of the selected
account's sign-in in Flock: a copy of its current grant without a refresh
token, staged for each session (see
[benchmark operations](benchmark-operations.md)). Flock is the only place an
account signs in and the only process that refreshes its grant, so a sandbox
session spends the same allowance under the same sign-in, and dispatch reads
the same account status for it as for chats: a quota rejection in the sandbox
blocks the account in Settings too. Owned sessions retain their frozen account.

Benchmarks run Codex inside the isolated sandbox with a staged `CODEX_HOME`
(`/tmp/provider`) and generated `CODEX_CONFIG` (`cli_auth_credentials_store =
"file"`), independent of user instruction files in the account's chat home.
Chats keep loading their account home as usual.

There is no system CLI account or fallback to credentials from another app.
Every stored provider uses the same account flow and isolated storage.

Grok, Kimi Code, Copilot and Amp store no accounts; their CLI keeps the
sign-in. Flock names it with one fixed CLI sign-in identity per provider,
`cli-login-<provider>`, so Settings can show it as the provider's one account
and benchmarks can key configurations, bridge routes and account activity by
it. The identity is never stored and has no home or key file of its own: the
account environment for it is the shell environment unchanged. Its status
comes from the provider's own usage source where one exists (Grok's billing
endpoint and profile, Kimi's local API); Copilot and Amp have none, so their row reports
no usage and takes its sign-in state from the harness probe in the doctor
report. Chats keep running on the CLI without an account, and their activity
counts as the identity's activity, since both share one sign-in and one
allowance. A Grok benchmark session in the sandbox runs on a lease of the
user's Grok CLI sign-in: its access token, issue and expiry times and identity (`key`,
`auth_mode`, `create_time`, `expires_at`, `user_id`, `email`), with no refresh
or other token, staged for that session alone, so it can never rotate the
sign-in the user's own Grok keeps. Flock reads the user's `auth.json` and
never writes it; when a session needs the sign-in to last longer, a short
Grok process on Windows renews it the CLI's own way (see
[benchmark operations](benchmark-operations.md)). A Kimi benchmark session runs
on Kimi's own sandbox sign-in, never a copy of the user's Kimi home. The v2 account
index drops the old external-login entries while retaining saved Flock
accounts, their credentials and routing preferences. The database migration
clears external account references without changing transcripts. Selecting a
connected account resumes these chats through transcript transfer. Importing
native CLI session state and any authorization needed for that import are
separate from connecting a Flock account.

Codex status and manual reset use its native app-server account APIs. Claude
status uses the pinned CLI's `initialize` control request with
hooks, tools, MCP and session persistence disabled. Neither telemetry adapter
sends prompts or starts model inference. The CLI determines effective billing
and refreshes expired or rejected OAuth credentials through `get_usage`, including
accounts idle between uses. Flock asks for that refresh within the CLI's own
five-minute margin before expiry, so a token cannot lapse during the probe, and
checks the token before a usage request. The account requires sign-in only on
positive evidence: no saved refresh token, the CLI reporting it signed out, or
a second rejection after the refresh. A refresh that fails for a passing reason,
such as a network that is not back after wake, is a telemetry failure: the
account stays connected with its last known values and the next poll retries.
Signing in again clears the previous usage cooldown; a routine token refresh
does not. Normal polls make a single usage request, avoiding a second
read of the same endpoint for reset inventory. Claude requests read only the
selected account's credentials in the backend and use the native CLI's reported
version for eligibility. Credentials never enter the renderer. Redirects are disabled;
reset requests go only to the first-party Anthropic API. The operator must
confirm the displayed account before the selected grant is redeemed.
