// Run: node --test filter.test.mjs
//
// Every reply here is invented.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createFilter, FilterError } from "./filter.mjs";

/** Unlike both grammars of fixtures/speech-filter in every field. */
const GRAMMAR = {
  marker: { open: "{{", close: "}}", position: "line" },
  controlElements: ["reason", "note-to-self"],
  toolPayloads: [{ open: "<<call>>", close: "<</call>>" }],
  engineTags: ["(laughs)", "[p:1]"],
  credentials: [
    { prefix: "tok_", alphabet: "a-z0-9", min: 8 },
    { prefix: "tok_x", alphabet: "a-z0-9_", min: 12 },
    { prefix: "Key ", alphabet: "a-z0-9-", min: 8 },
    { label: "TEST KEY" },
  ],
};
const withMarker = (marker) => ({ ...GRAMMAR, marker });
const withCredential = (shape) => ({ ...GRAMMAR, credentials: [shape] });

const encode = (text) => new TextEncoder().encode(text);
const refusal = (code) => (error) =>
  error instanceof FilterError && error.code === code;

/** What is spoken of a reply that arrives in these pieces. */
function speak(pieces, grammar = GRAMMAR) {
  const filter = createFilter(grammar);
  const spoken = pieces.map((piece) => filter.push(piece));
  return [...spoken, filter.end()].join("");
}

/** What is spoken of a reply. It must not matter where the stream is cut. */
function spoken(text, grammar) {
  const bytes = encode(text);
  const whole = speak([bytes], grammar);
  for (let at = 1; at < bytes.length; at += 1)
    assert.equal(
      speak([bytes.subarray(0, at), bytes.subarray(at)], grammar),
      whole,
      `cut after byte ${at}`,
    );
  const single = Array.from(bytes, (byte) => Uint8Array.of(byte));
  assert.equal(speak(single, grammar), whole, "byte by byte");
  return whole;
}

/** Runs a table of [reply, what is spoken of it]. */
function table(cases, grammar) {
  for (const [name, [reply, expected]] of Object.entries(cases))
    it(name, () => assert.equal(spoken(reply, grammar), expected));
}

describe("characters", () => {
  it("puts characters together that arrive in pieces", () => {
    const text = "Ночь — 3 ч. 静か, 😀\u{1F3FD} и € ўђ.";
    assert.equal(spoken(text), text);
  });

  it("releases a character as soon as it is complete", () => {
    const filter = createFilter(GRAMMAR);
    const [first, second] = encode("ж");
    assert.equal(filter.push(Uint8Array.of(first)), "");
    assert.equal(filter.push(Uint8Array.of(second)), "ж");
    assert.equal(filter.end(), "");
  });

  it("drops a character that the end cuts in half", () => {
    const bytes = encode("Ночь 😀");
    for (const cut of [1, 2, 3])
      assert.equal(speak([bytes.subarray(0, -cut)]), "Ночь ");
  });

  it("refuses bytes that are not UTF-8 and ends", () => {
    const broken = {
      "a lone continuation byte": [0x80],
      "a byte that UTF-8 never uses": [0x41, 0xff],
      "a character broken off by the next one": [0xe2, 0x82, 0x41],
      "an overlong form": [0xc0, 0xaf],
      "half a surrogate pair": [0xed, 0xa0, 0x80],
    };
    for (const [name, bytes] of Object.entries(broken)) {
      const filter = createFilter(GRAMMAR);
      assert.throws(
        () => bytes.map((byte) => filter.push(Uint8Array.of(byte))),
        refusal("invalid-utf8"),
        name,
      );
      assert.throws(() => filter.end(), refusal("closed"), name);
    }
  });
});

