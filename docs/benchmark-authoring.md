# Benchmark authoring and application contracts

This document describes the generic benchmark workflow. Private task plans,
task content, qualification evidence and measurement reports are local data,
stored outside the application repository under the configured Flock root.
Detailed working plans belong in `benchmark-tasks/documentation`. Do not append
private task details or campaign results to this document.

For the complete setup, qualification, measurement, training and deployment
sequence, start with [Operating benchmarks and learned routing](benchmark-operations.md).

## Data ownership

The benchmark service owns definitions, immutable versions, runs, attempts,
evaluations and evidence. Its database and artifacts live under `benchmarks`
inside the configured application root. Private authoring assets live under
`benchmark-tasks` in that root, outside project checkouts. Local publication in
Bench development freezes a version in this store; it does not publish to GitHub.

Only the latest published version of an active definition accepts new runs,
previews and qualifications. Publishing a replacement retires earlier versions
from execution automatically; saving a draft does not. Historical versions,
run plans, outputs and evaluations remain available on their original identities.
Even an evaluator-only correction requires fresh measurements of the new version:
publication never transfers or rescales earlier results. An old run cannot be
resumed or extended after its test version retires. Already admitted work keeps
its original immutable inputs rather than switching tests mid-run.

The operator can ask, test by test, to keep the measured answers when the
evaluator alone changes: **Import definition** with "Publish each as the next
version of the test with the same name and keep its measured answers". The
imported definition must match the current version of the live test of its
name in everything but its evaluator, carry an evaluator revision of its own,
and be a text, JSON, JavaScript or web page check of the same kind, which
evaluate a saved answer without a model; anything else is refused and changes
nothing. The definition replaces the test's draft and becomes its next
version, which carries the earlier version's cells. Their saved answers that
had a verdict are then evaluated again in the background, one at a time, with
no model call: each keeps its recorded evaluations and gets the new one
beside them, as **Evaluate again** adds one, and the newest decides its score.
Budget failures, cancellations and infrastructure outcomes keep theirs. The
test's page shows how many answers are evaluated and offers **Evaluate saved
answers** for the rest after a restart or a failure. **Evaluate again** on one
of those answers asks the carrying version's evaluator. A qualification still
belongs to the version it was run on.

Actual evaluation prompts, fixture data, repository snapshots, expected answers,
protected checks, rubrics, alternatives, mutants, per-task documentation and
results must not enter project Git, public issues, commit messages or CI uploads.
Bundled examples and infrastructure regression fixtures are intentionally public
development data. They cannot establish an unseen evaluation or model ranking.
Store private backups locally with the same access restrictions as their source.

Git ignores prevent ordinary accidental additions, but do not remove tracked
files, old blobs, commit messages, remote copies or forks. Review both the staged
tree and outgoing history. Previously disclosed material must not be relabeled
as an unseen holdout merely because its latest file was deleted.

The staged-file hook rejects private artifact directories and private artifact
references in documentation. It is an accidental-disclosure check, not a semantic
audit of arbitrary text. During history remediation, set the local Git option
`flock.privateBenchmarkHistoryPending` to `true` (a value left under the former
`distill.*` section is still read): while older local tags and
branches still carry removed history, the pre-push hook refuses tags, deletions,
history rewrites and unreviewed ancestry. By default, outgoing commits must all
descend from the destination branch's published tip.

After reviewing a clean, already published base, store its full commit ID in the
local Git option `flock.privateBenchmarkReviewedBase`. This permits merges of
branches created from that base or later, without requiring each branch to start
from the latest remote tip. Every outgoing commit must descend from the reviewed
base, including commits merged from other branches. A shared ancestor alone is
not a review; do not automatically move the base backwards to make a push pass.
Existing branches must still fast-forward and contain that base on the server.
New branches require the base to be verified against live branch refs at the
actual push destination; missing local history or an unavailable destination
refuses publication. Remote-tracking refs alone do not establish publication.
Content review of staged files and outgoing commits remains required.

Clear the pending option only after the authorized history review. Hooks are
local safeguards and can be bypassed; they cannot retract remote copies.

Remote inference sends selected task inputs to the selected provider. Local
storage, sandbox isolation and exclusion from Git do not establish a provider's
training or retention policy. Verify the applicable account and service controls
before a private evaluation; do not infer them from the model name.

## Authoring a definition

Use Bench development to create or import a draft. The authoritative wire schema
is `src-tauri/src/services/benchmarks/types.rs`; the editor and validation command
use the same service. An imported definition is not ready for measurement until
its contract and evaluator have been qualified.

Specify:

- A descriptive name, a predefined type, difficulty and dataset split.
- The public prompt, permitted fixture files and required deliverable format.
- An execution profile: native text, isolated UI or protected repository.
- An objective evaluator or a versioned rubric with a calibrated judge protocol.
- Tool and network permissions, prerequisites, time and artifact bounds.
- Repetition count, dataset split, difficulty and other applicable facets.
- Author identities, role context and related-family grouping when applicable.

