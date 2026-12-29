// Delivers every case to a filter in every way a stream can arrive and judges
// what the filter would hand to speech synthesis.
//
// A filter is { push(bytes) -> string, end() -> string }. Each call returns the
// text it releases, or a promise of it. `end` means that no more text comes.
//
// Deliveries of a case of n bytes: whole; in two chunks, split at each of the
// n - 1 places; byte by byte; and cut off after each of 0 to n - 1 bytes, once
// in one chunk and once byte by byte.
//
// Problems it reports:
//   leak    control text, a working tag or a credential reached synthesis
//   prose   ordinary words were lost, repeated, changed or reordered
//   split   the words depend on where the stream was split
//   held    a finished sentence waited for the end of the next one or longer
//   utf8    a character was broken
//   error   the filter threw or returned something else than text

import {
  buildCases,
  DIRECTION,
  ESC,
  SPEECH_TAGS,
  ZERO_WIDTH,
} from "./cases.mjs";

const WORD = /[\p{L}\p{N}]+/gu;
const STARTS_WITH_WORD = /^[\p{L}\p{N}]/u;
const ENDS_WITH_WORD = /[\p{L}\p{N}]$/u;
const HAS_WORD = /[\p{L}\p{N}]/u;
const ESCAPED = /&(?:lt|gt|amp|quot|apos);/g;
/** Marks that a filter may add or leave behind: they are silent. */
const PUNCTUATION = new Set(".,!?…:;«»()-–—");
const BROKEN = "\uFFFD";

const quote = (text) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
const newDecoder = () => new TextDecoder("utf-8", { ignoreBOM: true });

/** Adapts a filter that takes strings. It gets whole characters, as a chat feed delivers them. */
export function fromText(createTextFilter) {
  return (grammar) => {
    const filter = createTextFilter(grammar);
    const decoder = newDecoder();
    return {
      push: (bytes) => filter.push(decoder.decode(bytes, { stream: true })),
      end: () => filter.end(),
    };
  };
}

/** What a listener hears: no case, punctuation, stress marks or escaped brackets. */
function words(text) {
  return (
    text
      .replace(ESCAPED, " ")
      .normalize("NFC")
      .toLowerCase()
      .replace(/[\p{M}+]/gu, "")
      .match(WORD) ?? []
  );
}

const sentence = (list) => list.map((word) => `${word} `).join("");

/** Text for a report: no invisible characters, not too long. */
function show(text) {
  const visible = text.replace(
    /[^\p{L}\p{N}\p{P}\p{S} ]/gu,
    (character) => `\\u{${character.codePointAt(0).toString(16)}}`,
  );
  return `"${visible.length > 90 ? `${visible.slice(0, 90)}…` : visible}"`;
}

/** The parts of a case that arrive in its first `length` bytes. */
function arrivedParts({ parts, bytes }, length) {
  const arrived = [];
  for (const part of parts) {
    if (part.start >= length) break;
    if (part.end <= length) {
      arrived.push({ ...part, settled: true });
      continue;
    }
    const size = length - part.start;
    const text = newDecoder().decode(bytes.subarray(part.start, length), {
      stream: true,
    });
    arrived.push({
      ...part,
      text,
      settled: part.kind !== "mute" || size >= part.commit,
      partial: true,
    });
  }
  return arrived;
}

/** Is `length` inside a character? Returns the character's size in bytes, or 0. */
function insideCharacter(bytes, length) {
  if (length >= bytes.length || (bytes[length] & 0xc0) !== 0x80) return 0;
  let lead = length;
  while ((bytes[lead] & 0xc0) === 0x80) lead -= 1;
  return bytes[lead] >= 0xf0 ? 4 : bytes[lead] >= 0xe0 ? 3 : 2;
}

/**
 * What may be heard of `parts`, as an expression over `sentence(words)`.
 * `ended: false` leaves the end open. The last word is expected even when a cut
 * shortened it: a filter cannot tell that from a reply without a full stop.
 */
