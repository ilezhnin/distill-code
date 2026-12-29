// Run: node --test identity.test.mjs
//
// Every companion, persona, provider and account here is invented.

import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect, isDeepStrictEqual } from "node:util";
import {
  addCompanion,
  allowDisclosure,
  findCompanion,
  IdentityError,
  linkPersona,
  personaFingerprint,
  readCompanions,
  requireDisclosure,
  requirePersona,
  unlinkPersona,
  withdrawDisclosure,
} from "./identity.mjs";

const ASTER = "a57e0000-0000-4000-8000-000000000001";
const BIRCH = "b14c0000-0000-4000-9000-000000000002";

const persona = (locator, name, instructions) => ({
  locator,
  fingerprint: personaFingerprint({ name, instructions }),
});
const LARK = persona("C:\\invented\\agents\\lark.md", "Lark", "You sing.");
const WREN = persona("C:\\invented\\agents\\wren.md", "Wren", "You build.");
const PERSONAS = [LARK, WREN];
// What can happen to Lark: another file, another name, other instructions.
const MOVED = { ...LARK, locator: "C:\\invented\\agents\\skylark.md" };
const RENAMED = persona(LARK.locator, "Skylark", "You sing.");
const EDITED = persona(LARK.locator, "Lark", "You sing at dawn.");

/** Aster is linked to Lark, Birch to Wren. Nobody has a permission. */
const PAIR = [
  { id: ASTER, persona: LARK },
  { id: BIRCH, persona: WREN },
].reduce(
  (list, link) =>
    linkPersona(addCompanion(list, link), { ...link, personas: PERSONAS }),
  [],
);

const ONE = { id: ASTER, provider: "provider-a", account: "one" };
const TWO = { ...ONE, account: "two" };

function refuses(code, action, companionId) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof IdentityError, inspect(error));
    assert.equal(error.code, code);
    assert.equal(error.companionId, companionId);
    return true;
  });
}

// Identity

test("a new companion keeps the given id and starts with nothing", () => {
  const list = addCompanion([], { id: ASTER });
  assert.deepEqual(list, [{ id: ASTER, persona: null, disclosures: [] }]);
  refuses(
    "persona-unlinked",
    () => requirePersona(list, { id: ASTER, personas: PERSONAS }),
    ASTER,
  );
  refuses("disclosure-not-allowed", () => requireDisclosure(list, ONE));
});

test("an id is a UUID in its one canonical spelling", () => {
  const versionSeven = "0193f5a0-0000-7000-bfff-000000000003";
  assert.equal(addCompanion([], { id: versionSeven })[0].id, versionSeven);
  for (const id of [
    undefined,
    null,
    1,
    "",
    [ASTER],
    new String(ASTER),
    { toString: () => ASTER },
    ASTER.toUpperCase(),
    `{${ASTER}}`,
    `urn:uuid:${ASTER}`,
    ` ${ASTER}`,
    `${ASTER}\n`,
    `${ASTER}\0`,
    `${ASTER}0`,
    ASTER.slice(0, -1),
    ASTER.replaceAll("-", ""),
    ASTER.replace("a", "\u0430"), // Cyrillic letter that looks the same
    ASTER.replace("-4000-", "-0000-"), // no version
    ASTER.replace("-8000-", "-7000-"), // not the RFC variant
    ASTER.replace("-8000-", "-c000-"),
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
  ]) {
    refuses("invalid-input", () => addCompanion([], { id }));
  }
});

test("an id is used once and an unknown one is refused", () => {
  refuses("duplicate-id", () => addCompanion(PAIR, { id: ASTER }));
  refuses("duplicate-id", () => readCompanions([PAIR[0], PAIR[0]]));
  const [aster] = PAIR;
  for (const id of [BIRCH, ASTER.toUpperCase(), undefined, null]) {
    for (const action of [
      () => linkPersona([aster], { id, persona: WREN, personas: PERSONAS }),
      () => unlinkPersona([aster], { id }),
      () => requirePersona([aster], { id, personas: PERSONAS }),
      () => allowDisclosure([aster], { ...ONE, id }),
      () => withdrawDisclosure([aster], { ...ONE, id }),
      () => requireDisclosure([aster], { ...ONE, id }),
    ]) {
      refuses("unknown-companion", action);
    }
  }
});

