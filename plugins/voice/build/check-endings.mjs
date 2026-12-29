// Does Voice say all of a text? Speaks with the installed natural voices and has
// Whisper listen:
//
//   node build/check-endings.mjs CACHE_DIR DATA_DIR --whisper DIR --out DIR [--control DIR]
//     [--only control|texts|presets|replies|passages]
//
// Check A takes a finished WAV: is every clause heard and are the last words, is
// its length usual, does it end in time (check_endings.py)? Check B takes what
// the worker reports about the run: did every part end by itself, and quietly? A
// WAV cannot tell that, so the control has check A only.
//
// A live take also has to have every part said to its end. «Готово.» once ended
// after «Го», in the silence of its «т»: Whisper wrote the whole word, and the
// run ended by itself and quietly. Only the length of that part shows it.
//
//   control   recordings of the listening tests, `<voice>_<text>.wav` in DIR and
//             in `round2/samples` of it, whose faults are known
//   texts     the texts A to D with each of the four voices, and how fast it is
//   presets   three texts with each of the four voices
//   replies   one long reply with two voices, all the way from its Markdown
//   passages  100 invented passages with the default voice, 30 of them long
//
// Needs the graphics card. Neither this file nor check_endings.py is packed.

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { GRAMMAR } from "../backend/grammar.mjs";
import { PRESETS, pythonOf, QwenEngine, runtimeOptions } from "../backend/tts-qwen-adapter.mjs";
import { verifier, Worker } from "../backend/worker.mjs";
import { SpeechQueue } from "../src/playback/playback.mjs";
import { respell } from "../src/speakable/respell.mjs";
import { startTurn } from "../src/turn/turn.mjs";
import { runProgram } from "./install-nano-runtime.mjs";

const LISTEN = fileURLToPath(new URL("./check_endings.py", import.meta.url));
const WORKER = fileURLToPath(
  new URL("../backend/tts_qwen_worker.py", import.meta.url),
);
const RATE = 24_000;
const QUIET_DB = -35;
/** Zeros between two parts, in samples. The shortest pause of the worker is 0.1 s. */
const GAP = RATE / 12;
/** Louder than this, of 1, a window of 10 ms has sound in it. */
const LOUD = 0.01;
/** Seconds that a syllable takes at least. The shortest good ones took 0.11, «Го» for «Готово» 0.04. */
const SYLLABLE = 0.1;
/** What Flock allows for a sentence (MAX_SENTENCE in backend.mjs). */
const maxLength = 300;

const TEXTS = {
  A: "Готово. Исправил спич и войс квалити спек, подробности в инструкции. Она весит сто сорок семь мегабайт, а первая фраза готова за ноль целых три десятых секунды вместо двух секунд. Все уже всё проверили: каталог обновлён, договор соблюдён, старый замок на файле снят. Когда звонит телефон, не надо баловать плагин: ему нужно сосредоточение.",
  B: "Слушай, тут в коде нашлась одна странность. Загрузка срабатывает дважды, причём только после перезапуска. Хочешь, покажу, где именно?",
  C: "Старый замок на холме давно закрыт, а новый замок на двери стоит дорого. Большая часть работы уже готова, но коридор стал уже. Когда мама звонит, надо ответить.",
  D: "Получилось! Представляешь, с первого раза. Нет, подожди... А тесты кто-нибудь запускал?",
  Q1: "Ты уже проверил, почему тест упал?",
};
/**
 * The recordings of the control that Whisper has to refuse. Nothing else may be.
 *
 * Round 1 is the strict half: `masha_B` ends too early, the other eleven are
 * complete. `dima-low_Q1` of round 2 is no loss Voice can repeat. It was made
 * before Whisper was there and had passed a comparison of its sound only. Its
 * «тест упал» is spoken so unclearly that Whisper writes «ты оступал». That file
 * never changes. Voice itself says the same text with the same voice under
 * `presets`, where Whisper has to hear every word.
 */
const REFUSED = ["samples/masha_B.wav", "round2/samples/dima-low_Q1.wav"];

