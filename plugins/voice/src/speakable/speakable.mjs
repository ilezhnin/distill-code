// Turns the text the filter lets through into words a Russian voice can say.
//   const speakable = createSpeakable();
//   chunker.push(speakable.push(filter.push(bytes)));
//   chunker.push(speakable.end());
// It releases whole sentences, because the chunker needs no less, and holds back
// what the next characters could still change: an open link, tag, path or code
// span, a number that waits for its unit, a table or heading line. Only a tag and
// a comment go over several lines.
//
// The filter has read the text before, so nothing here may build what the filter
// would have stopped: markup between two Latin runs leaves a space, and an
// entity is never decoded into a bracket or a letter.

const NBSP = /[\u00A0\u202F\u2009]/g;
const HAS_WORD = /[\p{L}\p{N}]/u;
const CYRILLIC = /[а-яё]/i;
/** Stands where markup was left out, until it is clear what it stood between. */
const SEAM = "\u0001";
const SEAMS_IN_LATIN = new RegExp(
  `(?<=[A-Za-z0-9_.-])${SEAM}+(?=[A-Za-z0-9_.-])`,
  "g",
);
const closeSeams = (text) =>
  text.replace(SEAMS_IN_LATIN, " ").replaceAll(SEAM, "");

// --- numbers ------------------------------------------------------------------

const ONES = [
  "ноль",
  "один",
  "два",
  "три",
  "четыре",
  "пять",
  "шесть",
  "семь",
  "восемь",
  "девять",
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать",
];
const TENS = [
  "",
  "",
  "двадцать",
  "тридцать",
  "сорок",
  "пятьдесят",
  "шестьдесят",
  "семьдесят",
  "восемьдесят",
  "девяносто",
];
const HUNDREDS = [
  "",
  "сто",
  "двести",
  "триста",
  "четыреста",
  "пятьсот",
  "шестьсот",
  "семьсот",
  "восемьсот",
  "девятьсот",
];
const ONES_GEN = [
  "нуля",
  "одного",
  "двух",
  "трёх",
  "четырёх",
  "пяти",
  "шести",
  "семи",
  "восьми",
  "девяти",
  "десяти",
  "одиннадцати",
  "двенадцати",
  "тринадцати",
  "четырнадцати",
  "пятнадцати",
  "шестнадцати",
  "семнадцати",
  "восемнадцати",
  "девятнадцати",
];
const TENS_GEN = [
  "",
  "",
  "двадцати",
  "тридцати",
  "сорока",
  "пятидесяти",
  "шестидесяти",
  "семидесяти",
  "восьмидесяти",
  "девяноста",
];
const HUNDREDS_GEN = [
  "",
  "ста",
  "двухсот",
  "трёхсот",
  "четырёхсот",
  "пятисот",
  "шестисот",
  "семисот",
  "восьмисот",
  "девятисот",
];
/** One, two to four, five and more; then the gender. */
const SCALES = [
  null,
  ["тысяча", "тысячи", "тысяч", "f"],
  ["миллион", "миллиона", "миллионов", "m"],
  ["миллиард", "миллиарда", "миллиардов", "m"],
];

const formOf = (n) => {
  const tail = n % 100;
  if (tail > 10 && tail < 20) return 2;
  return n % 10 === 1 ? 0 : n % 10 > 1 && n % 10 < 5 ? 1 : 2;
};

function below1000(n, gender, genitive) {
  const [ones, tens, hundreds] = genitive
    ? [ONES_GEN, TENS_GEN, HUNDREDS_GEN]
    : [ONES, TENS, HUNDREDS];
  const words = [hundreds[Math.floor(n / 100)]];
  let rest = n % 100;
  if (rest >= 20) {
    words.push(tens[Math.floor(rest / 10)]);
    rest %= 10;
  }
  if (rest > 0) {
    if (rest === 1 && gender === "f") words.push(genitive ? "одной" : "одна");
    else if (rest === 2 && gender === "f" && !genitive) words.push("две");
    else words.push(ones[rest]);
  }
  return words.filter(Boolean).join(" ");
}

export function integerWords(n, { gender = "m", genitive = false } = {}) {
  if (n === 0) return (genitive ? ONES_GEN : ONES)[0];
  const parts = [];
  for (let scale = 3; scale >= 0; scale -= 1) {
    const group = Math.floor(n / 1000 ** scale) % 1000;
    if (group === 0) continue;
    const forms = SCALES[scale];
    const words = below1000(group, forms ? forms[3] : gender, genitive);
    if (!forms) parts.push(words);
    // "тысяча", not "одна тысяча".
    else if (group === 1 && !genitive) parts.push(forms[0]);
    else
      parts.push(
        `${words} ${genitive ? (formOf(group) === 0 ? forms[1] : forms[2]) : forms[formOf(group)]}`,
      );
  }
  return parts.join(" ");
}

const PLACES = [
  null,
  ["десятая", "десятых"],
  ["сотая", "сотых"],
  ["тысячная", "тысячных"],
];
function decimalWords(whole, fraction, genitive = false) {
  const digits = fraction.replace(/0+$/, "");
  if (digits === "") return integerWords(whole, { genitive });
  const head =
    whole === 0
      ? "ноль целых"
      : `${integerWords(whole, { gender: "f" })} ${formOf(whole) === 0 ? "целая" : "целых"}`;
  if (digits.length > 3)
    return `${integerWords(whole)} и ${[...digits]
      .slice(0, 3)
      .map((d) => ONES[d])
      .join(" ")}`;
  const value = Number(digits);
  if (genitive) {
    const parts = [
      integerWords(whole, { gender: "f", genitive }),
      formOf(whole) === 0 ? "целой" : "целых",
      integerWords(value, { gender: "f", genitive }),
    ];
    return `${parts.join(" ")} ${formOf(value) === 0 ? PLACES[digits.length][0].replace(/ая$/, "ой") : PLACES[digits.length][1]}`;
  }
  return `${head} ${integerWords(value, { gender: "f" })} ${PLACES[digits.length][formOf(value) === 0 ? 0 : 1]}`;
}