test("two companions keep their own persona, provider and account", () => {
  const other = { id: BIRCH, provider: "provider-b", account: "two" };
  const list = allowDisclosure(allowDisclosure(PAIR, ONE), other);
  const aster = findCompanion(list, {
    locator: LARK.locator,
    personas: PERSONAS,
  });
  const birch = findCompanion(list, {
    locator: WREN.locator,
    personas: PERSONAS,
  });
  assert.equal(aster.id, ASTER);
  assert.equal(birch.id, BIRCH);
  assert.equal(requireDisclosure(list, ONE).id, ASTER);
  assert.equal(requireDisclosure(list, other).id, BIRCH);
  refuses("disclosure-not-allowed", () =>
    requireDisclosure(list, { ...other, id: ASTER }),
  );
  refuses("disclosure-not-allowed", () =>
    requireDisclosure(list, { ...ONE, id: BIRCH }),
  );
});

test("no step changes an id, the other companion or an unrelated fact", () => {
  const steps = [
    (list) => allowDisclosure(list, ONE),
    (list) => unlinkPersona(list, { id: ASTER }),
    (list) =>
      linkPersona(list, {
        id: ASTER,
        persona: MOVED,
        personas: [MOVED, WREN],
      }),
    (list) => allowDisclosure(list, TWO),
    (list) => withdrawDisclosure(list, ONE),
  ];
  let list = PAIR;
  for (const step of steps) {
    list = step(list);
    assert.equal(list.length, 2);
    assert.equal(list[0].id, ASTER);
    assert.deepEqual(list[1], PAIR[1]);
  }
  assert.deepEqual(list[0], {
    id: ASTER,
    persona: MOVED,
    disclosures: [{ provider: "provider-a", account: "two" }],
  });
});

// Persona link

test("a persona without a companion is unbound", () => {
  const free = persona("C:\\invented\\agents\\free.md", "Free", "You roam.");
  const personas = [...PERSONAS, free];
  const unlinked = addCompanion([], { id: ASTER });
  for (const list of [PAIR, unlinked, []]) {
    assert.equal(
      findCompanion(list, { locator: free.locator, personas }),
      null,
    );
  }
});

test("a renamed or edited persona is refused until the operator links it again", () => {
  for (const changed of [RENAMED, EDITED]) {
    const personas = [changed, WREN];
    const ask = { locator: LARK.locator, personas };
    refuses("persona-changed", () => findCompanion(PAIR, ask), ASTER);
    refuses(
      "persona-changed",
      () => requirePersona(PAIR, { id: ASTER, personas }),
      ASTER,
    );
    assert.equal(requirePersona(PAIR, { id: BIRCH, personas }).id, BIRCH);

    const link = { id: ASTER, persona: changed, personas };
    refuses("already-linked", () => linkPersona(PAIR, link), ASTER);
    const again = linkPersona(unlinkPersona(PAIR, { id: ASTER }), link);
    assert.equal(findCompanion(again, ask).id, ASTER);
    assert.equal(requirePersona(again, { id: ASTER, personas }).id, ASTER);
  }
});

test("a moved persona is refused under its old and its new locator", () => {
  const personas = [MOVED, WREN];
  for (const { locator } of [LARK, MOVED]) {
    refuses(
      "persona-missing",
      () => findCompanion(PAIR, { locator, personas }),
      ASTER,
    );
  }
  refuses(
    "persona-missing",
    () => requirePersona(PAIR, { id: ASTER, personas }),
    ASTER,
  );
});