Every execution profile uses the dedicated Linux benchmark runtime. Profile
permissions remain authoritative: native text has no tools even though its
process is isolated, while protected repository grants only its declared tools
and network policy. Windows personal skills, home directories and ordinary chat
configuration are not task inputs. Declare every fixture the candidate needs.
JavaScript and browser evaluators use the pinned Linux renderer; changing its
installed identity requires new compatible qualification evidence. See
[runtime setup and resource limits](benchmark-operations.md#1-prepare-the-runtime).

`environment.authoredBy` is an array of exact author identities:

```json
{
  "authoredBy": [
    { "providerId": "example-provider", "modelId": "example-model", "effort": "xhigh" }
  ]
}
```

Only a candidate with the same provider, concrete model and reasoning effort
is an author of that test. Declared model aliases resolve to their concrete
target before comparison, and a context window variant names the same model
(`opus[1m]` is `opus`). Account, speed and execution profile are not part
of authorship. Use an explicit effort, or `null` only for a model without
reasoning control. Another effort of the same model is not an author.
Legacy string tags are provenance, not wildcard matches; convert them using
the original authoring evidence before publishing. Preserve unresolved tags
in `environment.legacyAuthoredBy` rather than guessing a model or effort.

Authorship is a statistic. An author's own test is planned, run, evaluated
and stored like any other cell, and counts like any other cell: for quality,
points and rank on the boards, in the design gallery, as routing evidence, in
the training ledger and learned fits, in held-out reports and certificates,
and in workflow policies. The cell is labeled as its author's own
(`authoredByCandidate` in exports, the Own task tag in the app), and the label
changes no number.

One condition concerns the judges of a rubric test, not its candidates: a
panel needs at least two judges that are no model of the test's authors, so
the score is balanced. The author's model may take a seat beside them, the
third; see the judge panel rules below.

`benchmark_get_home_advantage` reports, for each author identity, its quality,
speed and cost relative to the non-author candidates on the tests it wrote,
against the same relative measure on other authors' tests (recipe
`author-home-advantage-v1`). Only complete cells count, related tests are
resampled together as one group, and fewer than two independent groups on
either side give an estimate without an interval. Speed and cost compare as
logarithms of ratios, across admission bands. The report is where authorship
is read: it describes a home advantage and takes nothing off a board.

The editor offers Training and Held-out evaluation. Development remains a
legacy data value for historical diagnostics, not a choice for new tests.
Optional files are added only when the task needs them. Imported source and
license metadata are preserved without adding fields to the authoring form.

Under Check, select text comparison, JSON comparison, manual review, a JavaScript
function, a web page or repository changes. Simple comparisons need an expected
answer; their sanity references and checker revision are generated automatically
when edited. Code and browser checks expose inputs, expected results, actions or
program arguments. Reference solutions verify the checker and stay hidden from
the model. Imported extra checker settings remain available under Advanced check
settings and are retained when editing individual fields.

Open Draft to make changes. Save draft preserves work; Create version freezes
the edited draft and retires its predecessor from new runs. Version tabs next to
the test title open its immutable history. The play button runs only the current
version of the open test; archived versions and unpublished drafts cannot run.

Keep every requirement visible in the public contract. Protected tests may vary
inputs but must not invent hidden requirements. Known-good and known-bad outputs
exercise publication checks; they do not replace independent alternatives,
requirement-specific mutants and trusted-verdict isolation checks.

Development examples exercise the application. Training data supplies fitting
and calibration. Held-out families are reserved for independent evaluation.
Assign related variants to the same split before measuring candidates; changing
names or fixture values does not create a new independent family.

## Evaluators and isolation

Text evaluators support exact, structured and rubric-based judgments. Browser
checks must exercise declared interactions, keyboard behavior and viewport state.
Visual judgments and functional correctness remain separately inspectable.
Use invented examples in infrastructure tests rather than private task content.

Visual rubrics default to one 1024 by 768 PNG at 400 ms. Set
`environment.judgeViewport` to an object with integer `width` and `height`
from 320 through 1600 each. The only extra size is 1920 by 320, for visual
rubrics alone. The renderer rejects unsupported dimensions without resizing.

For motion evidence, set `environment.judgeTimeline` on a visual rubric.
Timeline v1 accepts exactly two fields. For example, a 900-pixel-high viewport
can use `{"topHeight":700,"timesMs":[400,1400,2400,3400,4400]}`.
`topHeight` is an integer from 320 to the viewport height, measured from the
top across the full width. Choose one complete sequence in milliseconds.

- `[0,750,1500,2250,3000,3750,4500,5250,6000]` samples eight equal intervals and the return.
- `[400,1400,2400,3400,4400]` samples four equal intervals and the return.

The full viewport at 400 ms appears first, followed by labeled half-scale
crops in two columns, left to right. Running CSS document animations and SVG
timelines, including nested SVGs, share each sample time. Paused elements
stay paused. One sealed PNG goes to each judge for a single assessment per
sample, including during qualification. Resuming an open batch reuses the
hash-checked PNG. The layout version, viewport, crop and times enter the
judge protocol. Missing frames or an oversized sheet fail rendering. The
45-second render budget, 2 MiB source cap and 6 MiB base64 image cap still
apply. State the sampled evidence in the brief and qualify with moving,
frozen and wrong-period controls. Discrete samples cannot prove continuity
between frames. Publish a new version and qualify it before measurement.

When motion is mandatory, name one existing weighted criterion in the visual
timeline rubric. For example, with a criterion whose ID is `pace`, set
`environment.requiredMotion` to `{"policy":"required-motion-v1","criterionId":"pace"}`.
These are the only two fields. Omit `judgeSamples` and text critical checks.
Describe the mandatory timing in the brief and the evidence for failure in
the rubric. The policy and criterion enter the judge prompt and both panel
identities. Omitting the object keeps the original weighted scoring and
protocol, including for existing timelines.

Each judge returns one JSON object with string `notes` and `scores` containing
exactly one number from 0 through 10 for every criterion. A score from 0
through 2 inclusive on mandatory motion makes that vote zero. As with a
critical text failure, any such vote makes the complete panel score zero.
All other votes use the weighted result. Each vote keeps the original
criterion shares (score divided by 10). An invalid sheet gives no vote.
An incomplete panel gives no score.

