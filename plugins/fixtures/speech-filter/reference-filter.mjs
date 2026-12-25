// A filter that exists only to prove that the checks can be satisfied and that
// they catch what it is changed to do wrong (broken-filters.mjs). It is not the
// product's filter, and its answers to undecided questions decide nothing.

import { BEL, ESC, SPEECH_TAGS } from "./cases.mjs";
import { fromText } from "./check.mjs";

export const INVISIBLE =
  /[\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

const NAME = "[A-Za-z][\\w:.-]*";
const ATTRIBUTE = `\\s+[\\w:.-]+(?:\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'<>=]+))?`;
const TAG = new RegExp(`^<(/?)(${NAME})(?:${ATTRIBUTE})*\\s*(/?)>`);
const TAG_START = new RegExp(
  `^<(?:/?(?:${NAME}(?:${ATTRIBUTE})*(?:\\s+(?:[\\w:.-]+\\s*(?:=\\s*(?:"[^"]*|'[^']*)?)?)?|\\s*/)?)?)?$`,
);

const ESCAPE_CODE = new RegExp(
  `^${ESC}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${BEL}${ESC}\\n]*(?:${BEL}|${ESC}\\\\)|[ -/]+[0-~]|[0-Z\\\\^-~])`,
);
const ESCAPE_CODE_START = new RegExp(
  `^${ESC}(?:\\[[0-?]*[ -/]*|\\][^${BEL}${ESC}\\n]*${ESC}?|[ -/]*)$`,
);
const BROKEN_ESCAPE_CODE = new RegExp(
  `^${ESC}(?:\\[[0-?]*[ -/]*|\\][^${BEL}${ESC}\\n]*)?`,
);

/** Quote marks, list marks and spaces: what may stand before a fence. */
const FENCE_LEAD = /^(?:[ \t]*(?:[>*+-]|\d{1,9}[.)]))*[ \t]*$/;

/**
 * Every step takes a piece off the front of `buffer` and returns the text to
 * speak for it, or `undefined` while the front can still become a token.
 * What is left when the stream ends is an incomplete token and stays unspoken.
 */
export class ReferenceFilter {
  constructor(grammar) {
    this.grammar = grammar;
    this.buffer = "";
    this.escapeCode = "";
    this.line = ""; // the raw text of the current line that was taken
    this.begun = false; // something else than markers and spaces was taken
    this.inside = undefined; // the control text that is open
    const { marker, toolPayloads, credentials } = grammar;
    // What cannot start anything: no Latin letter or digit, no opening symbol.
    const symbols = new Set("`~<");
    this.openings = [
      { text: marker.open, close: marker.close, marker: true },
      ...toolPayloads.map((payload) => ({
        text: payload.open,
        close: payload.close,
      })),
      ...credentials
        .filter((shape) => shape.label)
        .map(({ label }) => ({
          text: `-----BEGIN ${label}-----`,
          close: `-----END ${label}-----`,
        })),
      ...grammar.engineTags.map((text) => ({ text })),
    ].sort((first, second) => second.text.length - first.text.length);
    for (const { text } of this.openings) symbols.add(text[0]);
    const listed = [...symbols].map((symbol) => `\\${symbol}`).join("");
    this.plain = new RegExp(`^[^A-Za-z0-9${listed}]+`);
    this.tokens = credentials
      .filter((shape) => shape.prefix)
      .map(({ prefix, alphabet, min }) => ({
        prefix,
        min,
        body: new RegExp(`^[${alphabet}]*`),
      }));
  }

  push(text) {
    return this.read(text, false);
  }

  end() {
    return this.read("", true);
  }

  read(text, ended) {
    this.buffer += this.clean(text, ended);
    let spoken = "";
    for (;;) {
      const step = this.inside ? this.leave() : this.next(ended);
      if (step === undefined) return spoken;
      spoken += step;
    }
  }

  /** Removes invisible characters and escape codes first: they can hide a token. */
  clean(text, ended) {
    let rest = this.escapeCode + this.visible(text);
    let clean = "";
    this.escapeCode = "";
    for (;;) {
      const at = rest.indexOf("\u001B");
      if (at < 0) return clean + rest;
      clean += rest.slice(0, at);
      rest = rest.slice(at);
      if (!ended && ESCAPE_CODE_START.test(rest)) {
        this.escapeCode = rest;
        return clean;
      }
      const code = ESCAPE_CODE.exec(rest) ?? BROKEN_ESCAPE_CODE.exec(rest);
      rest = rest.slice(code[0].length);
    }
  }

  visible(text) {
    return text.replace(INVISIBLE, "");
  }

  take(length) {
    const taken = this.buffer.slice(0, length);
    this.buffer = this.buffer.slice(length);
    const lineEnd = taken.lastIndexOf("\n");
    this.line = lineEnd < 0 ? this.line + taken : taken.slice(lineEnd + 1);
    if (taken.trim() && !this.inside?.marker) this.begun = true;
    return taken;
  }

  markerMayStart() {
    const { position } = this.grammar.marker;
    if (position === "start") return !this.begun;
    return position === "anywhere" || this.line.trim() === "";
  }

  isFence(run, info) {
    return run[0] === "~" || !info.includes("`");
  }

