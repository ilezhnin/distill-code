// Every reply here is invented. The cases run through the whole way from the
// bytes of a reply to its sentences: the filter, the speakable stage and the
// chunker, like in src/turn.
//
// Run: node --test speakable.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { GRAMMAR } from "../../backend/grammar.mjs";
import { SentenceChunker } from "../chunker/chunker.mjs";
import { createFilter } from "../filter/filter.mjs";
import { respell } from "./respell.mjs";
import { createSpeakable } from "./speakable.mjs";

const VOICED = /[\p{L}\p{N}]/u;

/** The sentences of a reply that arrives in these pieces of its bytes. */
function sentencesOf(pieces) {
  const filter = createFilter(GRAMMAR);
  const speakable = createSpeakable();
  const chunker = new SentenceChunker({ maxLength: 300 });
  const sentences = [];
  for (const piece of pieces) {
    sentences.push(...chunker.push(speakable.push(filter.push(piece))));
  }
  sentences.push(...chunker.push(speakable.push(filter.end())));
  sentences.push(...chunker.push(speakable.end()), ...chunker.end());
  return sentences.filter((sentence) => VOICED.test(sentence));
}

const heard = (sentences) => sentences.join(" ").replace(/\s+/g, " ");

/** Whole, cut in two after every byte, and byte by byte: always the same. */
function speak(text) {
  const bytes = Buffer.from(text);
  const whole = sentencesOf([bytes]);
  for (let at = 0; at <= bytes.length; at += 1) {
    const halves = [bytes.subarray(0, at), bytes.subarray(at)];
    assert.deepEqual(sentencesOf(halves), whole, `cut after byte ${at}`);
  }
  const single = Array.from(bytes, (byte) => Uint8Array.of(byte));
  assert.deepEqual(sentencesOf(single), whole, "byte by byte");
  return whole;
}

/** The text alone, without the filter and the chunker. */
function speakable(...pieces) {
  const stage = createSpeakable();
  return pieces.map((piece) => stage.push(piece)).join("") + stage.end();
}

