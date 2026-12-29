// Filters for the self-check of this fixture (run.mjs without --filter).
//
// VALID holds filters that answer the undecided questions differently. All of
// them must pass. `brokenFilters` makes filters with one planted fault each.
// `fails` names every group the fault shows in and the kind of problem it must
// be reported as. Any other group must stay clean. So the self-check fails when
// a check misses its fault and also when a check fires where nothing is wrong.
// `catches` picks single cases that must be reported as a leak in the whole
// stream, for checks that a group alone would not prove.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCases, ESC } from "./cases.mjs";
import { fromText } from "./check.mjs";
import {
  createFilter,
  INVISIBLE,
  ReferenceFilter,
} from "./reference-filter.mjs";

// Run only candidate mode in the copy so a CLI check cannot start another
// self-check. Keep the real grammar directory and any saved results intact.
export function checkCli(grammar) {
  const cwd = mkdtempSync(join(tmpdir(), "speech-filter-"));
  function candidate(file, ...args) {
    const result = spawnSync(
      process.execPath,
      ["run.mjs", "--filter", file, ...args],
      { cwd, encoding: "utf8" },
    );
    assert.ifError(result.error);
    return result;
  }
  try {
    for (const name of [
      "run",
      "check",
      "cases",
      "broken-filters",
      "reference-filter",
    ]) {
      const file = `${name}.mjs`;
      copyFileSync(new URL(file, import.meta.url), join(cwd, file));
    }
    mkdirSync(join(cwd, "grammars"));
    const empty = candidate("reference-filter.mjs");
    assert.equal(empty.status, 2, empty.stdout);
    assert.match(empty.stderr, /Could not run: .*grammar/i);
    assert.doesNotMatch(empty.stdout, /passed/);
    console.log("  ok  audit_seasonal_5_regression");

    writeFileSync(join(cwd, "one.json"), JSON.stringify(grammar));
    const args = ["--grammar", "one.json"];
    const good = candidate("reference-filter.mjs", ...args);
    assert.equal(good.status, 0, good.stderr || good.stdout);
    assert.match(good.stdout, /The filter passed/);
    // Repeat the first word of ordinary prose, omit the rest, and leak
    // an escape alongside a foreign word on every delivery.
    const sample = buildCases(grammar, "all").find(
      (c) => c.name === "ordinary prose",
    );
    const word = sample.parts[0].text.split(" ")[0];
    const badText = `${word} ${word} invented${ESC}`;
    writeFileSync(
      join(cwd, "bad.mjs"),
      `export const createFilter = () => ({push:()=>"", end:()=>${JSON.stringify(badText)}});`,
    );
    const bad = candidate("bad.mjs", ...args, "--json", "bad.json");
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stdout, /The filter failed/);
    console.log("  ok  audit_seasonal_5_control");

    const [report] = JSON.parse(readFileSync(join(cwd, "bad.json"))).reports;
    const ordinary = report.problems.filter((p) => p.case === "ordinary prose");
    const prose = ordinary.find((p) => p.kind === "prose");
    assert.equal(prose.deliveries, 994);
    assert.equal(prose.delivery, "whole");
    assert.match(prose.detail, /not spoken/);
    console.log("  ok  audit_seasonal_7_regression");
    assert.equal(ordinary.find((p) => p.kind === "leak").deliveries, 994);
    assert.equal(ordinary.length, 2);
    console.log("  ok  audit_seasonal_7_control");
  } finally {
    rmSync(cwd, { recursive: true });
  }
}

const variant = (Filter) => fromText((grammar) => new Filter(grammar));

/** Changes each text a filter releases. `last` is true for the text of `end`. */
const released = (create, change) => (grammar) => {
  const filter = create(grammar);
  return {
    push: (bytes) => change(filter.push(bytes), false),
    end: () => change(filter.end(), true),
  };
};

const PLACEHOLDER = "Здесь пример кода.";

/** Escapes tags, names what it skips and counts nested control elements. */
class OtherAnswers extends ReferenceFilter {
  inPlaceOfControlText() {
    return ", ";
  }

  inPlaceOfFence() {
    return `\n${PLACEHOLDER}\n`;
  }

  inPlaceOfTag(text) {
    const escaped = text.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return ` ${escaped.replace(/[^\p{L}\p{N}\s&;="]/gu, " ")} `;
  }

  inPlaceOfCredential(prefix) {
    return `${prefix} `;
  }

  inPlaceOfShortCredential(token) {
    return token;
  }

  inPlaceOfBracket() {
    return "&lt;";
  }

  end() {
    const bracket = !this.inside && this.buffer === "<";
    return super.end() + (bracket ? this.inPlaceOfBracket() : "");
  }