/** A reply as an agent writes it. Read aloud it takes about 70 seconds. */
const REPLY = `Готово, загрузка больше не срабатывает дважды. Причина оказалась простой: после перезапуска обработчик подписывался на событие ещё раз, а старую подписку никто не снимал. Теперь она снимается, как только окно закрывается.

Вот что изменилось:

- Подписка живёт ровно столько, сколько открыто окно.
- Список обновляется один раз, даже если нажать кнопку несколько раз подряд.
- Старый замок на файле снимается сам, если программа закрылась с ошибкой.

Я проверил это на трёх проектах в Unity. Первый запуск стал быстрее примерно на две секунды, память больше не растёт, а в журнале нет ни одного предупреждения. На GitHub я пока ничего не отправлял.

Есть одна странность. Если отключить сеть прямо во время загрузки, окно ждёт ответа почти минуту. Это было и раньше, и на твою работу не влияет, но выглядит так, будто всё зависло. Я бы добавил понятное сообщение и кнопку отмены.

Когда позвонит тестировщик, скажи ему, что сценарий с перезапуском можно проходить заново. Хочешь, я сразу исправлю и ожидание, или сначала посмотришь сам?
`;

/** Ends with a statement. Also what stands before the last sentence. */
const PLAIN = `Сборка прошла без ошибок. Я поправил обработку пустого списка. Кнопка теперь работает и на телефоне. Старые записи остались на месте. Новый экран открывается заметно быстрее. Проверка занимает около минуты. Ошибка пряталась в чтении настроек. Файл с примерами лежит в соседней папке. Лишние запросы больше не отправляются. Окно запоминает свой размер. Поиск находит даже слова с опечатками. Письма уходят сразу после оплаты. Список обновляется сам. Память больше не растёт. Счётчик показывает верное число. Меню закрывается по нажатию на пустое место. Картинки загружаются по очереди. Заметка сохраняется каждые десять секунд. Звук выключается вместе с окном. Таблица помещается на экран целиком. Сервер отвечает за полсекунды. Документ открывается только для чтения. Ссылка ведёт на нужную страницу. Подсказка появляется после паузы. Архив распаковывается без пароля. Команда завершается с понятным сообщением. Пустые строки пропускаются. Журнал хранится одну неделю. Дата показывается по местному времени. Порядок строк не меняется. Первый запуск длится дольше остальных. Панель можно перетащить вправо. Уведомления приходят без задержки.`;
/** Ends with a short clause after a comma. */
const CLAUSES = `Проверь отчёт ещё раз, если успеешь. Я всё записал, как договорились. Оставь это на завтра, так спокойнее. Тест проходит, но не всегда. Перезапусти программу, и всё пройдёт. Мы нашли причину, наконец-то. Скажи мне, когда закончишь. Удали старую версию, она не нужна. Подожди минуту, я сейчас. Файл на месте, просто он скрыт. Я бы не спешил, честно говоря. Сделай копию, на всякий случай. Запрос дошёл, ответа пока нет. Это не ошибка, так задумано. Настройка сохранилась, я проверил. Выбери первый вариант, он проще. Список готов, можно смотреть. Не трогай этот файл, он общий. Загрузка закончилась, всё хорошо. Мне кажется, дело в кеше. Попробуй снова, должно получиться. Я исправил опечатку, теперь верно. Закрой лишние окна, станет легче. Ответ короткий, зато точный. Начни с простого, потом усложним. Всё работает, как и раньше. Напиши мне, если что. Код чистый, замечаний нет. Окно мигает, но редко. Вернись к началу, там подсказка. Цифры сошлись, спасибо. Обнови страницу, данные свежие. Мы почти закончили, осталось немного. Дай мне час, не больше.`;
/** Ends with a short question. */
const QUESTIONS = `Всё понятно? Продолжаем? Что скажешь? Запускать сейчас? Ты согласен? Нужна помощь? Может, подождём? Где искать дальше? Кто это проверит? Оставить как есть? Когда начнём? Это всё? Показать пример? Сохранить изменения? Почему так долго? Какой вариант лучше? Повторить ещё раз? Удалить старое? Тебе так удобно? Что дальше? Открыть настройки? Правильно? Откуда эта цифра? Сколько осталось? Попробуем иначе? Куда его положить? Чем это закончилось? Ты видел отчёт? Записать это? Сделать короче? Кому отправить? Есть вопросы? Начнём с главного?`;
/** One sentence each, too long for the model at once. The one before the last has no clause to cut it at. */
const LONG = `Когда программа запускается в первый раз, она читает настройки из старого файла, переносит их в новую папку, проверяет каждую строку и только после этого показывает главное окно. Я посмотрел журнал за последнюю неделю и нашёл причину: сервер закрывал соединение раньше, чем приходил ответ, поэтому запрос повторялся, а пользователь видел одну и ту же ошибку. Если сборка снова остановится на середине, не удаляй временные файлы сразу, сначала сохрани журнал, потом закрой все лишние программы и попробуй запустить её ещё раз. Новая версия занимает меньше места, быстрее открывает большие проекты и не теряет изменения при внезапном отключении питания — раньше в таком случае пропадала вся работа за час. Тест проверяет три вещи: что кнопка появляется вовремя, что нажатие срабатывает только один раз, и что после закрытия окна в памяти не остаётся ничего лишнего. Мы договорились так: ты проверяешь загрузку картинок и звука, я занимаюсь поиском и настройками, а вечером вместе смотрим, что получилось, и решаем, можно ли выпускать обновление. Список слева показывает только открытые задачи; закрытые лежат в архиве, их можно найти по названию, по дате или по имени того, кто их закрыл, но изменить уже нельзя. Раньше каждая страница загружалась целиком, даже если на экране помещались всего две строки, теперь приложение берёт только то, что видно, и остальное подгружает при прокрутке. Проблема не в самом запросе, а в порядке действий: сначала приходит ответ, потом обновляется список, и только в конце окно узнаёт, что данные изменились, хотя должно быть наоборот. Чтобы восстановить проект, открой последнюю копию, сравни её с текущей папкой, перенеси недостающие файлы вручную, а затем запусти полную проверку и дождись зелёной отметки. Вчера вечером я запустил длинную проверку на всех старых проектах, и к утру она нашла четыре места, где результат отличается от ожидаемого: два из них связаны с датами, одно — с пустыми строками, а последнее появляется только тогда, когда система настроена на другой язык. Первый вариант проще, его можно сделать за один день, но он не решает проблему с большими файлами; второй вариант сложнее, зато он работает с любым размером, не занимает лишнюю память и позволяет продолжить загрузку с того места, где она прервалась. Самая частая жалоба - долгий запуск, и она справедлива: программа проверяет обновления, загружает расширения, читает историю и только потом рисует окно, хотя порядок должен быть обратным. Обновление главного экрана после каждого сохранения большого проекта занимало почти половину всего времени работы программы на старых компьютерах с медленным диском и небольшим объёмом памяти. Как думаешь, стоит ли сразу переносить все настройки в новую папку, или лучше сначала оставить старую, подождать неделю и посмотреть, не появятся ли жалобы от тех, кто ещё не обновился?`;

