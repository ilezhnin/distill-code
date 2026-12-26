// The Python side of the natural voices without a model: how a text is cut into
// parts, and how stress marks are laid on its words. RUAccent is played by
// the test. With FLOCK_VOICE_ENGINE_DIR=<cache folder> the installed runtime also
// shows, without a graphics card, how a run ends.
//
// Run: node --test tts-qwen-worker.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  MODELS,
  modelDirOf,
  pythonOf,
  receiptOf,
} from "./tts-qwen-adapter.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const python = ["python", "python3"].find(
  (name) => spawnSync(name, ["--version"]).status === 0,
);
const real = process.env.FLOCK_VOICE_ENGINE_DIR;
const isInstalled = real && existsSync(receiptOf(real));

function run(command, args, options = {}) {
  const { status, stdout, stderr } = spawnSync(command, args, {
    encoding: "utf8",
    windowsHide: true,
    ...options,
  });
  assert.equal(status, 0, stderr);
  return stdout;
}
/** Runs Python code that finds the folder of the worker first on its path. */
function runCode(code, input) {
  const program = `import json, re, sys\nsys.stdin.reconfigure(encoding="utf-8")\nsys.path.insert(0, sys.argv[1])\n${code}`;
  const args = ["-I", "-B", "-c", program, HERE];
  return JSON.parse(run(python, args, { input: JSON.stringify(input) }));
}

/** `process_all` of RUAccent, as the test wants it. */
const STRESS = `
from tts_qwen_stress import Stress, align
class Accent:
    normalize = re.compile(r"[^а-яё\\s,.!?:;«»\\"'()-]")
    omographs = {"замок": [], "стоит": [], "дома": []}
    def __init__(self, answers):
        self.answers = answers
    def process_all(self, text):
        if self.answers is None:
            raise IndexError("list index out of range")
        return self.answers.get(text, text)
def tell(sentence):
    return {"plain": sentence.plain, "stressed": sentence.stressed, "needed": sentence.needed,
            "unmatched": sentence.unmatched, "failed": sentence.has_failed}
text, answers = json.load(sys.stdin)
first, again = (tell(Stress(Accent(answers)).mark(text)) for _ in range(2))
assert first == again
print(json.dumps(first))
`;
const mark = (text, answers) => runCode(STRESS, [text, answers]);
const spoken = (text) => text.toLowerCase();

describe("the stress marks", { skip: !python }, () => {
  it("stay on every other word when RUAccent glues, drops and adds some", () => {
    const text = "Мама мыла раму утром, а папа читал свежую газету дома.";
    const marked = "м+ама м+ыла р+амуутром, а п+апа вот чит+ал газ+ету д+ома.";
    assert.deepEqual(mark(text, { [spoken(text)]: marked }), {
      plain: text,
      stressed: "Ма́ма мы́ла раму утром, а па́па чита́л свежую газе́ту до́ма.",
      // A question keeps only those that another word would need.
      needed: "Мама мыла раму утром, а папа читал свежую газету до́ма.",
      unmatched: 3,
      failed: false,
    });
  });

  it("that Voice knows itself are there when RUAccent fails", () => {
    const text = "Пл+агин и спек: сними замок с файла. Все уже всё видели.";
    assert.deepEqual(mark(text, null), {
      plain: "Плагин и спек: сними замок с файла. Все уже всё видели.",
      stressed: "Пла́гин и спек: сними замо́к с файла. Все уже всё видели.",
      needed: "Пла́гин и спек: сними замо́к с файла. Все уже всё видели.",
      unmatched: 11,
      failed: true,
    });
  });

  it("follow the words of the clause, and leave the letters of the text", () => {
    const text =
      "Старый замок на холме, а замок на двери. Все пришли, ещё елка.";
    const marked =
      "ст+арый з+амок на холм+е, а з+амок на двер+и. вс+ё пришл+и, ещ+ё ёлка.";
    const { stressed, unmatched } = mark(text, { [spoken(text)]: marked });
    assert.equal(
      stressed,
      "Ста́рый за́мок на холме́, а замо́к на двери́. Все пришли́, ещё ёлка.",
    );
    assert.equal(unmatched, 0);
  });

  it("lose no word between signs that RUAccent would delete", () => {
    const text = "Проверь и/или: 5% замков, а_б - всё…";
    const { plain, unmatched } = mark(text, {});
    assert.deepEqual([plain, unmatched], [text, 0]);
  });
});

