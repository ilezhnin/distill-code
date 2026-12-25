// Keeps out of speech what must not be spoken: stages 1, 2 and 6 of the output
// filter (R3.5). The bytes of a reply go in, cut anywhere. Its text comes out
// in order, each piece as soon as it is certain to be ordinary text.
//
//   const filter = createFilter(grammar); // a new one for every segment
//   speak(filter.push(bytes));
//   speak(filter.end()); // no more bytes: the reply is complete or was cut off
//
// A fence, control element, tool payload or key block that never closes lasts
// until the end of the reply, a marker or an escape code until the end of its
// line.
//
// Every stage reads character by character and waits where it needs one that
// has not arrived. It never sees where the stream was cut, so nothing it
// decides can depend on that.

/**
 * What a contract or an engine decides, as data. Fences, escape codes and the
 * tags of SSML are published standards and need none.
 *
 * @typedef {object} Grammar
 * @property {{ open: string, close: string, position: "start" | "line" | "anywhere" }} marker
 *   A marker stands on one line. Where `position` does not allow one, the same
 *   text is ordinary text.
 * @property {string[]} controlElements Names, found in small and capital letters.
 * @property {{ open: string, close: string }[]} toolPayloads
 * @property {string[]} engineTags Tags of the engine, as they are written.
 * @property {({ prefix: string, alphabet: string, min: number } | { label: string })[]} credentials
 *   `prefix` and at least `min` characters of `alphabet`, which is written as
 *   between the brackets of a regular expression. Or the label of a key block:
 *   -----BEGIN label----- to -----END label-----.
 */

/**
 * `code` is "invalid-grammar", "invalid-input", "invalid-utf8" or "closed".
 * The message never holds text of the reply, so it cannot carry it into a log.
 */
export class FilterError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "FilterError";
    this.code = code;
  }
}

/** What a stage yields when it needs a character that has not arrived. */
const WAIT = Symbol("wait");

/** Stands where something was left out. Text never holds it: stage 1 drops it. */
const SEAM = "\u0000";

// Each of these is tried on one character, or on "" behind the end.
const SPACE = /^\s$/u;
const BLANK = /^[^\S\n]$/u;
const LETTER_OR_DIGIT = /^[\p{L}\p{N}]$/u;
const LINE_END = /^\n?$/u;
const NO_LINE_END = /^[^\n]$/u;

/** The characters that one stage hands to the next. */
class Characters {
  #source;
  #read = [];
  #at = 0;
  #ended = false;
  /** The character before the next one. */
  previous = "";

  constructor(source) {
    this.#source = source;
  }

  /** The character `ahead` of the next one, or "" behind the end. */
  *peek(ahead = 0) {
    while (this.#at + ahead >= this.#read.length && !this.#ended) {
      const { value, done } = this.#source.next();
      if (done) this.#ended = true;
      else if (value === WAIT) yield WAIT;
      else this.#read.push(value);
    }
    return this.#read[this.#at + ahead] ?? "";
  }

  /** The first place from `at` on whose character does not fit. */
  *past(fits, at = 0) {
    let place = at;
    while (fits.test(yield* this.peek(place))) place += 1;
    return place;
  }

  skip(count = 1) {
    if (count === 0) return;
    this.#at += count;
    this.previous = this.#read[this.#at - 1] ?? "";
    if (this.#at < this.#read.length) return;
    this.#read = [];
    this.#at = 0;
  }
}

/**
 * The size of `text` if it stands here, with the seams in it, or 0. Where the
 * end cuts it off it counts once a letter or digit of it has arrived: symbols
 * alone can be ordinary text, and nobody hears them.
 */
function* sizeOf(input, text) {
  let at = 0;
  let certain = false;
  for (const wanted of text) {
    while (at > 0 && (yield* input.peek(at)) === SEAM) at += 1;
    const char = yield* input.peek(at);
    if (char === "") return certain ? at : 0;
    if (char !== wanted) return 0;
    certain ||= LETTER_OR_DIGIT.test(char);
    at += 1;
  }
  return at;
}

/**
 * An opening alone between backticks is only talked about and opens nothing.
 * Otherwise a reply that explains a tag would fall silent there.
 */
function* isMention(input, size) {
  return input.previous === "`" && (yield* input.peek(size)) === "`";
}

/** Skips an opening of this size and what it opens, up to `close`. */
function* skipBlock(input, size, close, oneLine = false) {
  const mention = yield* isMention(input, size);
  input.skip(size);
  if (mention) return;
  for (;;) {
    const char = yield* input.peek();
    if (char === "" || (oneLine && char === "\n")) return;
    const closing = yield* sizeOf(input, close);
    input.skip(closing || 1);
    if (closing > 0) return;
  }
}

const ESCAPE = "\u001B";
const CONTROL = /^[\p{Cc}--[\t\n]]$/v;

/**
 * Drops characters without a shape and brings rare spellings into the common
 * one: line and page breaks as "\n", 8-bit control codes in 7 bits.
 */
const simplify = (text) =>
  text
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/[\v\f\u0085\u2028\u2029]/g, "\n")
    .replace(
      /[\u0080-\u009F]/g,
      (code) => ESCAPE + String.fromCharCode(code.charCodeAt(0) - 0x40),
    );