describe("the whole way, wherever the stream is cut", () => {
  for (const [name, cases] of Object.entries({
    "a tag with an empty line inside an attribute": [
      [
        'До <a title="первая\n\nвторая" href="https://example.com/x">ссылка</a> после.',
        "До ссылка после.",
      ],
      [
        "До <div data-x='тайна\n\n\nещё тайна'\n\n  class=\"row\"\n\n>блок</div> после.",
        "До блок после.",
      ],
      ['До <img\n\n  alt="тайна\n \nвидна"\n\n/> после.', "До после."],
      [
        'До <Card style={{\n\n  color: "red",\n\n}}>текст</Card> после.',
        "До текст после.",
      ],
      ['До <p title="тайна\n\nещё">текст</p> после.', "До текст после."],
      ['До <mark title="тайна\nещё">текст</mark> после.', "До текст после."],
      ['До <p style={{ color: "red" }}>текст</p> после.', "До текст после."],
      [
        'До <span title="раз > два\n\nтри < четыре">текст</span> после.',
        "До текст после.",
      ],
    ],
    "an attribute whose name starts with a digit": [
      ['До <div 1data="тайна">блок</div> после.', "До блок после."],
      ["До <td 2x>ячейка</td> после.", "До ячейка после."],
      ["До <a 3d='тайна' 4=5 href=x>ссылка</a> после.", "До ссылка после."],
      ['До <p 1data="тайна\n\nещё">текст</p> после.', "До текст после."],
      [
        'До <li [класс]="тайна" (click)="go()" *ngIf="тайна" #ref>текст</li> после.',
        "До текст после.",
      ],
      ["До <a href=/x/{id}>ссылка</a> после.", "До ссылка после."],
    ],
    "a relative path with spaces": [
      ["Открой My Files/a.txt и проверь.", "Открой a и проверь."],
      ["My Files/a.txt готов.", "a готов."],
      ["Файл My Files/sub/My Docs/a.txt готов.", "Файл a готов."],
      ["Файл My Files\\a.txt готов.", "Файл a готов."],
      ["Файл Program Files/Flock/app.exe готов.", "Файл app готов."],
      ["Файл Program Files (x86)/Flock/app.exe готов.", "Файл app готов."],
      ["Открой «My Files/a.txt» и жди.", "Открой «a» и жди."],
      ["Открой `My Files/a.txt` и жди.", "Открой a и жди."],
      ["[текст](My Files/a.txt) готов.", "текст готов."],
      ["Файл New folder/a.txt готов.", "Файл a готов."],
      ["Файл Мои документы/отчёт.docx готов.", "Файл отчёт готов."],
      ["Мои документы/отчёт.docx готов.", "отчёт готов."],
      ["Открой Новая папка/план.txt сегодня.", "Открой план сегодня."],
      ["Файл Мои документы/Новая папка/план.txt готов.", "Файл план готов."],
      ["- My Files/a.txt\n- Tom & Jerry/b.txt\n", "a. b."],
      ["Открой документы/план.txt.", "Открой план."],
      ["Запусти node build/pack.mjs сейчас.", "Запусти node pack сейчас."],
      [
        "Проект Unity Assets/Scripts/Player.cs открыт.",
        "Проект Unity Player открыт.",
      ],
      [
        "Ветка GitHub owner/repo-name готова.",
        "Ветка GitHub repo name готова.",
      ],
    ],
    "a path with commas and spaces": [
      ["Файл /home/user/My Group, Inc/plan.txt готов.", "Файл plan готов."],
      ["Файл /home/user/My Group, Inc./plan.txt готов.", "Файл plan готов."],
      [
        "Файл C:/Work/Smith, Jones & Co/план на год.docx готов.",
        "Файл план на год готов.",
      ],
      [
        "Файл C:\\Документы\\Иванов, Петров\\отчёт.docx готов.",
        "Файл отчёт готов.",
      ],
      [
        "Файл /srv/My Group, Inc, Ltd/sub dir/plan.txt, потом жди.",
        "Файл plan, потом жди.",
      ],
      [
        "Открой «/home/user/My Group, Inc/plan.txt» и жди.",
        "Открой «plan» и жди.",
      ],
      [
        "Открой `/home/user/My Group, Inc/plan.txt` и жди.",
        "Открой plan и жди.",
      ],
      ["[план](/home/user/My Group, Inc/plan.txt) готов.", "план готов."],
      ["Файл My Group, Inc/plan.txt готов.", "Файл plan готов."],
      [
        "Пути /usr/local/bin, /etc/hosts и C:/Unity, D:/Архив.",
        "Пути bin, hosts и Unity, Архив.",
      ],
      ["Проверь C:/Unity, src/ui и docs/plan.md.", "Проверь Unity, ui и plan."],
      [
        "Лежит в E:/Unity, там src/ui и tests/fixtures.",
        "Лежит в Unity, там ui и fixtures.",
      ],
      ["Диск C:/Данные, проверь отчёт.", "Диск Данные, проверь отчёт."],
    ],
    "a mark that was forgotten": [
      ['До <a href="x>ссылка</a>\n\nНовый абзац.', "До ссылка Новый абзац."],
      ["Если a <b\n\nНовый абзац.", "Если a b Новый абзац."],
      [
        "Если a < b.\n\nThen go on = yes. Дальше.",
        "Если a b. Then go on yes. Дальше.",
      ],
    ],
  }))
    it(`speaks ${name}`, () => {
      for (const [text, expected] of cases) {
        const sentences = speak(text);
        assert.equal(heard(sentences), expected, text);
        // Neither markup nor a Latin letter or a digit is left for Silero.
        const said = sentences.map(respell).join(" ");
        assert.doesNotMatch(said, /[A-Za-z<>{}]|\d/, text);
      }
    });
});