test("a persona moved and changed at once is unbound, its companion refused", () => {
  const { locator } = MOVED;
  for (const { fingerprint } of [RENAMED, EDITED]) {
    const personas = [{ locator, fingerprint }, WREN];
    assert.equal(findCompanion(PAIR, { locator, personas }), null);
    refuses(
      "persona-missing",
      () => requirePersona(PAIR, { id: ASTER, personas }),
      ASTER,
    );
  }
});

test("two personas that swapped places are both refused", () => {
  const personas = [
    { ...LARK, fingerprint: WREN.fingerprint },
    { ...WREN, fingerprint: LARK.fingerprint },
  ];
  refuses(
    "persona-changed",
    () => findCompanion(PAIR, { locator: LARK.locator, personas }),
    ASTER,
  );
  refuses(
    "persona-changed",
    () => findCompanion(PAIR, { locator: WREN.locator, personas }),
    BIRCH,
  );
});

test("a copy never links, and is refused once the original is in doubt", () => {
  const ask = (lark) => () =>
    findCompanion(PAIR, {
      locator: MOVED.locator,
      personas: [MOVED, WREN, ...lark],
    });
  assert.equal(ask([LARK])(), null);
  assert.equal(ask([LARK, LARK])(), null);
  refuses("persona-missing", ask([]), ASTER);
  refuses("persona-changed", ask([EDITED]), ASTER);
  refuses("persona-ambiguous", ask([LARK, EDITED]), ASTER);
});

test("different personas at one locator are refused, a repeated one is not", () => {
  const { locator } = LARK;
  const unlinked = addCompanion([], { id: ASTER });
  for (const personas of [
    [LARK, WREN, EDITED],
    [EDITED, WREN, LARK],
    [LARK, EDITED, LARK, WREN],
    [LARK, LARK, EDITED, WREN],
  ]) {
    refuses(
      "persona-ambiguous",
      () => findCompanion(PAIR, { locator, personas }),
      ASTER,
    );
    refuses(
      "persona-ambiguous",
      () => requirePersona(PAIR, { id: ASTER, personas }),
      ASTER,
    );
    refuses(
      "persona-ambiguous",
      () => linkPersona(unlinked, { id: ASTER, persona: LARK, personas }),
      ASTER,
    );
    refuses("persona-ambiguous", () =>
      findCompanion(unlinked, { locator, personas }),
    );
    assert.equal(requirePersona(PAIR, { id: BIRCH, personas }).id, BIRCH);
  }

  // The lists of two projects, joined, both name the same global persona.
  const personas = [LARK, WREN, LARK];
  assert.equal(findCompanion(PAIR, { locator, personas }).id, ASTER);
  assert.equal(requirePersona(PAIR, { id: ASTER, personas }).id, ASTER);
  assert.equal(findCompanion(unlinked, { locator, personas }), null);
  assert.deepEqual(
    linkPersona(unlinked, { id: ASTER, persona: LARK, personas })[0].persona,
    LARK,
  );
});

test("another spelling of a locator is another persona", () => {
  const { locator, fingerprint } = LARK;
  for (const spelling of [
    locator.toLowerCase(),
    locator.replaceAll("\\", "/"),
    locator.replace("agents", "agents\\."),
    `${locator}.`,
    locator.slice(0, -1),
    "lark.md",
    "__proto__",
  ]) {
    const personas = [{ locator: spelling, fingerprint }, WREN];
    refuses(
      "persona-missing",
      () => findCompanion(PAIR, { locator, personas }),
      ASTER,
    );
    refuses("persona-missing", () =>
      findCompanion(PAIR, { locator: spelling, personas: PERSONAS }),
    );
  }
});

test("a locator has to be named", () => {
  // An unlinked companion has no locator either: the two must not match.
  const list = addCompanion(PAIR, {
    id: "c0a10000-0000-4000-a000-000000000003",
  });
  for (const locator of [undefined, null, "", " ", 0, [LARK.locator]]) {
    refuses("invalid-input", () =>
      findCompanion(list, { locator, personas: PERSONAS }),
    );
  }
});