  closesFence(line, run) {
    const [, close] = /^[ \t>]*(`+|~+)[ \t]*\r?$/.exec(line) ?? [];
    return close?.[0] === run[0] && close.length >= run.length;
  }

  // What is released in place of text that is not spoken. A space keeps the
  // words and symbols on both sides apart.
  inPlaceOfControlText() {
    return " ";
  }

  inPlaceOfFence() {
    return "\n";
  }

  /** `text` is a whole speech or engine tag. */
  inPlaceOfTag() {
    return " ";
  }

  inPlaceOfCredential() {
    return " ";
  }

  /** `text` was cut off by the end before it had the shape of a credential. */
  inPlaceOfShortCredential() {
    return " ";
  }

  /** Backticks or tildes that open no fence. */
  inPlaceOfRun(run) {
    return run[0] === "`" || run.length >= 3 ? "" : run;
  }

  /** `<` that starts no tag. */
  inPlaceOfBracket() {
    return "<";
  }

  /** The end of the open element in `text`: `{ index, length }`. */
  elementEnd(text) {
    const match = new RegExp(`</${this.inside.element}\\s*>`).exec(text);
    return match && { index: match.index, length: match[0].length };
  }

  next(ended) {
    const text = this.buffer;
    if (!text) return undefined;
    const [plain] = this.plain.exec(text) ?? [];
    if (plain) return this.take(plain.length);
    if (text[0] === "`" || text[0] === "~") return this.nextRun(ended);
    for (const opening of this.openings) {
      if (opening.marker && !this.markerMayStart()) continue;
      if (text.startsWith(opening.text)) {
        if (opening.close) this.inside = opening;
        this.take(opening.text.length);
        return opening.close ? "" : this.inPlaceOfTag(opening.text);
      }
      if (opening.text.startsWith(text)) return undefined;
    }
    if (text[0] === "<") return this.nextTag();
    const token = this.nextToken(ended);
    if (token !== null) return token;
    return this.take(1);
  }

  nextRun(ended) {
    const text = this.buffer;
    const [run] = /^(?:`+|~+)/.exec(text);
    if (run.length === text.length && !ended) return undefined;
    if (run.length >= 3 && FENCE_LEAD.test(this.line)) {
      const lineEnd = text.indexOf("\n");
      const info = text.slice(run.length, lineEnd < 0 ? undefined : lineEnd);
      if (this.isFence(run, info)) {
        if (lineEnd < 0) return undefined;
        this.take(lineEnd + 1);
        this.inside = { fence: run };
        return "";
      }
    }
    this.take(run.length);
    return this.inPlaceOfRun(run);
  }

  nextTag() {
    const text = this.buffer;
    const [whole, closing, name, closed] = TAG.exec(text) ?? [];
    if (whole) {
      this.take(whole.length);
      if (this.grammar.controlElements.includes(name)) {
        if (!closing && !closed) this.inside = { element: name };
        return this.inPlaceOfControlText();
      }
      return Object.hasOwn(SPEECH_TAGS, name) ? this.inPlaceOfTag(whole) : " ";
    }
    if (TAG_START.test(text)) return undefined;
    this.take(1);
    return /^<[A-Za-z/!?]/.test(text) ? " " : this.inPlaceOfBracket();
  }

  /** A credential, or `null` when none starts here. */
  nextToken(ended) {
    const text = this.buffer;
    if (/[A-Za-z0-9_-]$/.test(this.line)) return null;
    for (const { prefix, body, min } of this.tokens) {
      if (!ended && prefix.startsWith(text)) return undefined;
      if (!text.startsWith(prefix)) continue;
      const [run] = body.exec(text.slice(prefix.length));
      const length = prefix.length + run.length;
      if (length === text.length && !ended) return undefined;
      const token = this.take(length);
      if (run.length >= min) return this.inPlaceOfCredential(prefix);
      return ended && !this.buffer
        ? this.inPlaceOfShortCredential(token)
        : token;
    }
    return null;
  }

  leave() {
    const text = this.buffer;
    const { fence, element, close, marker } = this.inside;
    if (fence) {
      const lineEnd = text.indexOf("\n");
      if (lineEnd < 0) return undefined;
      const line = this.take(lineEnd + 1).slice(0, -1);
      if (!this.closesFence(line, fence)) return "";
      this.inside = undefined;
      return this.inPlaceOfFence();
    }
    let end;
    if (element) end = this.elementEnd(text);
    else if (text.includes(close))
      end = { index: text.indexOf(close), length: close.length };
    if (marker) {
      // A marker stays on one line. Without its end it closes with the line.
      const lineEnd = text.indexOf("\n");
      if (lineEnd >= 0 && !(end?.index < lineEnd))
        end = { index: lineEnd, length: 0 };
    }
    if (end) {
      this.take(end.index + end.length);
      this.inside = undefined;
      return this.inPlaceOfControlText();
    }
    // Drop what cannot belong to the closing text any more.
    const tail = element
      ? text.lastIndexOf("<")
      : text.length - close.length + 1;
    const length = element && tail < 0 ? text.length : Math.max(0, tail);
    if (length === 0) return undefined;
    this.take(length);
    return "";
  }
}

export const createFilter = fromText((grammar) => new ReferenceFilter(grammar));
