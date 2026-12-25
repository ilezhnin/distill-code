import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { ChunkerError, SentenceChunker } from "./chunker.mjs";

/** The 40 invented sentences of the Russian listening trial. */
const LISTENING = new URL("../../../fixtures/ru-listening/", import.meta.url);
const listening = readdirSync(LISTENING)
  .filter((file) => file.endsWith(".json"))
  .flatMap((file) =>
    JSON.parse(readFileSync(new URL(file, LISTENING), "utf8")),
  );

/** All sentences of a reply that arrives in `pieces`. */
function chunk(pieces, maxLength = 1_000) {
  const chunker = new SentenceChunker({ maxLength });
  const released = pieces.flatMap((piece) => chunker.push(piece));
  return [...released, ...chunker.end()];
}

/** The ways a reply can arrive: whole, unit by unit, and cut at every place. */
function* deliveries(text) {
  yield [text];
  yield text.split("");
  for (let at = 1; at < text.length; at += 1) {
    yield [text.slice(0, at), text.slice(at)];
  }
}

/** `source` has a `|` wherever a sentence must end, and nowhere else. */
function assertSentences(source, maxLength) {
  const text = source.replaceAll("|", "");
  const expected = source
    .split("|")
    .map((part) => part.trim().replace(/\s+/g, " "));
  for (const pieces of deliveries(text)) {
    assert.deepEqual(
      chunk(pieces, maxLength),
      expected,
      JSON.stringify(pieces),
    );
  }
}

/** Checks what holds for every reply. Returns its sentences. */
function assertSound(text, maxLength) {
  const sentences = chunk([text], maxLength);
  for (const sentence of sentences) {
    assert.ok(sentence.length > 0 && sentence.length <= maxLength);
    assert.doesNotMatch(sentence, /^\s|\s$|\s\s|[^\S ]/);
    assert.ok(sentence.isWellFormed());
  }
  const compact = (value) => value.replace(/\s+/g, "");
  assert.equal(compact(sentences.join("")), compact(text));
  return sentences;
}