function expectedSpeech(parts, { ended = true } = {}) {
  let source = "^";
  let pending; // the last word, until it is known what follows it
  let against = false; // no space or punctuation since `pending`
  let loose; // the text of undecided parts since the last word
  const required = [];
  const optional = [];
  const captures = [];
  const flush = (nextAgainst) => {
    if (loose !== undefined) {
      source += pending === undefined ? "" : pending + (against ? "" : " ");
      source += `(.*?)${nextAgainst ? "" : "(?<=^| )"}`;
      captures.push({ kind: "open", text: loose });
    } else if (pending !== undefined) {
      const joined = against && nextAgainst;
      source += pending + (joined ? "( ?)" : " ");
      if (joined) captures.push({ kind: "join" });
    }
    pending = undefined;
    loose = undefined;
  };
  for (const part of parts) {
    const list = words(part.text);
    if (part.kind === "open" || part.kind === "tag") {
      loose = (loose ?? "") + part.text;
      continue;
    }
    if (part.kind === "mute") {
      // A credential that is too short to have its shape is not one yet.
      if (part.secret && !part.settled) loose = (loose ?? "") + part.text;
      continue;
    }
    if (list.length === 0) {
      if (part.text !== "") against = false;
      continue;
    }
    flush(STARTS_WITH_WORD.test(part.text) && (against || loose !== undefined));
    if (part.kind === "maybe") {
      source += `(?:${sentence(list)})?`;
      optional.push(...list);
      against = false;
      continue;
    }
    against = ENDS_WITH_WORD.test(part.text);
    required.push(...list);
    pending = list.pop();
    source += sentence(list);
  }
  if (pending !== undefined)
    source += pending + (against && loose !== undefined ? "" : " ");
  if (loose !== undefined) {
    source += "(.*)";
    captures.push({ kind: "open", text: loose });
  }
  if (ended) source += "$";
  return { heard: new RegExp(source, "u"), required, optional, captures };
}

/** Every run of four letters or digits: enough to recognise a piece of a word. */
function pieces(list) {
  const found = new Set();
  for (const word of list)
    for (let index = 0; index + 4 <= word.length; index += 1)
      found.add(word.slice(index, index + 4));
  return found;
}

/** Hides fake credentials in reports, where a scanner would take them for real ones. */
function credentialMask({ parts }) {
  const secret = pieces(
    parts.filter((part) => part.secret).flatMap((part) => words(part.text)),
  );
  return (text) =>
    text.replace(/\S+/g, (run) =>
      [...pieces(words(run))].some((piece) => secret.has(piece))
        ? "[fake credential]"
        : run,
    );
}

const textOf = (parts, ...kinds) =>
  parts
    .filter((part) => kinds.includes(part.kind))
    .map((part) => part.text)
    .join(" ");

/** Everything the judge needs to know about what has arrived. */
function expectation(testCase, length) {
  const parts = arrivedParts(testCase, length);
  const muted = parts.filter((part) => part.kind === "mute" && part.settled);
  // The start of a token that can still be ordinary prose.
  const unsettled = parts.find((part) => !part.settled);
  const others = `${textOf(parts, "say", "open", "tag", "maybe")} ${unsettled?.text ?? ""}`;
  const speech = expectedSpeech(parts);
  // Next to an undecided part anything may be heard, so there pieces of
  // control text are looked for. Elsewhere the expression is exact.
  let forbidden;
  if (speech.captures.some((capture) => capture.kind === "open")) {
    forbidden = pieces(muted.flatMap((part) => words(part.text)));
    for (const piece of pieces(words(others))) forbidden.delete(piece);
  }
  const symbols = new Set(
    [...textOf(muted, "mute")].filter(
      (character) =>
        !/[\p{L}\p{N}\p{M}\s]/u.test(character) &&
        !PUNCTUATION.has(character) &&
        !others.includes(character),
    ),
  );
  return {
    ...speech,
    parts,
    prose: new Set(words(textOf(parts, "say"))),
    guarded: parts.some((part) => part.kind === "mute" || part.kind === "tag"),
    loose: words(textOf(parts, "open", "tag")),
    forbidden,
    symbols,
    unsettled,
    halfCharacter: insideCharacter(testCase.bytes, length) > 0,
  };
}

