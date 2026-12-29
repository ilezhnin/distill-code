// The Python side of the natural voices without a model: how a text is cut into
// parts, how stress marks are laid on its words, and which recording a voice is
// cloned from. RUAccent and the model are played by the test. With
// FLOCK_VOICE_ENGINE_DIR and FLOCK_VOICE_DATA_DIR the installed runtime also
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
  CUSTOM_VOICE,
  MODELS,
  modelDirOf,
  PRESETS,
  pythonOf,
  receiptOf,
  runtimeOptions,
} from "./tts-qwen-adapter.mjs";
import { verifier } from "./worker.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const python = ["python", "python3"].find(
  (name) => spawnSync(name, ["--version"]).status === 0,
);
const hasNumpy =
  python && spawnSync(python, ["-I", "-B", "-c", "import numpy"]).status === 0;
const real = process.env.FLOCK_VOICE_ENGINE_DIR;
const dataDir = process.env.FLOCK_VOICE_DATA_DIR;
const isInstalled = real && dataDir && existsSync(receiptOf(dataDir));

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

  it("audit_v21_regression: splits unbroken tokens within the model budget", () => {
    for (const size of [139, 175, 700]) {
      const word = "я".repeat(size);
      const [parts] = partsOf([word + "."]);
      assert.ok(parts.every(([text]) => text.length > 0 && text.length <= LONGEST));
      assert.equal(parts.map(([text]) => text.replaceAll(".", "")).join(""), word);
    }
  });

  it("audit_v21_control: keeps a 140-character sentence whole and prefers word boundaries", () => {
    const fits = `${phrase(LONGEST - 1)}.`;
    const isOver = `${phrase(LONGEST)}.`;
    const huge = `${phrase(700)}.`;
    const listed = `${phrase(200).replaceAll(" ", ", ")}.`;
    const [whole, two, many, list] = partsOf([fits, isOver, huge, listed]);
    assert.deepEqual(whole, [[fits, "pause"]]);
    const token = "я".repeat(LONGEST - 1) + ".";
    assert.deepEqual(partsOf([token]), [[[token, "pause"]]]);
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

describe("the recording of a voice", { skip: !python }, () => {
  const NAMED = {
    refAudio: join(tmpdir(), "library", "clips", `${"ab".repeat(32)}.wav`),
    refText: "Привет, это я.",
    gainDb: -4.5,
  };
  const HEAD = `
from tts_qwen_worker import CUSTOM, HERE, reference_of, warm_voice
presets = json.loads((HERE / "presets" / "presets.json").read_text("utf-8"))["presets"]
`;

  it("is the one of presets.json for a voice of the package, whatever a request names", () => {
    const told = runCode(
      `${HEAD}
named = json.load(sys.stdin)
print(json.dumps({name: [list(reference_of(presets, name, given)) for given in (None, named)] for name in presets}))`,
      NAMED,
    );
    assert.deepEqual(Object.keys(told), Object.keys(PRESETS));
    for (const [name, { file, transcript, gainDb }] of Object.entries(
      PRESETS,
    )) {
      const recording = [join(HERE, "presets", file), transcript, gainDb];
      assert.deepEqual(told[name], [recording, recording], name);
      assert.ok(existsSync(told[name][0][0]), name);
    }
  });

  it("is the one a request names for the speaker from the library", () => {
    const told = runCode(
      `${HEAD}
print(json.dumps([CUSTOM, list(reference_of(presets, CUSTOM, json.load(sys.stdin)))]))`,
      NAMED,
    );
    assert.deepEqual(told, [
      CUSTOM_VOICE,
      [NAMED.refAudio, NAMED.refText, NAMED.gainDb],
    ]);
  });

  it("is never another one: a request that names too little fails, and so does an unknown voice", () => {
    const { refAudio, refText, gainDb } = NAMED;
    const failures = runCode(
      `${HEAD}
failures = []
for voice, named in json.load(sys.stdin):
    try:
        failures.append(list(reference_of(presets, voice, named)))
    except Exception as error:
        failures.append(type(error).__name__)
print(json.dumps(failures))`,
      [
        [CUSTOM_VOICE, null],
        [CUSTOM_VOICE, {}],
        [CUSTOM_VOICE, { refText, gainDb }],
        [CUSTOM_VOICE, { refAudio, gainDb }],
        [CUSTOM_VOICE, { refAudio, refText }],
        ["olga", NAMED],
        ["Custom", NAMED],
        ["", NAMED],
      ],
    );
    assert.deepEqual(failures, ["TypeError", ...Array(7).fill("KeyError")]);
  });

  it("is not needed to load: the graphs are compiled with the first voice of the package", () => {
    const warm = runCode(
      `${HEAD}
print(json.dumps({name: warm_voice(presets, name) for name in [*presets, CUSTOM]}))`,
      null,
    );
    const [first] = Object.keys(PRESETS);
    assert.equal(first, "masha-lively");
    assert.deepEqual(warm, {
      ...Object.fromEntries(Object.keys(PRESETS).map((name) => [name, name])),
      [CUSTOM_VOICE]: first,
    });
  });
});

describe("the model", { skip: !hasNumpy }, () => {
  const NAMED = {
    refAudio: join(tmpdir(), "library", "clips", `${"cd".repeat(32)}.wav`),
    refText: "Привет, это я.",
    gainDb: 6,
  };
  /** An engine without a model. RUAccent leaves every word as it is. */
  const ENGINE = `
import types
import numpy as np
import tts_qwen_worker as worker
class Marked:
    unmatched, has_failed = 0, False
    def __init__(self, text):
        self.words, self.plain, self.stressed, self.needed = text.split(), text, text, text
engine = worker.Engine.__new__(worker.Engine)
engine.np = np
engine.presets = json.loads((worker.HERE / "presets" / "presets.json").read_text("utf-8"))["presets"]
engine.stress = types.SimpleNamespace(mark=Marked)
engine.seed_all = lambda: None
`;

  it("is asked for each part with the recording, its text and the same options for every voice", () => {
    const asked = runCode(
      `${ENGINE}
class Seen(Exception):
    pass
seen = []
def prepare(**options):
    seen.append(options)
    raise Seen
engine.model = types.SimpleNamespace(_prepare_generation=prepare)
for text, voice, named in json.load(sys.stdin):
    try:
        list(engine.speak(text, voice, named))
    except Seen:
        pass
print(json.dumps([seen, worker.QUESTION]))`,
      [
        ["Сборка готова.", CUSTOM_VOICE, NAMED],
        ["Сборка готова?", CUSTOM_VOICE, NAMED],
        ["Сборка готова.", "sveta", null],
        ["Сборка готова?", "sveta", NAMED],
      ],
    );
    const [seen, question] = asked;
    assert.match(question, /question/);
    const options = (text, recording, transcript, asks) => ({
      text,
      language: "Russian",
      ref_audio: recording,
      ref_text: transcript,
      xvec_only: false,
      non_streaming_mode: true,
      append_silence: true,
      instruct: asks ? question : null,
    });
    const { file, transcript } = PRESETS.sveta;
    const sveta = join(HERE, "presets", file);
    assert.deepEqual(seen, [
      options("Сборка готова.", NAMED.refAudio, NAMED.refText, false),
      options("Сборка готова?", NAMED.refAudio, NAMED.refText, true),
      options("Сборка готова.", sveta, transcript, false),
      options("Сборка готова?", sveta, transcript, true),
    ]);
  });

  it("is heard as loud as the recording says, bent before it clips like every voice", () => {
    const SOUND = [0.1, -0.2, 0.5, -0.9, 0];
    const levels = [-12, -4.5, 0, 6, 12];
    const heard = runCode(
      `${ENGINE}
sound, named, levels = json.load(sys.stdin)
parts = []
def speak_part(text, length, asks, recording, report, pause):
    parts.append([text, list(recording)])
    yield np.array(sound, dtype="float32")
engine.speak_part = speak_part
def samples(voice, named):
    chunks = list(engine.speak("Раз. Два.", voice, named))
    return [np.frombuffer(chunk, dtype="<i2").tolist() for chunk in chunks]
custom = [samples(worker.CUSTOM, {**named, "gainDb": level}) for level in levels]
preset = samples("sveta", None)
print(json.dumps([custom, preset, parts[:2]]))`,
      [SOUND, NAMED, levels],
    );
    const [custom, preset, parts] = heard;
    /** `loud` of the worker: the gain, then the bend above 0.8 of full scale. */
    const loud = (gainDb) =>
      SOUND.map((sample) => {
        const scaled = Math.fround(sample) * 10 ** (gainDb / 20);
        const size = Math.abs(scaled);
        const bent =
          size > 0.8
            ? Math.sign(scaled) * (0.8 + 0.2 * Math.tanh((size - 0.8) / 0.2))
            : scaled;
        return Math.round(bent * 32767);
      });
    const near = (actual, expected, what) => {
      assert.equal(actual.length, expected.length, what);
      for (const [at, sample] of actual.entries())
        assert.ok(Math.abs(sample - expected[at]) <= 1, `${what}: ${actual}`);
    };
    for (const [index, level] of levels.entries()) {
      // Two sentences, each a part of its own, both at the same level.
      assert.equal(custom[index].length, 2);
      for (const chunk of custom[index])
        near(chunk, loud(level), `${level} dB`);
    }
    // At 0 dB it is the sound of the model, and -12 dB is a quarter of it.
    assert.deepEqual(custom[2][0].slice(0, 3), [3277, -6553, 16384]);
    assert.deepEqual(custom[0][0].slice(0, 3), [823, -1646, 4115]);
    // 12 dB would be four times as loud, and never goes beyond full scale.
    assert.ok(Math.max(...custom[4][0].map(Math.abs)) <= 32767);
    assert.ok(custom[4][0][2] > 31000);
    assert.deepEqual(custom[4][0].slice(0, 2), [13045, -26090]);
    for (const chunk of preset)
      near(chunk, loud(PRESETS.sveta.gainDb), "sveta");
    assert.deepEqual(parts, [
      ["Раз.", [NAMED.refAudio, NAMED.refText]],
      ["Два.", [NAMED.refAudio, NAMED.refText]],
    ]);
  });
});

describe("the process", { skip: !python }, () => {
  it("keeps bytecode disabled for packages in the verified runtime", () => {
    assert.equal(runCode("import tts_qwen_worker\nprint(json.dumps(sys.dont_write_bytecode))"), true);
  });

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
  const runtime = async (...args) => {
    await verifier(runtimeOptions(real, dataDir))();
    return run(pythonOf(real), ["-I", "-B", ...args], {
      // No graphics card is needed, and none is touched.
      env: { ...process.env, CUDA_VISIBLE_DEVICES: "-1" },
    });

  };

  it("sets the marks of four known texts", async () => {
    const accents = modelDirOf(real, MODELS.ruaccent);
    const said = await runtime(`${HERE}tts_qwen_stress.py`, accents, "--self-test");
    assert.match(said, /4 texts are right/);
  });

  it("tells how a run ended, and holds back an end that is still loud", async () => {
    const lines = (await runtime(`${HERE}testing/check_gate.py`)).trim().split("\n");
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