test("a link takes the persona exactly as the operator confirmed it", () => {
  const list = addCompanion([], { id: ASTER });
  const link = (confirmed, personas) => () =>
    linkPersona(list, { id: ASTER, persona: confirmed, personas });
  assert.deepEqual(link(LARK, PERSONAS)()[0].persona, LARK);
  // It changed or went away between the question and the answer.
  refuses("persona-changed", link(LARK, [EDITED, WREN]), ASTER);
  refuses("persona-missing", link(LARK, [MOVED, WREN]), ASTER);
  refuses("persona-missing", link(LARK, []), ASTER);

  const { locator, fingerprint } = LARK;
  const hex = fingerprint.slice("sha256:".length);
  for (const incomplete of [
    undefined,
    null,
    locator,
    [locator, fingerprint],
    { locator },
    { fingerprint },
    { ...LARK, name: "Lark" },
    { locator, fingerprint: null },
    { locator, fingerprint: [fingerprint] },
    { locator, fingerprint: hex },
    { locator, fingerprint: `sha512:${hex}` },
    { locator, fingerprint: `x${fingerprint}` },
    { locator, fingerprint: fingerprint.toUpperCase() },
    { locator, fingerprint: `${fingerprint}\n` },
    { locator, fingerprint: fingerprint.slice(0, -1) },
    { locator: `${locator}\0`, fingerprint },
    { locator: ` ${locator}`, fingerprint },
    { locator: "\ud800", fingerprint },
  ]) {
    refuses("invalid-input", link(incomplete, PERSONAS));
    refuses("invalid-input", link(LARK, [...PERSONAS, incomplete]));
  }
});

test("a persona belongs to one companion", () => {
  const list = addCompanion([PAIR[0]], { id: BIRCH });
  const link = (from, confirmed, personas) => () =>
    linkPersona(from, { id: BIRCH, persona: confirmed, personas });
  refuses("persona-taken", link(list, LARK, PERSONAS), ASTER);
  // Moved, renamed or edited, it may still be the persona of Aster.
  refuses("persona-missing", link(list, MOVED, [MOVED, WREN]), ASTER);
  refuses("persona-changed", link(list, RENAMED, [RENAMED, WREN]), ASTER);
  refuses("persona-changed", link(list, EDITED, [EDITED, WREN]), ASTER);

  const released = unlinkPersona(list, { id: ASTER });
  const personas = [MOVED, WREN];
  const passed = link(released, MOVED, personas)();
  const { locator } = MOVED;
  assert.equal(findCompanion(passed, { locator, personas }).id, BIRCH);
  refuses(
    "persona-unlinked",
    () => requirePersona(passed, { id: ASTER, personas }),
    ASTER,
  );
});