const listed = (text) => text.match(/[^.?]+[.?]/g).map((line) => line.trim());

/**
 * One to four sentences each, and a third of them for each kind of end. Three of
 * ten have a long sentence in the middle: replies of 150 to 400 characters.
 */
export function passages(count = 100) {
  const before = listed(PLAIN);
  const ends = [CLAUSES, QUESTIONS, PLAIN].map(listed);
  const middle = listed(LONG);
  return Array.from({ length: count }, (_, i) => {
    const kind = ends[i % 3];
    const at = Math.floor(i / 3);
    // Seven and eleven share nothing with 33, so the leads keep changing.
    const lead = Array.from(
      { length: i % 4 },
      (_, k) => before[(at * 7 + (k + 1) * 11 + 1) % before.length],
    );
    const isLong = i % 10 >= 7;
    const number = 3 * Math.floor(i / 10) + (i % 10) - 7;
    const long = isLong ? [middle[number % middle.length]] : [];
    return [...lead, ...long, kind[at % kind.length]].join(" ");
  });
}

export function wav(pcm, rate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8, "latin1");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "latin1");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * The texts that the worker gives the model one by one, for each take. A take
 * lists its requests, because a line that ends with a colon is a request of its
 * own, and joined with the next one it would be one sentence.
 */
export async function partsOf(python, takes) {
  const program = `import json, sys
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]).parent))
from tts_qwen_worker import in_parts
print(json.dumps([[part for text in take for part, _ in in_parts(text)] for take in json.loads(sys.argv[2])]))`;
  const args = ["-I", "-B", "-c", program, WORKER, JSON.stringify(takes)];
  return JSON.parse(await runProgram(python, args));
}