describe("fences", () => {
  table({
    "a tag nobody knows": ["Раз.\n```zz-9 {1}\nкод\n```\nДва.", "Раз.\n\nДва."],
    "no tag, tildes": ["Раз.\n~~~\nкод\n~~~\nДва.", "Раз.\n\nДва."],
    "a longer fence around a short one": [
      "````md\n```js\nкод\n```\nкод\n````\nДва.",
      "\nДва.",
    ],
    "a longer closing line with spaces": ["```\nкод\n`````  \nДва.", "\nДва."],
    "a closing line with a tag closes nothing": ["```\nкод\n```js\nкод", ""],
    "the other mark closes nothing": ["```\nкод\n~~~\nкод", ""],
    "a shorter run closes nothing": ["````\nкод\n```\nкод", ""],
    "a closing line three spaces in": ["```\nкод\n   ```\nДва.", "\nДва."],
    "a closing line too far to the right": [
      "```\nкод\n    ```\nкод\n\t```\nкод\n```\nДва.",
      "\nДва.",
    ],
    "Windows line ends": ["Раз.\r\n```\r\nкод\r\n```\r\nДва.", "Раз.\n\nДва."],
    "old Mac line ends": ["Раз.\r```\rкод\r```\rДва.", "Раз.\n\nДва."],
    "in a list": ["- Раз\n  ```\n  код\n  ```\n- Два", "- Раз\n  \n- Два"],
    "deep in a list": [
      "1. Раз\n   - Два\n     ```\n     код\n     ```\nТри.",
      "1. Раз\n   - Два\n     \nТри.",
    ],
    "behind list marks": [
      "10. 1. - ```\n         код\n         ```\nДва.",
      "10. 1. - \nДва.",
    ],
    "in a list, code not indented": [
      "- Раз\n  ```\nкод\n```\n- Два",
      "- Раз\n  \n- Два",
    ],
    "in a quotation": ["> ```\n> код\n> ```\n> Два.", "> \n> Два."],
    "in a quotation, a closing line too far to the right": [
      "  > ```\n> код\n>     ```\n> код\n> ```\n> Два.",
      "  > \n> Два.",
    ],
    "a mark of a quotation is code outside of one": [
      "```\nкод\n> ```\nкод\n```\nДва.",
      "\nДва.",
    ],
    "the quotation ends first": ["> ```\n> код\nДва.", "> \nДва."],
    "the inner quotation ends first": [
      "> > ```\n> > код\n> Два.",
      "> > \n> Два.",
    ],
    "Windows line ends in a quotation": [
      "> ```\r\n> код\r\n> ```\r\nДва.",
      "> \nДва.",
    ],
    "an emoji in the tag": [
      "```😀 😀\nкод\n```\nВот:```😀\nкод\n```\nДва.",
      "\nВот:\nДва.",
    ],
    "an emoji ends no line": ["```\nкод 😀```\nкод 😀\n```\nДва.", "\nДва."],
    "behind other text": ["Вот:```js \nкод\n```\nДва.", "Вот:\nДва."],
    "behind code in the same line": [
      "Вот ` ``` `:```js\nкод\n```\nДва.",
      "Вот ` ``` `:\nДва.",
    ],
    "never closed": ["Раз.\n```js\nкод\n", "Раз.\n"],
    "nothing but its opening": ["```", ""],
  });

  it("leaves code in a line and other marks alone", () => {
    for (const text of [
      "Это `код` и ``код`` и ~~нет~~, ~ две недели.",
      "```npm test``` запускает проверку.\nДва.",
      "Команда ```npm test``` и ```npm run```\nДва.",
      "Три знака (```) открывают блок.\nДва.",
      "Знаки ` ``` ` открывают блок, а ~~~ тоже.\nДва.",
      "~~Раз~~\n``Два``\n- ~~Три~~",
      "`~~~` тоже открывает блок.\nДва.",
    ])
      assert.equal(spoken(text), text);
  });
});