test("every small world is answered with certainty or refused", () => {
  // The contract, written apart from the module. Two companions with any links,
  // three places, and in each place nothing, one persona or two of them.
  const places = ["p", "q", "r"];
  const [x, y] = [LARK.fingerprint, WREN.fingerprint];
  const states = [[], [x], [y], [x, x], [x, y]];
  const worlds = states.flatMap((p) =>
    states.flatMap((q) => states.map((r) => ({ p, q, r }))),
  );
  const links = [
    null,
    ...places.flatMap((locator) =>
      [x, y].map((fingerprint) => ({ locator, fingerprint })),
    ),
  ];
  const seen = { bound: 0, unbound: 0, refused: 0 };
  for (const aster of links) {
    for (const birch of links) {
      if (aster && aster.locator === birch?.locator) continue;
      const companions = [
        { id: ASTER, persona: aster, disclosures: [] },
        { id: BIRCH, persona: birch, disclosures: [] },
      ];
      for (const world of worlds) {
        const personas = places.flatMap((locator) =>
          world[locator].map((fingerprint) => ({ locator, fingerprint })),
        );
        // A repeated persona is one persona.
        const different = (place) => new Set(world[place]).size;
        const holds = ({ locator, fingerprint }) =>
          different(locator) === 1 && world[locator][0] === fingerprint;
        for (const locator of places) {
          const linked = companions.find(
            (companion) => companion.persona?.locator === locator,
          );
          const doubted = companions.some(
            (companion) =>
              companion.persona &&
              !holds(companion.persona) &&
              world[locator].includes(companion.persona.fingerprint),
          );
          let expected = "refused";
          if (linked && holds(linked.persona)) expected = linked.id;
          if (!linked && different(locator) === 1 && !doubted) expected = null;

          let answer;
          try {
            const found = findCompanion(companions, { locator, personas });
            answer = found?.id ?? null;
          } catch (error) {
            assert.ok(error instanceof IdentityError, inspect(error));
            answer = "refused";
          }
          assert.equal(answer, expected, inspect({ aster, birch, world }));
          if (answer === "refused") seen.refused += 1;
          else seen[answer ? "bound" : "unbound"] += 1;
        }
      }
    }
  }
  assert.equal(seen.bound + seen.unbound + seen.refused, 37 * 125 * 3);
  assert.ok(Math.min(seen.bound, seen.unbound, seen.refused) > 500);
});

// Disclosure

test("a permission covers one companion, one provider and one account", () => {
  const all = [ASTER, BIRCH].flatMap((id) =>
    ["provider-a", "provider-b"].flatMap((provider) =>
      ["one", "two"].map((account) => ({ id, provider, account })),
    ),
  );
  for (const allowed of all) {
    const list = allowDisclosure(PAIR, allowed);
    for (const asked of all) {
      if (isDeepStrictEqual(asked, allowed)) {
        assert.equal(requireDisclosure(list, asked).id, allowed.id);
      } else {
        refuses("disclosure-not-allowed", () => requireDisclosure(list, asked));
      }
    }
  }
});

test("a permission is no wildcard, prefix, other spelling or joined name", () => {
  for (const [allowed, asked] of [
    ["*|*", "provider-a|one"],
    ["provider-a|*", "provider-a|one"],
    ["provider-a|on", "provider-a|one"],
    ["provider-a|one", "provider-a|one-more"],
    ["provider-a|ONE", "provider-a|one"],
    ["one|provider-a", "provider-a|one"],
    ["ab|c", "a|bc"],
    ["a:b|c", "a|b:c"],
    ["a/b|c", "a|b/c"],
    ["__proto__|constructor", "provider-a|one"],
    ["provider-a|one", "__proto__|constructor"],
  ].map((pair) => pair.map((text) => text.split("|")))) {
    const [given, wanted] = [allowed, asked].map(([provider, account]) => ({
      id: ASTER,
      provider,
      account,
    }));
    if (given.provider.includes(":")) {
      assert.throws(() => allowDisclosure(PAIR, given), { code: "invalid-input" });
      continue;
    }
    const list = allowDisclosure(PAIR, given);
    assert.equal(requireDisclosure(list, given).id, ASTER);
    refuses("disclosure-not-allowed", () => requireDisclosure(list, wanted));
  }
});

test("a missing provider or account never stands for any", () => {
  const list = allowDisclosure(PAIR, ONE);
  for (const value of [
    undefined,
    null,
    "",
    " ",
    0,
    true,
    ["one"],
    { toString: () => "one" },
    " one",
    "one\n",
    "one\0",
    "\ud800",
  ]) {
    for (const asked of [
      { ...ONE, account: value },
      { ...ONE, provider: value },
    ]) {
      for (const action of [
        allowDisclosure,
        requireDisclosure,
        withdrawDisclosure,
      ]) {
        refuses("invalid-input", () => action(list, asked));
      }
    }
  }
});