describe("the speakable stage", () => {
  const CASES = [
    [
      "Смотри [инструкцию](https://github.com/OpenBMB/VoxCPM#readme) перед запуском.",
      "Смотри инструкцию перед запуском.",
    ],
    [
      "Файл C:/Users/name/.distill/cache/plugins/voice/models/config.json обновлён.",
      "Файл config обновлён.",
    ],
    [
      "Лежит в E:\\Work\\sample_app\\sample-parts\\notes\\voice-quality-v3-spec.md.",
      "Лежит в voice quality spec.",
    ],
    [
      "Исправил `src-tauri/src/services/plugin_host/mod.rs` и `manager.rs`.",
      "Исправил plugin host и manager.",
    ],
    ['Папка "C:\\Program Files\\Unity\\Hub" занята.', 'Папка "Hub" занята.'],
    [
      "Подробности: https://huggingface.co/openbmb/VoxCPM2.",
      "Подробности: ссылка.",
    ],
    [
      "Прочитай по https://example.com/a?b=1 сегодня.",
      "Прочитай по ссылке сегодня.",
    ],
    [
      "Модель открыта (https://huggingface.co/openbmb/VoxCPM2) для всех.",
      "Модель открыта для всех.",
    ],
    [
      "Коммит 2f66dfaa0623d0f90aa027b28a49ad3260edf40d в main.",
      "Коммит в main.",
    ],
    ["Коммит `2f66dfaa` готов.", "Коммит готов."],
    [
      "SHA-256: 04cc9b1d08ce38bcaa9d02c488d80d3e6806d17f7eaa7c95982f36a3cbf50b2e.",
      ".",
    ],
    ["Сессия 87f234f9-2d50-4a6c-9774-fa3a4351c8e0 закрыта.", "Сессия закрыта."],
    [
      "**Готово.** Это *важно* и ~~старое~~ новое.",
      "Готово. Это важно и старое новое.",
    ],
    ["## Что изменилось\nТекст.", "Что изменилось.\nТекст."],
    ["- первый пункт\n- [x] второй пункт;\n", "первый пункт.\nвторой пункт."],
    ["1. Собрать\n2. Запустить\n", "Первое: Собрать.\nВторое: Запустить."],
    [
      "| Движок | Память |\n|---|---|\n| Silero | 0 ГБ |\n| VoxCPM2 | 6 ГБ |\n",
      "Silero: ноль гигабайт.\nVoxCPM2: шесть гигабайт.",
    ],
    [
      "Запусти `npm run build` с флагом `--release`.",
      "Запусти npm run build с флагом.",
    ],
    [
      "Функция `createFilter()` и поле `max_length` удалены.",
      "Функция и поле удалены.",
    ],
    ["Ветка `main` на `CUDA`.", "Ветка main на CUDA."],
    [
      "Свободно 7 ГБ из 12 ГБ.",
      "Свободно семь гигабайт из двенадцати гигабайт.",
    ],
    [
      "Весит 147 МБ, частота 48 кГц.",
      "Весит сто сорок семь мегабайт, частота сорок восемь килогерц.",
    ],
    [
      "Ответ за 1 мс, потом 2 мс, потом 25 мс.",
      "Ответ за одну миллисекунду, потом две миллисекунды, потом двадцать пять миллисекунд.",
    ],
    [
      "Задержка 0,3 с и 1.5 с.",
      "Задержка ноль целых три десятых секунды и одна целая пять десятых секунды.",
    ],
    [
      "Готово на 99,5 % и 21%.",
      "Готово на девяносто девять целых пять десятых процента и двадцать один процент.",
    ],
    [
      "Версия 2.0.3 и Python 3.12.",
      "Версия два ноль три и Python три двенадцать.",
    ],
    [
      "Всего 5 000 000 строк и 1234 файла.",
      "Всего пять миллионов строк и тысяча двести тридцать четыре файла.",
    ],
    ["Около 7 ГБ, до 300 знаков.", "Около семи гигабайт, до трёхсот знаков."],
    [
      "Встреча 25 декабря в 01:25, релиз 2026-12-25.",
      "Встреча двадцать пятого декабря в один двадцать пять, релиз двадцать пятого декабря.",
    ],
    ["Нужно 3-5 минут.", "Нужно от трёх до пяти минут."],
    [
      "Он еще не нашел счет, но идет вперед.",
      "Он ещё не нашёл счёт, но идёт вперёд.",
    ],
    [
      "Все готово и/или 90 км/ч.",
      "Все готово и или девяносто километров в час.",
    ],
    ["Готово ✅ 🎉", "Готово"],
    ["В C# и F# метод `OnEnable()` вызван.", "В C# и F# метод вызван."],
    [
      "Причина в `src/ui/PluginSettingsForm.tsx:112`: опечатка.",
      "Причина в Plugin Settings Form: опечатка.",
    ],
    [
      "Память выросла с 1.2 до 3.4 ГБ (+183%).",
      "Память выросла с одной целой двух десятых до трёх целых четырёх десятых гигабайта (плюс сто восемьдесят три процента).",
    ],
    [
      "Прогресс 7/10, приоритет №1, PR #482.",
      "Прогресс семь из десяти, приоритет номер один, PR номер четыреста восемьдесят два.",
    ],
    [
      "### 2. Итоги\nРабота при <4 ГБ.",
      "Итоги.\nРабота при меньше четырёх гигабайт.",
    ],
    [
      "Упала до -5 °C, цена 1 500 ₽ или $3.",
      "Упала до минус пяти градусов, цена тысяча пятьсот рублей или три доллара.",
    ],
    [
      "Лицензия Apache-2.0, файл Flock_0.6.3_x64-setup.exe.",
      "Лицензия Apache два ноль, файл Flock setup.",
    ],
    [
      "Обычный текст, без разметки: да — и всё.",
      "Обычный текст, без разметки: да — и всё.",
    ],
    ['Тег <em>важно</em> и <div class="row">блок</div>.', "Тег важно и блок."],
    [
      "Нажми <kbd>Ctrl</kbd>+<kbd>C</kbd>, затем<br>дальше.",
      "Нажми Ctrl+C, затем дальше.",
    ],
    ["Под<b>черк</b>нул, H<sub>2</sub>O.", "Подчеркнул, H два O."],
    [
      "Кнопка <button onClick={() => go()}>Старт</button> и <PluginCard />.",
      "Кнопка Старт и.",
    ],
    ["Тип Map<string, List<int>> и <имя файла>.", "Тип Map и имя файла."],
    ["Видно<!-- скрыто\nи тут --> дальше.", "Видно\nдальше."],
    ["Отдел R&amp;D и&nbsp;тег &lt;b&gt;.", "Отдел R и D и тег b."],
    ["Смотри src/utils и tests/fixtures.", "Смотри utils и fixtures."],
    [
      "Файл C:\\Users\\Иван Петров\\Мои документы\\отчёт.docx готов.",
      "Файл отчёт готов.",
    ],
    ["$env:USERPROFILE\\.distill\\config.toml изменён.", "config изменён."],
    [
      "HTML/CSS/JS, TCP/IP, origin/main, 24/7.",
      "HTML CSS JS, TCP IP, origin main, двадцать четыре на семь.",
    ],
    ["Ключ sk-**AAAABBBBCCCCDDDDEEEEFFFF** тут.", "Ключ sk- тут."],
    [
      "SHA-256 модели: 04cc9b1d08ce38bcaa9d02c488d80d3e6806d17f7eaa7c95982f36a3cbf50b2e. Она весит 147 МБ.",
      ". Она весит сто сорок семь мегабайт.",
    ],
    ["Диск полон🎉дальше.", "Диск полон дальше."],
    [
      "Готово за 0,3 с вместо 2 с.",
      "Готово за ноль целых три десятых секунды вместо двух секунд.",
    ],
    // Tags over several lines.
    [
      'Нажми <a\n  href="https://example.com/a"\n  class="button primary"\n>ссылку</a> тут.',
      "Нажми ссылку тут.",
    ],
    [
      'Схема <img\n  src="a.png"\n  alt="не для слуха"\n/> готова.',
      "Схема готова.",
    ],
    [
      'Кнопка <PluginCard\n  style={{ color: "red" }}\n  onClick={() => {\n    if (ok) { go(); }\n  }}\n>Старт</PluginCard\n> тут.',
      "Кнопка Старт тут.",
    ],
    ['- пункт <span\n  class="x"\n>раз</span>\n- два\n', "пункт раз.\nдва."],
    ["Если a <b\nи c> d, то да.", "Если a b\nи c d, то да."],
    ['Обрыв <a\n  href="https://example.com/a', "Обрыв"],
    // Paths with spaces, and the prose next to them.
    [
      "Файл E:/Program Files/Levocat Flock/Levocat Flock_0.6.2_x64-setup.exe готов к запуску.",
      "Файл Levocat Flock setup готов к запуску.",
    ],
    [
      "Открой C:/Users/name/My Docs/file.txt и проверь.",
      "Открой file и проверь.",
    ],
    [
      "Файл C:/Users/Иван Петров/Мои документы/мой отчёт.docx:12 готов.",
      "Файл мой отчёт готов.",
    ],
    [
      "Лежит в C:/Program Files (x86)/Some Long Vendor Name/bin/, запусти.",
      "Лежит в bin, запусти.",
    ],
    [
      "Лежит в \\\\server\\My Share\\Team Docs\\plan.docx и ~/My Docs/a.txt.",
      "Лежит в plan и a.",
    ],
    [
      "[Установщик](E:/Program Files (x86)/Levocat Flock/app.exe) готов.",
      "Установщик готов.",
    ],
    [
      "Перенеси C:/My Docs/one.txt в D:/Back Up/two.txt и проверь origin/main.",
      "Перенеси one в two и проверь origin main.",
    ],
    [
      "Папка C:/Unity содержит src/ui и tests/fixtures.",
      "Папка Unity содержит ui и fixtures.",
    ],
    [
      "Диск C:/Данные доступен на чтение/запись.",
      "Диск Данные доступен на чтение запись.",
    ],
    [
      "Открыт на чтение/запись ~/My Docs/a.txt и/или ./My Docs/b.txt.",
      "Открыт на чтение запись a и или b.",
    ],
  ];

  for (const [text, expected] of CASES)
    it(`turns ${JSON.stringify(text.slice(0, 60))} into words`, () => {
      const tidy = (value) => value.replace(/[ \t]+/g, " ").trim();
      assert.equal(tidy(speakable(text)), expected);
      assert.equal(tidy(speakable(...text)), expected, "sign by sign");
      speak(text);
    });

  it("keeps an ordinary sentence as it is", () => {
    const text = "Обычный текст, без разметки: да, и всё. Второе предложение!";
    assert.equal(speakable(text), text);
  });

  it("passes a sentence on as soon as the next one begins", () => {
    const stage = createSpeakable();
    assert.equal(stage.push("Первое готово. Второе "), "Первое готово. ");
  });
});

