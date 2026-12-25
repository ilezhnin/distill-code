// Invented councils for the tests in src/council. It is no part of the package.

import {
  dropTurn,
  holdAnswer,
  publishTurn,
  requestTurn,
} from "../src/council/room.mjs";
import { createCouncil } from "../src/council/room.mjs";
import { shareMemory } from "../src/council/sharing.mjs";

export const NOW = 1_766_577_600_000;
export const at = (minutes) => NOW + minutes * 60_000;

export const member = (companion, account = "account-1") => ({
  companion,
  provider: `provider-${companion}`,
  account,
});
export const MIRA = member("mira");
export const OTTO = member("otto");
export const VERA = member("vera");

export const start = (fields = {}) =>
  createCouncil({
    id: "council-1",
    topicId: "topic-1",
    topic: "Where do we plant the apple tree?",
    members: [MIRA, OTTO, VERA],
    now: NOW,
    ...fields,
  });

/** Shares what the owner remembers. */
export const share = (council, id, owner, text, fields = {}) =>
  shareMemory(council, {
    id,
    owner,
    memory: `m-${id}`,
    text,
    now: NOW,
    ...fields,
  });

export const ask = (council, id, fields = {}) =>
  requestTurn(council, { id, now: NOW, ...fields });

export const hold = (council, turn, text, fields = {}) =>
  holdAnswer(council, { turn, answer: { text, ...fields }, now: NOW });

export const publish = (council, turn, fields = {}) =>
  publishTurn(council, { turn, own: [], now: NOW, ...fields });

export const drop = (council, turn) => dropTurn(council, { turn, now: NOW });

/** Asks, answers and publishes. The request is thrown away. */
export function speak(council, id, companion, text = `${id} speaks`, fields) {
  const asked = ask(council, id, { companion });
  return publish(hold(asked.council, id, text, fields), id);
}

/** One whole round of everybody, with ids such as "r1-mira". */
export const round = (council, name) =>
  ["mira", "otto", "vera"].reduce(
    (next, one) => speak(next, `${name}-${one}`, one),
    council,
  );

/** The records of a request, one for each line. */
export const linesOf = ({ request }) =>
  request.text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

export const entriesIn = (asked) =>
  linesOf(asked).flatMap(({ entry }) => (entry ? [entry] : []));

export const turnOf = (council, id) =>
  council.turns.find((turn) => turn.id === id);

export const entryOf = (council, id) =>
  council.entries.find((entry) => entry.id === id);