describe("a text", { skip: !python }, () => {
  /** What the model gets at once, and how long the silence behind it is. */
  const partsOf = (texts) =>
    runCode(
      `from tts_qwen_worker import BREATH, PAUSE, in_parts
names = {PAUSE: "pause", BREATH: "breath"}
print(json.dumps([[[part, names[silence]] for part, silence in in_parts(text)] for text in json.load(sys.stdin)]))`,
      texts,
    );
  const LONGEST = 140;
  /** `length` characters in words of four letters, all of them different. */
  const phrase = (length, letter = "а") =>
    Array.from({ length: Math.ceil(length / 5) }, (_, i) =>
      [letter, ...i.toString(5).padStart(3, "0")]
        .map((sign) => "вгджз"[sign] ?? sign)
        .join(""),
    )
      .join(" ")
      .slice(0, length)
      .trimEnd()
      .padEnd(length, "б");

  it("ends with a mark, and nothing follows it", () => {
    const cases = {
      "Раз два": "Раз два.",
      "Раз, два,": "Раз, два.",
      "Раз: ": "Раз.",
      "Раз.»": "Раз.",
      "(Раз!)": "(Раз!",
      "Раз… ": "Раз…",
    };
    assert.deepEqual(
      partsOf(Object.keys(cases)),
      Object.values(cases).map((text) => [[text, "pause"]]),
    );
  });

  it("is spoken one sentence at a time, however short they are", () => {
    const cases = [
      ["Раз.", "Два!", "Три?"],
      ["Готово?", "Да.", "Точно."],
      ["Раз?", "Два?!"],
      ["«Готово?» спросил он.", "Да."],
      ["Нет, подожди...", "А тесты кто-нибудь запускал?"],
    ];
    assert.deepEqual(
      partsOf(cases.map((sentences) => sentences.join(" "))),
      cases.map((sentences) => sentences.map((text) => [text, "pause"])),
    );
  });

  it("is cut behind a clause where a sentence is longer than the model can hold", () => {
    const [half, other] = [phrase(70), phrase(80, "о")];
    const marks = [", ", "; ", ": ", " — ", " – ", " - "];
    assert.deepEqual(
      partsOf(marks.map((mark) => `${half}${mark}${other}?`)),
      marks.map(() => [
        [`${half}.`, "breath"],
        [`${other}?`, "pause"],
      ]),
    );
    // The clause in the middle, not the first one.
    const [parts] = partsOf([`Да, ${half}, ${other}.`]);
    assert.deepEqual(
      parts.map(([text]) => text),
      [`Да, ${half}.`, `${other}.`],
    );
  });

  it("is cut between two clauses that say the same word, and nowhere else", () => {
    const cases = {
      "Список обновляется один раз, даже если нажать кнопку несколько раз.": [
        "Список обновляется один раз.",
        "даже если нажать кнопку несколько раз.",
      ],
      "Кн+опка есть, а кнопка не видна, и окна нет.": [
        "Кн+опка есть.",
        "а кнопка не видна, и окна нет.",
      ],
      "Раз за разом нажимал раз за разом.": [
        "Раз за разом нажимал раз за разом.",
      ],
      "Он не спит, а мы не спешим, и он прав.": [
        "Он не спит, а мы не спешим, и он прав.",
      ],
    };
    assert.deepEqual(
      partsOf(Object.keys(cases)).map((parts) => parts.map(([text]) => text)),
      Object.values(cases),
    );
  });

  it("is cut only when it has to be, and between words when it has no clause", () => {
    const fits = `${phrase(LONGEST - 1)}.`;
    const isOver = `${phrase(LONGEST)}.`;
    const huge = `${phrase(700)}.`;
    const listed = `${phrase(200).replaceAll(" ", ", ")}.`;
    const [whole, two, many, list] = partsOf([fits, isOver, huge, listed]);
    assert.deepEqual(whole, [[fits, "pause"]]);
    assert.equal(two.length, 2);
    const wordsOf = (text) => text.match(/[а-я]+/g);
    for (const [text, parts] of [
      [isOver, two],
      [huge, many],
      [listed, list],
    ]) {
      const texts = parts.map(([part]) => part);
      assert.deepEqual(wordsOf(texts.join(" ")), wordsOf(text));
      // A clause gets a full stop, so it may have one more.
      for (const part of texts) assert.ok(part.length <= LONGEST + 1, part);
    }
  });
});

describe("the process", { skip: !python }, () => {
  it("leaves no file in its folder, which would pass for tampering", () => {
    const folder = mkdtempSync(join(tmpdir(), "voice-worker-"));
    try {
      const names = ["stress.json", "tts_qwen_stress.py", "tts_qwen_worker.py"];
      for (const name of names)
        copyFileSync(join(HERE, name), join(folder, name));
      // Without a request it starts, sees the end of its input and leaves.
      const worker = join(folder, "tts_qwen_worker.py");
      assert.equal(
        run(python, ["-I", worker, "models", "accents"], { input: "" }),
        "",
      );
      assert.deepEqual(readdirSync(folder).sort(), names);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe("the installed runtime", { skip: !isInstalled }, () => {
  const runtime = (...args) =>
    run(pythonOf(real), ["-I", ...args], {
      // No graphics card is needed, and none is touched.
      env: { ...process.env, CUDA_VISIBLE_DEVICES: "-1" },
    });

  it("sets the marks of four known texts", () => {
    const accents = modelDirOf(real, MODELS.ruaccent);
    const said = runtime(`${HERE}tts_qwen_stress.py`, accents, "--self-test");
    assert.match(said, /4 texts are right/);
  });

  it("tells how a run ended, and holds back an end that is still loud", () => {
    const lines = runtime(`${HERE}testing/check_gate.py`).trim().split("\n");
    const ends = lines.map((line) => {
      const { name, ended, frames, extra, heldBack } = JSON.parse(line);
      assert.equal(heldBack, extra > 0 ? 1 : 0);
      return [name, ended, frames, extra];
    });
    assert.deepEqual(ends, [
      ["end after 11", "eos", 11, 0],
      ["end after 16", "eos", 16, 0],
      ["end exactly at the limit", "eos", 16, 0],
      ["limit at 16", "max_new_tokens", 16, 0],
      ["limit at 20", "max_new_tokens", 20, 0],
      ["cache full after 7", "max_seq_len", 7, 0],
      ["cache full at the limit of 16", "max_seq_len", 16, 0],
      ["loud for 0", "eos", 11, 0],
      ["loud for 1", "eos", 12, 1],
      ["loud for 2", "eos", 13, 2],
      ["loud for 3", "eos", 14, 3],
      ["loud for 5", "eos", 14, 3],
    ]);
  });
});