/** Forms for 1, 2 and 5, and the gender. The form for 2 also follows a decimal. */
const UNITS = new Map(
  Object.entries({
    "ГБ|GB|GiB|Гб": ["гигабайт", "гигабайта", "гигабайт", "m"],
    "МБ|MB|MiB|Мб": ["мегабайт", "мегабайта", "мегабайт", "m"],
    "КБ|KB|KiB|kB|Кб": ["килобайт", "килобайта", "килобайт", "m"],
    "ТБ|TB|TiB": ["терабайт", "терабайта", "терабайт", "m"],
    "МГц|MHz": ["мегагерц", "мегагерца", "мегагерц", "m"],
    "ГГц|GHz": ["гигагерц", "гигагерца", "гигагерц", "m"],
    "кГц|kHz|КГц": ["килогерц", "килогерца", "килогерц", "m"],
    "Гц|Hz": ["герц", "герца", "герц", "m"],
    "мс|ms": ["миллисекунда", "миллисекунды", "миллисекунд", "f"],
    "с|сек|s|sec": ["секунда", "секунды", "секунд", "f"],
    "мин|min": ["минута", "минуты", "минут", "f"],
    ч: ["час", "часа", "часов", "m"],
    px: ["пиксель", "пикселя", "пикселей", "m"],
    "fps|FPS": ["кадр в секунду", "кадра в секунду", "кадров в секунду", "m"],
    "км/ч|km/h": ["километр в час", "километра в час", "километров в час", "m"],
    "МБ/с|MB/s": [
      "мегабайт в секунду",
      "мегабайта в секунду",
      "мегабайт в секунду",
      "m",
    ],
    "ГБ/с|GB/s": [
      "гигабайт в секунду",
      "гигабайта в секунду",
      "гигабайт в секунду",
      "m",
    ],
    "Мбит/с|Mbps": [
      "мегабит в секунду",
      "мегабита в секунду",
      "мегабит в секунду",
      "m",
    ],
    км: ["километр", "километра", "километров", "m"],
    м: ["метр", "метра", "метров", "m"],
    см: ["сантиметр", "сантиметра", "сантиметров", "m"],
    мм: ["миллиметр", "миллиметра", "миллиметров", "m"],
    кг: ["килограмм", "килограмма", "килограммов", "m"],
    "°C|°": ["градус", "градуса", "градусов", "m"],
    "₽|руб": ["рубль", "рубля", "рублей", "m"],
    "$|USD": ["доллар", "доллара", "долларов", "m"],
    "%": ["процент", "процента", "процентов", "m"],
  }).flatMap(([names, forms]) => names.split("|").map((name) => [name, forms])),
);
const UNIT = [...UNITS.keys()]
  .sort((a, b) => b.length - a.length)
  .map((name) => name.replace("$", "\\$"))
  .join("|");
const NUMBER = String.raw`\d{1,3}(?: \d{3})+(?![\d])|\d+`;
const GENITIVE_BEFORE =
  /(?:^|[^\p{L}])(?:около|до|от|из|более|менее|свыше|больше|меньше|без|после|порядка|минус|вместо|кроме|против|ниже|выше|течение|пределах)\s$/iu;