describe("what the filter stops", () => {
  const SECRETS = {
    "a GitHub key": `ghp_${"a1".repeat(18)}`,
    "an API key": `sk-ant-api03-${"Ab1".repeat(20)}`,
    "a key of a cloud": `AKIA${"Q7".repeat(8)}`,
  };

  for (const [name, secret] of Object.entries(SECRETS))
    it(`stays stopped: ${name}, also inside markup and paths`, () => {
      for (const text of [
        `Ключ ${secret} тут.`,
        `Ключ **${secret}** тут.`,
        `Ключ \`${secret}\` тут.`,
        `<a title="первая\n\n${secret}">ссылка</a> тут.`,
        `<div 1data="${secret}">блок</div> тут.`,
        `Файл My Files/${secret}.txt тут.`,
        `Файл /home/user/My Group, Inc/${secret}.txt тут.`,
      ]) {
        const said = heard(speak(text));
        assert.ok(!said.includes(secret), text);
        // Nor any long run of it.
        for (let at = 0; at + 12 <= secret.length; at += 1) {
          assert.ok(!said.includes(secret.slice(at, at + 12)), text);
        }
      }
    });

  it("stays stopped: code, thoughts and control text", () => {
    const said = heard(
      speak(
        "Готово.\n\n```js\nтайна();\n```\n<think>Тайна.</think><system-reminder>Тайна.</system-reminder>[[voice: тайна]] Дальше. <!-- тайна\n\nтайна --> Конец.",
      ),
    );
    assert.match(said, /^Готово\./);
    assert.match(said, /Конец\.$/);
    assert.doesNotMatch(said, /тайна/i);
  });
});