/** Stage 1, escape codes and control characters. "\r\n" and "\r" become "\n". */
function* withoutEscapeCodes(input) {
  for (;;) {
    const char = yield* input.peek();
    if (char === "") return;
    input.skip();
    if (char === ESCAPE) yield* skipEscapeCode(input);
    else if (char === "\r") {
      if ((yield* input.peek()) !== "\n") yield "\n";
    } else if (!CONTROL.test(char)) yield char;
  }
}

/** Skips what follows an ESC (ECMA-48). */
function* skipEscapeCode(input) {
  const kind = yield* input.peek();
  if (/^[\]PX^_]$/u.test(kind)) {
    // A window title, a link and the like, up to BEL or the ESC of "ESC \".
    const last = ["\u0007", "\u0018", "\u001A", ESCAPE, "\r", "\n", ""];
    while (!last.includes(yield* input.peek())) input.skip();
    return;
  }
  const middle = kind === "[" ? /^[\u0020-\u003F]$/u : /^[\u0020-\u002F]$/u;
  input.skip(yield* input.past(middle, kind === "[" ? 1 : 0));
  if (/^[\u0030-\u007E]$/u.test(yield* input.peek())) input.skip();
}

/** The elements of SSML 1.1, a W3C standard. */
const SPEECH_TAGS = (
  "speak lexicon lookup meta metadata p s token w say-as phoneme sub lang " +
  "voice emphasis break prosody audio mark desc"
).split(" ");

const newLine = () => ({ start: true, quotes: 0, indent: 0, code: 0 });
const columns = (blank) => (blank === "\t" ? 4 : 1);

/** Stage 1, control text, and stage 2. Leaves a seam for whatever it skips. */
class ControlText {
  #input;
  #literals;
  #elements;
  #names;
  /** Has anything but space been passed on? */
  #begun = false;
  /**
   * The line so far. `start`: it holds nothing but space, quotation and list
   * marks, `quotes` and `indent` of them. `code`: the size of the backticks
   * that opened code in it.
   */
  #line = newLine();

  constructor(input, { literals, elements }) {
    this.#input = input;
    this.#literals = literals;
    this.#elements = elements;
    this.#names = [...elements, ...SPEECH_TAGS];
  }