In the qualification request include a requirement with `id` equal to `criterionId`.
Link at least one moving reference in `positiveControls` and at least two
isolated timing failures in `negativeControls`. Pair the same drawing with
each applicable fault, including a freeze, wrong speed, easing or wrong
period. Keep unrelated negatives on their own requirements. Reviewers
verify isolation and coverage. The service checks the signed links before
reservation. Each judge must give motion **at least 8** on every linked
positive and **at most 2** on every linked negative, in addition to the
overall bands. These checks also apply to individual pool calibration on
these controls. The existing control counts, rendering, call budget and
frozen seat rules still apply. Change the evaluator revision, publish a
fresh version and bind a fresh qualification request to its content hash.

Browser specifications contain 1-200 `steps`, each with an `action` and a
`selector`. `fill` and `press` take a `value`; `click` needs no value.
`selectOption` selects a native select option by its exact string `value`, so
tests need not assume the option order. `expectText`, `expectValue` and
`expectCount` compare the observed text, input value and locator count.

Browser steps may set an integer `timeoutMs` from 1 to 5000. Actions use it as
their locator readiness budget and execute once; read-only assertions retry
native observations during that polling budget, followed by one final observation
if no match was found. An in-flight or final native read may finish after the
polling deadline; this is a settling allowance, not an exact timestamp check.
Each locator call uses the remaining budget, with a minimum of 1 ms for the
final observation. The outer evaluator limit still bounds the entire invocation. Without this option, actions retain their 1500 ms
default and assertions make one observation. Protected expected values and
retry decisions remain in the controller process.

The browser specification may set `timeoutSeconds` to an integer from 1 to 1200
for the entire evaluator invocation, including startup. The host validates this
before launch and caps it at the draft's time limit. Omitting it preserves the
existing limit of at most 60 seconds. Publish the action and aggregate budgets
in the task contract. `stopOnFailure: true` stops after recording the first
failed step; its default is false. Such negative results contain only the
executed prefix, while a passing result must complete every step.

`expectSize` takes `value: { width, height, tolerance? }` and compares one
element's rendered bounding box in CSS pixels, including borders and transforms.
Dimensions and tolerance must be finite nonnegative numbers; tolerance defaults
to 0.5 pixels per dimension. Missing, nonunique or unrendered elements fail.
The browser supplies the geometry, so equivalent CSS and attribute sizing are
accepted and page scripts cannot substitute a JavaScript geometry getter.

`expectBounds` takes `value: { x, y, width, height, relativeTo?, tolerance?, coordinateSpace? }`.
The default `coordinateSpace: "css"` compares one rendered bounding box in CSS pixels. Without `relativeTo`, x/y
are viewport coordinates. With a selector in `relativeTo`, they are offsets from
that element's rendered top-left corner; this does not invert its transforms.
Both selectors use native main-document CSS and must match exactly one rendered
element; Playwright selector extensions and shadow-root traversal are unsupported.
Coordinates must be finite numbers; dimensions and tolerance must also be nonnegative. Tolerance
defaults to 0.5 pixels per component. A fresh isolated browser world reads both
boxes synchronously from native layout, keeping relative coordinates coherent
during script and CSS animations. Equivalent SVG numeric spellings and translated
groups are accepted. Expected coordinates stay in the controller process.

With `coordinateSpace: "svg"`, the target must be an SVG `rect`, and `relativeTo`
must select an SVG `svg` viewport. Coordinates and tolerance are then in that
viewport's user coordinate system. The worker reads the native local `getBBox`
and both `getScreenCTM` matrices in the same isolated-world observation, inverts
the viewport matrix, and transforms the rectangle's four corners into that
coordinate system. All four corners must match the expected axis-aligned
rectangle, in any order, within the tolerance per coordinate. This accepts
equivalent local geometry, translated groups, axis-aligned reflections/rotations,
viewport borders/padding, and shared ancestor transforms; a skewed or rotated
rectangle with only a matching axis-aligned envelope does not pass. Both screen
matrices use the browser's native 2D SVG matrix interface and must be finite;
the viewport matrix must be invertible. This
checks the geometric rectangle, excluding stroke, clipping, and corner rounding;
it does not assert visibility, styling, or arbitrary SVG shape equivalence.

Accessibility checks read Chromium's accessibility tree outside candidate
JavaScript. `expectAccessibleName` requires a nonempty computed name, or compares
it exactly when a string `value` is supplied. `expectAccessibleDescription`
compares the computed description with its required string `value` (an empty
string checks that no description is present). Both require one element matched
by a CSS selector. `expectAccessibleError` requires a nonempty string `value`
and one CSS-matched control. It looks for that message in the computed
description or the accessible text of active `errormessage` relations, with
whitespace normalized and additional help text allowed. DOM descendants hidden
from accessibility do not count as error text. Use separate checks for visible
error text and invalid state when the public contract requires them. These
assertions accept equivalent markup without prescribing an attribute spelling
or the order of unrelated description nodes.

Error text alternatives use the pinned Playwright runtime in its isolated
utility world, restricted to Chromium's active error relations. The controller
checks the same control and active relations before and after readback. Native
reflection restricts the synchronous text computation to those live targets;
candidate scripts, pending timers and animation callbacks remain enabled.
ARIA element-reflection targets are resolved by browser node identity and do not
need element IDs. Temporary utility-world facades do not change the page's DOM.
Expected error text stays in the controller; it is never supplied to the page
or utility world. Runtime upgrades must rerun the worker's accessibility and
isolation regression tests because this readback uses a private Playwright API.