/** Numbers from 0 to 1 that are the same for the same seed (mulberry32). */
function numbers(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** What each `push` of one unit released, as [text so far, sentence]. */
function releases(text, maxLength = 1_000) {
  const chunker = new SentenceChunker({ maxLength });
  return text
    .split("")
    .flatMap((unit, index) =>
      chunker
        .push(unit)
        .map((sentence) => [text.slice(0, index + 1), sentence]),
    );
}

describe("sentences", () => {
  const cases = {
    "end at a full stop, a question mark or an exclamation mark": [
      "Сборка готова.| Тесты прошли.",
      "Запустить тесты?| Это займёт минуту.",
      "Готово!| Можно проверять.",
      "Правда?!| Ура!!!| Ну и ну!..| Поехали.",
    ],
    "go on after initials": [
      "Роман написал А. С. Пушкин.| Он жил в Москве.",
      "Роман написал А.С. Пушкин.| Он жил в Москве.",
      "Спорят Ж.-Ж. Руссо и Дж. Р. Р. Толкин.| Оба правы.",
      "Пушкин А. С. и Лермонтов М. Ю. писали стихи.",
    ],
    "end after the word «я», which is no initial": ["Это я.| Открой дверь."],
    "go on after an abbreviation that needs the next word": [
      "Офис в г. Москве на ул. Ленина, д. 5, корп. Б.",
      "Это театр им. Горького.| Там был проф. Иванов.",
      "Проверь кэш, т. е. папку, и т.н. «архив».| Потом ответь.",
      "В 2026 г. Москва изменилась, как и в XIX в. Россия.",
      "В 1941–1945 гг. Москва выстояла, как и в XIX–XX вв. Россия.",
      "Склад на ул. Мира, д. 5, лит. А, закрыт.| Приходи завтра.",
      "См. README.md, рис. 3 и напр. React.| Там всё есть.",
      "Сравни Claude vs. Codex.| Ответ нужен завтра.",
      "Макс. FPS упал, мин. RAM выросла, доп. API не нужен.",
    ],
    "end after an abbreviation only when a capital letter follows": [
      "Купил хлеб, сыр и т. д.| Потом ушёл.",
      "Купил хлеб, сыр и т.п.| Потом ушёл.",
      "Хлеб, сыр и т. д. и т. п. лежат дома.",
      "Пришли Анна, Пётр и др.| Все ждали.",
      "Стоит 5 тыс. руб. за штуку, а не 500 руб.| Это дорого.",
      "Это тех. долг, заруб. сервер, зару\u0301б. хост и отд. файл.",
      "Скорость 50 токенов/с.| Это быстро.",
      "Дай мне 5 мин.| Я возьму ключи.| Осталось 10 см.| Хватит.",
      "Вот тест.| «Быстрый» прошёл.| Вот лог.| **Важно:** он пуст.",
      "Цена 500 руб. + НДС, скидка 5 проц. (от суммы).",
    ],
    "go on inside a number": [
      "Число 3.14, версия 2.0.1 и сборка от 03.11.2026 готовы.",
      "Ушло 73,4 % лимита, это 2 351 запрос.| Хватит до 18.45.",
    ],
    "end after a number": [
      "Версия 3.14.| Дальше проще.",
      "Осталось 5.| Дальше проще.",
      "Прошло: 492.| Упало: 0.| Всё хорошо.",
    ],
    "keep a list marker with its item": [
      "1. Собрать проект.| 2. Запустить тесты.| 10. Написать отчёт.",
      "Шаги: 1. Собрать; 2. Запустить; 3. Проверить.| Готово.",
      "2.1. Введение в тему.| IV. Итоги года.| а. Первый вариант.",
      "1) Собрать; 2) запустить.",
      "Шаги:|\n1. Собрать|\n2. Запустить|\n10. Проверить",
      "- один|\n- два|\n* три|\n- **1.** Четыре|\n## 2. Пять",
    ],
    "go on after a pause": [
      "Подожди... сейчас проверю.| Хм…| Странно.",
      "Ну… — сказал он.| — Я подумаю.",
      "Пришли Анна, Пётр и др. — все ждали.",
    ],
    "end after closing marks only when a capital letter follows": [
      "«Готово!» — сказал он.| «Где?» спросила она.",
      "Он крикнул: «Тут!»| Она ушла.",
      'Подожди (минуту.)| Проверь "лог."| Это **важно.**| Не спеши.',
      "Нажми «Стоп».| Подожди (минуту).| потом проверь.",
    ],
    "go on when a line of dialogue does": [
      "— Привет! — улыбнулась она.| — Ты готов?| — Почти.",
      "– Кто там? – спросил он.|\n– Это я!|\n– Входи!| Садись.",
    ],
    "go on after a sign that stands alone": [
      "Знак ! значит отрицание, а ? — вопрос.| Точка . ничего.",
    ],
    "go on inside names and addresses": [
      "Открой example.com/page, config.json и Node.js.| Всё там.",
    ],
    "end before a word that is always written small": [
      "Запусти сборку.| npm скачает пакеты.",
      "привет.| как дела?| всё готово.| это твой.| ура!",
      "Сервер стоит в США.| npm тоже там.",
    ],
    "end at a line break unless a small letter follows": [
      "Итог|\nВсё работает",
      "Первая строка\nпродолжается здесь.| Конец.",
      "Первая строка\r\nпродолжается здесь.",
      "Пришли все и др.|\n5 человек ждут.",
      "Это план Б.|\nДальше",
    ],
    "end at an empty line": [
      "заголовок|\n\nтекст",
      "заголовок|\r\n \t\r\nтекст",
      "Это план Б.|\n\nДальше",
    ],
  };
  for (const [name, sources] of Object.entries(cases)) {
    it(name, () => {
      for (const source of sources) assertSentences(source);
    });
  }
});

describe("a whole reply", () => {
  it("with Markdown comes out as it would be read", () => {
    assertSentences(`Готово!| Вот что изменилось:|

- добавил кэш для запросов (см. \`cache.ts\`)|
- обновил 12 тестов, т. е. все|

**Важно.**| Сначала запусти \`npm test\`.| Там 1 странный тест.| **Совет:** повтори его.|

## Что дальше|
1. Собрать версию 2.4.1.|
2. Обновить README.md и т. д.|

Сделаю к 18.30, займёт 15 мин.| Начинать?`);
  });
});

describe("release", () => {
  it("comes with the white space after a sentence that is surely over", () => {
    assert.deepEqual(releases("Сборка готова. Тесты ещё идут"), [
      ["Сборка готова. ", "Сборка готова."],
    ]);
    assert.deepEqual(releases("Всё ли готово?\nТесты"), [
      ["Всё ли готово?\n", "Всё ли готово?"],
    ]);
  });

  it("waits for the next letter after a possible abbreviation", () => {
    assert.deepEqual(releases("Вот тест. «Потом ещё один"), [
      ["Вот тест. «П", "Вот тест."],
    ]);
  });

  it("comes with the first sign of the next line", () => {
    assert.deepEqual(releases("- один\n- два\n\nтри"), [
      ["- один\n-", "- один"],
      ["- один\n- два\n\n", "- два"],
    ]);
  });

  it("comes with the first letter that is too much", () => {
    assert.deepEqual(releases("Один два три, четыре пять шесть", 24), [
      ["Один два три, четыре пять", "Один два три,"],
    ]);
  });

  it("hands over all finished sentences of one piece in order", () => {
    const chunker = new SentenceChunker({ maxLength: 1_000 });
    assert.deepEqual(chunker.push("Готово. Ошибок нет! Что дальше? Мож"), [
      "Готово.",
      "Ошибок нет!",
      "Что дальше?",
    ]);
    assert.deepEqual(chunker.push("но отдохнуть"), []);
    assert.deepEqual(chunker.end(), ["Можно отдохнуть"]);
  });
});

describe("the Russian listening sentences", () => {
  for (const form of ["display", "spoken", "stress"]) {
    it(`come out one by one as they are, ${form}`, () => {
      const sentences = listening.map((item) => item[form]);
      assert.equal(sentences.length, 40);
      for (const separator of [" ", "\n", "\n\n"]) {
        const text = sentences.join(separator);
        assert.deepEqual(chunk([text]), sentences);
        assert.deepEqual(chunk(text.split("")), sentences);
      }
    });
  }

  it("are released before the second letter of the next one", () => {
    const sentences = listening.map((item) => item.display);
    const released = releases(sentences.join(" "));
    assert.equal(released.length, 39);
    let end = 0;
    released.forEach(([text, sentence], index) => {
      end += sentences[index].length + 1;
      assert.equal(sentence, sentences[index]);
      assert.ok(text.length <= end + 1, sentence);
    });
  });

  it("are cut only after a clause when they are too long", () => {
    const long = listening.filter((item) => item.display.length > 120);
    assert.equal(long.length, 10);
    for (const { display } of long) {
      const parts = assertSound(display, 120);
      assert.equal(parts.join(" "), display);
      assert.ok(parts.length > 1);
      for (const part of parts.slice(0, -1)) assert.match(part, /[,:]$/);
    }
  });
});

describe("the length limit", () => {
  it("leaves a sentence alone that just fits", () => {
    const source = "Если сборка упадёт, я напишу в чат.";
    assertSentences(`${source}|  Потом.`, source.length);
    assertSentences(
      "Если сборка упадёт,| я напишу в чат.| Потом.",
      source.length - 1,
    );
  });

  for (const sign of ",|;|:|…|...|?»|,»| —| –| -".split("|")) {
    it(`cuts after a clause that ends with "${sign.trim()}"`, () => {
      assertSentences(`Один два три${sign}| четыре пять шесть семь.`, 24);
    });
  }

  it("cuts where the sentence may be over", () => {
    assertSentences("Раз два, вот тест.| «Потом».", 19);
  });

  it("cuts after the last clause that fits", () => {
    assertSentences("Раз, два, три,| четыре пять шесть.", 20);
  });

  const inseparable = [
    [
      "an abbreviation and its word",
      28,
      "Он живёт с детства на| ул. Ленина в доме.",
    ],
    ["initials and the name", 26, "Это написал сам| А. С. Пушкин в молодости."],
    ["the groups of a number", 21, "В базе уже есть| 12 351 новая запись."],
    [
      "a sign and the number after it",
      26,
      "Недавно закрыли| задачу № 519 в чате.",
    ],
    [
      "a sign and the number before it",
      25,
      "Израсходовано около| 73,4 % лимита.",
    ],
    ["a list sign and its item", 20, "— Проверю всё это| завтра с утра."],
  ];
  for (const [name, maxLength, source] of inseparable) {
    it(`keeps ${name} together when there is no clause`, () => {
      assertSentences(source, maxLength);
    });
  }

  it("cuts between words that belong together before it cuts a word", () => {
    assertSentences("11 22 33| 44 55 66| 77", 8);
    assertSentences("А. Б. В.| Г. Д. Е.", 9);
  });

  it("cuts a word that is too long, but no character", () => {
    assertSentences("аааааааааа|аааааааааа|ааа бб", 10);
    assertSentences("🎉|🎉|🎉", 3);
    assertSentences("Прив|е\u0301т", 5);
    assertSentences("\u0301\u0301\u0301|\u0301\u0301\u0301|\u0301", 3);
  });
});

describe("the end of the reply", () => {
  it("releases the rest, finished or not", () => {
    for (const rest of [
      "Осталось немн",
      "Это план Б.",
      "Хлеб и т. д.",
      "1.",
      "«",
    ]) {
      assertSentences(rest);
      assertSentences(`Готово.| ${rest}`);
    }
  });

  it("releases nothing when nothing is left", () => {
    const chunker = new SentenceChunker({ maxLength: 1_000 });
    assert.deepEqual(chunker.push("Готово. "), ["Готово."]);
    assert.deepEqual(chunker.end(), []);
  });

  it("releases nothing of a reply without text", () => {
    for (const pieces of [
      [],
      [""],
      ["", ""],
      [" "],
      [" \n", "\t\r\n\n\u00A0"],
    ]) {
      assert.deepEqual(chunk(pieces), []);
    }
  });
});

describe("the pieces", () => {
  it("can be empty anywhere", () => {
    const text = "Он в г. Москве. Осталось 3.5 и т. д. Потом:\n\n1. Собрать";
    const pieces = text.split("").flatMap((unit) => ["", unit, ""]);
    assert.deepEqual(chunk(pieces), chunk([text]));
    assert.equal(chunk([text]).length, 4);
  });

  it("can end inside a character", () => {
    assert.deepEqual(chunk(["Готово! \uD83C", "\uDF89 Ура"]), [
      "Готово!",
      "🎉 Ура",
    ]);
  });

  it("can hold any white space, which becomes one space", () => {
    assert.deepEqual(
      chunk([" \t Готово. \t  Он в г.\u00A0Москве \n  сейчас "]),
      ["Готово.", "Он в г. Москве сейчас"],
    );
  });
});

describe("refusals", () => {
  const refuses = (action, code) =>
    assert.throws(action, (error) => {
      assert.ok(error instanceof ChunkerError);
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /тайна/);
      return true;
    });

  it("are given for a limit that is not a whole number from 2", () => {
    refuses(() => new SentenceChunker(), "invalid-input");
    for (const maxLength of [
      undefined,
      null,
      0,
      1,
      -5,
      2.5,
      NaN,
      Infinity,
      "300",
      300n,
    ]) {
      refuses(() => new SentenceChunker({ maxLength }), "invalid-input");
    }
    assert.deepEqual(chunk(["Да"], 2), ["Да"]);
  });

  it("are given for a piece that is no text, and change nothing", () => {
    const chunker = new SentenceChunker({ maxLength: 1_000 });
    chunker.push("Это г.");
    for (const piece of [
      undefined,
      null,
      5,
      {},
      ["тайна"],
      Buffer.from("тайна"),
    ]) {
      refuses(() => chunker.push(piece), "invalid-input");
    }
    assert.deepEqual(chunker.push(" Москва. Да"), ["Это г. Москва."]);
    assert.deepEqual(chunker.end(), ["Да"]);
  });

  it("are given after the end", () => {
    const chunker = new SentenceChunker({ maxLength: 1_000 });
    chunker.push("Готово");
    assert.deepEqual(chunker.end(), ["Готово"]);
    refuses(() => chunker.push("тайна"), "ended");
    refuses(() => chunker.push(""), "ended");
    refuses(() => chunker.end(), "ended");
  });
});