describe("any mix of parts", () => {
  const PARTS = [
    ...["Раз. ", "два ", "My Files/a.txt ", "/home/a b, c/d.txt ", "12 ГБ "],
    ...['<a title="x\n\ny">', "</a>", "<div 1a=2>", "<", ">", '"', "`", "**"],
    ...["\n", "\n\n", "- ", "| a | b |\n", "{{", "}}", ", ", "C:/Мои файлы/"],
    ...["https://example.com/a ", "3-5 ", "…", "🎉", "&amp;", "[x](y z) "],
  ];

  /** The same numbers each time. */
  function random(seed) {
    let state = seed;
    return (limit) => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 16) % limit;
    };
  }

  it("is spoken in the same way however it is cut", () => {
    const pick = random(77);
    for (let run = 0; run < 400; run += 1) {
      const length = 1 + pick(12);
      const text = Array.from({ length }, () => PARTS[pick(PARTS.length)]).join(
        "",
      );
      const bytes = Buffer.from(text);
      const whole = sentencesOf([bytes]);
      const pieces = [];
      for (let at = 0; at < bytes.length; ) {
        const end = at + 1 + pick(9);
        pieces.push(bytes.subarray(at, end));
        at = end;
      }
      assert.deepEqual(sentencesOf(pieces), whole, JSON.stringify(text));
    }
  });
});