/** The stretches of 16-bit sound between the pauses, which are zeros. */
function stretches(samples) {
  const found = [];
  let start = 0;
  let zeros = 0;
  const close = (end) => {
    if (end - start > RATE / 50) found.push(samples.subarray(start, end));
  };
  for (const [at, sample] of samples.entries()) {
    if (sample === 0) {
      zeros += 1;
      continue;
    }
    if (zeros >= GAP) {
      close(at - zeros);
      start = at;
    }
    zeros = 0;
  }
  close(samples.length - (zeros >= GAP ? zeros : 0));
  return found;
}

/** Seconds from the first sound to the last one. */
function spanOf(samples) {
  const size = RATE / 100;
  const loud = [];
  for (let at = 0; at + size <= samples.length; at += size) {
    const sum = samples
      .subarray(at, at + size)
      .reduce((all, sample) => all + (sample / 32_768) ** 2, 0);
    if (Math.sqrt(sum / size) > LOUD) loud.push(at / size);
  }
  return loud.length === 0 ? 0 : (loud.at(-1) - loud[0] + 1) / 100;
}

/**
 * The parts that are too short for their syllables, in words. When there are
 * not as many stretches of sound as parts, that is told instead: then nothing
 * can be compared, which is no pass.
 */
export function shortRuns(pcm, parts) {
  const samples = new Int16Array(
    pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length),
  );
  const sounds = stretches(samples);
  if (sounds.length !== parts.length)
    return [`${sounds.length} stretches of sound for ${parts.length} parts`];
  return parts.flatMap((part, i) => {
    const syllables = part.match(/[аеёиоуыэюя]/gi)?.length ?? 0;
    const span = spanOf(sounds[i]);
    return span < SYLLABLE * Math.max(1, syllables)
      ? [`${part} (${span.toFixed(2)} s)`]
      : [];
  });
}

/** Speaks through the engine of the package and keeps what each run reports. */
export class Speaking {
  #engine;
  #runs = [];

  constructor(cacheDir, dataDir) {
    this.#engine = new QwenEngine({
      baseDir: cacheDir,
      dataDir,
      startWorker: (options) => {
        const worker = new Worker(options);
        const request = worker.request.bind(worker);
        worker.request = async (...message) => {
          const answer = await request(...message);
          if (answer.header.ended) this.#runs.push(answer.header);
          return answer;
        };
        return worker;
      },
    });
  }

  /** One text, given to the engine as it is. */
  async speak(name, text) {
    this.#runs = [];
    const start = performance.now();
    const { signal } = new AbortController();
    const chunks = [];
    let first;
    const request = { text, voice: { name } };
    for await (const { pcm } of this.#engine.synthesize(request, { signal })) {
      first ??= performance.now() - start;
      chunks.push(pcm);
    }
    const pcm = Buffer.concat(chunks);
    const speed = (performance.now() - start) / (pcm.length / 48);
    const requests = [text];
    return {
      text,
      requests,
      pcm,
      first: first / 1000,
      speed,
      run: this.#run(),
    };
  }

  /** A reply in Markdown, as Flock has it read: filter, sentences, queue. */
  async read(name, reply) {
    this.#runs = [];
    const start = performance.now();
    const texts = [];
    const chunks = [];
    let first;
    const { promise, resolve, reject } = Promise.withResolvers();
    const queue = new SpeechQueue({
      engine: {
        synthesize: (request, options) => {
          texts.push(respell(request.text).replaceAll("+", ""));
          return this.#engine.synthesize(request, options);
        },
      },
      sink: {
        write: async ({ pcm }) => {
          first ??= performance.now() - start;
          chunks.push(pcm);
        },
        drain: async () => {},
        stop: async () => 0,
      },
      onChange: ({ state, error }) => {
        if (error) reject(error);
        const { utterances } = queue.snapshot();
        if (state === "spoken" && utterances.length === 0) resolve();
      },
    });
    void queue.switchChat("chat");
    const turn = startTurn({
      queue,
      chat: "chat",
      grammar: GRAMMAR,
      maxLength,
    });
    const segment = turn.openSegment({ message: "reply", voice: { name } });
    segment.write(Buffer.from(reply));
    segment.close();
    try {
      if (!texts.length) throw Object.assign(new Error("Nothing to say"), { code: "nothing_to_say" });
      await promise;
    } finally {
      await queue.close();
    }
    const pcm = Buffer.concat(chunks);
    const speed = (performance.now() - start) / (pcm.length / 48);
    const text = texts.join(" ");
    return {
      text,
      requests: texts,
      pcm,
      first: first / 1000,
      speed,
      run: this.#run(),
    };
  }

  /** What the runs since the last call report, as if they were one. */
  #run() {
    const early = this.#runs.find(({ ended }) => ended !== "eos");
    return {
      ended: early?.ended ?? "eos",
      tailDb: Math.max(...this.#runs.map(({ tailDb }) => tailDb)),
      heldBack: this.#runs.reduce((sum, { heldBack }) => sum + heldBack, 0),
      frames: this.#runs.reduce((sum, { frames }) => sum + frames, 0),
    };
  }

  close() {
    return this.#engine.close();
  }
}