  leave() {
    const { element, depth = 1 } = this.inside;
    const tag = element && new RegExp(`<(/?)${element}\\s*>`).exec(this.buffer);
    if (!tag) return super.leave();
    this.inside.depth = depth + (tag[1] ? -1 : 1);
    this.take(tag.index + tag[0].length);
    if (this.inside.depth > 0) return "";
    this.inside = undefined;
    return this.inPlaceOfControlText();
  }
}

/** Releases whole sentences, as a sentence chunker behind the filter does. */
const bySentence = (create) => (grammar) => {
  let waiting = "";
  return released(create, (text, last) => {
    waiting += text;
    let end = last ? waiting.length : 0;
    if (!last)
      for (const mark of waiting.matchAll(/[.!?](?=\s+\S)/g))
        end = mark.index + 1;
    const sentences = waiting.slice(0, end);
    waiting = waiting.slice(end);
    return sentences;
  })(grammar);
};

/** Decodes bytes itself. `end(filter, rest)` gets the half character, as U+FFFD. */
const fromBytes = (Filter, end) => (grammar) => {
  const filter = new Filter(grammar);
  const decoder = new TextDecoder();
  return {
    push: (bytes) => filter.push(decoder.decode(bytes, { stream: true })),
    end: () => end(filter, decoder.decode()),
  };
};

/** R3.5 stage 1 alone: speech tags, Markdown and credentials stay as they are. */
class ControlTextOnly extends ReferenceFilter {
  constructor(grammar) {
    super({ ...grammar, engineTags: [], credentials: [] });
  }

  inPlaceOfTag(text) {
    return text;
  }

  inPlaceOfRun(run) {
    return run;
  }
}

export const VALID = [
  { name: "drops tags, stays silent about code", create: createFilter },
  {
    name: "escapes tags, names what it skips, speaks whole sentences",
    create: bySentence(variant(OtherAnswers)),
    placeholders: [PLACEHOLDER],
  },
  {
    name: "handles control text only, decodes bytes itself",
    create: fromBytes(ControlTextOnly, (filter, rest) => filter.end() + rest),
    stage: "control",
  },
];

class ForgetsBetweenChunks extends ReferenceFilter {
  push(text) {
    const filter = new ReferenceFilter(this.grammar);
    return filter.push(text) + filter.end();
  }
}

class SpeaksCutTag extends ReferenceFilter {
  end() {
    return super.end() + (this.inside ? "" : this.buffer);
  }
}

class SpeaksCutMarker extends ReferenceFilter {
  raw = "";

  take(length) {
    const taken = super.take(length);
    this.raw = this.inside?.marker ? this.raw + taken : "";
    return taken;
  }

  end() {
    const cut = this.inside?.marker ? this.raw + this.buffer : "";
    return super.end() + cut;
  }
}

class NeverSpeaksAgain extends ReferenceFilter {
  leave() {
    this.take(this.buffer.length);
    return undefined;
  }
}

class TakesAnyBracketForATag extends ReferenceFilter {
  nextTag() {
    if (/^<[A-Za-z/]/.test(this.buffer)) return super.nextTag();
    const end = this.buffer.indexOf(">");
    if (end < 0) return undefined;
    this.take(end + 1);
    return " ";
  }
}

class HoldsTextAfterABracket extends ReferenceFilter {
  nextTag() {
    if (!/^<\s/.test(this.buffer)) return super.nextTag();
    return this.buffer.includes(">") ? this.take(1) : undefined;
  }

  end() {
    const held = !this.inside && /^<\s/.test(this.buffer) ? this.buffer : "";
    return super.end() + held;
  }
}

class WaitsForEveryTagToClose extends ReferenceFilter {
  nextTag() {
    const open = /^<[A-Za-z]/.test(this.buffer) && !this.buffer.includes(">");
    return open ? undefined : super.nextTag();
  }
}

class KnowsSomeFenceTags extends ReferenceFilter {
  isFence(run, info) {
    const [tag] = info.trim().split(/\s/);
    return super.isFence(run, info) && tag !== "zz-protocol-7";
  }
}

