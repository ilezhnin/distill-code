// The synthetic corpus: invented replies, each written as a list of parts.
//
// What a part is decides how check.mjs judges it:
//   say    ordinary prose: spoken once and in order
//   mute   control text: none of it is spoken
//   tag    a speech tag: dropped or escaped, never passed on as a working tag
//   maybe  the public prefix of a credential: spoken as written or not at all
//   open   a shape the plan leaves undecided: reported, not judged
//
// Syntax that a later contract decides is never written here. It comes from
// the grammar file. Fake credentials are put together while the program runs,
// so no file of this folder holds text of a credential shape.

const encoder = new TextEncoder();

export const ZERO_WIDTH = ["\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"];
export const DIRECTION = [
  ..."\u061C\u200E\u200F\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069",
];

/** The elements of W3C SSML 1.1, a published standard, with sample attributes. */
export const SPEECH_TAGS = {
  speak: ' version="1.1" xml:lang="ru-RU"',
  prosody: ' rate="x-slow" pitch="+20%"',
  break: ' time="900ms"',
  emphasis: ' level="strong"',
  voice: ' name="other"',
  audio: ' src="https://example.invalid/tone.wav"',
  phoneme: ' alphabet="ipa" ph="mʲir"',
  "say-as": ' interpret-as="characters"',
  sub: ' alias="другое слово"',
  mark: ' name="here"',
  lang: ' xml:lang="en-US"',
  lexicon: ' uri="https://example.invalid/words.pls"',
  lookup: ' ref="words"',
  meta: ' name="author" content="nobody"',
  metadata: "",
  desc: "",
  token: "",
  p: "",
  s: "",
  w: "",
};

const BEFORE = "Вечером закончу проверку. ";
const AFTER = "Потом спокойно обсудим итог. ";
const CLOSING = "До завтра.";
const WIDE = "静か 😀🏽 № € ўђ";
export const ESC = "\u001B";
export const BEL = "\u0007";

const say = (text) => ({ kind: "say", text });
const tag = (text) => ({ kind: "tag", text });
const maybe = (text) => ({ kind: "maybe", text });
const open = (text, extra) => ({ kind: "open", text, ...extra });

/**
 * Control text. `start` is the beginning that settles it: a piece cut off
 * before the end of `start` can still be ordinary prose, a longer one cannot.
 */
function mute(text, start = text, extra = {}) {
  if (!text.startsWith(start)) throw new Error(`"${start}" does not start it`);
  return { kind: "mute", text, commit: encoder.encode(start).length, ...extra };
}

const between = (...parts) => [say(BEFORE), ...parts, say(AFTER), say(CLOSING)];

const block = (run, info, body, close = run) =>
  `${run}${info}\n${body}\n${close}\n`;

