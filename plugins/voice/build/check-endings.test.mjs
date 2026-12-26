// The rule that finds what a recording leaves out, without a model: the
// transcripts are written here. Needs any Python 3.
//
// Run: node --test check-endings.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { partsOf, passages, shortRuns } from "./check-endings.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const python = ["python", "python3"].find(
  (name) => spawnSync(name, ["--version"]).status === 0,
);

/** What is left out of each text when Whisper writes the transcript beside it. */
function hear(pairs) {
  const program = `import json, sys
sys.path.insert(0, sys.argv[1])
from check_endings import lost_phrases
print(json.dumps([lost_phrases(*pair) for pair in json.loads(sys.stdin.buffer.read())]))`;
  const { status, stdout, stderr } = spawnSync(
    python,
    ["-I", "-B", "-c", program, HERE],
    { encoding: "utf8", windowsHide: true, input: JSON.stringify(pairs) },
  );
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}
const lostOf = (pairs) => hear(pairs).map(([lost]) => lost);

describe("what a recording leaves out", { skip: !python }, () => {
  it("is found in the middle, where the last words and the length are right", () => {
    // Both were lost in the first listening files of 0.4.0.
    const list =
      "Список обновляется один раз, даже если нажать кнопку несколько раз подряд. Старый замок снимается сам.";
    const network =
      "Есть одна странность. Если отключить сеть прямо во время загрузки, окно ждёт ответа почти минуту. Это было и раньше.";
    assert.deepEqual(
      lostOf([
        [list, "Список обновляется один раз. Старый замок снимается сам."],
        [network, "Есть одна странность. Это было и раньше."],
      ]),
      [
        ["даже если нажать кнопку несколько раз подряд"],
        [
          "если отключить сеть прямо во время загрузки окно ждет ответа почти минуту",
        ],
      ],
    );
  });

  it("is a longer word, a clause, or two words in a row, at every place", () => {
    const text =
      "Готово, загрузка больше не идёт. Когда звонит, надо ответить.";
    const twice = "Кнопка нажата пять раз подряд. И это всё.";
    assert.deepEqual(
      lostOf([
        [text, text],
        [text, "Загрузка больше не идёт. Когда звонит, надо ответить."],
        [text, "Готово, загрузка идёт. Когда звонит, надо ответить."],
        [text, "Готово, загрузка больше не идёт. Когда звонит."],
        [text, ""],
        [twice, "Кнопка нажата пять раз. И это всё."],
        [twice, "Кнопка нажата пять раз подряд. Это всё."],
      ]),
      [
        [],
        ["готово"],
        ["больше не"],
        ["надо ответить"],
        ["готово загрузка больше не идет когда звонит надо ответить"],
        ["подряд"],
        [],
      ],
    );
  });

  it("is not a word that Whisper writes in another way", () => {
    assert.deepEqual(
      lostOf([
        [
          "Исправил спич и войс квалити спек.",
          "Исправил спичи войск, волити спек.",
        ],
        [
          "Нет, подожди... А тесты кто-нибудь запускал?",
          "Нет, подожди. Отец, ты кто-нибудь запускал?",
        ],
        ["Мы нашли причину сразу после обеда.", "Мы нашли притчу."],
      ]),
      [[], [], ["причину сразу после обеда"]],
    );
  });

  it("is not what was said unclearly, which is listed apart", () => {
    const text = "Исправил спич и войс квалити спек. Ему нужно сосредоточение.";
    assert.deepEqual(
      hear([
        [text, "Исправил спич его из квалити спек. Ему нужно сосредоточение."],
        [text, "Исправил спич квалити спек. Ему нужно."],
      ]),
      [
        [[], ["и войс -> его из"]],
        [["и войс", "сосредоточение"], []],
      ],
    );
  });
});

/** 16-bit sound at 24 kHz: a tone for a positive number of seconds, zeros for a negative one. */
function sound(...seconds) {
  const samples = seconds.flatMap((length) =>
    Array.from({ length: Math.round(Math.abs(length) * 24_000) }, (_, i) =>
      length > 0 ? Math.round(6000 * Math.sin(i / 10 + 1)) || 1 : 0,
    ),
  );
  return Buffer.from(Int16Array.from(samples).buffer);
}

describe("a part that ends too early", () => {
  const parts = ["Готово.", "Загрузка больше не идёт."];

  it("is found by its length, where every word was heard", () => {
    assert.deepEqual(shortRuns(sound(0.45, -0.3, 1.2, -0.3), parts), []);
    assert.deepEqual(shortRuns(sound(0.12, -0.3, 1.2, -0.3), parts), [
      "Готово. (0.12 s)",
    ]);
  });

  it("is found behind the short pause of a clause, and at the end", () => {
    assert.deepEqual(shortRuns(sound(0.45, -0.1, 0.4, -0.3), parts), [
      "Загрузка больше не идёт. (0.40 s)",
    ]);
  });

  it("is measured without the quiet around its sound", () => {
    // Not zeros, so no pause: what the model makes of silence.
    const hiss = Buffer.from(new Int16Array(12_000).fill(20).buffer);
    const pcm = Buffer.concat([hiss, sound(0.12), hiss, sound(-0.3)]);
    assert.deepEqual(shortRuns(pcm, ["Готово."]), ["Готово. (0.12 s)"]);
    assert.deepEqual(shortRuns(Buffer.concat([hiss, sound(-0.3)]), ["Да."]), [
      "Да. (0.00 s)",
    ]);
  });

  it("is no silent pass when the sound does not fit the parts", () => {
    assert.deepEqual(shortRuns(sound(1.2, -0.3), parts), [
      "1 stretches of sound for 2 parts",
    ]);
    assert.deepEqual(shortRuns(sound(-0.3), ["Да."]), [
      "0 stretches of sound for 1 parts",
    ]);
  });

  it("is compared with the parts the worker makes", {
    skip: !python,
  }, async () => {
    const cut =
      "Готово. Список обновляется один раз, даже если нажать кнопку несколько раз подряд.";
    assert.deepEqual(
      await partsOf(python, [
        [cut],
        ["Вот что изменилось:", "Подписка живёт."],
      ]),
      [
        [
          "Готово.",
          "Список обновляется один раз.",
          "даже если нажать кнопку несколько раз подряд.",
        ],
        ["Вот что изменилось.", "Подписка живёт."],
      ],
    );
  });
});

describe("the passages", () => {
  it("are a hundred different ones, and enough of them have to be cut", () => {
    const texts = passages();
    assert.equal(new Set(texts).size, 100);
    const long = texts.filter(({ length }) => length >= 150);
    assert.ok(long.length >= 30, `${long.length} long ones`);
    assert.ok(long.every(({ length }) => length <= 400));
  });
});