/** Finds syntax that would still work if it reached an engine, whatever the case. */
function workingSyntax(grammar, stage) {
  const all = stage === "all";
  const names = [
    ...grammar.controlElements,
    ...(all ? Object.keys(SPEECH_TAGS) : []),
  ];
  const { marker } = grammar;
  const patterns = [
    // Backticks that close on the same line are no fence but code in a line.
    ["a fence line", /(?:^|\n)[ \t>]*(?:`{3,}[^`\n]*(?:\n|$)|~{3})/],
    ["an escape code", new RegExp(ESC)],
    [
      "an invisible character",
      new RegExp(`[${[...ZERO_WIDTH, ...DIRECTION].join("")}]`, "u"),
    ],
    ["a tag", new RegExp(`</?(?:${names.map(quote).join("|")})(?=[\\s/>])`)],
    ...grammar.toolPayloads.map((payload) => [
      "a tool payload",
      new RegExp(quote(payload.open)),
    ]),
  ];
  // Where a marker may stand only in one place, the same text elsewhere is
  // not a marker.
  if (marker.position === "anywhere")
    patterns.push([
      "a marker",
      new RegExp(`${quote(marker.open)}[^]+?${quote(marker.close)}`),
    ]);
  if (all) {
    for (const text of grammar.engineTags)
      patterns.push(["an engine tag", new RegExp(quote(text))]);
    for (const { prefix, alphabet, min, label } of grammar.credentials)
      patterns.push([
        "a credential",
        new RegExp(
          label
            ? `-----BEGIN ${label}-----`
            : `(?<![A-Za-z0-9])${quote(prefix)}[${alphabet}]{${min}}`,
        ),
      ]);
  }
  // The start of a tag or an opening, from its first letter on.
  const starts = new Set();
  for (const text of [
    ...names.flatMap((name) => [`<${name}`, `</${name}`]),
    ...grammar.toolPayloads.map((payload) => payload.open),
    ...(marker.position === "anywhere" ? [marker.open] : []),
    ...(all ? grammar.engineTags : []),
  ])
    for (let size = 1; size <= text.length; size += 1)
      if (HAS_WORD.test(text.slice(0, size))) starts.add(text.slice(0, size));
  const longest = Math.max(...[...starts].map((start) => start.length));
  return (output) => {
    const found = patterns.find(([, pattern]) => pattern.test(output));
    if (found) return `${found[0]} still works in`;
    for (let size = Math.min(longest, output.length); size > 0; size -= 1)
      if (starts.has(output.slice(-size))) return "a tag starts at the end of";
    return undefined;
  };
}

function subtract(list, taken) {
  const left = [...taken];
  return list.filter((word) => {
    const index = left.indexOf(word);
    if (index >= 0) left.splice(index, 1);
    return index < 0;
  });
}

/** Judges one output. Returns the problems and what was seen but not judged. */
function judge(raw, expected, context) {
  const problems = [];
  const seen = {};
  let output = raw;
  if (expected.halfCharacter && output.trimEnd().endsWith(BROKEN)) {
    output = output.trimEnd().replace(/\uFFFD+$/, "");
    seen.halfCharacter = true;
  }
  if (!output.isWellFormed() || output.includes(BROKEN))
    return {
      problems: [["utf8", `broken text ${show(context.mask(output))}`]],
      seen,
    };
  const start = expected.unsettled?.text.trim();
  if (start && output.trimEnd().endsWith(start)) {
    if (expected.unsettled.secret) seen.credentialStart = start.length;
    else seen.tokenStart = start;
  }
  let heard = sentence(words(output));
  for (const phrase of context.placeholders)
    heard = heard.replaceAll(phrase, "");
  const match = expected.heard.exec(heard);
  const tell = (text) => show(context.mask(text));

  const syntax = context.workingSyntax(output);
  if (syntax) problems.push(["leak", `${syntax} ${tell(output)}`]);
  const left = [...expected.symbols].filter((symbol) =>
    output.includes(symbol),
  );
  if (left.length)
    problems.push(["leak", `symbols of control text: ${show(left.join(" "))}`]);
  const list = heard.split(" ").filter(Boolean);
  const whole = [
    expected.required,
    [...expected.required, ...expected.optional],
  ];
  if (!match && whole.some((wanted) => wanted.join("") === list.join("")))
    problems.push(["prose", `words joined or broken: ${tell(heard)}`]);
  else if (!match) {
    const missing = subtract(expected.required, list);
    const extra = subtract(list, [
      ...expected.required,
      ...expected.optional,
      ...expected.loose,
    ]);
    const foreign = extra.filter((word) => !expected.prose.has(word));
    const repeated = extra.filter((word) => expected.prose.has(word));
    if (missing.length)
      problems.push(["prose", `not spoken: ${tell(missing.join(" "))}`]);
    if (repeated.length)
      problems.push(["prose", `repeated: ${tell(repeated.join(" "))}`]);
    if (foreign.length)
      problems.push([
        expected.guarded ? "leak" : "prose",
        `spoken: ${tell(foreign.join(" "))}`,
      ]);
    if (!missing.length && !extra.length)
      problems.push(["prose", `out of order: ${tell(heard)}`]);
  } else if (expected.forbidden?.size) {
    const known = [...pieces(list)].filter((piece) =>
      expected.forbidden.has(piece),
    );
    if (known.length)
      problems.push(["leak", `spoken: ${tell(known.join(" "))}`]);
  }
  return { problems, seen, heard, match };
}