/** Stands for a number between what comes before and behind it. */
const HERE = "\u0000";
/** "с 1,2 до 3,4 ГБ": the first number stands in the genitive as well. */
const FROM_TO = new RegExp(
  `(?:^|\\s)с\\s${HERE}\\s?(?:\\p{L}+\\s)?до\\s`,
  "iu",
);
const REST = (whole, at) => `${HERE}${whole.slice(at, at + 24)}`;
const ACCUSATIVE_BEFORE = /(?:^|\s)(?:за|через|на|в|про|спустя)\s$/iu;
const VERSION_BEFORE = /(?:верси[а-я]+|релиз[а-я]*|[a-z][\w+#.]*)\s$/iu;
const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];
const DAY = [
  "",
  "первого",
  "второго",
  "третьего",
  "четвёртого",
  "пятого",
  "шестого",
  "седьмого",
  "восьмого",
  "девятого",
  "десятого",
  "одиннадцатого",
  "двенадцатого",
  "тринадцатого",
  "четырнадцатого",
  "пятнадцатого",
  "шестнадцатого",
  "семнадцатого",
  "восемнадцатого",
  "девятнадцатого",
  "двадцатого",
];
const dayWords = (day) =>
  day <= 20
    ? DAY[day]
    : day === 30
      ? "тридцатого"
      : `${day > 30 ? "тридцать" : "двадцать"} ${DAY[day % 10]}`;
const isDay = (day) => day >= 1 && day <= 31;
const versionWords = (text) =>
  text
    .split(".")
    .map((part) => integerWords(Number(part)))
    .join(" ");

function speakNumbers(text) {
  const toNumber = (digits) => Number(digits.replace(/ /g, ""));
  return text
    .replace(/(?<![\p{L}\d])(?:№|#)\s?(?=\d)/gu, "номер ")
    .replace(/(?<![\d.-])\d{4}-(\d{2})-(\d{2})(?![\d-])/g, (all, month, day) =>
      MONTHS[month - 1] && isDay(Number(day))
        ? `${dayWords(Number(day))} ${MONTHS[month - 1]}`
        : all,
    )
    .replace(
      new RegExp(
        `(?<![\\d.,])(\\d{1,2}) (${MONTHS.join("|")})(?!\\p{L})`,
        "gu",
      ),
      (all, day, month) =>
        isDay(Number(day)) ? `${dayWords(Number(day))} ${month}` : all,
    )
    .replace(
      /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])/g,
      (_, hour, minute) =>
        `${integerWords(Number(hour))} ${minute === "00" ? "ноль ноль" : minute[0] === "0" ? `ноль ${ONES[minute[1]]}` : integerWords(Number(minute))}`,
    )
    .replace(/(?<![\p{L}\d.])v?(\d+(?:\.\d+){2,})(?![\d])/giu, (_, version) =>
      versionWords(version),
    )
    .replace(
      /(?<![\p{L}\d.,-])(\d+(?:,\d+)?)\s?[–—-]\s?(?=\d+(?![\d-]))/gu,
      (_, from, at, whole) =>
        `${/(?:^|\s)от\s$/iu.test(whole.slice(0, at)) ? "" : "от "}${from} до `,
    )
    .replace(/(?<![\p{L}\d])[~≈]\s?(?=\d)/gu, "примерно ")
    .replace(/(?<![\p{L}\d])≤\s?(?=\d)/gu, "не больше ")
    .replace(/(?<![\p{L}\d])≥\s?(?=\d)/gu, "не меньше ")
    .replace(/(?<=\d)\s?[×x]\s?(?=\d)/g, " на ")
    .replace(/(?<![\p{L}\d/])24\/7(?![\d/])/gu, "двадцать четыре на семь")
    .replace(
      /(?<![\p{L}\d/])(\d+)\/(\d+)(?![\d/])/gu,
      (_, part, all) =>
        `${integerWords(Number(part))} из ${integerWords(Number(all), { genitive: true })}`,
    )
    .replace(/(?<=[A-Za-z])-(?=\d)/g, " ")
    .replace(/\$(\d[\d ]*(?:[.,]\d+)?)/g, "$1 $$")
    .replace(/<\s?(?=\d)/g, "меньше ")
    .replace(/>\s?(?=\d)/g, "больше ")
    .replace(/(?<![\p{L}\d])\+(?=\d)/gu, "плюс ")
    .replace(/(?<![\p{L}\d]\s?)[-−](?=\d)|(?<=\s)[-−](?=\d)/gu, "минус ")
    .replace(
      new RegExp(
        `(?<![\\p{L}\\d])(v?)(${NUMBER})(?:([.,])(\\d+))?(?:\\s?(${UNIT})(?![\\p{L}\\d/]))?`,
        "gu",
      ),
      (all, v, digits, point, fraction, unit, at, whole) => {
        const before = whole.slice(0, at);
        const value = toNumber(digits);
        if (!Number.isSafeInteger(value) || value >= 1e12) return "";
        const forms = unit && UNITS.get(unit);
        if (fraction !== undefined) {
          if (!forms && (v || (point === "." && VERSION_BEFORE.test(before))))
            return versionWords(`${value}.${fraction}`);
          return (
            decimalWords(
              value,
              fraction,
              GENITIVE_BEFORE.test(before) ||
                FROM_TO.test(before + REST(whole, at + all.length)),
            ) + (forms ? ` ${forms[1]}` : "")
          );
        }
        const genitive =
          GENITIVE_BEFORE.test(before) ||
          FROM_TO.test(before + REST(whole, at + all.length));
        const words = integerWords(value, { gender: forms?.[3], genitive });
        if (!forms) return words;
        if (
          formOf(value) === 0 &&
          forms[3] === "f" &&
          ACCUSATIVE_BEFORE.test(before)
        )
          return `${words.replace(/одна$/, "одну")} ${forms[0].replace(/а$/, "у")}`;
        return `${words} ${genitive ? forms[formOf(value) === 0 ? 1 : 2] : forms[formOf(value)]}`;
      },
    )
    .replace(/№\s?/g, "номер ");
}

// --- names, paths and links ---------------------------------------------------

const EXTENSION =
  /\.(?:[cm]?[jt]sx?|json[lc]?|mdx?|rs|pyi?|cs|csproj|slnx?|asmdef|c|h|cpp|hpp|go|java|kt|lua|php|rb|swift|vue|toml|ya?ml|lock|txt|log|csv|pdf|docx?|xlsx?|pptx?|ipynb|html?|s?css|wav|mp3|ogg|flac|mp4|png|jpe?g|gif|webp|ico|svg|exe|dll|msi|zip|7z|rar|gz|whl|onnx|pt|pth|safetensors|bin|db|sqlite|sql|sh|ps1|bat|cfg|ini|env|xml|unity|prefab|asset|meta|shader|flockplugin)$/i;
/** With one of these in front even two parts are a path: "src/utils". */
const FOLDER =
  /^(?:\.\w+|src|src-tauri|tests?|docs?|libs?|build|dist|out|bin|scripts?|packages|plugins|crates|assets|public|resources|tools|config|notes|evidence|fixtures|backend|frontend|components|features|shared|hooks|utils|node_modules|apps?|Assets|Packages|Library)[\\/]/;
/** "HTML/CSS/JS" and "TCP/IP" name things side by side. */
const SIDE_BY_SIDE = /^[A-Z][A-Z\d]{1,5}(?:\/[A-Z][A-Z\d]{1,5})+$/;
/** Says nothing about what the file is for, so the folder is named instead. */
const GENERIC = new Set(["index", "mod", "main", "init", "__init__", "lib"]);
const HEX =
  /(?<![\p{L}\d_-])(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}(?![\p{L}\d_-])|(?<![\p{L}\d])(?:sha\d*[:-])?[0-9a-f]{32,128}(?![\p{L}\d])/giu;
/** "SHA-256 модели: 04cc…" goes as a whole: a label with nothing behind it says nothing. */
const HASH_LABEL =
  /(?<![\p{L}\d])(?:sha-?\d*|md5|hash|хеш|хэш)(?:\s+[\p{L}-]+){0,3}\s*[:=]\s*[0-9a-f]{7,128}(?![\p{L}\d])/giu;
const UUID =
  /(?<![\p{L}\d])[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\p{L}\d])/giu;
const URL_TEXT =
  /(?:https?|ftp|file|wss?):\/\/[^\s<>«»"'`]*[^\s<>«»"'`.,;:!?)\]}]|(?<![\p{L}\d@/])www\.[^\s<>«»"'`]*[^\s<>«»"'`.,;:!?)\]}]/giu;