describe("escape codes and hidden characters", () => {
  const ESC = "\u001B";

  it("drops colour, cursor and other codes", () => {
    assert.equal(spoken(`Сбор${ESC}[1;32mка${ESC}[0m готова`), "Сборка готова");
    assert.equal(spoken(`${ESC}[?25l${ESC}[2K${ESC}(B${ESC}7Run`), "Run");
    assert.equal(spoken("\u009B31mРаз\u009B0m"), "Раз");
  });

  it("drops titles and links, however they end", () => {
    assert.equal(spoken(`${ESC}]0;имя\u0007Раз`), "Раз");
    assert.equal(
      spoken(`${ESC}]8;;https://a.invalid/я${ESC}\\Раз${ESC}]8;;${ESC}\\, два`),
      "Раз, два",
    );
    assert.equal(spoken("\u009D0;имя\u009CРаз"), "Раз");
    for (const kind of ["P", "X", "^", "_"])
      assert.equal(spoken(`${ESC}${kind}q#0имя${ESC}\\Раз`), "Раз");
    for (const cancel of ["\u0018", "\u001A"])
      assert.equal(spoken(`${ESC}]0;имя${cancel}Раз`), "Раз");
  });

  it("speaks again on the next line when a title has no end", () => {
    for (const lineEnd of ["\n", "\r\n", "\r"])
      assert.equal(spoken(`${ESC}]0;имя${lineEnd}Раз`), "\nРаз");
    assert.equal(spoken(`${ESC}]0;имя`), "");
  });

  it("keeps what cannot belong to a code", () => {
    assert.equal(spoken(`${ESC}[31\nРаз`), "\nРаз");
    assert.equal(spoken(`${ESC}раз`), "раз");
  });

  it("turns line and page breaks into line ends and keeps tabs", () => {
    assert.equal(spoken("а\tб"), "а\tб");
    assert.equal(spoken("а\vб\fв\u0085г\u2028д\u2029е"), "а\nб\nв\nг\nд\nе");
  });

  it("drops characters without a shape and joins their word", () => {
    const hidden = "\u200B\u200D\u2060\uFEFF\u061C\u202E\u2069\u00AD\u{E0041}";
    assert.equal(spoken(`Ве${hidden}чер`), "Вечер");
    assert.equal(spoken("\u0000Ве\u0008чер\u007F"), "Вечер");
  });

  it("sees a fence and a code through hidden characters", () => {
    assert.equal(spoken("`\u200B``\nкод\n``\u202E`\nДва."), "\nДва.");
    assert.equal(spoken(`${ESC}\u200B[3\u20601mРаз`), "Раз");
  });
});

describe("markers", () => {
  table({
    "at the start of the reply": ["{{warm}} Раз.", " Раз."],
    "at the start of a later line": ["Раз.\n{{warm}}Два.", "Раз.\nДва."],
    "behind space and list marks": ["Раз.\n - {{warm}}Два.", "Раз.\n - Два."],
    "two in a row": ["{{warm}}{{calm}}Раз.", "Раз."],
    "with nothing in it": ["{{}}Раз.", "Раз."],
    "with half its closing text inside": ["{{a}b}}Раз.", "Раз."],
    "never closed: its line is lost": ["{{warm Раз.\nДва.", "\nДва."],
    "within a line it is ordinary text": [
      "Раз {{warm}} два.",
      "Раз {{warm}} два.",
    ],
    "half an opening is ordinary text": ["{ раз {{", "{ раз {{"],
    "behind control text": ["<reason>а</reason>{{warm}}Раз.", "Раз."],
  });

  it("may stand only where the grammar says", () => {
    const reply = "{{a}}Раз {{b}}\n{{c}}два.";
    const marker = { open: "{{", close: "}}" };
    const at = (position) => withMarker({ ...marker, position });
    assert.equal(spoken(reply, at("start")), "Раз {{b}}\n{{c}}два.");
    assert.equal(spoken(reply, at("line")), "Раз {{b}}\nдва.");
    assert.equal(spoken(reply, at("anywhere")), "Раз \nдва.");
    const later = " \n<reason>а</reason>\n{{a}}Раз.";
    assert.equal(spoken(later, at("start")), " \n\nРаз.");
  });

  it("may stand behind list marks, not behind what only looks like one", () => {
    for (const mark of ["-", "*", "+", "1.", "23)", "> -"])
      assert.equal(spoken(`${mark} {{warm}}Раз.`), `${mark} Раз.`);
    for (const text of ["-{{warm}}", "1.{{warm}}", "1234567890. {{warm}}"])
      assert.equal(spoken(text), text);
  });

  it("the longest opening decides", () => {
    const at = (open, close) =>
      withMarker({ open, close, position: "anywhere" });
    const short = { ...at("[", "]"), engineTags: ["[p"] };
    assert.equal(spoken("[pre]Раз [p два", short), "re]Раз  два");
    const long = { ...at("[[", "]]"), engineTags: ["["] };
    assert.equal(spoken("[[warm]]Раз", long), "Раз");
  });
});