JavaScript checks require a callable `functionName` and 1-100 `argsCases`, each
with an `args` array and an explicit `expected` value. When the public contract
forbids input changes, set `immutableArgs` to the argument indices to preserve.
The worker checks those values independently of the returned result. Draft
validation rejects malformed cases and indices missing from any case before
publication starts reference execution.

A JavaScript check passes when every case matches, and scores 1 or 0. A check
whose answer is a test suite can instead declare `"scoring": "mutation-share"`.
Each case then hands the function a bundle of implementations, and its
`expected` value lists one verdict per implementation, `"accept"` for a correct
one and `"reject"` for a defective one (1-16 per case, at least one of each in
the check). A suite that does not accept every correct implementation, or that
cannot be loaded or run, scores 0. Otherwise its score is the share of
defective implementations it rejects, and it passes only when it rejects all
of them. A call that throws, or that returns anything but one verdict per
implementation, gives no verdict for its bundle: its correct implementations
count as not accepted and its defective ones as not caught. The evaluation
records both counts and each implementation's expected verdict and whether
the suite gave it, and attempt evidence shows them. The pinned worker is the
same for both scorings: the controller asks it once per implementation
position, each time with the unchanged bundles, so a share-scored check takes
as many browser jobs as its largest bundle has implementations, and the time
limit applies to each job. Changing a check's scoring is an evaluator change:
give it a new evaluator revision.

Repository tasks use immutable public snapshots and an isolated workspace.
The workspace holds exactly the files of the snapshot's tree, so the tree must
survive `git archive` unchanged. `text` and `text=auto` keep committed line
endings; `export-ignore`, `eol=crlf`, `ident`, `filter` and
`working-tree-encoding` would change the files, as would symbolic links and
submodules, and publication refuses a snapshot whose archive does not hold its
tree. Host-wide attribute files (the global `core.attributesFile` and the system
file) never apply to the export.
Protected evaluator code and expected observations remain outside the candidate's
view. Where submitted code must run, the trusted checker and candidate process
communicate through the supported isolated probe boundary. Candidate stdout or
exit status alone must not forge the trusted verdict. Verify resource limits,
cancellation and cleanup as part of evaluator qualification.

A repository case whose check times what it checks (a planner on budgets of
seconds) sets `environment.timingSensitive: true`; planning-class cases are
treated so without it. Its check then keeps its whole CPU ceiling for itself
while it runs, and other CPU-heavy jobs start beside it only as the measured
load allows (see benchmark operations).

