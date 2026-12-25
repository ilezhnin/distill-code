import assert from "node:assert/strict";
import { it } from "node:test";

import { findSecret } from "./secrets.mjs";

// Every value here is invented. Tokens are a known prefix and a filler, put
// together at run time, so that no scanner takes this file for a leak.
const filler = (length, character = "A") => character.repeat(length);

const SECRETS = {
  "private-key": [
    `Deploy key: -----BEGIN RSA ${"PRIVATE"} KEY-----`,
    `-----BEGIN PGP ${"PRIVATE"} KEY BLOCK-----`,
  ],
  "aws-key": [`The account key is AKIA${filler(16, "Q")}`],
  "github-token": [
    `ghp_${filler(36)}`,
    `my_ghs_${filler(20)}`,
    `github_pat_${filler(24)}`,
  ],
  "slack-token": [`xoxb-${filler(12)}`],
  "provider-key": [
    `sk-${filler(24)}`,
    `The key is sk-${"1234"}${filler(8)}`,
    `sk_live_${filler(12)}`,
    `hf_${filler(20)}`,
    `AIza${filler(24)}`,
  ],
  jwt: [`eyJ${filler(12)}.${filler(12)}.${filler(8)}`],
  "url-credentials": ["Clone from https://anna:letmein@git.example/repo"],
  "payment-card": [
    `The card is ${"4111 ".repeat(4)}`,
    `The card is ${"4111".repeat(4)}`,
  ],
  password: [
    "password: letmein",
    '{"password": "letmein"}',
    "DB_PASSWORD_TEST=letmein",
    "The wifi password is hunter2",
    "The password for the guest router is hunter2",
    "wifi password hunter2",
    "Changed the password to hunter2",
    "The wifi password for guests hunter2",
    "Пароль: котик",
    "Пароль от вайфая: qwerty123",
    "Пароль от почты — qwerty123",
    "Сменить пароль на qwerty123",
    "Пароль от домашнего роутера qwerty123",
  ],
  pin: [
    "PIN is 4821",
    "The PIN code 4821",
    "The PIN for the card is 4821",
    "Пин-код: 4821",
    "ПИН карты 4821",
  ],
  token: [
    `api_key=${filler(12, "k")}`,
    `aws_secret_access_key = ${filler(12, "k")}`,
    "token: abc12",
    "Токен: abc12",
  ],
  "long-key": ["a1".repeat(12), "a".repeat(40), "Zm9vYmFy".repeat(8)],
};

const HARMLESS = [
  "The cat is called Murka.",
  "The token bucket refills at 200 requests a minute",
  "The token limit is 200000",
  "max_tokens: 200000",
  "The failing commit is deadbee",
  "The ticket is sk-14 in the tracker",
  "Risk-adjusted-return-calculation is their hobby",
  "The password policy changed last quarter",
  "The password is strong",
  "The password was changed on 2026-12-24",
  "Пароль от ноутбука сменили 24.12.2026",
  "Passwords are hashed with argon2id",
  "The password manager is 1Password",
  "Keeps the password for work in 1Password",
  "Забыл пароль от квартиры, где деньги лежат",
  "Секрет: боится высоты",
  "The secret of good tea is patience",
  "Likes the song Pin Me Down",
  "Pin the release to 2026-12-24",
  "Docs live at https://flock.example/docs",
  "The meeting is 2cb19d66-f6bd-421c-8e4d-9c676dea7600",
  "Phone: +1 (555) 010-0199",
  "Works on E:\\Projects\\garden\\src\\features",
  "Works on src/main/java/com/example/garden/module/service/implementation/Handler",
];

for (const [kind, texts] of Object.entries(SECRETS)) {
  it(`names a ${kind}`, () => {
    for (const text of texts) assert.equal(findSecret(text), kind, text);
  });
}

it("leaves ordinary statements alone", () => {
  for (const text of HARMLESS) assert.equal(findSecret(text), null, text);
});

it("sees through invisible characters and wide letters", () => {
  assert.equal(findSecret(`gh\u200Bp_${filler(20)}`), "github-token");
  assert.equal(findSecret(`x\u200Bghp_${filler(20)}`), "github-token");
  assert.equal(findSecret(`ｇｈｐ＿${filler(20)}`), "github-token");
  assert.equal(findSecret("pass\u00ADword: letmein"), "password");
});

it("reads a long hostile text in linear time", () => {
  // Each of these takes a second or more once a part of a pattern has no upper
  // bound. Processor time, so that a busy computer does not fail the test.
  const lengths = {
    token_: 100_000,
    "password-": 100_000,
    "password for ": 100_000,
    "pin a ": 100_000,
    "eyJ-": 100_000,
    'token=a"': 100_000,
    'парольis:"': 20_000,
  };
  for (const [unit, length] of Object.entries(lengths)) {
    const text = unit.repeat(length / unit.length);
    const started = process.cpuUsage();
    findSecret(text);
    const { user, system } = process.cpuUsage(started);
    assert.ok(user + system < 400_000, `${unit}: ${user + system} µs`);
  }
});