test("a withdrawn permission is gone and a wrong withdrawal is refused", () => {
  const both = allowDisclosure(allowDisclosure(PAIR, ONE), TWO);
  assert.deepEqual(allowDisclosure(both, ONE), both);
  const left = withdrawDisclosure(both, ONE);
  refuses("disclosure-not-allowed", () => requireDisclosure(left, ONE));
  assert.equal(requireDisclosure(left, TWO).id, ASTER);

  refuses("disclosure-not-allowed", () => withdrawDisclosure(left, ONE));
  refuses("disclosure-not-allowed", () =>
    withdrawDisclosure(both, { ...ONE, id: BIRCH }),
  );
  refuses("disclosure-not-allowed", () =>
    withdrawDisclosure(both, { ...ONE, provider: "Provider-a" }),
  );

  // A stored duplicate must not outlive the withdrawal.
  const [aster] = both;
  const doubled = [
    { ...aster, disclosures: [...aster.disclosures, ...aster.disclosures] },
  ];
  refuses("disclosure-not-allowed", () =>
    requireDisclosure(withdrawDisclosure(doubled, ONE), ONE),
  );
});

// Stored data

test("stored companions survive JSON in one fixed form", () => {
  const list = allowDisclosure(PAIR, ONE);
  const text = JSON.stringify(list);
  assert.deepEqual(readCompanions(JSON.parse(text)), list);
  const shuffled = list.map(({ id, persona: link, disclosures }) => ({
    disclosures: disclosures.map(({ provider, account }) => ({
      account,
      provider,
    })),
    persona: { fingerprint: link.fingerprint, locator: link.locator },
    id,
  }));
  assert.equal(JSON.stringify(readCompanions(shuffled)), text);
  assert.deepEqual(readCompanions([]), []);
});

test("damaged or newer stored data is refused by every function", () => {
  const good = { id: ASTER, persona: LARK, disclosures: [] };
  const allowed = { provider: "provider-a", account: "one" };
  const damaged = [
    undefined,
    null,
    {},
    "[]",
    new Set(),
    { length: 0 },
    [undefined],
    [null],
    [[]],
    [ASTER],
    new Array(1),
    [{}],
    [{ id: ASTER }],
    [{ ...good, id: undefined }],
    [{ ...good, persona: undefined }],
    [{ ...good, persona: false }],
    [{ ...good, persona: {} }],
    [{ ...good, persona: LARK.locator }],
    [{ ...good, persona: { ...LARK, linkedAt: 1 } }],
    [{ ...good, disclosures: undefined }],
    [{ ...good, disclosures: null }],
    [{ ...good, disclosures: allowed }],
    [{ ...good, disclosures: [null] }],
    [{ ...good, disclosures: new Array(1) }],
    [{ ...good, disclosures: [{ provider: "provider-a" }] }],
    [{ ...good, disclosures: [{ ...allowed, account: null }] }],
    // Fields of a later version that would limit what is allowed.
    [{ ...good, disclosures: [{ ...allowed, expiresAt: "2026-12-24" }] }],
    [{ ...good, suspended: true }],
    [JSON.parse(`{"__proto__":{},"id":"${ASTER}","persona":null}`)],
    // Fields that are inherited are not stored.
    [Object.create(good)],
    [Object.assign(Object.create(good), { id: ASTER, persona: LARK, more: 1 })],
  ];
  for (const stored of damaged) {
    for (const action of [
      () => readCompanions(stored),
      () => addCompanion(stored, { id: BIRCH }),
      () => linkPersona(stored, { ...good, personas: PERSONAS }),
      () => unlinkPersona(stored, good),
      () => requirePersona(stored, { id: ASTER, personas: PERSONAS }),
      () =>
        findCompanion(stored, { locator: LARK.locator, personas: PERSONAS }),
      () => allowDisclosure(stored, ONE),
      () => withdrawDisclosure(stored, ONE),
      () => requireDisclosure(stored, ONE),
    ]) {
      refuses("invalid-input", action);
    }
  }
  refuses(
    "persona-taken",
    () => readCompanions([good, { ...good, id: BIRCH }]),
    BIRCH,
  );
  for (const personas of [undefined, null, {}, [null], new Array(1), [good]]) {
    refuses("invalid-input", () =>
      findCompanion(PAIR, { locator: LARK.locator, personas }),
    );
    refuses("invalid-input", () =>
      requirePersona(PAIR, { id: ASTER, personas }),
    );
  }
});