In ordinary runs, a rendering's judges come from the judge pool: the
owner's list of models and efforts (`judgePool` in the benchmark settings
document, edited in Settings > Benchmarks), not a rule in code. A judge reads
private rubrics and the conditions a right answer meets, so a provider that may
train on submitted data never judges and is never calibrated (provider data
use, in benchmark operations). An entry takes seats only after it passed judge
calibration: alone, it judged every accepted and rejected control of the rubric
qualification records and scored each inside the record's bands
(`minimumAcceptedScore`, `maximumRejectedScore`); an invalid sheet or an
abstention is out of band. A visual rubric's controls are part of the
calibration of an entry whose provider is checked to see images (Claude). An
entry of another provider that judges visual rubrics is calibrated on them once
its text controls passed, and only that visual verdict decides its visual
seats: the accepted and rejected renderings with their bands are also the image
probe, since a judge that does not see the rendering cannot score both inside
them. A judge's account offers the models of its newest listing (a run's, an
inventory probe's or an earlier judge's, by the executable serving it now):
under an hour old it is not listed again, and up to twelve hours old it still
seats the judge when a refresh is refused, as the sandbox refuses a listing
under load. If no recent listing is available and local resource admission
refuses discovery, an otherwise incomplete panel waits with the resource queue.
A local resource refusal parks its preparation lane for fifteen seconds. Native
repository and browser checks use one lane, repository candidates another; text
candidates, judges and local answer comparisons use the third. A queued or
running checker cannot occupy the other lanes, a repository candidate waiting
for CPUs keeps no judge waiting, and a check stops counting as preparation once
its native workload has actually been admitted. All lanes obey the same native
CPU, memory and timing limits. Already admitted jobs continue; a completed job
can wake any lane early. One job probes admission after either event, and successes widen
preparation until the available capacity is filled. Another refusal parks its
lane again, without cycling through its cells. The saved answer is kept,
including in no-replay runs;
temporary discovery failures do not mean the judge is unavailable. A rendering
gets one calibrated judge per lab (Anthropic, OpenAI
and xAI, by provider), the roomiest account first (usage left in the windows
the model draws on, the last good read when the current one fails), up to three
(owner, 10-18, after BuseyBench's fixed three-lab ensemble): a judge of a
candidate's own lab, or the candidate's own model, may sit, its score diluted
by the other labs', and the rendering evaluation is marked `sameVendor` or
`ownModel` (aliases and context window variants resolved, so `opus[1m]` is
`opus`) so boards can show or leave out those scores. Who wrote the case keeps
nobody from judging it, on one condition: at least two judges of the panel are
no model of the case's authors (provider and concrete model, whatever the
effort), so the score is balanced. The author's model takes one seat at most,
and only beside two such judges; its panel is marked `authorModel`. With one
other judge offered the author's model takes no seat, and the rendering waits
for a second. With fewer than three labs offered, other distinct
calibrated models of the seated labs fill the panel to three when available.
Two eligible models can still judge when no third model is eligible, and the
evaluation is marked `reducedPanel`; with fewer than two judges a rendering
stays unjudged (pending review, with the panel's reason). Each seat
runs at its entry's effort, which its account must offer, and a judge turn has
ten minutes for its sheet (Grok 4.7 high takes two to three). The ordinary panel's
recipe (`three-lab-v1`) and the labs it seated enter its protocol and its hash,
so its scores never compare with earlier panels, and the hash names them
instead of the seated judges: the calibrated seats rotate by usage, so one
recipe, panel size and set of labs is one ruler. Calibrations count for their
own recipe (`strong-pool-v1`). A qualification or preregistered workflow panel
names its own seats and is not subject to this rule.

A judge sits whatever else its account is doing: its turn is a session of its
own, and the operator's chats on the same account change neither its answer
nor its pace, so a panel never waits for an account to fall idle. An account
that is signed out seats nobody and is asked for nothing: only an enabled
account with a sign-in its provider takes is listed for judges, candidates or
a chat's model list.
An ordinary open panel retains paid votes
and can replace unfilled seats with currently eligible judges; qualification
and preregistered workflow panels keep their exact seats. A judge of an
ordinary panel that fails on its own (no score sheet that can be read, a
request its provider refused, a selection its runtime would not take) gives its
seat to another calibrated judge, and its run asks again by itself. When
nobody can take the seat, the panel settles with the judges it has while two
remain that are no model of the case's authors, and its evaluation is marked
`reducedPanel` so boards can show or leave out those scores. A judge at its
own usage limit that could only stand in for such a seat does not hold it. A
seat whose own judge hit its usage limit, when no account offers its model and
nobody ready can take it, waits for the first reset after which more judges
can sit. With fewer than two judges left, the panel waits for any reset that
seats two. A stale sandbox check is renewed before either wait. An abstention
on unresolved critical checks is still a verdict, and a turn an interruption
cut off asks the same judge again. Waiting answers take
turns by their last scheduling opportunity, and a selected panel reserves preparation
capacity before fresh candidate work can use it.

For retained benchmark answers, judge preparation stops after five minutes
without a completed judge call,
unless a durable in-flight turn needs completion or reconciliation. The
ten-minute turn budget also bounds dispatch and status/event reads, with a
15-second observation grace period before cancellation and cleanup. A running
run whose judge queue makes no progress for ten minutes pauses through normal
run control and records the wait reason. Known subscription-quota waits and
paused time do not count; completed judge calls keep a progressing backlog
open. These controls preserve answers and votes, never manufacture a score,
and do not repeat candidate generation.

Attempt evidence includes a diagnostic history for operational refusals and
failures. It records the original cause, stage, judge identity, correlation
IDs and available resource measurements before a retry or stop replaces the
current reason. Of a judge account's model list it records the models the
judge pool names; what the runtime cannot select among the account's other
models says nothing about a panel. Reason changes are saved atomically with
the attempt. History survives retries, cancellation and application restarts;
consecutive identical observations share a count and first/last timestamps.
Pages bound reading, not retention. Only operational metadata is copied, with
credential redaction; answers and judge replies remain in their existing
evidence records. A failed history write is reported as an error rather than
silently discarded.

Open **Diagnostic history** in attempt evidence to inspect or refresh it.
Pending blind reviews hide identifying messages until **Show technical
details** is selected; revealing them disables anonymous human scoring in
that view. Existing overwritten causes cannot be reconstructed retroactively.

A text rubric's critical checks (`environment.criticalChecks`, policy
`critical-text-v1`) need from each judge a verdict and a reason for every
condition. A fail must quote the violation from the response. A pass may carry
no quote, since a condition the response meets by leaving something out has
nothing to quote, but a sheet that passes anything must quote the response
somewhere: passes without a single quote in the sheet are no verdict. Every
quote a judge gives must occur in the response, or the sheet is invalid.
Judges copy rendered text, so the comparison ignores case, white space,
Markdown emphasis and code marks, and typographic quotes and dashes, and an
ellipsis may join pieces of the response that occur in order; other or
reordered words are no quote. Each
judge evaluation records its quote-less passes (`quoteLessPasses`, split into
conditions that read as omissions and the others), and the app log names the
judge model, so their share can be watched. A failed condition scores that judge zero; an unknown one
makes it abstain. The judge instructions still ask for quotes on a pass, so the
judge protocol and its hash stayed the same when the parser began accepting a
pass without one, and when it began accepting quotes copied from the rendered
response. The judge prompt's opening form names the checks beside the scores
and notes, and its closing line asks for all three (a new protocol hash, so
judgments from before compare apart). An ordinary panel also reads a sheet
that says the same thing in another shape: one stray closing brace after it,
or the sheet split into objects one after another whose shared members agree
(scores and notes, then the whole sheet), or checks listed as entries that
each name their condition id. An object closed early and continued, prose or
a fence around the sheet, conflicting members, and more than four quotes stay
invalid; a frozen panel reads only the declared sheet.

Ordinary critical panels distinguish a missing required part of the answer
from unavailable evidence. A judge evaluates the entire requirement; listed
failure examples are not exhaustive. It quotes the relevant incomplete passage
and explains a mandatory omission as a failure, while genuine uncertainty
about the supplied sources remains an abstention. Stored unknown verdicts are
never converted to zero automatically. Resuming with changed judge instructions
starts a separate panel on the retained answer; valid votes are reused only
when both the scoring prompt and renderer match. Frozen calibrated panels keep
their original instructions.

If an older run lost its stored answer while saving a summary, resume recovers
only the original answer from its sealed evidence file. The file must match
the stored hash, attempt and session. Missing or invalid evidence reports an
error instead of silently skipping the unfinished panel. Recovery preserves
the seal, session and previous evaluations and makes no new candidate call.
Judge failures retain a provider's nested error message, so an RPC wrapper
such as `Internal error` does not conceal a refusal or access error.