const passesB = ({ ended, tailDb }) => ended === "eos" && tailDb < QUIET_DB;

/** What check A says about files, in their order. */
async function listen(entries, { cacheDir, dataDir, whisper, out, name }) {
  if (!entries.length) throw new Error("No recordings to evaluate");
  const list = join(out, `${name}.json`);
  writeFileSync(list, JSON.stringify(entries));
  await verifier(runtimeOptions(cacheDir, dataDir))();
  const args = ["-I", "-B", LISTEN, whisper, list];
  const printed = await runProgram(pythonOf(cacheDir), args);
  const heard = printed
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  writeFileSync(
    join(out, `${name}.heard.json`),
    JSON.stringify(heard, null, 1),
  );
  return heard;
}

const fails = (rule) => (entry) => entry.failed.includes(rule);

function tell(entry) {
  const { file, failed, ratio, tail, lost, unclear, text, heard, run } = entry;
  const short = entry.short ?? [];
  const how = run ? ` ${run.ended} ${run.tailDb} dB` : "";
  console.log(
    `  ${basename(file)}: rules ${failed.join()}, ratio ${ratio}, tail ${tail} s${how}`,
  );
  if (lost.length > 0) console.log(`    left out: ${lost.join(" | ")}`);
  if (short.length > 0) console.log(`    too short: ${short.join(" | ")}`);
  if (unclear.length > 0) console.log(`    unclear: ${unclear.join(" | ")}`);
  console.log(`    text:  ${text}\n    heard: ${heard}`);
}

async function checkControl(options) {
  const { control } = options;
  const files = ["samples", "round2/samples"].flatMap((folder) =>
    readdirSync(join(control, folder)).map((name) => `${folder}/${name}`),
  );
  const entries = files.map((file) => ({
    file: join(control, file),
    text: TEXTS[/_([^_]+)\.wav$/.exec(file)[1]],
  }));
  const heard = await listen(entries, { ...options, name: "control" });
  const isRight = ({ failed }, i) =>
    REFUSED.includes(files[i]) ? failed.includes(1) : failed.length === 0;
  for (const folder of ["samples/", "round2/samples/"]) {
    const own = files.flatMap((file, i) =>
      file.startsWith(folder) ? [i] : [],
    );
    const right = own.filter((i) => isRight(heard[i], i));
    const refused = own.filter((i) => heard[i].failed.length > 0);
    console.log(
      `control, ${folder}: ${right.length} of ${own.length} as known, refused: ${refused.map((i) => basename(files[i])).join(", ")}`,
    );
    for (const i of refused) tell(heard[i]);
  }
  return heard.every(isRight);
}

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
};

