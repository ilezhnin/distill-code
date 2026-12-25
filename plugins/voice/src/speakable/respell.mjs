// Silero says Cyrillic only: Latin letters are left out without an error. This
// writes Latin words the way a Russian developer says them. "+" stands before
// the stressed vowel. For an engine that reads Latin itself it is not used.

import { integerWords } from "./speakable.mjs";

const LETTERS = Object.fromEntries(
  "a эй|b би|c си|d ди|e и|f эф|g джи|h эйч|i ай|j джей|k кей|l эл|m эм|n эн|o оу|p пи|q кью|r ар|s эс|t ти|u ю|v ви|w дабл ю|x икс|y уай|z зет"
    .split("|")
    .map((pair) => [pair[0], pair.slice(2)]),
);

const WORDS = new Map(
  "agent +эйджент|agents +эйджентс|apache ап+ачи|api эй пи +ай|app апп|backend бэк+энд|branch бранч|browser бр+аузер|build билд|cache кэш|cargo к+арго|chat чат|claude клод|cli си эл +ай|code код|codex к+одекс|commit комм+ит|config к+онфиг|ctrl контр+ол|cuda к+уда|debug деб+аг|docker д+окер|error +эррор|file файл|flock флок|frontend фронт+энд|git гит|github гитх+аб|google гугл|host хост|hub хаб|javascript джаваскр+ипт|json джейс+он|kitten к+иттен|linux л+инукс|log лог|main мейн|manager м+енеджер|merge мерж|node нод|ok ок+ей|open +оупен|origin ор+иджин|plugin пл+агин|plugins пл+агины|prompt промпт|pull пул|push пуш|python п+айтон|react ри+акт|readme р+идми|release рел+из|request рекв+ест|run ран|runtime рант+айм|rust раст|script скрипт|server с+ервер|settings с+еттингс|setup сет+ап|silero сил+еро|spec спек|start старт|step степ|stop стоп|studio ст+удио|tauri т+аури|test тест|token т+окен|torch торч|typescript тайпскр+ипт|unity +юнити|update апд+ейт|voice войс|voxcpm вокс си пи +эм|qwen квен|chatterbox ч+аттербокс|windows в+индоус|worker в+оркер"
    .split("|")
    .map((pair) => pair.split(/ (.*)/s).slice(0, 2)),
);

/** Longer spellings first. What is left goes letter by letter. */
const SOUNDS = [
  ["tion", "шн"],
  ["sch", "ш"],
  ["igh", "ай"],
  ["sh", "ш"],
  ["ch", "ч"],
  ["th", "т"],
  ["ph", "ф"],
  ["ck", "к"],
  ["oo", "у"],
  ["ee", "и"],
  ["ea", "и"],
  ["ou", "ау"],
  ["ow", "оу"],
  ["ai", "ей"],
  ["ay", "ей"],
  ["qu", "кв"],
  ["ya", "я"],
  ["yu", "ю"],
  ["ce", "се"],
  ["ci", "си"],
  ["cy", "си"],
  ["ge", "дже"],
];
const SINGLE = Object.fromEntries(
  [..."abcdefghijklmnopqrstuvwxyz"].map((letter, index) => [
    letter,
    "а б к д е ф г х и дж к л м н о п к р с т у в в кс и з".split(" ")[index],
  ]),
);

function bySound(word) {
  let rest = word.replace(/(?<=[a-z]{2}[^aeiouy])e$/, "");
  let said = "";
  while (rest !== "") {
    const [from, to] = SOUNDS.find(([from]) => rest.startsWith(from)) ?? [
      rest[0],
      SINGLE[rest[0]] ?? "",
    ];
    said += to;
    rest = rest.slice(from.length);
  }
  return said;
}

const byLetter = (word) =>
  [...word.toLowerCase()].map((letter) => LETTERS[letter]).join(" ");

/** @param {string} text One sentence that `createSpeakable` has been through. */
export const respell = (text) =>
  text
    // Before the stress marks come in: "Ctrl+C", "C++".
    .replace(/\s*\+\s*/g, " плюс ")
    .normalize("NFKD")
    .replace(/(?<=[A-Za-z])\p{M}+/gu, "")
    .normalize("NFC")
    .replace(
      /(?<![A-Za-z])([A-G])#/g,
      (_, letter) => `${LETTERS[letter.toLowerCase()]} шарп`,
    )
    // Whatever is still a digit stands in a word: "VoxCPM2", "код5".
    .replace(/\d+/g, (digits) =>
      digits.length > 9 ? " " : ` ${integerWords(Number(digits))} `,
    )
    .replace(/_/g, " ")
    .replace(/ {2,}/g, " ")
    .replace(/ (?=[,.;:!?)»])/g, "")
    .replace(/[A-Za-z]+/g, (word) => {
      const known = WORDS.get(word.toLowerCase());
      if (known) return known;
      const isAbbreviation =
        word.length === 1 ||
        /^[A-Z]{2,5}$/.test(word) ||
        !/[aeiouy]/i.test(word);
      return isAbbreviation ? byLetter(word) : bySound(word.toLowerCase());
    });