A rubric whose criteria vary between asks (a likeness, say) may set
`environment.judgeSamples` to 3: each seat of its ordinary panel then judges
the rendering three times, and the seat counts once, as the median of its
three scores. It triples the judge calls, so it is off (1) unless a rubric
asks for it, and it is refused with critical checks or a frozen panel. The
samples enter the protocol hash, so sampled judgments compare apart.

Rubric tasks can freeze judge seats for qualification, measurement and research
in `environment.judgePanel`, with `recipe: "frozen-native-panel-v1"` and a
`judges` array of two or three complete
configurations. Each seat pins its account, model, effort, fast mode, billing
mode, native text profile and inventory revision. The rubric needs 1-32 distinct
criteria with finite positive weights. A model of the case's authors may
occupy a seat while two seats are no author's model. A draft whose panel does
not keep those two is not published, and such a panel of a case published
earlier judges nothing (no qualification, no preregistered research); the
case's ordinary runs are judged by the ordinary panels as before. A
candidate's own model keeps its seat, since the
panel never changes: the other seats dilute its score and the evaluation is
marked `ownModel` (and `sameVendor` or `authorModel`), as on an ordinary
panel, so boards can show or leave those scores out. A null effort is allowed only when the model offers no effort
selection; it never means a moving default. Fast mode is always pinned off:
no benchmark candidate, judge or campaign lane may ask for it, and a session
that acknowledges no fast mode (a model without one, such as Sonnet) counts
as off during session setup, dispatch and grading. A missing control does not
acknowledge a request for fast mode on. Before each frozen judge call the
runner checks availability and the pinned runtime. It never substitutes
another judge for a frozen seat.

For a single-step rubric, declaring a panel still leaves ordinary ratings on
the current eligible judge pool. Calibration pins do not block ordinary
scoring of a retained answer. Set `RunRequest.judgePolicy` to
`"frozen_when_declared"` to use the declared seats for every such rubric in
the run. Omit the field for ordinary ratings. Objective cases, rubrics without
a panel and workflows retain their existing rules. The choice persists when
the run resumes or grows. Ordinary ratings alone cannot certify a selector.
Certification requires the qualified protocol and evaluator revision on every
repetition, along with the other held-out evidence requirements.

Text panels accept verified native text providers; visual panels additionally
require image support. Complete votes must come from distinct registered seats
and sessions in the same batch. This binding is separate from the historical
display protocol hash. Frozen judges must return a JSON score sheet covering
exactly the declared criteria, each between 0 and 10; malformed or out-of-range
scores abstain. Freezing seats alone does not qualify a rubric.

Rubric qualification also registers `rubric.minimumAcceptedScore`,
`rubric.maximumRejectedScore` and `rubric.maxJudgeCalls`. The budget must cover
every control/seat pair and cannot exceed 384 calls. The native service reserves
the immutable first request and runs the same rendering, prompt, judge execution
and scoring path used for candidate answers. It returns the reserved record
while calibration continues; the qualification details poll progress. Every
judge must meet the registered score band on every control. At least two accepted
and two rejected controls must actually reach the panel; format rejection alone
cannot establish semantic calibration. Failed or incomplete panels stay failed.

Control evidence, session identities, partial usage and rendering artifacts live
in qualification storage and never create model attempts, training observations
or leaderboard entries. Revocation stops further judge calls and cancels an
active calibration turn. A control the local sandbox or busy judges refuse
before anything graded it waits and asks again; that refusal is no verdict.
Restart leaves a first qualification without a verdict interrupted, and the same
request resumes it: objective controls run again on the current evaluator, while
a calibration keeps its settled panels. Restart seals one whose open control
already asked a judge as failed without replaying it; unknown usage remains
unknown. These controls establish
agreement on the reviewed examples, not independence, empirical task difficulty,
universal grader reliability or permission to deploy a selector. Research fits
and promotion registration verify that rubric labels and qualification controls
use the current published panel, scoring prompt and renderer. Human overrides
cannot inherit that calibration.

Bounded rubric workflows require a frozen panel. Intermediate steps execute
without the final rubric or judge calls; the panel scores only the root's final
answer. The panel's own-model marks cover every contributing requested and
acknowledged worker, and research policies check every available worker before
reservation.
The execution budget reserves all steps plus the exact number of final judges.
Each judge has a separately frozen 180-second turn limit. The root execution
clock ends before judging, so executor utility remains based on generation time
and generation cost. Reports record judge calls, durations and costs separately,
retaining unknown costs. Objective campaigns retain their existing protocol and
serialized hashes; rubric campaigns use a distinct frozen-panel report recipe.

Rubric evaluation records the exact judge identity, protocol and evidence. A
judge that accepts a consequentially wrong control is not qualified by wording
changes alone. Qualification campaigns require their own bounded authorization.

## Versions, execution and evidence

Saving a draft does not change a published version. Publication validates the
manifest and applicable reference checks, then seals a content-addressed version.
Revisions and reevaluations preserve the earlier evidence instead of overwriting
it. Changing a task invalidates any qualification that is not explicitly bound
to its new public contract and evaluator.

Freeze the candidate provider, concrete model, native effort, runtime, repetitions
and limits before starting a run. A run records its author rule as
`authorPolicy` at admission; a run admitted before own cells were measured
keeps leaving them out, including when it resumes or grows. Missing
measurements, infrastructure failures and unsupported configurations are explicit
states, not automatic failures or free execution. Preserve every planned outcome.

Temporary provider rate limits, overloads and automatic quota waits produce a
short warning notification, not a persistent operator-attention banner. Their
diagnostics remain in attempt history; an older actionable failure stays visible
even when a newer transient warning occurs. The compact activity strip groups
active repetitions under one test name, with separate attempt indicators, clocks
and step progress. Provider, model and effort remain in the run header and the
detailed workflow view.