  *read() {
    for (;;) {
      const char = yield* this.#input.peek();
      if (char === "") return;
      const skipped =
        (this.#literals.has(char) && (yield* this.#literal(char))) ||
        (char === "<" && (yield* this.#tag())) ||
        ((char === "`" || char === "~") && (yield* this.#fence(char)));
      if (skipped) yield SEAM;
      else yield* this.#text(char);
    }
  }

  /** Passes on a character, or a run of backticks or a list mark as a whole. */
  *#text(char) {
    const line = this.#line;
    let size = 1;
    if (char === "\n") this.#line = newLine();
    else if (char === "`") {
      size = yield* this.#input.past(/^`$/u);
      if (line.code === 0) line.code = size;
      else if (line.code === size) line.code = 0;
      line.start = false;
    } else if (line.start) {
      const mark = yield* this.#listMark();
      if (char === ">") {
        line.quotes += 1;
        line.indent = 0;
      } else if (mark > 0) {
        size = mark;
        line.indent += mark;
      } else if (SPACE.test(char)) line.indent += columns(char);
      else line.start = false;
    }
    for (; size > 0; size -= 1) {
      const next = yield* this.#input.peek();
      this.#input.skip();
      if (!SPACE.test(next)) this.#begun = true;
      yield next;
    }
  }

  /** The size of "-", "*", "+", "1." or "1)" with a space behind it, or 0. */
  *#listMark() {
    const digits = yield* this.#input.past(/^[0-9]$/u);
    const mark = yield* this.#input.peek(digits);
    if (!(digits > 0 ? /^[.)]$/u : /^[-*+]$/u).test(mark)) return 0;
    const space = SPACE.test(yield* this.#input.peek(digits + 1));
    return space && digits <= 9 ? digits + 1 : 0;
  }

  /** Skips a marker, a tool payload or an engine tag. The longest one counts. */
  *#literal(first) {
    let literal;
    let size = 0;
    for (const candidate of this.#literals.get(first)) {
      if (candidate.position === "start" && this.#begun) continue;
      if (candidate.position === "line" && !this.#line.start) continue;
      const found = yield* sizeOf(this.#input, candidate.text);
      if (found > size) [literal, size] = [candidate, found];
    }
    if (!literal) return false;
    const { close, oneLine } = literal;
    if (close) yield* skipBlock(this.#input, size, close, oneLine);
    else this.#input.skip(size);
    return true;
  }

  /** Skips a control element with its content, or a speech tag alone. */
  *#tag() {
    const input = this.#input;
    const tag = yield* this.#readTag(this.#names);
    if (!tag) return false;
    const { name, size, closing, empty } = tag;
    const opens = this.#elements.includes(name) && !closing && !empty;
    if (opens && !(yield* isMention(input, size))) {
      input.skip(size);
      yield* this.#skipElement(name);
    } else if (size > 0) input.skip(size);
    // No tag comes of it. The seam behind the bracket keeps it that way.
    else yield* this.#text("<");
    return true;
  }

  /** Skips up to the closing tag, over elements of the same name inside. */
  *#skipElement(name) {
    const input = this.#input;
    for (let depth = 1; depth > 0; ) {
      const char = yield* input.peek();
      if (char === "") return;
      const tag = char === "<" ? yield* this.#readTag([name]) : undefined;
      if (!tag?.size || (yield* isMention(input, tag.size))) {
        input.skip();
        continue;
      }
      if (tag.closing) depth -= 1;
      else if (!tag.empty) depth += 1;
      input.skip(tag.size);
    }
  }

  /**
   * Reads the tag that stands here if it has one of these names, or the start
   * of one before a symbol or the end. `size` is 0 where that makes no tag.
   */
  *#readTag(names) {
    const input = this.#input;
    const closing = (yield* input.peek(1)) === "/";
    let nameEnd = closing ? 2 : 1;
    let name = "";
    let char;
    for (;;) {
      char = yield* input.peek(nameEnd);
      const longer = name + char.toLowerCase();
      if (char === "" || !names.some((listed) => listed.startsWith(longer)))
        break;
      name = longer;
      nameEnd += 1;
    }
    if (name === "" || LETTER_OR_DIGIT.test(char)) return undefined;
    if (char === "") return { size: nameEnd, closing };
    if (!/^[\s/>]$/u.test(char)) return { size: 0 };
    if (!names.includes(name)) return undefined;
    const end = yield* this.#tagEnd(nameEnd);
    const last = yield* input.peek(end);
    const size = last === ">" ? end + 1 : last === "" ? end : 0;
    const empty = size > 0 && (yield* input.peek(end - 1)) === "/";
    return { name, size, closing, empty };
  }

  /** Where the ">" of a tag stands, or what does not belong into a tag. */
  *#tagEnd(nameEnd) {
    const input = this.#input;
    for (let at = nameEnd; ; ) {
      at = yield* input.past(SPACE, at);
      const char = yield* input.peek(at);
      if (char === "/") return at + 1;
      if (char === ">") return at;
      // An attribute: name="value".
      at = yield* input.past(/^[^\s"'<>/=]$/u, at);
      at = yield* input.past(SPACE, at);
      if ((yield* input.peek(at)) !== "=") return at;
      at = yield* input.past(SPACE, at + 1);
      const quote = yield* input.peek(at);
      if (quote === '"' || quote === "'") {
        const inside = quote === '"' ? /^[^"\n]$/u : /^[^'\n]$/u;
        at = yield* input.past(inside, at + 1);
        if ((yield* input.peek(at)) !== quote) return at;
        at += 1;
      } else at = yield* input.past(/^[^\s"'<>]$/u, at);
    }
  }

  /**
   * Skips a fenced block as CommonMark reads it. Two things differ because a
   * mistake of the model must not read code aloud: a block may also open behind
   * other text of its line, and no end of a list item closes it.
   */
  *#fence(mark) {
    const input = this.#input;
    const marks = mark === "`" ? /^`$/u : /^~$/u;
    const size = yield* input.past(marks);
    if (size < 3 || !(yield* this.#opensFence(mark, size))) return false;
    const { quotes, indent } = this.#line;
    for (;;) {
      input.skip(yield* input.past(NO_LINE_END));
      if ((yield* input.peek()) === "") return true;
      // `at` goes through the start of the next line.
      let at = 1;
      for (let quote = 0; quote < quotes; quote += 1) {
        at = yield* input.past(BLANK, at);
        if ((yield* input.peek(at)) !== ">") return true; // The quotation ended.
        at += 1;
      }
      const start = yield* input.past(BLANK, at);
      let width = 0;
      for (; at < start; at += 1) width += columns(yield* input.peek(at));
      const run = yield* input.past(marks, at);
      const end = yield* input.past(BLANK, run);
      const last = yield* input.peek(end);
      if (run - at >= size && width <= indent + 3 && LINE_END.test(last)) {
        input.skip(end);
        return true;
      }
      input.skip();
    }
  }

  /** Does a run of this size open a block, or is it code within a line? */
  *#opensFence(mark, size) {
    const { start, code } = this.#line;
    if (mark === "~") return start;
    if (code > 0) return false;
    let end;
    if (start) end = yield* this.#input.past(/^[^`\n]$/u, size);
    else {
      // Behind other text nothing but a tag may follow.
      end = yield* this.#input.past(/^[^\s`]$/u, size);
      end = yield* this.#input.past(BLANK, end);
    }
    return LINE_END.test(yield* this.#input.peek(end));
  }
}

/**
 * Stage 6. A seam inside a credential does not hide it: whoever hears both
 * halves has the whole.
 */
function* withoutCredentials(input, { keyBlocks, tokens }) {
  const starts = new Set(tokens.map(({ prefix }) => prefix[0]));
  // A token does not start inside a word.
  let inWord = false;
  for (;;) {
    const char = yield* input.peek();
    if (char === "") return;
    const skipped =
      (char === "-" && (yield* skipKeyBlock(input, keyBlocks))) ||
      (starts.has(char) && !inWord && (yield* skipToken(input, tokens)));
    if (skipped) yield SEAM;
    else {
      input.skip();
      yield char;
    }
    inWord = !skipped && /^[A-Za-z0-9]$/u.test(char);
  }
}

function* skipKeyBlock(input, keyBlocks) {
  for (const { begin, end } of keyBlocks) {
    const size = yield* sizeOf(input, begin);
    if (size === 0) continue;
    yield* skipBlock(input, size, end);
    return true;
  }
  return false;
}

/** Skips a token. Where several shapes fit, up to the end of the longest. */
function* skipToken(input, tokens) {
  const alphabets = [];
  let size = 0;
  for (const token of tokens) {
    const found = yield* tokenSize(input, token);
    if (found === 0) continue;
    alphabets.push(token.alphabet);
    size = Math.max(size, found);
  }
  if (size === 0) return false;
  input.skip(size);
  for (;;) {
    const char = yield* input.peek();
    if (char !== SEAM && !alphabets.some((alphabet) => alphabet.test(char)))
      return true;
    input.skip();
  }
}

/**
 * The size of a token as far as its shape asks, or 0. Where the end cuts it off
 * a digit tells its start from a word, as in "Bearer token".
 */
function* tokenSize(input, { prefix, alphabet, min }) {
  let at = yield* sizeOf(input, prefix);
  if (at === 0) return 0;
  let digit = false;
  for (let length = 0; length < min; at += 1) {
    const char = yield* input.peek(at);
    if (char === "") return digit ? at : 0;
    if (char === SEAM) continue;
    if (!alphabet.test(char)) return 0;
    digit ||= /^[0-9]$/u.test(char);
    length += 1;
  }
  return at;
}

/** Keeps apart what would touch only because something between was left out. */
function* withoutSeams(input) {
  let last = " ";
  let seam = false;
  for (;;) {
    const char = yield* input.peek();
    if (char === "") return;
    input.skip();
    if (char === SEAM) {
      seam = true;
      continue;
    }
    if (seam && !SPACE.test(last) && !SPACE.test(char)) yield " ";
    yield char;
    last = char;
    seam = false;
  }
}

function check(valid, message) {
  if (!valid) throw new FilterError("invalid-grammar", message);
}

/** The characters of a text. One that stage 1 drops could never be found. */
function readText(text, field) {
  check(typeof text === "string" && text !== "", `${field} must be a text.`);
  const hidden = /[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Zl}\p{Zp}]/u;
  check(
    text.isWellFormed() && !hidden.test(text),
    `${field} must not hold hidden or control characters.`,
  );
  return [...text];
}

/** A text that is looked for in prose, where a word would silence that word. */
function readSymbol(text, field) {
  const characters = readText(text, field);
  check(
    !LETTER_OR_DIGIT.test(characters[0]) && !SPACE.test(characters[0]),
    `${field} must start with a symbol.`,
  );
  return characters;
}

function readName(name, field) {
  check(
    /^[\p{L}_][\p{L}\p{N}_:.-]*$/u.test(readText(name, field).join("")),
    `${field} must be the name of an element.`,
  );
  return name.toLowerCase();
}

function readCredential(shape, field) {
  if (shape?.label !== undefined) {
    const label = readText(shape.label, `${field}.label`).join("");
    const edge = (word) => [...`-----${word} ${label}-----`];
    return { begin: edge("BEGIN"), end: edge("END") };
  }
  const prefix = readText(shape?.prefix, `${field}.prefix`);
  const { min } = shape;
  check(
    Number.isSafeInteger(min) && min > 0,
    `${field}.min must be 1 or more.`,
  );
  const characters = readText(shape.alphabet, `${field}.alphabet`).join("");
  let alphabet;
  try {
    alphabet = new RegExp(`^[${characters}]$`, "u");
  } catch {
    check(false, `${field}.alphabet must fit between brackets.`);
  }
  check(!alphabet.test(" "), `${field}.alphabet must not hold a space.`);
  return { prefix, alphabet, min };
}

function readList(list, field, read) {
  check(Array.isArray(list), `${field} must be a list.`);
  return list.map((entry, index) => read(entry, `${field}[${index}]`));
}

/** Checks a grammar and brings it into the form that the stages need. */
function readGrammar(grammar) {
  const { marker, controlElements, toolPayloads, engineTags, credentials } =
    grammar ?? {};
  check(
    ["start", "line", "anywhere"].includes(marker?.position),
    'marker.position must be "start", "line" or "anywhere".',
  );
  const markers = {
    text: readSymbol(marker.open, "marker.open"),
    close: readText(marker.close, "marker.close"),
    position: marker.position,
    oneLine: true,
  };
  const payloads = readList(toolPayloads, "toolPayloads", (payload, field) => {
    const close = readSymbol(payload?.close, `${field}.close`);
    // A closing text without its opening is control text as well.
    return [
      { text: readSymbol(payload.open, `${field}.open`), close },
      { text: close },
    ];
  });
  const tags = readList(engineTags, "engineTags", (tag, field) => ({
    text: readSymbol(tag, field),
  }));
  const shapes = readList(credentials, "credentials", readCredential);
  return {
    literals: Map.groupBy(
      [markers, ...payloads.flat(), ...tags],
      ({ text }) => text[0],
    ),
    elements: readList(controlElements, "controlElements", readName),
    keyBlocks: shapes.filter(({ begin }) => begin),
    tokens: shapes.filter(({ prefix }) => prefix),
  };
}

/**
 * Makes the filter for one reply segment.
 *
 * @param {Grammar} grammar
 * @returns {{ push: (bytes: Uint8Array) => string, end: () => string }}
 *   Both return the text that may be spoken now.
 */
export function createFilter(grammar) {
  const syntax = readGrammar(grammar);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let arrived = "";
  let closed = false;

  function* characters() {
    while (!closed) {
      yield* arrived;
      yield WAIT;
    }
  }

  const visible = withoutEscapeCodes(new Characters(characters()));
  const plain = new ControlText(new Characters(visible), syntax).read();
  const harmless = withoutCredentials(new Characters(plain), syntax);
  const speech = withoutSeams(new Characters(harmless));

  const release = () => {
    let text = "";
    for (;;) {
      const { value, done } = speech.next();
      if (done || value === WAIT) return text;
      text += value;
    }
  };
  const checkOpen = () => {
    if (closed) throw new FilterError("closed", "The filter has ended.");
  };

  return {
    push(bytes) {
      checkOpen();
      if (!(bytes instanceof Uint8Array))
        throw new FilterError("invalid-input", "push takes a Uint8Array.");
      try {
        arrived = simplify(decoder.decode(bytes, { stream: true }));
      } catch {
        closed = true;
        throw new FilterError("invalid-utf8", "The reply is not valid UTF-8.");
      }
      return release();
    },
    end() {
      checkOpen();
      closed = true;
      // The decoder may still hold half a character. That is dropped.
      return release();
    },
  };
}