test("what was checked is what is used", () => {
  // Each field answers correctly once and with something else afterwards.
  const shifty = (fields) =>
    Object.defineProperties(
      {},
      Object.fromEntries(
        Object.entries(fields).map(([key, value]) => {
          let reads = 0;
          const get = () => (reads++ === 0 ? value : "provider-b");
          return [key, { enumerable: true, get }];
        }),
      ),
    );
  const [aster] = allowDisclosure(PAIR, ONE);
  const list = readCompanions([
    shifty({
      id: aster.id,
      persona: shifty(aster.persona),
      disclosures: aster.disclosures.map(shifty),
    }),
  ]);
  assert.deepEqual(list, [aster]);
});

test("inputs are left alone and results are frozen", () => {
  const frozen = (value) =>
    value === null ||
    typeof value !== "object" ||
    (Object.isFrozen(value) && Object.values(value).every(frozen));
  const input = structuredClone(allowDisclosure(PAIR, ONE));
  const before = structuredClone(input);
  const personas = [LARK, WREN, MOVED].map((entry) => ({ ...entry }));
  const unlinked = unlinkPersona(input, { id: ASTER });
  const results = [
    readCompanions(input),
    addCompanion(input, { id: "c0a10000-0000-4000-a000-000000000003" }),
    unlinked,
    linkPersona(unlinked, { id: ASTER, persona: personas[2], personas }),
    requirePersona(input, { id: ASTER, personas }),
    findCompanion(input, { locator: LARK.locator, personas }),
    allowDisclosure(input, ONE),
    allowDisclosure(input, TWO),
    withdrawDisclosure(input, ONE),
    requireDisclosure(input, ONE),
  ];
  assert.deepEqual(input, before);
  const copies = structuredClone(results);
  input[0].disclosures.push({ provider: "provider-b", account: "two" });
  input[0].persona.locator = personas[2].locator = "elsewhere";
  assert.deepEqual(results, copies);
  for (const result of results) assert.ok(frozen(result), inspect(result));
  assert.throws(() => {
    results[0][0].id = BIRCH;
  }, TypeError);
});

// Errors and fingerprints