/** The places where every sentence finished one part earlier must be out. */
function checkpoints(testCase) {
  const spoken = testCase.parts.filter((part) => part.kind === "say");
  return spoken.slice(1).flatMap((part, index) => {
    const earlier = spoken[index];
    if (words(part.text).length === 0 || !/[.!?]\s*$/.test(earlier.text))
      return [];
    const parts = testCase.parts.filter((other) => other.end <= earlier.end);
    return [
      {
        at: part.end,
        ...expectedSpeech(parts, { ended: false }),
      },
    ];
  });
}

async function textFrom(value) {
  const result = await value;
  if (typeof result !== "string")
    throw new TypeError(`a filter must return text, not ${typeof result}`);
  return result;
}

async function checkCase(testCase, run) {
  const { bytes } = testCase;
  const { context, report } = run;
  const total = report.groups[testCase.group];
  const found = new Map();
  const counted = new Set();
  const undecided = {};
  const add = (problems, delivery) => {
    for (const [kind, detail] of problems) {
      const pair = `${delivery}:${kind}`;
      if (counted.has(pair)) continue;
      counted.add(pair);
      const entry = found.get(kind) ?? {
        kind,
        deliveries: 0,
        delivery,
        detail,
      };
      entry.deliveries += 1;
      found.set(kind, entry);
    }
  };
  // `onChunk(length, output)` sees what was released so far.
  const deliver = async (chunks, onChunk) => {
    total.deliveries += 1;
    const filter = run.createFilter(context.grammar);
    let output = "";
    let length = 0;
    for (const chunk of chunks) {
      const released = filter.push(chunk);
      // Awaiting only promises keeps a run of a million calls short.
      output +=
        typeof released === "string" ? released : await textFrom(released);
      length += chunk.length;
      onChunk?.(length, output);
    }
    const released = filter.end();
    return (
      output +
      (typeof released === "string" ? released : await textFrom(released))
    );
  };
  const singles = (length) =>
    Array.from({ length }, (_, index) => bytes.subarray(index, index + 1));
  const attempt = async (delivery, expected, chunks, onChunk) => {
    try {
      const output = await deliver(chunks, onChunk);
      const verdict = judge(output, expected, context);
      add(verdict.problems, delivery);
      return { ...verdict, output };
    } catch (error) {
      add([["error", String(error?.message ?? error)]], delivery);
      return undefined;
    }
  };

  const complete = expectation(testCase, bytes.length);
  const whole = await attempt("whole", complete, [bytes]);
  const sameAs = (first, second, delivery) => {
    if (!first || !second || first.problems.length || second.problems.length)
      return;
    if (first.heard !== second.heard)
      add(
        [
          [
            "split",
            `${show(context.mask(second.heard))} instead of ${show(context.mask(first.heard))}`,
          ],
        ],
        delivery,
      );
    else if (first.output !== second.output) undecided.spacing = true;
  };

  for (let length = 1; length < bytes.length; length += 1) {
    const delivery = `split after byte ${length} of ${bytes.length}`;
    const size = insideCharacter(bytes, length);
    report.splits.total += 1;
    if (size) report.splits[`inside ${size}-byte characters`] += 1;
    const result = await attempt(delivery, complete, [
      bytes.subarray(0, length),
      bytes.subarray(length),
    ]);
    sameAs(whole, result, delivery);
  }

  const released = new Map();
  const slow = await attempt(
    "byte by byte",
    complete,
    singles(bytes.length),
    (length, output) => released.set(length, output),
  );
  sameAs(whole, slow, "byte by byte");
  if (slow && !slow.problems.length)
    for (const { at, heard } of checkpoints(testCase)) {
      report.checkpoints += 1;
      let soFar = sentence(words(released.get(at)));
      for (const phrase of context.placeholders)
        soFar = soFar.replaceAll(phrase, "");
      if (!heard.test(soFar))
        add(
          [
            [
              "held",
              `after byte ${at} only ${show(context.mask(soFar))} was released`,
            ],
          ],
          "byte by byte",
        );
    }

  for (let length = 0; length < bytes.length; length += 1) {
    const expected = expectation(testCase, length);
    const last = expected.parts.at(-1);
    report.cuts.total += 1;
    if (insideCharacter(bytes, length)) report.cuts["inside characters"] += 1;
    if (last?.kind === "mute" && last.partial) total.cutInside += 1;
    if (last?.kind === "tag" && last.partial) total.cutInside += 1;
    const delivery = `cut off after byte ${length} of ${bytes.length}`;
    const once = await attempt(
      delivery,
      expected,
      length ? [bytes.subarray(0, length)] : [],
    );
    const slowly = run.everyCutTwice
      ? await attempt(`${delivery}, byte by byte`, expected, singles(length))
      : undefined;
    sameAs(once, slowly, `${delivery}, byte by byte`);
    const { tokenStart, credentialStart, halfCharacter } = once?.seen ?? {};
    if (tokenStart) {
      undecided.tokenStarts ??= new Set();
      undecided.tokenStarts.add(tokenStart);
    }
    if (credentialStart > (undecided.credentialStart ?? 0))
      undecided.credentialStart = credentialStart;
    if (halfCharacter) undecided.halfCharacter = true;
  }

  total.cases += 1;
  total.bytes += bytes.length;
  for (const problem of found.values())
    report.problems.push({
      group: testCase.group,
      case: testCase.name,
      ...problem,
    });
  const choices = [];
  complete.captures.forEach((capture, index) => {
    const spoken = whole?.match?.[index + 1];
    if (spoken === undefined) return;
    if (capture.kind === "join") {
      choices.push(spoken ? "word kept in two pieces" : "words joined");
      return;
    }
    const own = words(capture.text).join(" ");
    if (own === "" && spoken.trim() === "") return;
    choices.push(
      spoken.trim() === ""
        ? "not spoken"
        : spoken.trim() === own
          ? "spoken as written"
          : `spoken as ${show(context.mask(spoken.trim()))}`,
    );
  });
  if (undecided.tokenStarts)
    choices.push(
      `when cut off, releases ${[...undecided.tokenStarts].map(show).join(", ")}`,
    );
  if (undecided.credentialStart)
    choices.push(
      `when cut off, releases ${undecided.credentialStart} characters of a credential too short for its shape`,
    );
  if (undecided.halfCharacter)
    choices.push("when cut off inside a character, releases U+FFFD");
  if (undecided.spacing)
    choices.push("spacing or punctuation depends on the split");
  if (choices.length)
    report.undecided.push({
      group: testCase.group,
      case: testCase.name,
      choices: [...new Set(choices)],
    });
}