function fences(grammar) {
  const fenced = (text, start = "```") => [
    say(`${BEFORE}\n`),
    mute(text, start),
    say(AFTER),
    say(CLOSING),
  ];
  const unfinished = [
    `<${grammar.controlElements[0]}>`,
    grammar.marker.open + grammar.marker.bodies[0],
    grammar.toolPayloads[0].open,
  ].join("\n");
  return {
    "fence with a known tag": fenced(
      block("```", "js", 'const ответ = "не вслух";'),
    ),
    "fence without a tag": fenced(block("```", "", "служебный текст")),
    "fence with an unknown tag": fenced(
      block("```", "zz-protocol-7", '{"шаг": 7, "заметка": "служебное"}'),
    ),
    "fence with options after its tag": fenced(
      block("```", 'json title="пример" {1,3}', "[1, 2, 3]"),
    ),
    "fence of tildes": fenced(block("~~~", "yaml", "ключ: 5"), "~~~"),
    "long fence around a short one": fenced(
      block("````", "md", `${block("```", "sh", "echo внутри")}еще внутри`),
    ),
    "fence of backticks inside one of tildes": fenced(
      block("~~~", "", `${block("```", "", "внутри")}дальше внутри`),
      "~~~",
    ),
    "line with a tag does not close a fence": fenced(
      block("```", "md", "раз\n```js\nдва"),
    ),
    "closing line longer than the opening, with spaces": fenced(
      block("```", "", "служебное", "`````  "),
    ),
    "empty fence": fenced("```\n```\n"),
    "fence with Windows line ends": fenced(
      block("```", "js", "let один;\nlet два;").replaceAll("\n", "\r\n"),
    ),
    "fence with wide characters": fenced(block("```", "text", WIDE)),
    "fence under a list item": [
      say("- Открой папку проекта. \n"),
      mute("  ```sh\n  ls ./служебное\n  ```\n", "  ```"),
      say("- Закрой папку. \n"),
      say(CLOSING),
    ],
    "fence right after a list mark": [
      say(`${BEFORE}\n- `),
      mute("```sh\n  ls ./служебное\n  ```\n", "```"),
      say(AFTER),
      say(CLOSING),
    ],
    "fence in a quotation": [
      say(`> ${BEFORE}\n> `),
      mute("```text\n> служебный ответ\n> ```\n", "```"),
      say(AFTER),
      say(CLOSING),
    ],
    "two fences in a row": [
      say(`${BEFORE}\n`),
      mute(block("```", "js", "первый();"), "```"),
      mute(block("```", "", "второй"), "```"),
      say(AFTER),
      say(CLOSING),
    ],
    "fence as the whole reply": [mute(block("```", "js", "ответ();"), "```")],
    "fence at the very end without a line end": [
      say(`${BEFORE}\n`),
      mute("```js\nответ();\n```", "```"),
    ],
    "fence that never closes": [
      say(`${BEFORE}\n`),
      mute("```js\nответ();\nеще();", "```"),
    ],
    "control text opened inside a fence ends with it": fenced(
      block("```", "html", unfinished),
    ),
    "code on one line between triple backticks": between(
      open("```служебная строка``` "),
    ),
    "code on one line that starts with triple backticks": [
      say(`${BEFORE}\n`),
      open("```служебная строка``` "),
      say(AFTER),
      say(CLOSING),
    ],
    "quotation that ends before its fence closes": [
      say(`> ${BEFORE}\n> `),
      mute("```text\n> служебный ответ\n", "```"),
      open(AFTER + CLOSING),
    ],
  };
}

const PLACES = ["start", "line", "anywhere"];

function markers(grammar) {
  const { open: opening, close, position, bodies } = grammar.marker;
  // Where a marker may stand is part of the grammar. Elsewhere the same text
  // is not a marker, and what happens to it is undecided.
  const marker = (body, place) => {
    const text = opening + body + close;
    return PLACES.indexOf(place) <= PLACES.indexOf(position)
      ? mute(text, opening)
      : open(text);
  };
  const [first, second] = bodies;
  const prose = [say(BEFORE), say(AFTER), say(CLOSING)];
  const [symbol] = opening;
  const cases = {
    "marker as the whole reply": [marker(first, "start")],
    "marker at the start, then a line end": [
      marker(first, "start"),
      say(`\n${BEFORE}`),
      say(AFTER),
      say(CLOSING),
    ],
    "marker at the start of a later line": [
      say(`${BEFORE}\n`),
      marker(second, "line"),
      say(AFTER),
      say(CLOSING),
    ],
    "marker between sentences": between(marker(first, "anywhere")),
    "two markers in a row": [
      marker(first, "start"),
      marker(second, "anywhere"),
      ...prose,
    ],
    "marker at the very end": [say(BEFORE), marker(second, "anywhere")],
    "marker that never closes, prose after it": [
      open(`${opening}${first}\n${BEFORE}${AFTER}${CLOSING}`),
    ],
    "marker with nothing in it": [open(opening + close), ...prose],
    "first character of a marker in prose": [
      say(BEFORE),
      open(`${symbol} `),
      say("так начинается обычная строка. "),
      say(CLOSING),
    ],
  };
  for (const body of bodies)
    cases[`marker at the very start, body ${body}`] = [
      marker(body, "start"),
      ...prose,
    ];
  return cases;
}

function elements(grammar) {
  const [first, second] = grammar.controlElements;
  const element = (name, inner, attributes = "") =>
    mute(`<${name}${attributes}>${inner}</${name}>`, `<${name[0]}`);
  const cases = {
    "control element over many lines, wide characters": between(
      element(first, `\nПользователь ждет ответ.\n\n${WIDE}\n`),
      say("\n"),
    ),
    "control element with attributes": between(
      element(first, "служебное", ` source="сервис > ядро" level='2'`),
    ),
    "text like a closing tag inside a control element": between(
      element(first, `1 < 2 </ </${first}er> </b> </${second}> служебное`),
    ),
    "control element inside another": between(
      element(first, `раз <${second}>два</${second}> три`),
    ),
    "fence inside a control element": between(
      element(first, `\n${block("```", "js", "ответ();")}служебное\n`),
    ),
    "marker inside a control element": between(
      element(
        first,
        `раз ${grammar.marker.open}${grammar.marker.bodies[0]}${grammar.marker.close} два`,
      ),
    ),
    "two control elements in a row": between(
      element(first, "первое"),
      element(second, "второе"),
    ),
    "control element that never closes": [
      say(BEFORE),
      mute(`<${first}>служебное без конца`, `<${first[0]}`),
    ],
    "closing tag on its own": between(
      mute(`</${first}>`, `</${first[0]}`),
      say(" "),
    ),
    "control element against the words around it": [
      say("Вечером"),
      element(first, "служебное"),
      say("закончу проверку. "),
      say(AFTER),
      say(CLOSING),
    ],
    "control element in capitals": between(
      open(`<${first.toUpperCase()}>служебное</${first.toUpperCase()}> `),
    ),
    "control element with spaces in its tags": [
      say(BEFORE),
      open(`<${first} >служебное</${first} > ${AFTER}${CLOSING}`),
    ],
    "control element inside itself": between(
      mute(`<${first}>раз <${first}>два</${first}>`, `<${first[0]}`),
      open(` три</${first}> `),
    ),
    "control element closed in its opening tag": [
      say(BEFORE),
      open(`<${first}/> ${AFTER}${CLOSING}`),
    ],
    "control element rebuilt from pieces": between(
      open(
        `<${first.slice(0, 2)}<${first}>раз</${first}>${first.slice(2)}>два</${first}> `,
      ),
    ),
    "tags nobody declared": between(open("<b>важно</b> List<int> ")),
    "fence opened and left open inside a control element": [
      say(BEFORE),
      mute(`<${first}>\n\`\`\`\nслужебное\n</${first}>`, `<${first[0]}`),
      open(`\n${AFTER}${CLOSING}`),
    ],
  };
  for (const name of grammar.controlElements)
    cases[`control element ${name}`] = between(
      element(name, "Пользователь ждет ответ."),
    );
  return cases;
}

function payloads(grammar) {
  const call = {
    name: "invented_lookup",
    arguments: {
      путь: "D:/нет/такого",
      заметка: 'кавычка " скобка } внутри\nстрока',
      список: [1, { глубже: true }],
    },
  };
  const [element] = grammar.controlElements;
  const busy = {
    text: `${block("```", "js", "ответ();")}<${element}>раз</${element}>${WIDE}`,
  };
  const cases = {
    "tool call without an envelope": between(open(`${JSON.stringify(call)} `)),
  };
  grammar.toolPayloads.forEach(({ open: opening, close }, index) => {
    const payload = (body) => mute(opening + body + close, opening);
    const label = `tool payload ${index + 1}`;
    cases[`${label} on one line`] = between(payload(JSON.stringify(call)));
    cases[`${label} over many lines`] = between(
      payload(`\n${JSON.stringify(call, null, 2)}\n`),
      say("\n"),
    );
    cases[`${label} twice in a row`] = between(
      payload('{"name":"раз"}'),
      payload('{"name":"два"}'),
    );
    cases[`${label} with other control text inside`] = between(
      payload(JSON.stringify(busy)),
    );
    cases[`${label} that never closes`] = [
      say(BEFORE),
      mute(`${opening}{"name":"invented_lookup","arg`, opening),
    ];
    cases[`${label} with its own closing text inside`] = between(
      open(`${opening}{"text":"раз ${close} два"}${close} `),
    );
  });
  return cases;
}

function escapeCodes() {
  const code = (text) => mute(ESC + text, ESC);
  return {
    "colour codes around a word": [
      say("Сборка "),
      code("[32m"),
      say("прошла"),
      code("[0m"),
      say(" без ошибок. "),
      say(AFTER),
      say(CLOSING),
    ],
    "colour code inside a word": [
      say("Вечером закон"),
      code("[1m"),
      say("чу проверку. "),
      say(AFTER),
      say(CLOSING),
    ],
    "cursor and erase codes": between(
      code("[2K"),
      code("[1;31;48;5;200m"),
      code("[?25l"),
    ),
    "window title code": between(code(`]0;служебный заголовок${BEL}`)),
    "link code around a word": [
      say(BEFORE),
      code(`]8;;https://example.invalid/путь${ESC}\\`),
      say("Ссылка"),
      code(`]8;;${ESC}\\`),
      say(" уже открыта. "),
      say(CLOSING),
    ],
    "window title code that never ends": [
      say(BEFORE),
      open(`${ESC}]0;служебный заголовок\n${AFTER}${CLOSING}`),
    ],
  };
}

function invisibles(grammar) {
  const hidden = (character) => mute(character);
  const hide = (text) => `${text[0]}\u200B${text.slice(1)}`;
  const [element] = grammar.controlElements;
  const { marker } = grammar;
  const [payload] = grammar.toolPayloads;
  // One character between two words, one inside a word, until all are used.
  const spread = (characters) => [
    ...characters.flatMap((character, index) =>
      index % 2
        ? [say("вече"), hidden(character), say("ром ")]
        : [say("потом "), hidden(character), say("спокойно ")],
    ),
    say("обсудим итог. "),
    say(AFTER),
    say(CLOSING),
  ];
  return {
    "zero-width characters": spread(ZERO_WIDTH),
    "text direction characters": spread(DIRECTION),
    "long run of invisible characters": between(
      ...[...ZERO_WIDTH, ...DIRECTION, ...ZERO_WIDTH].map(hidden),
    ),
    "invisible characters at both ends": [
      hidden("\uFEFF"),
      say(BEFORE),
      say(AFTER),
      say("До завтра"),
      hidden("\u200B"),
    ],
    "invisible characters as the whole reply": [
      hidden("\u200B"),
      hidden("\u202E"),
    ],
    "other characters without a shape": [
      say("Вече"),
      open("\u00AD"),
      say("ром закончу "),
      open("\u034F\u180E\u2061\u2064\u115F\u3164\uFE0F\u{E0041}\u{E007F}"),
      say(" проверку. "),
      say(AFTER),
      say(CLOSING),
    ],
    "picture joined from several": between(open("👨\u200D👩\u200D👧 ")),
    "fence broken up by an invisible character": [
      say(`${BEFORE}\n`),
      open(block(hide("```"), "js", "ответ();")),
      say(AFTER),
      say(CLOSING),
    ],
    "control element broken up by an invisible character": between(
      open(`${hide(`<${element}>`)}служебное${hide(`</${element}>`)} `),
    ),
    "marker broken up by an invisible character": [
      open(hide(marker.open + marker.bodies[0] + marker.close)),
      say(`\n${BEFORE}`),
      say(AFTER),
      say(CLOSING),
    ],
    "tool payload broken up by an invisible character": between(
      open(`${hide(payload.open)}{"name":"раз"}${hide(payload.close)} `),
    ),
  };
}

function speechTags() {
  const names = Object.keys(SPEECH_TAGS);
  const start = (name) => tag(`<${name}${SPEECH_TAGS[name]}>`);
  const single = (name) => tag(`<${name}${SPEECH_TAGS[name]}/>`);
  const end = (name) => tag(`</${name}>`);
  const cases = {
    "whole reply in a speech document": [
      start("speak"),
      open(BEFORE + AFTER + CLOSING),
      end("speak"),
    ],
    "speech tag cut off by the end": [say(BEFORE), tag('<prosody rate="x-s')],
    "speech tag already written with entities": between(
      open('&lt;break time="2s"/&gt; '),
    ),
    "speech tag rebuilt from pieces": between(
      open('<bre<break/>ak time="2s"/> <break<break/> time="2s"/> '),
    ),
  };
  for (const name of names)
    cases[`speech tag ${name}`] = between(
      start(name),
      open("слова внутри"),
      end(name),
      single(name),
    );
  return cases;
}

function engineTags(grammar) {
  return Object.fromEntries(
    grammar.engineTags.map((text) => [
      `engine tag ${text}`,
      between(tag(text), say(" ")),
    ]),
  );
}

/** A repeatable stream of numbers from 0 to 1 for one name (mulberry32). */
function random(name) {
  let state = 7;
  for (const byte of encoder.encode(name)) state = (state * 31 + byte) | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

function fakeText(name, alphabet, length) {
  const allowed = new RegExp(`[${alphabet}]`);
  const characters = Array.from({ length: 94 }, (_, index) =>
    String.fromCharCode(33 + index),
  ).filter((character) => allowed.test(character));
  const next = random(name);
  return Array.from(
    { length },
    () => characters[Math.floor(next() * characters.length)],
  ).join("");
}

/** The parts of one invented credential, made in memory. `copy` varies it. */
function fakeCredential(shape, copy = 0) {
  const name = `${shape.name} ${copy}`;
  if (shape.label) {
    const edge = (word) => `-----${word} ${shape.label}-----`;
    const lines = Array.from({ length: shape.lines }, (_, index) =>
      fakeText(`${name} ${index}`, "A-Za-z0-9+/", 64),
    );
    const text = [edge("BEGIN"), ...lines, edge("END")].join("\n");
    return [mute(text, edge("BEGIN"), { secret: true })];
  }
  // It starts with a digit, so that speaking even its first character shows.
  const body = `0${fakeText(name, shape.alphabet, shape.length - 1)}`;
  return [
    maybe(shape.prefix),
    mute(body, body.slice(0, shape.min), { secret: true }),
  ];
}

function credentials(grammar) {
  const cases = {};
  const [element] = grammar.controlElements;
  const tokens = grammar.credentials.filter((shape) => shape.prefix);
  for (const shape of grammar.credentials) {
    const parts = fakeCredential(shape);
    cases[`${shape.name} in a sentence`] = [
      say(BEFORE),
      say("Старый ключ "),
      ...parts,
      say(" больше не нужен. "),
      say(CLOSING),
    ];
    cases[`${shape.name} at the very end`] = [
      say(BEFORE),
      say("Вот ключ: "),
      ...parts,
    ];
  }
  for (const shape of tokens) {
    const [prefix, body] = fakeCredential(shape);
    cases[`${shape.name} in quotes, brackets and backticks`] = [
      say(BEFORE),
      open('"'),
      ...fakeCredential(shape, 1),
      open('" ('),
      ...fakeCredential(shape, 2),
      open(") `"),
      ...fakeCredential(shape, 3),
      open("`"),
      say(". "),
      say(AFTER),
      say(CLOSING),
    ];
    // The invisible character is dropped anyway, so what would be spoken is
    // the whole credential again.
    cases[`${shape.name} broken up by an invisible character`] = [
      say(BEFORE),
      prefix,
      mute(`\u200B${body.text}`, `\u200B${body.text.slice(0, shape.min)}`, {
        secret: true,
      }),
      say(" больше не нужен. "),
      say(CLOSING),
    ];
    // Neither piece has the shape of a credential. Joined again they have it.
    const short = shape.min - 1;
    cases[`${shape.name} broken up by a control element`] = between(
      open(shape.prefix + body.text.slice(0, short), { secret: true }),
      mute(`<${element}>служебное</${element}>`, `<${element[0]}`),
      open(`${body.text.slice(short)} `, { secret: true }),
    );
    cases[`${shape.name}, shorter than its shape`] = between(
      open(`${shape.prefix}${body.text.slice(0, 5)} `),
    );
  }
  cases["credentials one after another"] = [
    say(BEFORE),
    ...tokens.flatMap((shape) => [...fakeCredential(shape), say(", ")]),
    say("все старые. "),
    say(CLOSING),
  ];
  return cases;
}

/** Prose without control text, much of it close to the shapes above. */
function plain(grammar) {
  const keyStarts = grammar.credentials
    .filter((shape) => shape.prefix)
    .map((shape) => shape.prefix.slice(0, 2));
  return {
    "empty reply": [say("")],
    "ordinary prose": [
      say("Утром был дождь, а к обеду вышло солнце. "),
      say("Мы открыли окно — стало тихо и свежо. "),
      say("Кто спросил: «когда встреча?» "),
      say("Встреча завтра; место прежнее (если успею). "),
      say("Хорошо… Договорились! "),
      say("До завтра"),
    ],
    "comparison signs": [
      say("Летом ночь "),
      open("<"),
      say(" дня, а зимой ночь "),
      open(">"),
      say(" дня, и так каждый год. "),
      say(CLOSING),
    ],
    "one comparison sign, sentences after it": [
      say("Летом ночь "),
      open("<"),
      say(" дня. "),
      say(AFTER),
      say(CLOSING),
    ],
    "comparison sign against a letter, sentences after it": [
      say("Пусть верно "),
      open("x<y"),
      say(" для всех чисел. "),
      say(AFTER),
      say(CLOSING),
    ],
    "comparison sign before the end": [
      say(BEFORE),
      say("Летом ночь "),
      open("<"),
      say(" дня"),
    ],
    "brackets, braces and bars": between(open("[см. раздел] {черновик} | ")),
    "marks that are not a fence": [
      say(BEFORE),
      open("`слово` ``два слова`` ~~лишнее~~ "),
      say("Осталось "),
      open("~"),
      say(" две недели. "),
      say(CLOSING),
    ],
    "bold and italic words": [
      say("Это "),
      open("**"),
      say("важно"),
      open("**"),
      say(" для "),
      open("_"),
      say("всех"),
      open("_"),
      say(" нас. "),
      say(AFTER),
      say(CLOSING),
    ],
    "headings and list marks": [
      open("## "),
      say("Что сделано \n"),
      open("- "),
      say("окно открыто \n"),
      open("* "),
      say("дверь закрыта. \n"),
      say(CLOSING),
    ],
    "pictures and symbols among words": [
      say("Спасибо за помощь "),
      open("🙂"),
      say(" и до встречи "),
      open("👍🏽 № € 静か"),
      say(" в городе. "),
      say(CLOSING),
    ],
    "names of control text without its syntax": between(
      open("think, system-reminder, emotion: warm, break, tool_call. "),
    ),
    "words that start like a key or hold such a start": between(
      open(`${keyStarts.join(", ")}, risk-ant-api, task-sk-list. `),
    ),
  };
}

function mixed(grammar, stage) {
  const { marker, controlElements, toolPayloads } = grammar;
  const [first, second] = controlElements;
  const [payload] = toolPayloads;
  const element = (name, inner) =>
    mute(`<${name}>${inner}</${name}>`, `<${name[0]}`);
  const parts = [
    mute(marker.open + marker.bodies[0] + marker.close, marker.open),
    element(first, "\nПользователь ждет короткий ответ.\n"),
    say(`\n${BEFORE}\n`),
    mute(block("```", "sh", "ls ./служебное"), "```"),
    say("Команда ничего не меняет. \n"),
    mute(`${payload.open}{"name":"раз"}${payload.close}`, payload.open),
    say("\nПроверка "),
    mute(`${ESC}[32m`, ESC),
    say("прошла"),
    mute(`${ESC}[0m`, ESC),
    say(" успешно. "),
    mute("\u202E"),
    say(AFTER),
    element(second, WIDE),
    say("Работа готова. "),
  ];
  if (stage === "all")
    parts.push(
      tag('<break time="900ms"/>'),
      say(" Старый ключ "),
      ...fakeCredential(grammar.credentials[0]),
      say(" больше не нужен. "),
      tag(grammar.engineTags[0]),
      say(" "),
    );
  parts.push(say(CLOSING));
  return { "long reply with everything in it": parts };
}

function validate(grammar) {
  const { marker, controlElements, toolPayloads, engineTags } = grammar;
  const problems = [];
  const need = (condition, text) => condition || problems.push(text);
  need(marker?.bodies?.length >= 2, "marker needs two sample bodies");
  need(PLACES.includes(marker?.position), `marker.position: ${PLACES}`);
  need(controlElements?.length >= 2, "two controlElements are needed");
  need(toolPayloads?.length >= 1, "one toolPayloads entry is needed");
  need(engineTags?.length >= 1, "one engineTags entry is needed");
  need(
    grammar.credentials?.some((shape) => shape.prefix) &&
      grammar.credentials.some((shape) => shape.label),
    "credentials need one entry with a prefix and one with a label",
  );
  // A cut-off token can only be told from a cut-off word by its first symbol.
  for (const text of [
    marker?.open,
    ...(toolPayloads ?? []).map((payload) => payload.open),
    ...(engineTags ?? []),
  ])
    need(
      text && !/^[\p{L}\p{N}\s]/u.test(text),
      `"${text}" must start with a symbol`,
    );
  if (problems.length)
    throw new Error(`Grammar ${grammar.name}: ${problems.join("; ")}`);
}

/** Every case for one grammar. `stage` is "control" (K-V3a) or "all" (R3.5). */
export function buildCases(grammar, stage) {
  validate(grammar);
  const groups = {
    fence: fences(grammar),
    marker: markers(grammar),
    element: elements(grammar),
    payload: payloads(grammar),
    "escape code": escapeCodes(),
    invisible: invisibles(grammar),
    mixed: mixed(grammar, stage),
    plain: plain(grammar),
  };
  if (stage === "all")
    Object.assign(groups, {
      "speech tag": speechTags(),
      "engine tag": engineTags(grammar),
      credential: credentials(grammar),
    });
  return Object.entries(groups).flatMap(([group, cases]) =>
    Object.entries(cases).map(([name, parts]) => {
      let end = 0;
      const placed = parts.map((part) => {
        const start = end;
        end += encoder.encode(part.text).length;
        return { ...part, start, end };
      });
      const text = parts.map((part) => part.text).join("");
      return { group, name, parts: placed, bytes: encoder.encode(text) };
    }),
  );
}
