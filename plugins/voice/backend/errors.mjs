/**
 * Something the operator or the host has to be told. `code` is for programs.
 * The message never holds the text of a reply, so it may be shown and logged.
 */
export class VoiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "VoiceError";
    this.code = code;
  }
}