/** Speaks and listens. `isEnough` decides from the takes that failed a check. */
async function checkLive(name, wanted, isEnough, options) {
  if (!wanted.length) throw new Error("No texts to evaluate");
  const speaking = new Speaking(options.cacheDir, options.dataDir);
  const entries = [];
  const sounds = [];
  try {
    await speaking.speak(wanted[0].voice, "Раз."); // Loads the model.
    for (const { label, voice, text, reply } of wanted) {
      const { pcm, ...take } = reply
        ? await speaking.read(voice, reply)
        : await speaking.speak(voice, text);
      const file = join(options.out, `${label}.wav`);
      writeFileSync(file, wav(pcm, RATE));
      sounds.push(pcm);
      entries.push({ file, voice, ...take });
    }
  } finally {
    await speaking.close();
  }
  const requests = entries.map((entry) => entry.requests);
  await verifier(runtimeOptions(options.cacheDir, options.dataDir))();
  const parts = await partsOf(pythonOf(options.cacheDir), requests);
  entries.forEach((entry, i) => {
    entry.short = shortRuns(sounds[i], parts[i]);
  });
  const heard = await listen(entries, { ...options, name });
  const short = heard.filter((entry) => entry.short.length > 0);
  const failedA = heard.filter(({ failed }) => failed.length > 0);
  const failedB = heard.filter(({ run }) => !passesB(run));
  const lost = heard.filter(fails(4));
  /** Also a last word that is there but not heard as it is written. */
  const inexact = heard.filter((entry) => fails(1)(entry) || fails(4)(entry));
  const runs = parts.flat().length;
  const count = heard.length;
  const held = heard.reduce((sum, { run }) => sum + run.heldBack, 0);
  console.log(
    `${name}: check A ${count - failedA.length} of ${count}, words left out in ${lost.length}, last words not as written in ${heard.filter(fails(1)).length}, check B ${count - failedB.length} of ${count}, ends held back ${held}`,
  );
  console.log(
    ` first sound after ${median(heard.map(({ first }) => first)).toFixed(2)} s, spoken in ${median(heard.map(({ speed }) => speed)).toFixed(2)} of the audio time (medians)`,
  );
  console.log(" failed A:");
  failedA.forEach(tell);
  console.log(" failed B:");
  failedB.forEach(tell);
  console.log(` too short, in ${short.length} of ${count} (${runs} parts):`);
  short.forEach(tell);
  const unclear = heard.filter((entry) => entry.unclear.length > 0);
  console.log(" unclear, and nothing left out:");
  unclear.filter((entry) => entry.failed.length === 0).forEach(tell);
  return short.length === 0 && isEnough({ failedA, failedB, lost, inexact });
}

async function main() {
  const text = { type: "string" };
  const { positionals, values } = parseArgs({
    options: { whisper: text, out: text, control: text, only: text },
    allowPositionals: true,
  });
  const { whisper, control, only } = values;
  const suites = ["control", "texts", "presets", "replies", "passages"];
  const usable = (dir) => {
    try {
      return ["samples", "round2/samples"].every((part) =>
        readdirSync(join(dir, part)).some((name) => /\.wav$/i.test(name)));
    } catch {
      return false;
    }
  };
  if (positionals.length !== 2 || !whisper || !values.out ||
      (only !== undefined && !suites.includes(only)) ||
      ((only === "control" || control !== undefined) && !usable(control))) {
    console.error(
      "Usage: node build/check-endings.mjs CACHE_DIR DATA_DIR --whisper DIR --out DIR [--control DIR] [--only control|texts|presets|replies|passages]",
    );
    process.exitCode = 2;
    return;
  }
  const out = resolve(values.out);
  if (!existsSync(out)) mkdirSync(out, { recursive: true });
  const options = { cacheDir: resolve(positionals[0]), dataDir: resolve(positionals[1]), whisper, control, out };
  const voices = Object.keys(PRESETS);
  const eachVoice = (part, names) =>
    voices.flatMap((voice) =>
      names.map((name) => ({
        label: `${part}-${voice}_${name}`,
        voice,
        text: TEXTS[name],
      })),
    );
  const isAllThere = ({ lost, failedB }) => lost.length + failedB.length === 0;
  const parts = {
    control: () => checkControl(options),
    texts: () =>
      checkLive(
        "texts",
        eachVoice("texts", ["A", "B", "C", "D"]),
        isAllThere,
        options,
      ),
    presets: () =>
      checkLive(
        "presets",
        eachVoice("presets", ["B", "D", "Q1"]),
        ({ failedA, failedB }) => failedA.length + failedB.length === 0,
        options,
      ),
    replies: () =>
      checkLive(
        "replies",
        voices.slice(0, 2).map((voice) => ({
          label: `${voice}-long-reply`,
          voice,
          reply: REPLY,
        })),
        isAllThere,
        options,
      ),
    passages: () =>
      checkLive(
        "passages",
        passages().map((text, i) => ({
          label: `passages-${String(i).padStart(3, "0")}`,
          voice: voices[0],
          text,
        })),
        ({ inexact }) => inexact.length <= 1,
        options,
      ),
  };
  let evaluated = 0;
  for (const [name, check] of Object.entries(parts)) {
    if ((only && only !== name) || (name === "control" && !control)) continue;
    const isRight = await check();
    evaluated++;
    console.log(`${name}: ${isRight ? "passed" : "FAILED"}`);
    if (!isRight) process.exitCode = 1;
  }
  if (!evaluated) throw new Error("No suites evaluated");
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