test("a refusal carries nothing of what the caller passed", () => {
  const canary = "canary-7f3a";
  const secret = persona(`C:\\${canary}\\lark.md`, canary, "You sing.");
  const edited = persona(secret.locator, canary, "You sing at dawn.");
  const personas = [secret];
  const one = { id: ASTER, provider: canary, account: canary };
  const empty = addCompanion(addCompanion([], { id: ASTER }), { id: BIRCH });
  const list = linkPersona(empty, { id: ASTER, persona: secret, personas });
  const ask = { id: ASTER, locator: secret.locator, personas };
  const codes = [
    () => addCompanion(list, { id: ASTER }),
    () => addCompanion(list, { id: canary }),
    () => readCompanions([{ ...list[0], [canary]: canary }]),
    () => readCompanions(canary),
    () => personaFingerprint({ name: canary, instructions: [canary] }),
    () => findCompanion(list, { ...ask, locator: `${canary}\n` }),
    () => findCompanion(list, { ...ask, personas: [{ [canary]: canary }] }),
    () => findCompanion(list, { ...ask, personas: [] }),
    () => findCompanion(list, { ...ask, personas: [edited] }),
    () => findCompanion(list, { ...ask, personas: [secret, edited] }),
    () => requirePersona(list, { ...ask, id: BIRCH }),
    () => requirePersona(list, { ...ask, id: canary }),
    () => linkPersona(list, { ...ask, persona: secret }),
    () => linkPersona(list, { ...ask, id: BIRCH, persona: secret }),
    () => allowDisclosure(list, { ...one, account: ` ${canary}` }),
    () => requireDisclosure(list, one),
  ].map((action) => {
    let error;
    try {
      action();
    } catch (caught) {
      error = caught;
    }
    assert.ok(error instanceof IdentityError, `${action}: ${inspect(error)}`);
    assert.notEqual(error.message, "");
    for (const text of [
      String(error),
      error.stack,
      JSON.stringify(error),
      inspect(error, { showHidden: true, depth: null }),
    ]) {
      assert.ok(!text.includes(canary), text);
      assert.ok(!text.includes(secret.fingerprint), text);
      assert.ok(!text.includes(edited.fingerprint), text);
    }
    return error.code;
  });
  assert.deepEqual([...new Set(codes)].sort(), [
    "already-linked",
    "disclosure-not-allowed",
    "duplicate-id",
    "invalid-input",
    "persona-ambiguous",
    "persona-changed",
    "persona-missing",
    "persona-taken",
    "persona-unlinked",
    "unknown-companion",
  ]);
});

test("a fingerprint stands for the exact name and instructions only", () => {
  const lark = { name: "Lark", instructions: "You are Lark." };
  // printf '%s' '["Lark","You are Lark."]' | sha256sum
  const digest =
    "sha256:5b63e02ad6e6e7c1cc40c8dc1dd7afcc8cc28464191a5e730f6e4fdfb55e5080";
  assert.equal(personaFingerprint(lark), digest);
  // The app can rewrite these by itself. The persona is still the same.
  const rewritten = { ...lark, provider: "provider-b", model: "model-b" };
  assert.equal(personaFingerprint(rewritten), digest);

  const variants = [
    "", // a draft can be empty
    "Zoë",
    "zoë",
    " Zoë",
    "Zoë\n",
    "Zoë\r\n",
    "\uFEFFZoë",
    "Zoe\u0308",
    "Zo\u200Bë",
    "\ud800",
    "\ud801",
    "\ufffd",
    "\\ud800",
  ].flatMap((text) => [
    { name: text, instructions: "x" },
    { name: "x", instructions: text },
  ]);
  variants.push(
    { name: "ab", instructions: "c" },
    { name: "a", instructions: "bc" },
    { name: 'a","b', instructions: "c" },
    { name: "a", instructions: 'b","c' },
  );
  assert.equal(new Set(variants.map(personaFingerprint)).size, variants.length);
});

test("a fingerprint needs a name and instructions", () => {
  for (const value of [undefined, null, 1, ["Lark"], new String("Lark")]) {
    for (const damaged of [
      value,
      { name: value, instructions: "You sing." },
      { name: "Lark", instructions: value },
    ]) {
      refuses("invalid-input", () => personaFingerprint(damaged));
    }
  }
});

test("audit_c24_regression", () => {
  const list = addCompanion([], { id: ASTER });
  assert.throws(() => allowDisclosure(list, { id: ASTER, provider: "a", account: "a".repeat(127) }));
  let many = list;
  for (let i = 0; i < 32; i++)
    many = allowDisclosure(many, { id: ASTER, provider: "a", account: String(i) });
  assert.throws(() => allowDisclosure(many, { id: ASTER, provider: "a", account: "extra" }));
});

test("audit_c24_control", () => {
  const grant = { id: ASTER, provider: "a", account: "a".repeat(126) };
  const list = allowDisclosure(addCompanion([], { id: ASTER }), grant);
  assert.deepEqual(allowDisclosure(list, grant), list);
  assert.equal(requireDisclosure(list, grant).disclosures.length, 1);
});