The leaderboard lists each combination of provider, model, effort and fast
mode once, and every row names its effort and fast mode: they are what a
selection chooses, so each is scored only from its own cells. Accounts,
execution profiles, billing and runtime revisions belong to its run evidence
and never create another row. An omitted effort is the default and an omitted
fast mode is off. A moving vendor alias retains the reported model generation.
The model page shows one score and history for that row across all its tests.
Each test contributes its newest scored cell, retaining one
run's configuration and repetitions together. Repeated tests count once,
infrastructure errors do not erase measured results, and scores are never
selected for being higher. Execution conditions remain in individual evidence.
An explicit runtime refresh within the same run and requested configuration
preserves completed repetitions in that cell, so model and configuration
coverage agree. Separate requests, billing modes and execution profiles still
cannot fill each other's repetitions; strict comparison keys retain runtime pins.
Coverage labels count measured tests against the full eligible pool; hover
details separate passed, not passed and untested cases. Scores with incomplete
coverage are preliminary; untested cases are not failed cases. Speed and cost
percentages compare solved cases with their best measurements and are not test
pass rates. Speed compares a solved case with the fastest solve of that case
measured in the same recorded admission band: no CPU-heavy job beside it, one or
two, or three or more, by the most loaded of the cell's repetitions; a
repetition without a recorded admission (one measured before admissions were
recorded, or recovered after a restart) puts its cell in a band of its own. A
workflow takes its most loaded step's admission. A cell alone in its band sets
that band's record. Cost compares with every solve
of the case, and a solve that reported no spend at all sets no cost record.

The price and context columns come from the model catalog: dated vendor facts
resolved at each row's measurement time. The context column shows the window
the model ran with in its harness and, when the vendor's API offers more, that
larger window beside it. The Codex CLI serves 272K by default; the benchmark
policy raises it to the CLI's ceiling of 872K from 2 November 2026, against
1.05M on the API. The Grok CLI serves 256K against 500K, and Claude Code runs
its models at their native windows. List prices are the standard-rate tier:
OpenAI bills a prompt over 272K input tokens at 2x input and 1.5x output for
the whole request and xAI bills 2x from 200K prompt tokens, which the catalog
notes in each row's source but boards do not model.

The model chart uses one history recalculated against the current pool, with
each observation anchored to its original measurement date. Runs without scored
results add no observation and cannot extend the chart's time range. Original
dated reports remain in the evidence API; the model page does not switch between
scoring methods or fall back to a different method when no current-pool result
exists.

The runner commits decision inputs before dispatch. Workflow steps retain their
declared entry state and preceding reports. Retry or recovery must not recreate
a decision from a later answer or silently replay an ambiguous accepted turn.
Step records are dependent trajectory evidence, not additional independent tasks;
the final task score must not be copied into intermediate rewards.

Research workflow runs can freeze a learned, persona-prior or fixed-worker
policy using `benchmark_preview_workflow_policy` and
`benchmark_start_workflow_policy`. The request names a saved fit, its exact
candidate runtimes and accounts, preference order, quality floor, root versions,
repetitions and an explicit execution/time budget. These runs are serial and
cannot add cases or change concurrency after admission. Selection checks current
availability at each step, commits the shared executor decision before execution,
and preserves explicit fixed-worker pins. A learned abstention uses the declared
available preference order. Quota or worker refusals terminate the trajectory
without silently moving accounts or retrying the worker.

`benchmark_get_workflow_trace` reads a root attempt with verified step inputs,
selection decisions and actual per-step attempts. The root retains summed worker
usage and durations; its start/end timestamps separately bound whole-trajectory
wall time. A mixed-worker result has no single observed executor and does not
enter individual-worker leaderboards, training exports or ordinary selection
evidence. These research runs are not a preregistered comparative promotion
campaign by themselves and do not authorize learned routing.

## Analysis, exports and selection

Leaderboard views and exports read the common service evidence. Development
examples stay outside rating and training pools. Complete compatible repetition
cells are required for supported comparisons; absent usage remains unknown.

Exports contain public decision features, pseudonymous candidate/account
identities and separately labeled outcomes. An author's own cell carries
`authoredByCandidate` and is otherwise a cell like any other: owed, observed
and rewarded with its measured score. Protected
evaluator contents are not inference features. Held-out data requires explicit
export scope. Export files remain private local artifacts even when their schema
is documented publicly.

Learned fits and reports are research artifacts. A fit or a
positive isolated comparison does not authorize production dispatch. Promotion
requires qualified independent coverage, frozen baselines and a preregistered
evaluation, resource accounting and complete workflow verification. Explicit
model pins and current worker availability remain binding at dispatch.

## Research workflow campaigns

