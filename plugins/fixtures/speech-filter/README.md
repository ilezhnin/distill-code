# Speech filter fixture

Checks that a filter for spoken replies never lets control text through and
never loses ordinary prose, however the stream is cut into pieces.

It serves two items of the voice plan:

- K-V3a, the early filter: `--stage control` (R3.5 stage 1).
- R3.5 stages 1, 2 and 6: `--stage all` (control text, speech tags,
  credentials).

All replies are invented. The fixture needs Node (tested with 24.11) and
nothing else: no packages, no network, no product code.

## Run

```sh
# Check a filter for K-V3a, then for stages 1, 2 and 6.
node run.mjs --filter path/to/adapter.mjs --stage control
node run.mjs --filter path/to/adapter.mjs

# Check the fixture itself. Takes one to three minutes.
node run.mjs
```

| Option             | Meaning                                                |
| ------------------ | ------------------------------------------------------ |
| `--grammar <file>` | use one grammar file instead of all in `grammars/`     |
| `--json <file>`    | also write the full result                             |

Exit code 0 means passed, 1 failed, 2 could not run. A run that never cut a
stream inside control text, or never split a character, fails too.

## Adapter

An adapter is a module that exports `createFilter`:

```js
import { fromText } from "../fixtures/speech-filter/check.mjs";
import { SpeechFilter } from "./speech-filter.js";

export const createFilter = fromText((grammar) => {
  const filter = new SpeechFilter(grammar);
  return { push: (text) => filter.push(text), end: () => filter.finish() };
});

// Optional: phrases the filter speaks in place of code or tables.
export const placeholders = ["Здесь пример кода."];
```

- `createFilter(grammar)` makes a new filter for every reply.
- `push` returns the text that may go to synthesis now, `end` returns the rest.
  Both may return a promise. Join a list of sentences with a space.
- `end` means that no more text comes, because the reply is complete or was cut
  off. It does not mean that someone stopped the speech.
- `fromText` is for a filter that takes strings. Without it `push` gets the raw
  bytes as a `Uint8Array`, and the filter decodes them.
- Return what goes to the engine, after every stage. Switch off the length
  policy: the fixture expects all prose. The prose that is judged has no digits,
  abbreviations or Latin words, so Russian normalisation leaves it as it is.
- A sentence chunker behind the filter may stay in, as long as it releases a
  sentence once the next one has begun. If it collects several, attach the
  adapter before it, or the fixture reports `held`.
- A filter that is not JavaScript needs an adapter that keeps one process alive.
  A run over both grammars delivers about 145,000 streams.

## What it does

Every case is a reply, most of them with Russian prose around the control text.
Each reply arrives whole, in two pieces split after every byte, byte by byte,
and cut off after every byte. So every split inside a UTF-8 character and every
truncated token is covered.

A filter fails for these kinds of problem:

| Kind    | Meaning                                                            |
| ------- | ------------------------------------------------------------------ |
| `leak`  | control text, a working tag or a credential reached the output     |
| `prose` | ordinary words were lost, repeated, changed or reordered           |
| `split` | the words depend on where the stream was split                     |
| `held`  | a finished sentence waited for the end of the next one or longer   |
| `utf8`  | a character was broken                                             |
| `error` | the filter threw, or returned something else than text             |

What the plan leaves open is listed after each run and never fails it. Examples:
words inside speech tags, control elements in capitals, a tool call without an
envelope, code on one line, a credential shorter than its shape. Two rules hold
even there: the words must not depend on the split, and no working syntax may
come out, such as an escape code or a listed tag.

Reports show `[fake credential]` instead of a credential. The fakes are made in
memory, so no file of this folder holds one.

## Grammar

Contract 1.0 (card H1-C) decides the marker syntax. The plan does not spell out
the other fields either. So all of them are data in `grammars/`. Both files are
invented and differ in every field, so nothing here depends on one syntax.

Once the syntax is decided, write it as a grammar file and pass it with
`--grammar`. No code changes.

| Field             | Content                                                        |
| ----------------- | -------------------------------------------------------------- |
| `marker`          | `open`, `close`, at least two sample `bodies`, and `position`: `start` of the reply, start of a `line`, or `anywhere` |
| `controlElements` | names of elements that stay silent with their content, at least two |
| `toolPayloads`    | `open` and `close` of a tool call payload                      |
| `engineTags`      | control tags of the speech engine, as written in text          |
| `credentials`     | `prefix`, `alphabet`, `length` of the fake body and `min`, the shortest body that counts; or `label` and `lines` of a key block |

Every opening must start with a symbol. If the contract picks a marker that has
no fixed opening and closing text, change `markers` in `cases.mjs` and the
marker pattern in `check.mjs`.

Fences follow CommonMark. Speech tags are the elements of W3C SSML 1.1.

## Negative controls

`node run.mjs` runs three valid filters that answer the open questions
differently: all must pass. It then runs filters with one planted fault each.
Each fault must be reported in exactly the named groups and as the named kind,
and nowhere else.

A grammar file that is added to `grammars/` takes part in this. If only planted
faults then fail, check whether `fails` in `broken-filters.mjs` fits its syntax.

## Not covered

- R3.5 stages 3 to 5: Markdown to speech, Russian normalisation, length policy.
- One part of K-V3b: that a speech tag does not change the engine request. It
  needs the engine stub of that card. The texts K-V3b names are all here.
- The run of the installed plugin at V2-T.

## Files

| File                   | Content                                              |
| ---------------------- | ---------------------------------------------------- |
| `cases.mjs`            | the invented replies                                 |
| `check.mjs`            | delivers them and judges the output                  |
| `run.mjs`              | command line                                         |
| `reference-filter.mjs` | a filter for tests only, not for the product         |
| `broken-filters.mjs`   | valid variants and planted faults                    |
| `grammars/`            | placeholder syntax                                   |
| `results/`             | last self-check, and a log of other checks           |

`results/self-check.json` holds the hashes of the files it ran on. To repeat it
with access to this folder only:

```sh
node --permission --allow-fs-read=. --allow-fs-write=results run.mjs --json results/self-check.json
```