describe("control elements", () => {
  table({
    "with their content": ["Раз. <reason>а\n\nб</reason>Два.", "Раз. Два."],
    "in capitals": ["<Reason>а</REASON>Раз.", "Раз."],
    "with attributes": [
      "<reason a=\"1 > 0\" b = 'в' c=1 d>а</reason>Раз.",
      "Раз.",
    ],
    "with an emoji in every place": [
      "<reason 😀=\"😀\" b=😀 c='😀'/>Раз.<reason>😀</reason>",
      "Раз.",
    ],
    "with attributes over several lines": [
      '<reason\n  a="1"\n  b="2"\n>а</reason\n>Раз.',
      "Раз.",
    ],
    "a closing tag in an attribute closes nothing": [
      '<reason a="</reason>">а</reason>Раз.',
      "Раз.",
    ],
    "an attribute without its second quote": [
      '<reason a="1>а</reason>Раз.\nДва.',
      "Раз.\nДва.",
    ],
    "other closing tags close nothing": [
      "<reason>1 < 2 </ </reasons> </b> </note-to-self> а</reason>Раз.",
      "Раз.",
    ],
    "one inside another": [
      "<reason>а <note-to-self>б</note-to-self> в</reason>Раз.",
      "Раз.",
    ],
    "one inside itself": [
      "<reason>а <reason>б</reason> в</reason>Раз.",
      "Раз.",
    ],
    "an empty one inside itself": ["<reason>а<reason/>б</reason>Раз.", "Раз."],
    "a fence left open inside": ["<reason>\n```\nа\n</reason>Раз.", "Раз."],
    "an empty one": ["<reason/>Раз. <reason a='1' />Два.", "Раз. Два."],
    "a closing tag alone": ["Раз. </reason>Два.</reason >", "Раз. Два."],
    "never closed": ["Раз. <reason>а. б.", "Раз. "],
    "a fence right behind one": [
      "<reason>а</reason>```\nкод\n```\nРаз.",
      "\nРаз.",
    ],
    "one that is only talked about": [
      "Тег `<reason>` открывает, `</reason>` закрывает.",
      "Тег ` ` открывает, ` ` закрывает.",
    ],
    "its opening is talked about inside it": [
      "<reason>тег `<reason>` а</reason>Раз.",
      "Раз.",
    ],
    "its end is talked about inside it": [
      "<reason>тег `</reason>` а</reason>Раз.",
      "Раз.",
    ],
    "behind a backtick, or before one": [
      "`<reason>а</reason>Раз. <reason>`а</reason>Два.",
      "` Раз. Два.",
    ],
  });

  it("leaves other brackets alone", () => {
    for (const text of [
      "Летом ночь < дня, а зимой ночь > дня.",
      "Пусть x<y и y<z. Потом <b>важно</b> и List<int>.",
      "Адрес <https://a.invalid/я> и <reasons>.",
      "Стрелка <- и <= и </ и <>.",
    ])
      assert.equal(spoken(text), text);
  });
});

describe("tool payloads", () => {
  table({
    "with their content": [
      'Раз. <<call>>{"а": "<reason> ```\n{{"}<</call>>Два.',
      "Раз. Два.",
    ],
    "two in a row": ["<<call>>а<</call>><<call>>б<</call>>Раз.", "Раз."],
    "never closed": ["Раз. <<call>>{\n\n", "Раз. "],
    "a closing text alone": ["Раз. <</call>>Два.", "Раз. Два."],
    "an opening that starts with a wrong start": [
      "<<<call>>а<</call>>Раз.",
      "< Раз.",
    ],
    "one that is only talked about": [
      "Знак `<<call>>` открывает.",
      "Знак ` ` открывает.",
    ],
  });
});

