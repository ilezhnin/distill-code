// Cuts a reply into sentences while it is still being written, so that the
// first one can be spoken before the rest exists.
//
//   const chunker = new SentenceChunker({ maxLength: 300 });
//   for await (const piece of reply) speak(...chunker.push(piece));
//   speak(...chunker.end());
//
// The rules are made for Russian. A sentence ends
//   - at "!", "?" or a full stop as soon as white space follows;
//   - only before a capital letter where these marks prove little: after "…", a
//     number, a closing quote or bracket, a short word that can be an
//     abbreviation ("5 тыс."), and at "!" or "?" in a line of dialogue
//     ("— Привет! — сказал он.");
//   - not after an initial, a list marker or an abbreviation that needs the next
//     word ("ул. Ленина");
//   - at a line break, unless the next line starts with a small letter, and at
//     an empty line.
// In doubt it goes on: a longer sentence starts a little later, but a pause in
// the wrong place is heard.
//
// Code and control text have to be removed before. The sentences hold the text
// as it came, with every run of white space turned into one space. Nothing is
// left out, so a sentence can be a sign alone, such as "🎉". What is worth
// speaking is the caller's decision.

const WHITE_SPACE = /\s/;
const CAPITAL = /\p{Lu}/u;
const SMALL = /\p{Ll}/u;
/** What is heard. Everything else is called a sign here. */
const VOICED = /[\p{L}\p{N}]/u;
const END_MARK = /[.!?…]/;
const CLOSING_MARK = /[»”“"’')\]}*_~`]/;
/** Signs that can stand before the first letter of a sentence. */
const LEADING_MARK = /[«„“"'([{*_~`—–-]/;
/** What holds a word together, also in "5-й" and "км/ч". */
const IN_WORD = /[\p{L}\p{M}\p{N}/-]/u;

/**
 * Abbreviations that need the word after them even when it has a capital
 * letter. Single letters are not listed: they all do, as in "А. С. Пушкин".
 */
const NEEDS_NEXT = new Set(
  [
    "ул пер пр просп пл наб бул мкр корп лит пос дер оз ст гг вв",
    "проф акад доц ген св тов гр им ред дж mr mrs dr",
    "см ср напр гл разд табл рис стр кн вып прил vs",
    "англ нем фр лат греч рус",
    "макс мин доп осн тех спец соотв след",
  ].flatMap((line) => line.split(" ")),
);

/** What looks like one of them but can end a sentence: "и т. д.", "5 мин." */
const CAN_END = /(?:(?<!\p{L})т\. ?[дп]|\d (?:мин|см|гр|стр))$/iu;
/** "1", "2.3" or "IV" with at most signs before it, as in "**1". */
const LIST_MARKER = /^[^\p{L}\p{N}]*(?:\d{1,3}(?:\.\d{1,3})*|[IVX]+)$/u;
/** A list inside a sentence: "Шаги: 1. Собрать; 2. Запустить". */
const INLINE_MARKER = /(?:[:—–-] 1|; \d{1,2})$/;
/** No Russian abbreviation of several letters ends with one of these. */
const FULL_WORD = /[аеёиоуыэюяйьъ]$/i;
const LONGEST_ABBREVIATION = 5;

const CLAUSE_END = /(?:[,;:…!?—–]|\.\.|^-)$/;
/** The second half of a character, or an accent that belongs to the last one. */
const INSIDE_CHARACTER = /[\p{M}\uDC00-\uDFFF]/u;

const isVoiced = (text) => VOICED.test(text);
const isDash = (text) => text === "—" || text === "–";

/** Where the characters before `end` that match `pattern` begin. */
function runStart(text, pattern, end = text.length) {
  let start = end;
  while (start > 0 && pattern.test(text[start - 1])) start -= 1;
  return start;
}

/**
 * Whether a sentence ends after `words` when white space follows: "yes", "no",
 * or "maybe" when that takes a capital letter.
 */
function endsAfter(words) {
  const word = words.at(-1);
  const closing = runStart(word, CLOSING_MARK);
  const stem = word.slice(0, runStart(word, END_MARK, closing));
  const mark = word.slice(stem.length, closing);
  if (mark === "") return "no";
  if (mark === ".") {
    const ends = endsAtFullStop(stem, words);
    if (ends !== "yes") return ends;
  } else if (!/[!?]/.test(mark) || isDash(words[0])) {
    return "maybe";
  }
  return isVoiced(stem) && closing === word.length ? "yes" : "maybe";
}

/** The same for a single full stop. `stem` is the last word without it. */
function endsAtFullStop(stem, words) {
  const context = `${words.at(-2) ?? ""} ${stem}`;
  if (CAN_END.test(context)) return "maybe";
  if (INLINE_MARKER.test(context)) return "no";
  if (LIST_MARKER.test(stem) && words.findIndex(isVoiced) === words.length - 1)
    return "no";
  // Only what touches the full stop counts: "е" of "т.е", "js" of "Node.js".
  const last = stem
    .slice(runStart(stem, IN_WORD))
    .replace(/^[/-]+|\p{M}/gu, "");
  if (/^\p{L}$/u.test(last) && last !== "я") return "no";
  if (NEEDS_NEXT.has(last.toLowerCase())) return "no";
  const isFull = FULL_WORD.test(last) || last.length > LONGEST_ABBREVIATION;
  return last === "" || isFull ? "yes" : "maybe";
}

/**
 * How many of `words` to release when they are too long together: up to the last
 * end of a clause or, without one, up to the last place where nothing is torn
 * apart that belongs together ("ул. Ленина", "2 351", "№ 5").
 */
function wordsBeforeCut(words) {
  const first = Math.max(0, words.findIndex(isVoiced));
  for (const canCut of [endsClause, isApart]) {
    for (let count = words.length - 1; count > first; count -= 1) {
      if (canCut(words[count - 1], words[count])) return count;
    }
  }
  return words.length - 1;
}

function endsClause(word) {
  return CLAUSE_END.test(word.slice(0, runStart(word, CLOSING_MARK)));
}

function isApart(word, next) {
  if (word.endsWith(".") || !isVoiced(word) || !isVoiced(next)) return false;
  return !(/\d$/.test(word) && /^\d/.test(next));
}

/** Where to cut a word that is too long, so that no character is torn apart. */
function splitPoint(word, limit) {
  let at = limit;
  while (at > 0 && INSIDE_CHARACTER.test(word[at])) at -= 1;
  return at > 0 ? at : limit;
}

/**
 * `code` is "invalid-input" or "ended". The message never holds text of the
 * reply, so it cannot carry it into a log.
 */
export class ChunkerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ChunkerError";
    this.code = code;
  }
}