describe("respell", () => {
  it("leaves no Latin letter, and Cyrillic as it is", () => {
    for (const text of ["Открой GitHub и Unity.", "Метод OnEnable, C# и CUDA."])
      assert.doesNotMatch(respell(text), /[A-Za-z]/, text);
    const russian = "Обычный текст, без разметки.";
    assert.equal(respell(russian), russian);
  });
});

it("audit_f_02_regression: bounds retained and normalized text independently of delivery size", (t) => {
  for (const pattern of ["</a", "<a ", "C:\\Program Files\\Long Folder ", "Aa, "]) {
    for (const size of [16384, 32768, 65536]) {
      const input = pattern.repeat(Math.ceil(size / pattern.length)).slice(0, size);
      const outputs = [];
      for (const step of [size, 64]) {
        const metrics = {};
        const stage = createSpeakable(metrics);
        const start = performance.now();
        let output = "";
        for (let i = 0; i < size; i += step) output += stage.push(input.slice(i, i + step));
        outputs.push(output + stage.end());
        assert.equal(metrics.scanned, size);
        assert.ok(metrics.normalized <= size && metrics.maxHeld <= 2000);
        t.diagnostic(JSON.stringify({ pattern, size, step, ...metrics, ms: performance.now() - start }));
      }
      assert.equal(outputs[0], outputs[1]);
    }
  }
});

it("audit_f_02_control: keeps long protected spans silent until their own closing delimiter", () => {
  for (const [open, close] of [['<x title="', '">'], ["<!--", "-->"], ["\x60", "\x60"],
    ["[name](", ")"], ["https://site/", " "], ["C:\\folder\\", "\n"]]) {
    const text = "Привет. " + open + "тайна".repeat(1400) + close + " Готово.";
    const bytes = Buffer.from(text);
    const pieces = Array.from({ length: Math.ceil(bytes.length / 63) }, (_, i) =>
      bytes.subarray(i * 63, (i + 1) * 63));
    for (const said of [speakable(...text), heard(sentencesOf(pieces))]) {
      assert.doesNotMatch(said, /тайна/);
      assert.equal((said.match(/Привет/g) ?? []).length, 1);
      assert.equal((said.match(/Готово/g) ?? []).length, 1);
    }
  }
});

it("audit_v10_regression: speaks all fractional digits of percentages and measures", () => {
  const long = speakable("8".repeat(2003));
  assert.equal(long.match(/восемь/g)?.length, 2003);
  assert.equal(speakable("0,0001%"), "ноль и ноль ноль ноль один процента");
  assert.equal(speakable("0,0009%"), "ноль и ноль ноль ноль девять процента");
  assert.equal(speakable("1,2349 кг"), "один и два три четыре девять килограмма");
});

it("audit_v10_control: retains trailing zeros and the existing short number readings", () => {
  assert.equal(speakable("1,23490 кг"), "один и два три четыре девять ноль килограмма");
  assert.equal(speakable("1,25"), "одна целая двадцать пять сотых");
  assert.equal(speakable("12"), "двенадцать");
  assert.equal(speakable("Версия 2.0.3"), "Версия два ноль три");
  assert.equal(speakable("2026-12-25"), "двадцать пятого декабря");
});

it("audit_v19_regression: speaks both pipe rows once at every byte split", () => {
  const lines = "| Первая | 12 |\n| Вторая | 44 |";
  assert.equal(heard(speak(lines)), "Первая: двенадцать. Вторая: сорок четыре.");
});

it("audit_v19_control: drops a true table header and flushes a lone row", () => {
  const first = "| Первая | 12 |";
  assert.equal(heard(speak(first + "\n| --- | --- |\n| Вторая | 44 |")), "Вторая: сорок четыре.");
  assert.equal(heard(speak(first)), "Первая: двенадцать.");
});