Research workflow comparisons can be frozen through
`benchmark_freeze_workflow_campaign`, then explicitly started, paused, resumed
or cancelled through `benchmark_control_workflow_campaign`. Freezing makes no
provider calls. The immutable plan binds the fit, candidate settings/accounts,
unused held-out families, every policy, repetitions, budgets, execution order
and report recipe. Learned, training-aggregate, persona and every fixed-worker
policy run as separate complete trajectories in the same campaign. Omitted
`parallelism` keeps legacy serial behavior and serialized identities. An explicit
bound (any integer from 1) is immutable; concurrent campaigns admit in frozen order,
refill collected slots and retain the shared provider/account limits. Steps
within each trajectory remain sequential. Reports collect in frozen order,
regardless of completion order. New v4 campaigns take each step's decided
worker when the step starts and give it back when it ends; waiting for that
slot is recorded and excluded from the whole-workflow clock. `accountSlots`
freezes the calls one account runs at once (any integer from 1; default four). Saved v3
campaigns keep reserving every selectable worker account before the clock, and
saved v2 campaigns retain their original queue-inclusive timing. A campaign may
reuse the families of a cancelled campaign only; its plan then lists those
campaigns in `supersedes`, and its report is a repeat measurement rather than
an unseen-holdout claim.
See [campaign operations](benchmark-operations.md#6-preregister-a-held-out-workflow-comparison)
for reservation, pause and timing semantics.
The aggregate order uses equal-group mean utility on common cases from the
fit's saved training snapshot. Its order is checked before admission.

Related versions cannot be run outside the registered campaign. Campaign child
runs cannot be extended, replaced, manually rescored or resumed independently.
Stopping the app pauses the campaign; explicit resume preserves its first
attempts and never replaces an uncertain or failed trajectory. An unscored
trajectory pauses the series; resuming can finish the remaining cells but cannot
make that missing first measurement disappear.

`benchmark_workflow_campaign_report` requires all planned first measurements.
It compares whole trajectories with equal group weights, paired group bootstrap
intervals, best-fixed reselection within each resample, and a hindsight upper
bound over the registered policies. New concurrent step-admitted plans freeze
the `quality_weighted_relative_execution_elapsed_excluding_account_slot_wait_v1`
metric: whole workflow elapsed time minus validated persisted admitted-step
account-slot waits. Selection, orchestration, and interruptions remain included;
uncommitted waits are not subtracted. The first trajectory snapshot freezes raw
elapsed time, excluded wait, and execution elapsed time, also exposed in the
report's `timing` records. Invalid or missing timing prevents a new-contract
report; its first outcome is retained with a timing error. Existing plans,
including older v4 plans, retain raw wall-time utility, and saved reports are
never recalculated. Serial plans also retain their existing timing contract.
Cost remains the reported generation cost. Missing weighted resources prevent
a complete utility comparison. Reports and traces remain private local data.
Exploratory intervals do not establish qualification or authorize promotion.

Schema-2 workflows give each step its own role, work class and time allowance.
A campaign over steps of several classes names the fitted model for every step
class; all its cases share one step class sequence and every class model uses
the same utility weights. `benchmark_campaign_deployment` returns what a
campaign evaluated, computed from its frozen cases: one shared contract, or the
exact step-by-step trajectory with its root wall budget. A promotion rule
acknowledges that projection unchanged, and qualification covers the training
versions of every class model. A trajectory certificate names each step's
contract and class model and authorizes only that exact sequence. A wave root
that plans the same steps finds it, and each later step uses the model
certified for its own position. The root holds that authority for its own
step even when later steps never run. A single task, a step that departs from
the plan, or a lineage longer than the certified sequence keeps its prior or
explicit pin. Without a trajectory certificate, a certificate of one contract
covers each step until the role or class changes.

For repository training intended to transfer to cumulative workflows, declare
`environment.nativeRepositoryRecipe = "repository-cumulative-v1"` together with
`environment.nativeBudgetRecipe = "native-root-wall-budget-v1"`. Individual
training tasks also require an explicit initial entry. The native runner creates
and persists the actual initial repository artifact and wall-budget lease before
dispatch; do not author either runtime record into a draft. Recovery uses that
saved context without renewing its budget. The declared recipe gives training
and frozen workflow steps the same public execution scope before those runtime
artifacts exist. Older manifests without this declaration retain their original
scope and collection behavior. A single class certificate still requires matching
roles, permissions and limits across its training tasks and workflow steps.

## Class selection in ordinary chats and waves

Once a work class has an active certificate, the newest one chooses for every
ordinary chat and wave of that class: its class model scores the available
candidates matching its trained provider, model, reasoning effort and speed
mode, and the selected one above the certificate's quality floor runs.
Interactive choices retain their own execution profile, billing information
and runtime revision, including unknown values. The benchmark runtime used as
evidence is not an attestation of the interactive session's isolation. Known
runtime conflicts and ambiguous evidence matches cannot select a worker.
This applies whatever the agent's
role, prompt or tools, so it reaches beyond the exact contract the campaign
evaluated. An explicit model pin or a bound session target stays binding. When
the class has no certificate, or its model abstains (no trained candidate is
available, or none reaches the floor), the preference order from Routing chooses
and the decision records why. Revoking a certificate exposes the next newest
active certificate, if one exists; with none, the class returns to that order.
`benchmark_class_policies` reports each class's certificate, or
the qualified training and held-out cases, fits and campaigns it still lacks;
Routing, the agent page and the chat hint show the same state.

## Learned selection recipe

New fits use a joint selection head trained against soft distributions of
measured candidate utility. Repeated rewards and the declared quality, speed
and cost weights determine those targets; masked observations are excluded,
not replaced with failures. Training gives related cases equal group weight.
Quality estimates remain separate and enforce the minimum quality floor.
The selector uses local public-task features and a linear selection head.
It does not train the candidate language models or evolve complete workflows.

The `family-weighted-softmax-kl-v1` recipe has its own immutable fit identity.
Existing `family-weighted-ridge-v1` fits keep their original predictions and
serialized form. A new fit requires its own evaluation and promotion; changing
the learning recipe does not activate a policy or reinterpret old campaign
results. Selection probabilities describe preference among available eligible
candidates, not calibrated probabilities of task success.

## Verification and maintenance

Follow `AGENTS.md` for source checks, tests and Windows runtime validation.
Exercise the affected path through the actual application when service or UI
behavior changes. Keep task-specific evidence and lifecycle checkpoints in the
private local store. Repository documentation should describe the application
contract and template rules, without identifying private tasks or disclosing
their solution mechanisms.