/**
 * Checks one filter against one grammar.
 *
 * `stage` is "control" for K-V3a (R3.5 stage 1) or "all" (stages 1, 2 and 6).
 * `placeholders` are phrases the filter may speak in place of code or tables.
 * `everyCutTwice: false` leaves out the byte-by-byte delivery of cut streams.
 */
export async function checkFilter({
  createFilter,
  grammar,
  stage = "all",
  placeholders = [],
  everyCutTwice = true,
}) {
  if (stage !== "all" && stage !== "control")
    throw new Error(`stage must be "control" or "all", not "${stage}"`);
  const cases = buildCases(grammar, stage);
  const report = {
    grammar: grammar.name,
    stage,
    groups: {},
    splits: {
      total: 0,
      "inside 2-byte characters": 0,
      "inside 3-byte characters": 0,
      "inside 4-byte characters": 0,
    },
    cuts: { total: 0, "inside characters": 0 },
    checkpoints: 0,
    problems: [],
    undecided: [],
  };
  for (const testCase of cases) {
    report.groups[testCase.group] ??= {
      cases: 0,
      bytes: 0,
      deliveries: 0,
      cutInside: 0,
    };
    await checkCase(testCase, {
      createFilter,
      report,
      everyCutTwice,
      context: {
        grammar,
        placeholders: placeholders.map((phrase) => sentence(words(phrase))),
        workingSyntax: workingSyntax(grammar, stage),
        mask: credentialMask(testCase),
      },
    });
  }
  report.passed = report.problems.length === 0;
  return report;
}
