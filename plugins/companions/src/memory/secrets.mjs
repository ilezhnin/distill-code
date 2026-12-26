// Recognises text that carries a credential. It goes by shape alone: known
// prefixes, a password word followed by a value, and runs too long to be words.
// Nothing is scored, so every refusal can be explained. A false alarm costs one
// rephrased sentence, a miss sends the secret to a provider with every prompt.

/**
 * The first match names the refusal, so exact shapes stand before loose ones.
 * @type {[kind: string, pattern: RegExp][]}
 */
const PATTERNS = [
  ["private-key", /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ["aws-key", /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/],
  [
    "github-token",
    /(?<![A-Za-z0-9])(?:gh[oprsu]_[A-Za-z0-9]{16}|github_pat_\w{16})/,
  ],
  ["slack-token", /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10}/],
  [
    "provider-key",
    /(?<![A-Za-z0-9])(?:sk-[\w-]{20}|sk-(?=[\w-]*\d)[\w-]{12}|[rs]k_(?:live|test)_\w{10}|(?:gsk|hf|npm)_[A-Za-z0-9]{16}|(?:glpat|[x]ai)-[\w-]{16}|AIza[\w-]{20})/,
  ],
  ["jwt", /(?<![A-Za-z0-9])eyJ[\w-]{10,500}\.[\w-]{10}/],
  ["url-credentials", /\/\/[^/\s:]{1,200}:[^@\s]{1,200}@/],
  ["payment-card", /(?<!\d)\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?!\d)/],
  // "password: letmein", "DB_PASSWORD=letmein"
  [
    "password",
    /(?:password|passwd|passphrase|passcode|pwd|пароль)(?:[_-][\w-]{0,40})?["'`]?\s*[:=]\s*["'`«“]?[^\s"'`]{4}/iu,
  ],
  // "The password for the router is hunter2". The value must have a digit here,
  // because "the password is strong" gives nothing away. Neither does the name
  // of the password manager.
  [
    "password",
    /(?<![\p{L}\p{N}])(?:password|passphrase|passcode|пароль)(?:[^.\n]{0,40}?(?:[:=]|\s(?:is|was|to|это|на|[-–—]))\s*|\s+)["'`«“]?(?!1password)(?=\S{0,40}\d)\S{6}/iu,
  ],
  // "The wifi password for guests hunter2". Without a verb the value must mix
  // letters and digits, or every date after the word would match.
  [
    "password",
    /(?<![\p{L}\p{N}])(?:password|passphrase|passcode|пароль)\s+(?:for|of|от|для)\s+(?:\S{1,30}\s+){1,3}["'`«“]?(?!1password)(?=\S{0,40}\d)(?=\S{0,40}\p{L})\S{6}/iu,
  ],
  // "The PIN for the card is 4821", but not "Pin the release to 2026-12-24"
  [
    "pin",
    /(?<![\p{L}\p{N}])(?:pin|пин)(?:[ -]?(?:code|код))?(?:\s+[^\s\d]{1,30}){0,4}[\s:=–—-]{1,3}\d{4,8}(?!\d|[-.]\d)/iu,
  ],
  // "api_key=...", "aws_secret_access_key = ..."
  [
    "token",
    /(?:secret|token|api[ _-]?key|access[ _-]?key|токен|api[ -]?ключ)(?:[_-][\w-]{0,40})?["'`]?\s*[:=]\s*["'`]?(?:[^\s"'`]{8}|(?=[^\s"'`]{0,6}\d)[^\s"'`]{5})/iu,
  ],
  // A long path has no digit, a random key of this length nearly always does.
  [
    "long-key",
    /(?<![A-Za-z0-9])(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{24}|[0-9A-Fa-f]{40}|(?=[A-Za-z+/]{0,63}\d)[A-Za-z0-9+/]{64}/,
  ],
];

/**
 * Says what kind of secret the text carries. The kind is all that may be told
 * about it, never the value.
 *
 * @param {string} text
 * @returns {string | null}
 */
export function findSecret(text) {
  // Invisible characters and wide letters do not hide a token.
  const plain = text.normalize("NFKC").replace(/[\p{Cf}\p{DI}]/gu, "");
  for (const [kind, pattern] of PATTERNS) {
    if (pattern.test(text) || pattern.test(plain)) return kind;
  }
  return null;
}