describe("hostile replies", () => {
  const list = (text) => text.split("|");

  it("lose nothing and do not depend on the pieces", () => {
    const parts = [
      ...list("Готово.|слово|Слово|г.|ул.|т.|д.|А.|я.|IV.|npm|др.|тест.|им."),
      ...list("1.|12|3,14|2.5.|мин.|🎉|е\u0301|и\u0306|\u0301|𝐀"),
      ...list('…|...|?!|!|.|,|:|;|—|-|«|»|(|)|"|**|`|%|№'),
      ...list(" | |  |\n|\n\n|\r\n|\t|\u00A0"),
      "оченьдлинноеслово".repeat(4),
    ];
    const random = numbers(20261224);
    const pick = (count) => Math.floor(random() * count);
    for (let round = 0; round < 1_500; round += 1) {
      const text = Array.from(
        { length: 1 + pick(40) },
        () => parts[pick(parts.length)],
      ).join("");
      for (const maxLength of [2, 5, 13, 60, 1_000]) {
        const sentences = assertSound(text, maxLength);
        const pieces = [];
        for (let at = 0; at < text.length; ) {
          const size = pick(6);
          pieces.push(text.slice(at, at + size));
          at += size;
        }
        assert.deepEqual(chunk(pieces, maxLength), sentences);
        assert.deepEqual(chunk(text.split(""), maxLength), sentences);
      }
    }
  });

  const floods = [
    ...list("а|.|!|…|«|»|*|-|1|\u0301|\n|🎉"),
    ...list("а |а. |а, |1. |т. д. |— |. |« |тест. |тест. «|1 |1.1|слово.»"),
  ];

  it("of one repeated part stay in order too", () => {
    for (const flood of floods) {
      const text = flood.repeat(700);
      for (const maxLength of [2, 11, 300]) assertSound(text, maxLength);
    }
  });

  it("take time in proportion to their length", () => {
    const size = 200_000;
    for (const flood of floods) {
      const text = flood.repeat(Math.ceil(size / flood.length));
      // The second limit is never reached, so one sentence holds everything.
      for (const maxLength of [300, 2 * size]) {
        const start = performance.now();
        chunk([text], maxLength);
        const spent = performance.now() - start;
        assert.ok(spent < 2_000, `${JSON.stringify(flood)}: ${spent} ms`);
      }
    }
  });

  it("do not reach another chunker", () => {
    const texts = ["Он в г. Москве. Да", "Осталось 5. Потом т. е. да"];
    const chunkers = texts.map(() => new SentenceChunker({ maxLength: 12 }));
    const released = texts.map(() => []);
    for (let index = 0; index < 40; index += 1) {
      for (const [which, chunker] of chunkers.entries()) {
        released[which].push(...chunker.push(texts[which][index] ?? ""));
      }
    }
    for (const [which, chunker] of chunkers.entries()) {
      released[which].push(...chunker.end());
    }
    assert.deepEqual(
      released,
      texts.map((text) => chunk([text], 12)),
    );
  });
});