/** One chunker reads one reply. */
export class SentenceChunker {
  #maxLength;
  /** The words of the sentence so far. The last one can still grow. */
  #words = [];
  /** Their length with one space between two words. */
  #length = 0;
  /** The white space after the last word: "none", "space" or "line". */
  #gap = "none";
  /** How many words are a sentence if a capital letter comes next. */
  #possible = 0;
  #ended = false;

  /**
   * @param {object} options
   * @param {number} options.maxLength What the `length` of a sentence never
   *   exceeds. A longer sentence comes in parts, each cut after a clause if it
   *   has one. At least 2, because some characters are that long.
   */
  constructor({ maxLength } = {}) {
    if (!Number.isSafeInteger(maxLength) || maxLength < 2) {
      throw new ChunkerError(
        "invalid-input",
        "maxLength must be a whole number of at least 2.",
      );
    }
    this.#maxLength = maxLength;
  }

  /**
   * Takes the next piece of the reply. It can be empty and can end anywhere,
   * even inside a character: the sentences do not depend on it.
   *
   * @param {string} text
   * @returns {string[]} The sentences that are finished now, in order.
   */
  push(text) {
    this.#checkOpen();
    if (typeof text !== "string") {
      throw new ChunkerError("invalid-input", "The text must be a string.");
    }
    const sentences = [];
    for (let index = 0; index < text.length; index += 1) {
      const unit = text[index];
      const count = WHITE_SPACE.test(unit)
        ? this.#readSpace(unit)
        : this.#readWord(unit);
      if (count > 0) sentences.push(this.#take(count));
    }
    return sentences;
  }

  /**
   * The reply is complete or was cut off: no more text comes.
   *
   * @returns {string[]} The rest, finished or not. Empty when nothing is left.
   */
  end() {
    this.#checkOpen();
    this.#ended = true;
    const count = this.#words.length;
    return count > 0 ? [this.#take(count)] : [];
  }

  #checkOpen() {
    if (this.#ended) {
      throw new ChunkerError("ended", "The reply has already ended.");
    }
  }

  /** Reads one unit of white space. Returns how many words to release. */
  #readSpace(unit) {
    const count = this.#words.length;
    if (count === 0) return 0;
    if (this.#gap === "line" && unit === "\n") return count;
    if (this.#gap === "none") {
      const ends = endsAfter(this.#words);
      if (ends === "yes") return count;
      if (ends === "maybe") this.#possible = count;
      this.#gap = "space";
    }
    if (unit === "\n") this.#gap = "line";
    return 0;
  }

  /** Reads one unit of a word. Returns how many words to release. */
  #readWord(unit) {
    let count = 0;
    if (this.#gap === "line" && !SMALL.test(unit)) count = this.#words.length;
    else if (CAPITAL.test(unit)) count = this.#possible;
    if (!LEADING_MARK.test(unit)) this.#possible = 0;

    if (this.#gap !== "none" || this.#words.length === 0) {
      if (this.#words.length > 0) this.#length += 1;
      this.#words.push("");
      this.#gap = "none";
    }
    this.#words[this.#words.length - 1] += unit;
    this.#length += 1;
    return count === 0 && this.#length > this.#maxLength ? this.#cut() : count;
  }

  /** The last unit is one too many. Returns how many words to release. */
  #cut() {
    if (this.#possible > 0) return this.#possible;
    if (this.#words.length > 1) return wordsBeforeCut(this.#words);
    const [word] = this.#words;
    const at = splitPoint(word, this.#maxLength);
    this.#words = [word.slice(0, at), word.slice(at)];
    return 1;
  }

  #take(count) {
    const sentence = this.#words.splice(0, count).join(" ");
    this.#length = this.#words.join(" ").length;
    this.#possible = 0;
    return sentence;
  }
}