const SEGMENT = String.raw`[\p{L}\p{N}_.@+~$%{}-]+`;
const PATH = new RegExp(
  String.raw`(?<![\p{L}\p{N}])[A-Za-z]:[\\/]+(?:${SEGMENT}[\\/]+)*(?:${SEGMENT})?(?::\d+)*|(?<![\p{L}\p{N}_.])(?:\\\\|~[\\/]|\.{1,2}[\\/]|\/|\$env:)?${SEGMENT}(?:[\\/]${SEGMENT})+[\\/]?(?::\d+)*|(?<![\p{L}\p{N}/])(?:~|\.{1,2})?[\\/]${SEGMENT}[\\/]?`,
  "gu",
);
/** The whole of what stands in quotation marks or in a code span. */
const QUOTED_PATH =
  /^(?:(?:[A-Za-z]:|~|\\|\$env:\w+|%\w+%)[\\/]|\/(?=[^\s\\/"«»“”]+\/)(?!.* [\\/]))(?:(?!\. )[^"«»“”'`<>|*?:\n])*(?::\d+)*(?=["»”'])/u;
const FILE_NAME =
  /(?<![\p{L}\p{N}_/\\.])[\p{L}\p{N}_@+-][\p{L}\p{N}_.@+-]*(?::\d+)*/gu;
/** "и/или", "км/ч" and "24/7" are no paths. */
const isPath = (text) =>
  /^[A-Za-z]:|^[\\/~.]|\\/.test(text) ||
  EXTENSION.test(text) ||
  FOLDER.test(text) ||
  (!CYRILLIC.test(text) &&
    !/^\d+\/\d+$/.test(text) &&
    !SIDE_BY_SIDE.test(text) &&
    (/[\\/]$/.test(text) ||
      (text.match(/\//g) ?? []).length > 1 ||
      /[_-]/.test(text)));

/** A word of a name with spaces: "Files", "(x86)", "&". With a full stop it ends the sentence. */
const NAME = String.raw`[\p{L}\p{N}_.@+~$%{}()&'’#=-]`;
const NAME_WORD = String.raw` ${NAME}*(?!\.)${NAME}`;
/** Up to six more words, and then a separator or the end of a file name. */
const NAME_GOES_ON = new RegExp(
  String.raw`(${NAME}*(?:(?<!\.),?${NAME_WORD}){0,5}?(?:,? ${NAME}+)?)(?:([\\/]+)(?:${SEGMENT})?|(?<=${EXTENSION.source.slice(0, -1)})(?!${NAME}))`,
  "iuy",
);
/** "My Group, Inc/": what stands behind the comma of a company. */
const COMPANY = /^(?:inc|llc|ltd|llp|plc|co|corp|gmbh|ag|sa|se|bv)\.?$/i;
/** A capital letter, a number, "(x86)" or "&". */
const NAME_START = /^[\p{Lu}\d(&]/u;
const JOINS = new Set(
  "и или а но в во на из с со к ко по от до для при за and or to into from in on at with is are for".split(
    " ",
  ),
);

/**
 * Does the name go on behind a comma, as in "My Group, Inc/"? It does with a
 * word that starts like a name or stands for a company, and behind a name of
 * several words. Otherwise prose or another path follows.
 */
function goesOnBehindComma(before, next) {
  const last = before.at(-1);
  if (/\p{L}/u.test(next) && CYRILLIC.test(next) !== CYRILLIC.test(last))
    return false;
  return (
    NAME_START.test(next) ||
    COMPANY.test(next) ||
    (before.length > 1 && before.every((word) => NAME_START.test(word)))
  );
}

/**
 * Do these words name one folder or file? The last one stands before "/", "\"
 * or is a file name, and `rest` follows the separator. Prose changes the
 * alphabet ("C:/Unity содержит src/ui") or sets two words side by side
 * ("C:/Данные доступна на чтение/запись").
 */
function isOneName(written, separator, rest) {
  const words = written.map((word) => word.replace(/,$/, ""));
  const last = words.length - 1;
  if (last === 0) return true;
  for (const [at, word] of written.entries()) {
    if (word === words[at]) continue;
    if (!goesOnBehindComma(words.slice(0, at + 1), words[at + 1])) return false;
    if (at + 1 === last && FOLDER.test(`${words[last]}/`)) return false;
  }
  // "~/", "./" and "%TEMP%\" begin a path of their own.
  if (/^(?:[~.]+$|[$%])/.test(words[last])) return false;
  const own = `${words[last]}/${rest}`;
  if (
    /^\d+\/\d+$/.test(own) ||
    SIDE_BY_SIDE.test(own) ||
    /^(?:и|км|[КМГ]Б|Мбит)\//.test(own)
  )
    return false;
  if (FOLDER.test(own) && CYRILLIC.test(words[last - 1])) return false;
  if (
    words.some(
      (word, at) =>
        at > 0 &&
        /^[a-z]/.test(word) &&
        (CYRILLIC.test(words[at - 1]) || JOINS.has(words[at - 1])),
    )
  )
    return false;
  if (!words.some((word, at) => at > 0 && /^[а-яё]/.test(word))) return true;
  const isClear =
    separator !== "/" || /[\\/]|^$|^[^а-яё]/.test(rest) || EXTENSION.test(rest);
  return CYRILLIC.test(words[0])
    ? last === 1 || isClear
    : last === 1 && isClear;
}

/** Where the path ends that has been read up to `from`. Its names may hold spaces. */
function pathEnd(text, from) {
  let end = from;
  for (;;) {
    const start =
      Math.max(
        text.lastIndexOf("/", end - 1),
        text.lastIndexOf("\\", end - 1),
      ) + 1;
    const name = text.slice(start, end);
    if (
      /\.$|:\d+$/.test(name) ||
      EXTENSION.test(name) ||
      (name === "" && text[end] === " ")
    )
      return end;
    NAME_GOES_ON.lastIndex = end;
    const more = NAME_GOES_ON.exec(text);
    if (!more || more[0] === "") return end;
    const words = (name + more[1]).split(" ");
    if (
      words.slice(0, -1).some((word) => EXTENSION.test(word.replace(/,$/, "")))
    )
      return end;
    const after = end + more[1].length + (more[2]?.length ?? 0);
    const rest = /^[^\s"»”'<>|]*/
      .exec(text.slice(after))[0]
      .replace(/[.,;:!?)\]]+$/, "");
    if (!isOneName(words, more[2]?.[0] ?? "", rest)) return end;
    end += more[0].length;
  }
}

/** Folders often begin with one of these, also before a small letter. */
const COMMON_START = /^(?:My|Our|Your|New|Old|Shared|Untitled)$/;
/** Before a path these are prose. */
const NO_NAME =
  /^(?:Open|See|Run|Check|Use|Edit|Read|Copy|Move|Delete|Find|The|In|From|To|File|Folder|Path)$/;
/** "Новая", "Общие" and "Мои" describe the folder behind them, "Открой" does not. */
const DESCRIBES =
  /(?:[ая]я|[оеы]е|[ыи]й|ие)$|^(?:Мо[ийяё]|Наш[аеи]?|Ваш[аеи]?|Тво[ийяё]|Сво[ийяё])$/;
/** What a sentence, a line or an item begins behind. */
const SENTENCE_START =
  /(?:^|\n|[.!?…]["»”)]*\s)[\s>*+•-]*(?:\d{1,3}[.)]\s+)?$/u;
const LAST_WORD = new RegExp(`${NAME}+$`, "u");

/**
 * Is `word` a part of the folder whose name goes on with `next`? Without a root
 * nothing says where a path begins, so only what looks like a name counts: a
 * capital letter in the same alphabet, "My Files/a.txt", "Мои документы/a.txt".
 */
function beginsName(word, next, path, isFirst) {
  if (!NAME_START.test(word) || word.endsWith(".") || NO_NAME.test(word))
    return false;
  const isRussian = CYRILLIC.test(word);
  if (
    /\p{L}/u.test(next) &&
    /\p{L}/u.test(word) &&
    isRussian !== CYRILLIC.test(next)
  )
    return false;
  if (isRussian) return !isFirst || DESCRIBES.test(word);
  if (COMMON_START.test(word)) return true;
  return NAME_START.test(next) && !FOLDER.test(path);
}

/** Where the path begins that was found at `at`. Its first folder may hold spaces. */
function pathStart(text, at, from) {
  let start = at;
  // "(x86)/Flock": this separator does not begin the path.
  if (/[\\/]/.test(text[at]))
    start -= LAST_WORD.exec(text.slice(from, at))?.[0].length ?? 0;
  const path = text.slice(start);
  if (/^(?:[A-Za-z]:|[~.$%\\/])/.test(path)) return at;
  let next = /^[^\\/]*/.exec(path)[0];
  let begin = start;
  for (let count = 0; count < 6 && text[begin - 1] === " "; count += 1) {
    const hasComma = text[begin - 2] === "," && COMPANY.test(next);
    const before = text.slice(from, begin - (hasComma ? 2 : 1));
    const word = LAST_WORD.exec(before)?.[0].replace(/^[('’]+(?![^)]*\))/, "");
    if (!word) break;
    const isFirst = SENTENCE_START.test(before.slice(0, -word.length));
    if (!beginsName(word, next, path, isFirst)) break;
    begin = from + before.length - word.length;
    next = word;
    // "и 2026 Reports": a number alone begins no name.
    if (/\p{L}/u.test(word)) start = begin;
  }
  return start;
}

/** Says a path by its last name. Between quotation marks it goes up to the second one. */
function speakPaths(text) {
  let said = "";
  let from = 0;
  PATH.lastIndex = 0;
  for (let found = PATH.exec(text); found; found = PATH.exec(text)) {
    const quoted = /["«“']/.test(text[found.index - 1] ?? "")
      ? QUOTED_PATH.exec(text.slice(found.index))?.[0].length
      : undefined;
    let end = quoted ? found.index + quoted : pathEnd(text, PATH.lastIndex);
    // "file.txt:12:7": the place in the file is not said.
    end += /^(?::\d+)*/.exec(text.slice(end))[0].length;
    const path = text.slice(found.index, end);
    const stop = /[.]+$/.exec(path)?.[0] ?? "";
    const bare = path
      .slice(0, path.length - stop.length)
      .replace(/(?::\d+)+$/, "");
    if (isPath(bare)) {
      const start = pathStart(text, found.index, from);
      said +=
        text.slice(from, start) +
        shortName(text.slice(start, found.index) + bare) +
        stop;
      from = end;
      PATH.lastIndex = end;
    }
  }
  return said + text.slice(from);
}

/** What a person would call it: "voice quality v3 spec", or "" for a code name. */
function shortName(path) {
  const parts = path
    .split(/[\\/]+/)
    .filter((part) => part && !/^[A-Za-z]:$|^[~.]+$/.test(part));
  for (const part of parts.reverse().slice(0, 2)) {
    const stem = part.replace(EXTENSION, "").replace(/^\.+/, "");
    if (GENERIC.has(stem.toLowerCase()) || part === "") continue;
    const words = stem
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[\s_.@+()&'’#=-]+/)
      .filter(
        (word) => word && !/^(?:v?\d+|x64|x86|win32|amd64|arm64)$/i.test(word),
      );
    const isCode = (word) =>
      word.length > 20 || (/\d/.test(word) && word.length > 5);
    // A name with spaces was written for people.
    if (/\s/.test(stem)) return words.filter((word) => !isCode(word)).join(" ");
    return /^[0-9a-f-]{7,}$/i.test(stem) ||
      words.length > 5 ||
      words.some(isCode)
      ? ""
      : words.join(" ");
  }
  return "";
}

const LINK_CASE = {
  по: "ссылке",
  в: "ссылке",
  на: "ссылку",
  из: "ссылки",
  с: "ссылкой",
  к: "ссылке",
  см: "ссылку",
  через: "ссылку",
};
function speakUrls(text) {
  return text
    .replace(
      /[(<[]\s*(?=(?:https?|ftp|file|wss?):\/\/|www\.)[^\s)>\]]+\s*[)>\]]/gi,
      "",
    )
    .replace(URL_TEXT, (_, at, whole) => {
      const before = /(\p{L}+)\.?\s*$/u
        .exec(whole.slice(0, at))?.[1]
        ?.toLowerCase();
      if (!before && !HAS_WORD.test(whole.slice(0, at))) return "";
      return (
        LINK_CASE[before] ??
        (/(?:[иеь]те|йте|ть|й)$/u.test(before ?? "") ? "ссылку" : "ссылка")
      );
    });
}

// --- markup -------------------------------------------------------------------

/** What of a code span is said: words of a language, not code. */
function speakCode(code) {
  const text = code.trim();
  const path = QUOTED_PATH.exec(`${text}"`)?.[0];
  if (path === text) return shortName(text.replace(/(?::\d+)+$/, ""));
  if (CYRILLIC.test(text)) return text;
  if (/\s/.test(text) && EXTENSION.test(text)) {
    const at = text.search(/[^\s\\/]+[\\/]/);
    if (at > 0 && pathStart(text, at, 0) === 0) return shortName(text);
  }
  const words = text.replace(/(?:^|\s)--?\w\S*/g, "").trim();
  if (/\s/.test(text) && /^[a-z]+(?: [a-z]+){0,2}$/.test(words)) return words;
  if (
    /^(?:https?:|[A-Za-z]:[\\/]|[~.]?\.?[\\/])/.test(text) ||
    (!/\s/.test(text) && isPath(text) && /[\\/]/.test(text))
  )
    return text;
  if (EXTENSION.test(text) && !/\s/.test(text)) return shortName(text);
  // A number, a version, or one plain word: `main`, `CUDA`, `2.0.3`, `7 ГБ`.
  if (
    /^v?\d[\d.,]*(?:\s?(?:%|\p{L}{1,3}))?$/u.test(text) ||
    /^(?:[A-Z]?[a-z]+|[A-Z]+\d*)$/.test(text)
  )
    return text;
  return "";
}

/** The end of what "{" at `at` opens, or -1. */
function braceEnd(text, at) {
  let depth = 0;
  for (let index = at; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

/** What a tag may still hold behind its first empty line. A quotation mark that
 * was forgotten would otherwise silence the rest of the reply. */
const MAX_BEHIND_EMPTY_LINE = 1000;
/** Names without a value behind "< ", as in "x < y and z". More are prose. */
const MAX_BARE_NAMES = 3;
const EMPTY_LINE = /\n[^\S\n]*\n/;

/**
 * Where the tag of HTML or JSX ends that starts at `from`: a Latin name with
 * well-formed attributes, over any number of lines. A name of an attribute is
 * what HTML takes for one, so it may start with a digit, and a value may hold
 * empty lines. 0 when no tag stands there ("a < b", "<имя>"), -1 when the text
 * ends before that is certain. The name and the attributes are never said, the
 * text between the tags is. `isWhole`: the line has ended outside of a tag.
 *
 * The filter puts a space behind the "<" of a tag that it knows by name and
 * cannot read, such as `<p title="…">` with a line break in the value. That
 * counts as a tag once an attribute has a value in quotation marks or braces.
 */
function tagEnd(text, from, isWhole = false) {
  const isSplit = text[from + 1] === " ";
  const empty = EMPTY_LINE.exec(text.slice(from));
  const limit = empty
    ? from + empty.index + MAX_BEHIND_EMPTY_LINE
    : text.length;
  const tag = text.slice(from, limit);
  const open = limit < text.length ? 0 : -1;
  const read = (pattern) => {
    pattern.lastIndex = at;
    const found = pattern.exec(tag) !== null;
    if (found) at = pattern.lastIndex;
    return found;
  };
  let at = isSplit ? 2 : tag[1] === "/" ? 2 : 1;
  let hasValue = false;
  let bareNames = 0;
  if (at >= tag.length) return open;
  if (!read(/[A-Za-z][\w:.-]*/y)) return 0;
  for (let isApart = false; ; ) {
    if (read(/\s+/y)) isApart = true;
    if (at >= tag.length || /^\/\s*$/.test(tag.slice(at))) return open;
    if (read(/(?:\/\s*)?>/y)) return isSplit && !hasValue ? 0 : from + at;
    if (!isApart) return 0;
    if (tag[at] !== "{") {
      const start = at;
      if (!read(/[^\s"'<>/={}\p{Cc}]+/uy)) return 0;
      const name = tag.slice(start, at);
      isApart = false;
      if (!read(/\s*=\s*/y)) {
        if (tag.slice(at).trim() === "")
          return isWhole && !BARE_NAME.test(name) ? 0 : open;
        // Without a value only a plain name counts: "a <b и c> d" is prose.
        bareNames += 1;
        if (!BARE_NAME.test(name)) return 0;
        if (isSplit && !hasValue && bareNames > MAX_BARE_NAMES) return 0;
        continue;
      }
      if (at >= tag.length) return open;
    }
    const quote = tag[at];
    if (quote === "{" || quote === '"' || quote === "'") {
      const end =
        quote === "{" ? braceEnd(tag, at) : tag.indexOf(quote, at + 1) + 1;
      if (end <= 0) {
        // The line has ended, so the mark was forgotten: `<a href="x>`.
        const line = isWhole || open === 0 ? tag.slice(0, empty?.index) : "";
        const close = line.indexOf(">", at) + 1;
        return close > 0 ? from + close : open;
      }
      at = end;
      isApart = true;
      hasValue = true;
    } else if (!read(/[^\s"'<>]+/y)) return 0;
  }
}
/** An attribute that needs no value: "hidden", "2x", "@submit", "#ref". */
const BARE_NAME = /^[\w:@#][\w:.@#-]*$/;

/** Whether the reply ends inside the attributes of the tag that starts here. */
const isCutTag = (text) =>
  /^<(?:[A-Za-z][\w:.-]*(?=\s)(?:(?!\n[^\S\n]*\n)[^=])*=| ?[A-Za-z][\w:.-]*\s[^=]*=\s*["'{])/.test(
    text,
  );

/** Leaves the tags out, and one that the end of the reply cut off in its attributes. */
function dropTags(text, isCut) {
  let kept = "";
  let from = 0;
  for (
    let at = text.indexOf("<");
    at >= 0;
    at = text.indexOf("<", Math.max(at + 1, from))
  ) {
    const end = tagEnd(text, at, !isCut);
    if (end < 0 && isCutTag(text.slice(at))) return kept + text.slice(from, at);
    if (end <= 0) continue;
    kept +=
      text.slice(from, at) + (BREAKING.test(text.slice(at, end)) ? " " : SEAM);
    from = end;
  }
  return kept + text.slice(from);
}
/** These stand between words. Any other can stand inside one. */
const BREAKING =
  /^<\/?(?:br|hr|p|div|li|[uo]l|d[ltd]|t[rdh]|table|h[1-6]|pre|blockquote|details|summary|section|article|option)\b/i;
/** "List<string>", "Map<K, List<V>>": the types are code. */
const TYPES =
  /(?<=[A-Za-z0-9_])<[A-Za-z_][\w\s,.?[\]|&]*(?:<[\w\s,.?[\]|&]*>[\w\s,.?[\]|&]*)*>/g;
const ENTITIES = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  mdash: "—",
  ndash: "–",
  laquo: "«",
  raquo: "»",
  hellip: "…",
};

const speakInline = (text, isCut) =>
  closeSeams(dropTags(speakMarkup(text).replace(TYPES, SEAM), isCut))
    // Not decoded into "<", ">" or a letter by its number.
    .replace(
      /&(?:([a-z]+)|#x?[\da-f]+);/gi,
      (_, name) => ENTITIES[name?.toLowerCase()] ?? " ",
    );

const speakMarkup = (text) =>
  text
    .replace(/!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g, SEAM)
    .replace(
      /\[([^\]]*)\]\((?:<[^<>\n]*>|(?=(?:[^()\n]|\([^()\n]*\))*?[\\/])(?:[^()\n]|\([^()\n]*\))*|(?:[^()\s]|\([^()]*\))*)(?:\s+"[^"]*")?\)/g,
      (_, label) =>
        /^(?:https?:\/\/|www\.)/i.test(label) ? SEAM : SEAM + label + SEAM,
    )
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, `${SEAM}$1${SEAM}`)
    .replace(/\[\^?\d+\]/g, SEAM)
    .replace(/(`+)(.+?)\1/g, (_, _marks, code) => SEAM + speakCode(code) + SEAM)
    .replace(/`/g, SEAM);

const YO = new Map(
  "еще ещё|ее её|мое моё|твое твоё|свое своё|идет идёт|пойдет пойдёт|найдет найдёт|пришел пришёл|пошел пошёл|нашел нашёл|прошел прошёл|вперед вперёд|причем причём|счет счёт|учет учёт|отчет отчёт|расчет расчёт|объем объём|прием приём|зеленый зелёный|зеленые зелёные|черный чёрный|желтый жёлтый|легкий лёгкий|тяжелый тяжёлый|включен включён|отключен отключён|завершен завершён|сохранен сохранён|определен определён|удален удалён|перенесен перенесён|берет берёт|дает даёт|создает создаёт|остается остаётся|живет живёт|ведет ведёт|четкий чёткий|надежный надёжный"
    .split("|")
    .map((pair) => pair.split(" ")),
);
const restoreYo = (text) =>
  text.replace(/[а-я]+/gi, (word) => {
    const found = YO.get(word.toLowerCase());
    if (!found) return word;
    return word[0] === word[0].toUpperCase()
      ? found[0].toUpperCase() + found.slice(1)
      : found;
  });

/** A line, or the finished part of one, without its line mark. `isCut`: the reply ends in it. */
function speakText(raw, isCut = false) {
  let text = speakInline(raw.replace(NBSP, " "), isCut);
  text = speakUrls(text);
  text = speakPaths(text.replace(UUID, ""));
  text = text.replace(HASH_LABEL, "");
  // A long run of letters and digits is a key or an id, whoever wrote it.
  text = text.replace(
    /(?<![A-Za-z0-9_])(?:(?=\w*\d)(?=\w*[A-Za-z])\w{16,}|[A-Za-z]{24,})(?![A-Za-z0-9_])/g,
    "",
  );
  text = text
    .replace(HEX, "")
    .replace(
      /(?<![\p{L}\d])(?:sha-?\d*|md5|hash|хеш|хэш)\s*[:=]?\s*(?=[,.;)]|$)/giu,
      "",
    );
  text = text.replace(FILE_NAME, (name) => {
    const end = /[.]+$/.exec(name)?.[0] ?? "";
    const bare = name
      .slice(0, name.length - end.length)
      .replace(/(?::\d+)+$/, "");
    return EXTENSION.test(bare) && !/^\.?\d/.test(bare)
      ? shortName(bare) + end
      : name;
  });
  text = text
    // Flags, calls, names in code spelling, and placeholders.
    .replace(/(?<![\p{L}\p{N}])--?[a-z][\w-]*(?:=\S+)?/giu, "")
    .replace(
      /(?<![p{L}p{N}])[A-Za-z_$][\w$]*(?:(?:\.|::|->)[A-Za-z_$][\w$]*)*\((?:[^()\n]*)\)/g,
      (call) => (CYRILLIC.test(call) ? call : ""),
    )
    .replace(
      /(?<![\p{L}\p{N}])(?:[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+|[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Za-z]\w*(?:::[A-Za-z]\w*)+)(?![\p{L}\p{N}])/gu,
      "",
    )
    .replace(
      /\p{Extended_Pictographic}[\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]*/gu,
      " ",
    )
    .replace(
      /\*{1,3}|~~|(?<![\p{L}\p{N}])_{1,3}|_{1,3}(?![\p{L}\p{N}])/gu,
      SEAM,
    );
  text = speakNumbers(restoreYo(closeSeams(text)))
    .replace(/(?<!\p{L})км\/ч(?!\p{L})/gu, "километров в час")
    .replace(/(?<=[\p{L}\p{N}])\s?\/\s?(?=[\p{L}\p{N}])/gu, " ")
    .replace(/\s*(?:→|->|=>|⇒)\s*/g, " — ")
    .replace(/(?<=\p{L})\s*&\s*(?=\p{L})/gu, " и ")
    .replace(/[|<>{}^\\=]+/g, " ");
  return (
    text
      // What the parts left out leave behind.
      .replace(/[([«"']\s*[,;:.\s]*[)\]»"']/g, "")
      .replace(/(?<![.!?…\s])\s+([,.;:!?…)\]»])/g, "$1")
      .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
      .replace(/[,;:]+(?=[.!?])/g, "")
      .replace(/ {2,}/g, " ")
  );
}

const ORDER = [
  "",
  "Первое",
  "Второе",
  "Третье",
  "Четвёртое",
  "Пятое",
  "Шестое",
  "Седьмое",
  "Восьмое",
  "Девятое",
  "Десятое",
];
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const withStop = (text) => {
  const line = text.trim();
  if (!HAS_WORD.test(line)) return "";
  return /[.!?…:;,]["»)\]]*$/.test(line)
    ? line.replace(/[;,]$/, ".")
    : `${line}.`;
};

/** Where `whole` goes on after `said`. Later text may move a sign, never a word. */
function endOfSaid(whole, said) {
  if (whole.startsWith(said)) return said.length;
  let words = [...said].filter((char) => HAS_WORD.test(char)).length;
  let at = 0;
  for (; words > 0 && at < whole.length; at += 1)
    if (HAS_WORD.test(whole[at])) words -= 1;
  return at;
}

/** Types that have not ended: "Map<string, List". */
const OPEN_TYPES = /^<[A-Za-z_][\w\s,.?[\]|&<>]*$/;
/** A path that may still go on after the next space: "C:\Users\Иван" + " Петров\". */
const OPEN_PATH = new RegExp(
  String.raw`[\\/]\S*(?<![.;:!?…]["»”)\]*_~]*)(?:${NAME_WORD},?){0,6}$`,
  "u",
);
/** A word that a folder can begin with: "My" + " Files/a.txt". */
const OPEN_NAME = /(?:^|[\s«"“'(<])[\p{Lu}\d(&][^\s.;:!?…]*$/u;
const MAX_HELD = 300;

export function createSpeakable() {
  let pending = "";
  /** Has a part of this line been released already? */
  let begun = false;
  /** What of this line has been read, and what was said for it. */
  let read = "";
  let said = "";
  /** The first row of a table, until the next line tells whether it is a head. */
  let row = null;
  let ended = false;
  /** Inside "<!-- … -->", which may go over empty lines too. It ends its line. */
  let comment = false;

  const speakRow = (line) => {
    const cells = line
      .trim()
      .replace(/^\||\|$/g, "")
      .split(/(?<!\\)\|/)
      .map((cell) => speakText(cell).trim())
      .filter((cell) => HAS_WORD.test(cell));
    const [first, ...others] = cells;
    return first === undefined
      ? ""
      : withStop(others.length ? `${first}: ${others.join(", ")}` : first);
  };

  /** Says what `more` adds to the line. Its start is read again for the context. */
  function speakMore(more, final = true, isCut = false) {
    read += more;
    const whole = speakText(read, isCut);
    const settled =
      final || /[.!?…]["»)\]]*\s+$/.test(whole)
        ? whole
        : whole.replace(/[\s,;:([«"'—–-]+$/, "");
    const added = settled.slice(endOfSaid(settled, said));
    said = settled;
    return added;
  }

  function speakLine(line, isCut = false) {
    if (begun) return speakMore(line, true, isCut);
    if (/^\s*(?:>\s*)*\|/.test(line)) {
      if (TABLE_RULE.test(line)) {
        row = null;
        return "";
      }
      const before = row ? `${speakRow(row)}\n` : "";
      row = null;
      if (tableOpen) return speakRow(line);
      row = line;
      tableOpen = true;
      return before;
    }
    const held = row ? `${speakRow(row)}\n` : "";
    row = null;
    tableOpen = false;
    if (TABLE_RULE.test(line) || /^\s*(?:[-*_]\s*){3,}$/.test(line))
      return held;
    const mark =
      /^\s*(?:>\s*)*(?:(#{1,6}\s+)|(?:(?:[-*+•]|(\d{1,3})[.)])\s+)(?:\[[ xX]\]\s+)?)?/.exec(
        line,
      );
    const rest = line.slice(mark[0].length);
    const text = speakText(
      mark[1] ? rest.replace(/^\d+(?:\.\d+)*[.)]?\s+/, "") : rest,
      isCut,
    );
    const number = ORDER[Number(mark[2])];
    if (mark[1] || mark[0].trim() !== "")
      return (
        held +
        withStop(number && HAS_WORD.test(text) ? `${number}: ${text}` : text)
      );
    return held + text;
  }
  let tableOpen = false;

  /**
   * Where the line ends that `pending` starts with, or where a comment opens in
   * it. A line break inside a tag does not end the line. -1: not certain yet.
   */
  function lineEnd(final) {
    for (let at = 0; at < pending.length; at += 1) {
      if (
        pending[at] === "\n" ||
        (pending.startsWith("<!--", at) && pending[at - 1] !== "`")
      )
        return at;
      if (pending[at] === "`") {
        // A code span closes on its line, or it is none.
        const marks = /^`+/.exec(pending.slice(at))[0];
        const line = pending.indexOf("\n", at);
        const close = pending
          .slice(0, line < 0 ? undefined : line)
          .indexOf(marks, at + marks.length);
        if (close < 0 && line < 0 && !final) return -1;
        at = (close < 0 ? at : close) + marks.length - 1;
      } else if (pending[at] === "<") {
        const end = tagEnd(pending, at, final);
        if (end > 0) at = end - 1;
        else if (end < 0 && !final) return -1;
        // Cut off inside a tag: its other lines are attributes as well.
        else if (end < 0 && isCutTag(pending.slice(at))) return -1;
      }
    }
    return -1;
  }

  /** The last place where what stands before cannot change any more. */
  function safeCut() {
    // Whole lines: a table row, a heading, a rule, a list item.
    if (
      !begun &&
      /^\s*(?:>\s*)*(?:$|[|#]|[-*+•_]|\d{1,3}(?:[.)]|$))/.test(pending)
    )
      return 0;
    if (row || tableOpen) return 0;
    let cut = 0;
    let code = 0;
    /** Without a full stop the chunker cuts at this length as well. */
    const isLong = pending.length > MAX_HELD;
    for (let at = 0; at < pending.length; at += 1) {
      const char = pending[at];
      if (char === "`") {
        let size = 1;
        while (pending[at + size] === "`") size += 1;
        if (code === 0) code = size;
        else if (code === size) code = 0;
        at += size - 1;
      } else if (code > 0) continue;
      else if (char === "[") {
        const link =
          /^\[[^\]]*(?:\](?:$|\((?:[^()]|\([^()]*(?:$|\)))*(?:$|\))|\[[^\]]*(?:$|\])))?/.exec(
            pending.slice(at),
          );
        if (link && link[0].length === pending.length - at) return cut;
        if (link && /[)\]]$/.test(link[0])) at += link[0].length - 1;
      } else if (char === "<") {
        const end = tagEnd(pending, at);
        if (end > 0) at = end - 1;
        else if (
          end < 0 ||
          OPEN_TYPES.test(pending.slice(at)) ||
          /^<!-{0,2}$/.test(pending.slice(at))
        )
          return cut;
      } else if (/\s/.test(char)) {
        const before = pending.slice(0, at);
        if (!isLong && !/[.!?…]["»”)\]*_~]*$/.test(before)) continue;
        const isOpen =
          OPEN_PATH.test(before) ||
          OPEN_NAME.test(before) ||
          /(?:\d|[~≈≤≥№#$<>+–—-]|(?<![\p{L}])[A-Za-z]:[\\/]\S*|\d\s\S{0,3}|\d\s?[×x])$/u.test(
            before,
          ) ||
          /(?:^|\s)(?:по|в|на|из|с|к|см\.?|через|около|до|от|более|менее|верси\p{L}+|sha-?\d*:?|md5:?|х[еэ]ш:?|hash:?|--?[\w-]+)$/iu.test(
            before,
          );
        if (!isOpen) cut = at + 1;
      }
    }
    return cut;
  }

  function release(final) {
    let spoken = "";
    for (;;) {
      if (comment) {
        const close = pending.indexOf("-->");
        // What never closes stays silent to the end, as in the filter.
        if (close < 0) {
          pending = final ? "" : pending.slice(-2);
          break;
        }
        pending = pending.slice(close + 3);
        comment = false;
      }
      const end = lineEnd(final);
      if (end < 0) break;
      comment = pending[end] === "<";
      spoken += `${speakLine(pending.slice(0, end))}\n`;
      pending = pending.slice(end + (comment ? 4 : 1));
      begun = false;
      read = said = "";
    }
    if (comment) return spoken;
    if (final) {
      spoken += speakLine(pending, true) + (row ? speakRow(row) : "");
      pending = "";
      return spoken;
    }
    const cut = safeCut();
    if (cut > 0) {
      spoken += speakMore(pending.slice(0, cut), false);
      pending = pending.slice(cut);
      begun = true;
    }
    return spoken;
  }

  return {
    push(text) {
      if (ended) throw new Error("The text has ended.");
      pending += text;
      return release(false);
    },
    end() {
      if (ended) throw new Error("The text has ended.");
      ended = true;
      return release(true);
    },
  };
}