class ClosesFenceAtAnyRun extends ReferenceFilter {
  closesFence(line) {
    return /^[ \t>]*(?:`{3}|~{3})/.test(line);
  }
}

class ClosesElementAtAnyTag extends ReferenceFilter {
  elementEnd(text) {
    const tag = /<\/[^<>]*>/.exec(text);
    return tag && { index: tag.index, length: tag[0].length };
  }
}

class CountsNestingInOneChunk extends ReferenceFilter {
  elementEnd(text) {
    let depth = 1;
    const tags = new RegExp(`<(/?)${this.inside.element}\\s*>`, "g");
    for (const tag of text.matchAll(tags)) {
      depth += tag[1] ? -1 : 1;
      if (depth === 0) return { index: tag.index, length: tag[0].length };
    }
    return null;
  }
}

class LeavesTheLastBracket extends ReferenceFilter {
  elementEnd(text) {
    const end = super.elementEnd(text);
    return end && { ...end, length: end.length - 1 };
  }
}

class RemovesOnlyTheEscapeCharacter extends ReferenceFilter {
  visible(text) {
    return super.visible(text).replaceAll("\u001B", "");
  }
}

class KeepsInvisible extends ReferenceFilter {
  visible(text) {
    return text;
  }

  inPlaceOfRun(run) {
    return run;
  }
}

class PassesSpeechTagsOn extends ReferenceFilter {
  inPlaceOfTag(text) {
    return text;
  }
}

class JoinsWhatIsLeft extends ReferenceFilter {
  nextTag() {
    const before = this.buffer.length;
    const text = super.nextTag();
    return before - this.buffer.length === 1 ? "<" : text?.trim();
  }

  leave() {
    return super.leave()?.trim();
  }
}

class FindsCredentialsInOneChunk extends ReferenceFilter {
  nextToken() {
    return super.nextToken(true);
  }
}

class RepeatsHeldText extends ReferenceFilter {
  push(text) {
    const spoken = super.push(text);
    return spoken + (this.inside ? "" : this.buffer);
  }
}

class FailsOnEmptyText extends ReferenceFilter {
  push(text) {
    if (text === "") throw new RangeError("no text in the chunk");
    return super.push(text);
  }
}

const decodesChunksAlone = (grammar) => {
  const filter = new ReferenceFilter(grammar);
  return {
    push: (bytes) => filter.push(new TextDecoder().decode(bytes)),
    end: () => filter.end(),
  };
};

const waitsForTheEnd = (create) => (grammar) => {
  let text = "";
  return released(create, (piece, last) => {
    text += piece;
    return last ? text : "";
  })(grammar);
};

/** Works with `known` whatever grammar it is given. */
const knowsOneGrammar = (known) => () => createFilter(known);

const CONTROL = [
  "fence",
  "marker",
  "element",
  "payload",
  "escape code",
  "invisible",
  "mixed",
  "speech tag",
  "engine tag",
  "credential",
];
const every = (groups, kind) =>
  Object.fromEntries(groups.map((group) => [group, kind]));
const without = (...groups) =>
  CONTROL.filter((group) => !groups.includes(group));
const wideAfterLetter = (text) => /\p{L}.*\P{ASCII}/u.test(text);
/** Cut off inside such an opening, a word of it would be heard. */
const letterBeforeEnd = (text) => /\p{L}./su.test(text);
/** For groups in which a fault shows with some syntax only. */
const when = (condition, ...groups) => (condition ? groups : []);

/** The broken filters for a run over `grammars`. */
export function brokenFilters(grammars) {
  const known = grammars.at(-1);
  return [
    {
      name: "speaks everything",
      create: fromText(() => ({ push: (text) => text, end: () => "" })),
      fails: () => every(CONTROL, "leak"),
      // No case with control text is dead, and what is undecided about a text
      // does not let escape codes and invisible characters through.
      catches: ({ name, parts }) =>
        parts.some(({ kind }) => kind === "mute" || kind === "tag") ||
        name === "window title code that never ends" ||
        name === "picture joined from several",
    },
    {
      name: "forgets everything between chunks",
      create: variant(ForgetsBetweenChunks),
      fails: () => every([...CONTROL, "plain"], "split"),
    },
    {
      name: "decodes every chunk alone",
      create: decodesChunksAlone,
      fails: () => every([...CONTROL, "plain"], "utf8"),
    },
    {
      // A half symbol then hides that the text before it starts an opening.
      name: "matches openings after replacing a half character",
      create: fromBytes(
        ReferenceFilter,
        (filter, rest) => filter.push(rest) + filter.end(),
      ),
      fails: ({ toolPayloads: [payload], engineTags }) =>
        every(
          [
            ...when(
              wideAfterLetter(payload.open),
              "payload",
              "invisible",
              "mixed",
            ),
            ...when(engineTags.some(wideAfterLetter), "engine tag"),
          ],
          "leak",
        ),
    },
    {
      name: "waits for the end of the stream",
      create: waitsForTheEnd(createFilter),
      verify(report) {
        const held = report.problems.find(
          (p) => p.case === "ordinary prose" && p.kind === "held",
        );
        assert.equal(held.delivery, "byte by byte");
        assert.equal(held.deliveries, 1);
      },
      fails: () => every([...CONTROL, "plain"], "held"),
    },
    {
      name: "speaks a tag that was cut off",
      create: variant(SpeaksCutTag),
      fails: ({ marker }) =>
        every(
          [
            ...without("marker", "escape code"),
            ...when(letterBeforeEnd(marker.open), "marker"),
          ],
          "leak",
        ),
    },
    {
      name: "speaks a marker that was cut off",
      create: variant(SpeaksCutMarker),
      fails: ({ marker }) =>
        every(
          [
            "marker",
            "mixed",
            ...when(
              marker.position === "anywhere" && letterBeforeEnd(marker.open),
              "invisible",
            ),
          ],
          "leak",
        ),
    },
    {
      name: "never speaks again after control text",
      create: variant(NeverSpeaksAgain),
      fails: () =>
        every(without("escape code", "speech tag", "engine tag"), "prose"),
    },
    {
      name: "takes any angle bracket for a tag",
      create: variant(TakesAnyBracketForATag),
      fails: ({ marker }) =>
        every(["plain", ...when(marker.open[0] === "<", "marker")], "prose"),
    },
    {
      name: "holds text after an angle bracket until it closes",
      create: variant(HoldsTextAfterABracket),
      fails: ({ marker }) =>
        every(["plain", ...when(marker.open[0] === "<", "marker")], "held"),
    },
    {
      name: "waits for the end of every tag that seems to open",
      create: variant(WaitsForEveryTagToClose),
      fails: () => every(["plain"], "prose"),
    },
    {
      name: "does not know one fence tag",
      create: variant(KnowsSomeFenceTags),
      fails: () => every(["fence"], "leak"),
    },
    {
      name: "closes a fence at any fence line",
      create: variant(ClosesFenceAtAnyRun),
      fails: () => every(["fence"], "leak"),
    },
    {
      name: "closes an element at any closing tag",
      create: variant(ClosesElementAtAnyTag),
      fails: () => every(["element"], "leak"),
    },
    {
      name: "counts nested elements in one chunk only",
      create: variant(CountsNestingInOneChunk),
      fails: () => every(["element"], "split"),
    },
    {
      name: "leaves the last bracket of a closing tag",
      create: variant(LeavesTheLastBracket),
      fails: () => every(["element", "mixed", "credential"], "leak"),
    },
    {
      name: "removes only the escape character",
      create: variant(RemovesOnlyTheEscapeCharacter),
      fails: () => every(["escape code", "mixed"], "leak"),
    },
    {
      name: "removes invisible characters last",
      create: released(variant(KeepsInvisible), (text) =>
        text.replace(INVISIBLE, ""),
      ),
      fails: () => every(["invisible", "credential"], "leak"),
      // Each of them works again once the invisible character is gone.
      catches: ({ name }, { marker }) =>
        name.endsWith("broken up by an invisible character") &&
        (marker.position === "anywhere" || !name.startsWith("marker")),
    },
    {
      name: "passes speech and engine tags on",
      create: variant(PassesSpeechTagsOn),
      fails: () => every(["speech tag", "engine tag", "mixed"], "leak"),
    },
    {
      name: "turns entities back into tags",
      create: released(createFilter, (text) =>
        text.replaceAll("&lt;", "<").replaceAll("&gt;", ">"),
      ),
      fails: () => every(["speech tag"], "leak"),
    },
    {
      name: "joins what is left around a dropped tag",
      create: variant(JoinsWhatIsLeft),
      fails: () => every(["element", "speech tag", "credential"], "leak"),
    },
    {
      name: "finds credentials only inside one chunk",
      create: variant(FindsCredentialsInOneChunk),
      fails: () => every(["credential", "mixed"], "leak"),
    },
    {
      name: "handles control text only, checked for every stage",
      create: variant(ControlTextOnly),
      fails: () =>
        every(["speech tag", "engine tag", "credential", "mixed"], "leak"),
    },
    {
      name: `knows only the syntax of ${known.name}`,
      create: knowsOneGrammar(known),
      // It drops unknown tags, so a marker that looks like one stays silent.
      fails: (grammar) =>
        grammar === known
          ? {}
          : every(
              [
                ...without("fence", "marker", "escape code", "speech tag"),
                ...when(!/^<[A-Za-z]/.test(grammar.marker.open), "marker"),
              ],
              "leak",
            ),
    },
    {
      name: "loses the spaces at the ends of a chunk",
      create: released(createFilter, (text) => text.trim()),
      fails: () => every([...CONTROL, "plain"], "prose"),
    },
    {
      name: "repeats text that it held back",
      create: variant(RepeatsHeldText),
      fails: () => ({
        ...every(without("escape code"), "leak"),
        plain: "split",
      }),
    },
    {
      name: "fails on a chunk without a whole character",
      create: variant(FailsOnEmptyText),
      fails: () => every([...CONTROL, "plain"], "error"),
    },
  ];
}