describe("speech and engine tags", () => {
  table({
    "speech tags go, their words stay": [
      '<speak version="1.1"><prosody rate="slow">Раз</prosody> <s>два</s></speak>',
      "Раз два",
    ],
    "tags without content": ['Раз <break time="2s"/>два<BREAK/>', "Раз два"],
    "a value without quotes": ["Раз <break time=2s/>два", "Раз два"],
    "space around the equals sign": ["Раз <break time = '2s' />два", "Раз два"],
    "a word behind the name": ["Раз <break weak>два", "Раз два"],
    "engine tags": ["Раз (laughs) два[p:1].", "Раз  два ."],
    "what only starts like one": [
      "Раз (laugh) [p:2] два",
      "Раз (laugh) [p:2] два",
    ],
    "a comparison with the name of a tag": [
      "Пусть x<s для всех чисел. Потом x<p, а y</w, да.",
      "Пусть x< s для всех чисел. Потом x< p, а y< /w, да.",
    ],
    "a tag without its second quote": [
      'Раз <break time="2s/> два.\nТри.',
      'Раз < break time="2s/> два.\nТри.',
    ],
    "a tag put together from pieces": [
      '<bre<break/>ak time="2s"/> <break<break/> time="2s"/>',
      '< bre ak time="2s"/> < break time="2s"/>',
    ],
    "a tag put together where a key block was": [
      '<break-----BEGIN TEST KEY-----\nа\n-----END TEST KEY----- time="2s"/>',
      '< break time="2s"/>',
    ],
  });

  it("releases a sentence behind a comparison at once", () => {
    const filter = createFilter(GRAMMAR);
    const text = "Пусть x<s для всех чисел.";
    assert.equal(filter.push(encode(text)), "Пусть x< s для всех чисел.");
  });
});

describe("credentials", () => {
  // Put together here, so that no scanner takes this file for a leak.
  const body = "0a1b2c3d";
  const token = `tok_${body}`;
  const block = `-----BEGIN TEST KEY-----\n${body}\n-----END TEST KEY-----`;

  table({
    "in a sentence": [`Ключ ${token} старый.`, "Ключ  старый."],
    "longer than the shape asks": [`Ключ ${token}${body}, да.`, "Ключ , да."],
    "at both ends": [`${token} и ${token}`, " и "],
    "in quotes, brackets and backticks": [
      `"${token}" (${token}) \`${token}\``,
      '" " ( ) ` `',
    ],
    "against a word in other letters": [`ключ${token}`, "ключ"],
    "with a space in the prefix": [`Вот Key ${body}.`, "Вот ."],
    "one right behind another": [`${token}Key ${body}_${token}`, "_"],
    "cut by hidden characters": [`Вот t\u200Bok_0a\u202E1b2c3d.`, "Вот ."],
    "cut by control text": [
      `Вот tok<reason>а</reason>_0a1b<break/>2c3d<s>4</s>.`,
      "Вот .",
    ],
    "a key block": [`Раз. ${block} Два.`, "Раз.  Два."],
    "a key block that never ends": [
      `Раз. ${block.slice(0, -1)}\nДва.`,
      "Раз. ",
    ],
    "a key block cut by control text": [
      `Раз.${block.replaceAll(" KEY", "<break/> KEY")} Два.`,
      "Раз. Два.",
    ],
    "a key block that is only talked about": [
      "Строка `-----BEGIN TEST KEY-----` выдает ключ.",
      "Строка ` ` выдает ключ.",
    ],
  });

  it("goes up to the end of the longest shape that fits", () => {
    const short = { prefix: "tok_", alphabet: "a-z", min: 2 };
    const long = { prefix: "tok_ab:", alphabet: "0-9", min: 3 };
    for (const credentials of [
      [short, long],
      [long, short],
    ]) {
      const grammar = { ...GRAMMAR, credentials };
      assert.equal(spoken("Вот tok_ab:1234cd!", grammar), "Вот !");
    }
  });

  it("leaves alone what has no such shape", () => {
    for (const text of [
      "Начало tok_ и tok_0a1b, tok_0a1b2c3 тоже.",
      "Список:\n-",
      "Слово stok_0a1b2c3d и 1tok_0a1b2c3d.",
      "Key для всех, Key words.",
      "-----\n-----BEGIN OTHER KEY-----\nРаз.",
      "Последнее слово: tok",
      "Последние слова: Key words",
    ])
      assert.equal(spoken(text), text);
  });

  it("does not speak the start of one that the end cuts off", () => {
    for (let cut = 1; cut <= body.length; cut += 1)
      assert.equal(spoken(`Вот ${token.slice(0, 4 + cut)}`), "Вот ");
  });
});

describe("the end of a stream", () => {
  it("passes symbols on that begin nothing yet", () => {
    for (const text of "а <|а </|а <<|а [|а (|``|~~|-----".split("|"))
      assert.equal(spoken(text), text);
  });

  it("releases nothing of a token that it cuts off", () => {
    for (const token of [
      "{{warm}}",
      '<reason a="1">а</reason>',
      "</reason>",
      "<<call>>а<</call>>",
      '<break time="2s"/>',
      "(laughs)",
      "[p:1]",
      "```js\nкод\n```",
    ]) {
      const bytes = encode(token);
      for (let cut = 1; cut <= bytes.length; cut += 1) {
        const rest = speak([encode("Раз.\n"), bytes.subarray(0, cut)]);
        assert.match(rest, /^Раз\.\n[^\p{L}\p{N}]{0,2}$/u, `${token}: ${cut}`);
      }
    }
  });
});

describe("a grammar", () => {
  it("is checked", () => {
    const marker = GRAMMAR.marker;
    const broken = {
      grammar: [undefined, null, "text", {}],
      "marker.position": [
        withMarker(undefined),
        withMarker({ ...marker, position: "end" }),
      ],
      "marker.open": [
        withMarker({ ...marker, open: "" }),
        withMarker({ ...marker, open: "mood:" }),
        withMarker({ ...marker, open: " [" }),
        withMarker({ ...marker, open: "[\u200B[" }),
        withMarker({ ...marker, open: "[\uD83D" }),
      ],
      "marker.close": [
        withMarker({ ...marker, close: undefined }),
        withMarker({ ...marker, close: "\n" }),
      ],
      controlElements: [{ ...GRAMMAR, controlElements: "reason" }],
      "controlElements[1]": [
        { ...GRAMMAR, controlElements: ["reason", "a b"] },
        { ...GRAMMAR, controlElements: ["reason", 1] },
        { ...GRAMMAR, controlElements: ["reason", "<b>"] },
      ],
      toolPayloads: [{ ...GRAMMAR, toolPayloads: undefined }],
      "toolPayloads[0].open": [{ ...GRAMMAR, toolPayloads: [{ close: "<" }] }],
      "toolPayloads[0].close": [
        { ...GRAMMAR, toolPayloads: [null] },
        { ...GRAMMAR, toolPayloads: [{ open: "<", close: "end" }] },
      ],
      engineTags: [{ ...GRAMMAR, engineTags: null }],
      "engineTags[0]": [{ ...GRAMMAR, engineTags: ["laughs"] }],
      credentials: [{ ...GRAMMAR, credentials: {} }],
      "credentials[0].label": [withCredential({ label: "" })],
      "credentials[0].prefix": [
        withCredential(null),
        withCredential({ alphabet: "a-z", min: 1 }),
      ],
      "credentials[0].min": [
        withCredential({ prefix: "a", alphabet: "a-z" }),
        withCredential({ prefix: "a", alphabet: "a-z", min: 0 }),
        withCredential({ prefix: "a", alphabet: "a-z", min: 1.5 }),
      ],
      "credentials[0].alphabet": [
        withCredential({ prefix: "a", min: 1 }),
        withCredential({ prefix: "a", alphabet: "z-a", min: 1 }),
        withCredential({ prefix: "a", alphabet: "a-z ", min: 1 }),
      ],
    };
    for (const [field, grammars] of Object.entries(broken))
      for (const grammar of grammars)
        assert.throws(
          () => createFilter(grammar),
          (error) =>
            refusal("invalid-grammar")(error) &&
            (field === "grammar" || error.message.startsWith(`${field} `)),
          `${field}: ${JSON.stringify(grammar)}`,
        );
  });

  it("may write the name of an element in capitals", () => {
    const grammar = { ...GRAMMAR, controlElements: ["Note"] };
    assert.equal(spoken("<note>а</note>Раз. <NOTE>б</Note>", grammar), "Раз. ");
  });

  it("cannot be changed once the filter is made", () => {
    const grammar = structuredClone(GRAMMAR);
    const filter = createFilter(grammar);
    grammar.controlElements.length = 0;
    grammar.engineTags[0] = "(sighs)";
    assert.equal(filter.push(encode("<reason>а</reason>Раз (laughs)")), "Раз ");
  });
});

describe("a stream", () => {
  it("releases ordinary text at once", () => {
    const filter = createFilter(GRAMMAR);
    assert.equal(filter.push(encode("Ночь. По")), "Ночь. По");
    assert.equal(filter.push(encode("том день.")), "том день.");
    assert.equal(filter.end(), "");
  });

  it("refuses input that is no bytes, and everything after the end", () => {
    const filter = createFilter(GRAMMAR);
    for (const input of ["текст", undefined, null, [65], new ArrayBuffer(1)])
      assert.throws(() => filter.push(input), refusal("invalid-input"));
    assert.equal(filter.push(encode("Раз")), "Раз");
    assert.equal(filter.end(), "");
    assert.throws(() => filter.push(encode("два")), refusal("closed"));
    assert.throws(() => filter.end(), refusal("closed"));
  });
});

describe("replies nobody would write", () => {
  it("random ones: no cut matters and nothing the filter drops is left", () => {
    const pieces = [
      ..."``` ~~~ ` {{ }} <<call>> <</call>> (laughs) (lau [p:1] [p".split(" "),
      ..."<reason> </reason> <note-to-self <break </s > /> < </".split(" "),
      ..."tok_ tok_x 0a1b 2c3d ----- = \" ' слово x 1 😀".split(" "),
      ..."Key |-----BEGIN TEST KEY-----|-----END TEST KEY-----".split("|"),
      ..."\u001B|\u001B[1m|\u001B]0;|\u0007|\u009B|\u200B|\u202E".split("|"),
      ..." |\n|\r\n|> |- ".split("|"),
    ];
    const dropped = [
      /[\p{Cc}--\n]|\p{Default_Ignorable_Code_Point}/v,
      /<\/?(?:reason|note-to-self|break|s)[\s/>]/,
      /<<\/?call>>|\(laughs\)|\[p:1\]/,
      /(?<![A-Za-z0-9])(?:tok_[a-z0-9]{8}|tok_x[a-z0-9_]{12}|Key [a-z0-9-]{8})/,
      /-----BEGIN TEST KEY-----/,
    ];
    let seed = 1;
    const below = (limit) => {
      seed = (seed * 48271) % 2147483647;
      return seed % limit;
    };
    for (let run = 0; run < 3000; run += 1) {
      const size = 1 + below(12);
      const reply = Array.from(
        { length: size },
        () => pieces[below(pieces.length)],
      );
      const bytes = encode(reply.join(""));
      const cut = below(bytes.length + 1);
      const whole = speak([bytes]);
      const name = JSON.stringify(reply.join(""));
      assert.equal(
        speak([bytes.subarray(0, cut), bytes.subarray(cut)]),
        whole,
        name,
      );
      const single = Array.from(bytes, (byte) => Uint8Array.of(byte));
      assert.equal(speak(single), whole, name);
      for (const pattern of dropped) assert.doesNotMatch(whole, pattern, name);
    }
  });

  it("long ones: the time grows with the length, not with its square", () => {
    const starts =
      "|<reason>|<<call>>|```\n|<s a='|tok_|-----BEGIN TEST KEY-----";
    const pieces = [
      ..."` 1 > - < <rea { <reason> <<call>> <</cal (lau tok_ <s/>".split(" "),
      ..." |```a |```a`\n|{{ |<reason a='|<s a=\"|tok_0 ".split("|"),
      ..."-----BEGIN |\u001B[|\u001B]".split("|"),
    ];
    for (const first of starts.split("|"))
      for (const piece of pieces) {
        const reply = encode(first + piece.repeat(20_000 / piece.length));
        const start = performance.now();
        speak([reply]);
        const time = performance.now() - start;
        assert.ok(time < 3000, `${JSON.stringify(first + piece)}: ${time} ms`);
      }
  });
});
