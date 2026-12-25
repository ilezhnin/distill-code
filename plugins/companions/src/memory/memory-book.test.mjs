import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MemoryBook, MemoryError } from "./memory-book.mjs";

// Invented conversations.
const TURNS = {
  "s1 t1": "My cat is called Murka. She likes fish.",
  "s1 t2": "We moved to Lisbon in spring.   Bye 🐈",
  "s2 t1": "Murka the cat is grey. We live in Lisbon.",
};
const readTurn = (session, turn) => TURNS[`${session} ${turn}`];

/** The place of the quoted words. A quote that is not there starts at -1. */
function quote(session, turn, words) {
  const start = readTurn(session, turn).indexOf(words);
  return { session, turn, start, end: start + words.length };
}

const MURKA = quote("s1", "t1", "My cat is called Murka");
const FISH = quote("s1", "t1", "She likes fish");
const LISBON = quote("s1", "t2", "We moved to Lisbon");

const draft = (id, text, fields) => ({
  id,
  author: "companion",
  kind: "fact",
  text,
  sources: [MURKA],
  ...fields,
});

/** Builds a book out of drafts. */
const bookOf = (...drafts) =>
  drafts.reduce((book, one) => book.remember(one, readTurn), new MemoryBook());

const ids = (memories) => memories.map(({ id }) => id);
const reopen = (book) => MemoryBook.open(JSON.parse(JSON.stringify(book)));

function refuses(code, action, details) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof MemoryError, String(error));
    assert.equal(error.code, code);
    if (details) assert.deepEqual(error.details, details);
    return true;
  });
}

const murka = draft("murka", "The cat is called Murka.");
const barsik = draft("barsik", "The cat is called Barsik.", {
  author: "operator",
  sources: [],
  replaces: ["murka"],
});

describe("evidence", () => {
  it("keeps a statement with its author and the place it was read from", () => {
    const book = bookOf(murka);
    assert.deepEqual(book.visible(), [{ ...murka, replaces: [] }]);
    const [{ session, turn, start, end }] = book.visible()[0].sources;
    assert.equal(
      readTurn(session, turn).slice(start, end),
      "My cat is called Murka",
    );
  });

  it("refuses a companion's or sleep's memory that rests on nothing", () => {
    for (const author of ["companion", "sleep"]) {
      for (const sources of [[], undefined]) {
        refuses(
          "missing_evidence",
          () => bookOf(draft("m", "Likes tea", { author, sources })),
          { memory: "m" },
        );
      }
    }
  });

  it("takes the operator's word alone, when the caller says that it is", () => {
    const own = { author: "operator", sources: [] };
    assert.deepEqual(ids(bookOf(draft("m", "Likes tea", own)).visible()), [
      "m",
    ]);
    refuses("missing_evidence", () =>
      bookOf(draft("m", "Likes tea", { ...own, sources: undefined })),
    );
  });

  it("refuses a passage where the turn has no such words", () => {
    const cat = TURNS["s1 t2"].indexOf("🐈");
    const places = {
      "an unknown turn": { ...MURKA, turn: "t9" },
      "a turn of another session": { ...MURKA, session: "s9" },
      "words that were never said": quote("s1", "t1", "My dog is called Rex"),
      "a part that is not there": { ...MURKA, end: 400 },
      "a place before the start": { ...MURKA, start: -5, end: 39 },
      nothing: { ...MURKA, end: MURKA.start },
      "a reversed range": { ...MURKA, start: 9, end: 3 },
      "blank space": quote("s1", "t2", "  "),
      "half a character": { ...LISBON, end: cat + 1 },
    };
    for (const [name, place] of Object.entries(places)) {
      const { session, turn } = place;
      for (const author of ["companion", "operator"]) {
        refuses(
          "unknown_passage",
          () =>
            bookOf(draft(name[0], "Has a cat", { author, sources: [place] })),
          { session, turn },
        );
      }
    }
    refuses("unknown_passage", () => new MemoryBook().remember(murka));
  });

  it("refuses a memory that is not in the book", () => {
    const sources = [MURKA, { memory: "ghost" }];
    refuses(
      "unknown_memory",
      () => bookOf(draft("m", "Has a cat", { sources })),
      {
        memory: "ghost",
      },
    );
    refuses(
      "unknown_memory",
      () => bookOf(draft("m", "Has a cat", { replaces: ["ghost"] })),
      { memory: "ghost" },
    );
    refuses("unknown_memory", () => bookOf(murka).inspect("ghost"));
  });

  it("keeps every direct source, also one that another source leads to", () => {
    const sources = [{ memory: "murka" }, MURKA, FISH];
    const book = bookOf(murka, draft("sum", "Has a cat", { sources }));
    assert.deepEqual(book.inspect("sum").sources, sources);
    assert.deepEqual(reopen(book).inspect("sum").sources, sources);
  });

  it("refuses a circle, however long", () => {
    const itself = [{ memory: "m" }];
    refuses(
      "cycle",
      () => bookOf(draft("m", "Has a cat", { sources: itself })),
      {
        memory: "m",
      },
    );
    refuses("cycle", () =>
      bookOf(draft("m", "Has a cat", { replaces: ["m"] })),
    );

    const circle = (length, link) => ({
      version: 1,
      memories: Array.from({ length }, (_, index) =>
        draft(`m${index}`, "Has a cat", link(`m${(index + 1) % length}`)),
      ),
      revoked: [],
    });
    for (const length of [1, 2, 3, 500]) {
      const cited = circle(length, (memory) => ({ sources: [{ memory }] }));
      refuses("cycle", () => MemoryBook.open(cited));
      const replaced = circle(length, (memory) => ({ replaces: [memory] }));
      refuses("cycle", () => MemoryBook.open(replaced));
    }
  });
});

describe("correction", () => {
  it("replaces the old wording, and the edit survives a restart", () => {
    const book = reopen(bookOf(murka, barsik));
    assert.deepEqual(ids(book.visible()), ["barsik"]);
    assert.equal(book.inspect("barsik").author, "operator");
    const old = book.inspect("murka");
    assert.equal(old.status, "revoked");
    assert.equal(old.replacedBy, "barsik");
    assert.equal(old.text, murka.text);
  });

  it("can be corrected again, whoever wrote the memory", () => {
    const again = draft("again", "The cat is called Pushok.", {
      author: "operator",
      sources: [],
      replaces: ["barsik"],
    });
    assert.deepEqual(ids(bookOf(murka, barsik, again).visible()), ["again"]);
    const slept = { ...murka, author: "sleep" };
    assert.deepEqual(ids(bookOf(slept, barsik).visible()), ["barsik"]);
  });

  it("puts what was built on the old wording out of use", () => {
    const book = bookOf(
      murka,
      draft("pets", "Has one pet", { sources: [{ memory: "murka" }] }),
      draft("home", "Lives with a pet", {
        author: "sleep",
        sources: [LISBON, { memory: "pets" }],
      }),
      draft("city", "Lives in Lisbon", { sources: [LISBON] }),
      barsik,
    );
    assert.deepEqual(ids(book.visible()), ["city", "barsik"]);
    assert.equal(book.inspect("home").status, "stale");
    assert.deepEqual(book.inspect("home").revokedSources, [{ memory: "pets" }]);
  });

  it("is safe from a companion and from sleep", () => {
    const book = bookOf(murka, barsik, draft("fish", "Likes fish"));
    const before = JSON.stringify(book);
    for (const author of ["companion", "sleep"]) {
      for (const replaces of [["barsik"], ["fish", "barsik"]]) {
        const attempt = draft("m", "The cat is Murka", { author, replaces });
        refuses("operator_precedence", () => book.remember(attempt, readTurn), {
          memory: "barsik",
        });
      }
      // What the operator corrected is closed as well.
      const rebuild = draft("m", "A cat, Murka", {
        author,
        replaces: ["murka"],
      });
      refuses("operator_precedence", () => book.remember(rebuild, readTurn), {
        memory: "murka",
      });
    }
    assert.equal(JSON.stringify(book), before);

    const forged = JSON.parse(before);
    forged.memories.push(
      draft("m", "The cat is Murka", { replaces: ["barsik"] }),
    );
    refuses("operator_precedence", () => MemoryBook.open(forged));
  });

  it("keeps the old words out, wherever a companion or sleep wrote them", () => {
    const elsewhere = [quote("s2", "t1", "Murka the cat")];
    const twin = draft("twin", "the cat is called  MURKA", {
      sources: elsewhere,
    });
    const book = bookOf(
      murka,
      twin,
      draft("on-twin", "Has a cat", { sources: [{ memory: "twin" }] }),
      barsik,
    );
    assert.deepEqual(ids(book.visible()), ["barsik"]);
    assert.equal(book.inspect("twin").status, "revoked");
    assert.equal(book.inspect("on-twin").status, "stale");

    for (const text of [murka.text, "The cat is called Mur\u200Bka!"]) {
      for (const author of ["companion", "sleep"]) {
        const attempt = draft("m", text, { author, sources: elsewhere });
        refuses("revoked_statement", () => book.remember(attempt, readTurn), {
          memory: "m",
        });
      }
    }
  });

  it("lets the operator say the old words again", () => {
    const back = draft("back", murka.text, {
      author: "operator",
      sources: [],
      replaces: ["barsik"],
    });
    assert.deepEqual(ids(bookOf(murka, barsik, back).visible()), ["back"]);
  });

  it("covers the earlier versions of the memory", () => {
    const longer = draft("longer", "The cat is called Murka and is grey.", {
      sources: [{ memory: "murka" }, quote("s2", "t1", "grey")],
      replaces: ["murka"],
    });
    const book = bookOf(murka, longer, { ...barsik, replaces: ["longer"] });
    assert.equal(book.inspect("murka").status, "revoked");
    const fromOldVersion = [
      draft("m", "A cat, Murka", { sources: [{ memory: "murka" }] }),
      draft("m", murka.text),
    ];
    refuses("revoked_source", () => book.remember(fromOldVersion[0], readTurn));
    refuses("revoked_statement", () =>
      book.remember(fromOldVersion[1], readTurn),
    );
  });

  it("cannot rest on the wording that it replaces", () => {
    const pets = draft("pets", "Has one pet", {
      sources: [{ memory: "murka" }],
    });
    for (const memory of ["murka", "pets"]) {
      const attempt = { ...barsik, sources: [LISBON, { memory }] };
      refuses("revoked_source", () => bookOf(murka, pets, attempt), {
        sources: [{ memory }],
      });
    }
  });

  it("rescues a memory whose source was revoked", () => {
    const book = bookOf(murka).revoke([MURKA]);
    assert.equal(book.inspect("murka").status, "stale");
    assert.deepEqual(ids(book.remember(barsik).visible()), ["barsik"]);
  });

  it("points to the successor when the memory was replaced before", () => {
    const book = bookOf(murka, draft("v2", "A cat", { replaces: ["murka"] }));
    refuses("already_replaced", () => book.remember(barsik), {
      memory: "murka",
      by: "v2",
    });
    const twice = { ...barsik, replaces: ["v2", "v2"] };
    refuses("already_replaced", () => book.remember(twice));
  });
});

describe("revocation", () => {
  const family = () =>
    bookOf(
      murka,
      draft("fish", "Likes fish", { sources: [FISH] }),
      draft("city", "Lives in Lisbon", { sources: [LISBON] }),
      // Two ways lead from here to the first passage.
      draft("pet", "Has a pet", { sources: [{ memory: "murka" }] }),
      draft("both", "Has a pet that likes fish", {
        author: "sleep",
        sources: [{ memory: "pet" }, { memory: "fish" }, { memory: "murka" }],
      }),
      draft("own", "The pet is well fed", {
        author: "operator",
        sources: [{ memory: "both" }],
      }),
    );

  it("reaches everything that rests on the source, and nothing else", () => {
    const book = family().revoke([MURKA]);
    assert.deepEqual(ids(book.visible()), ["fish", "city"]);
    assert.deepEqual(
      book.all().map(({ status }) => status),
      ["stale", "active", "active", "stale", "stale", "stale"],
    );
    assert.deepEqual(book.inspect("murka").revokedSources, [MURKA]);
    assert.deepEqual(
      ids(
        family()
          .revoke([{ memory: "pet" }])
          .visible(),
      ),
      ["murka", "fish", "city"],
    );
  });

  it("needs only one of several sources", () => {
    const book = family().revoke([FISH]);
    assert.deepEqual(book.inspect("both").revokedSources, [{ memory: "fish" }]);
    assert.deepEqual(ids(book.visible()), ["murka", "city", "pet"]);
  });

  it("goes by overlap, turn and session", () => {
    const cited = quote("s1", "t2", "Lisbon in spring");
    const { session, turn, start, end } = cited;
    const cases = [
      [{ session, turn }, false],
      [{ session, turn, start, end }, false],
      [{ session, turn, start: 0, end: start + 1 }, false],
      [{ session, turn, start: end - 1, end: end + 9 }, false],
      [{ session, turn, start: start + 3, end: start + 4 }, false],
      [{ session, turn, start: 0, end: start }, true],
      [{ session, turn, start: end, end: end + 9 }, true],
      [{ session, turn: "t1" }, true],
      [{ session: "s2", turn }, true],
    ];
    const book = bookOf(draft("city", "Lives in Lisbon", { sources: [cited] }));
    for (const [mark, stays] of cases) {
      const left = book.revoke([mark]).visible().length === 1;
      assert.equal(left, stays, JSON.stringify(mark));
    }
  });

  it("closes the source to new memories, directly and through others", () => {
    const book = family().revoke([MURKA]);
    for (const sources of [
      [MURKA],
      [LISBON, { ...MURKA, start: 3, end: 6 }],
      [{ memory: "murka" }],
      [LISBON, { memory: "both" }],
    ]) {
      for (const author of ["companion", "sleep", "operator"]) {
        refuses(
          "revoked_source",
          () =>
            book.remember(draft("m", "Fresh", { author, sources }), readTurn),
          { sources: sources.slice(-1) },
        );
      }
    }
  });

  it("reaches the end of a very long chain", () => {
    const length = 10_000;
    const memories = Array.from({ length }, (_, index) =>
      draft(`m${index}`, `Step ${index}`, {
        sources: index === 0 ? [MURKA] : [{ memory: `m${index - 1}` }],
      }),
    );
    const book = MemoryBook.open({ version: 1, memories, revoked: [] });
    assert.equal(book.visible().length, length);
    assert.equal(book.revoke([MURKA]).visible().length, 0);
  });

  it("may come before the memory that it names", () => {
    const book = new MemoryBook().revoke([{ memory: "murka" }, FISH]);
    refuses("revoked_statement", () => book.remember(murka, readTurn));
    const fish = draft("fish", "Likes fish", { sources: [FISH] });
    refuses("revoked_source", () => reopen(book).remember(fish, readTurn));
  });

  it("is final, and repeating it changes nothing", () => {
    const once = family().revoke([{ memory: "murka" }, MURKA]);
    const twice = reopen(once).revoke([MURKA, { memory: "murka" }, MURKA]);
    assert.equal(JSON.stringify(twice), JSON.stringify(once));
    assert.equal(twice.inspect("murka").status, "revoked");
  });

  it("can be tried on a copy", () => {
    const book = family();
    const before = JSON.stringify(book);
    book.revoke([MURKA]);
    assert.equal(JSON.stringify(book), before);
    assert.equal(book.visible().length, 6);
  });

  it("must name something", () => {
    const book = family();
    refuses("invalid_input", () => book.revoke([]));
    refuses("invalid_input", () => book.revoke(MURKA));
    refuses("unknown_passage", () => book.revoke([{ ...MURKA, end: 0 }]));
    refuses("unknown_passage", () => book.revoke([{ ...MURKA, start: -1 }]));
  });

  it("does not bring back what sleep had merged", () => {
    const book = bookOf(
      murka,
      draft("fish", "Likes fish", { sources: [FISH] }),
      draft("sum", "Has a cat, Murka, that likes fish", {
        author: "sleep",
        sources: [{ memory: "murka" }, { memory: "fish" }],
        replaces: ["murka", "fish"],
      }),
    );
    // Archived memories are still good evidence.
    assert.deepEqual(ids(book.visible()), ["sum"]);
    assert.equal(book.inspect("fish").status, "replaced");
    assert.deepEqual(book.revoke([MURKA]).visible(), []);
    assert.deepEqual(book.revoke([{ memory: "sum" }]).visible(), []);
  });
});

describe("secrets", () => {
  const token = `ghp_${"A".repeat(36)}`;

  it("never enter the book, whoever writes them", () => {
    const book = bookOf(murka);
    for (const author of ["operator", "companion", "sleep"]) {
      for (const fields of [
        { text: `The deploy token is ${token}` },
        { text: "The wifi password is hunter2" },
        { kind: `sk-${"a".repeat(24)}` },
        { text: `Now ${token}`, replaces: ["murka"] },
      ]) {
        const attempt = draft("m", "Fine", { author, ...fields });
        refuses("secret", () => book.remember(attempt, readTurn));
      }
    }
    // The refused correction did not cost the old memory.
    assert.deepEqual(ids(book.visible()), ["murka"]);
    const saved = { ...book.toJSON(), memories: [{ ...murka, text: token }] };
    refuses("secret", () => MemoryBook.open(saved));
  });

  it("are not repeated by the error", () => {
    assert.throws(
      () => bookOf(draft("m", `Use ${token} to deploy`)),
      (error) => {
        assert.deepEqual(error.details, {
          memory: "m",
          secret: "github-token",
        });
        const told = `${error.stack} ${JSON.stringify(error)}`;
        return !told.includes(token) && !told.includes("deploy");
      },
    );
  });
});

describe("a book", () => {
  it("keeps every memory with its text, whatever happens to it", () => {
    const fish = draft("fish", "Likes fish", { sources: [FISH] });
    const book = bookOf(murka, fish, barsik).revoke([
      { memory: "fish" },
      { memory: "barsik" },
      { session: "s1", turn: "t1" },
    ]);
    assert.deepEqual(book.visible(), []);
    assert.deepEqual(
      reopen(book)
        .all()
        .map(({ text }) => text),
      [murka.text, fish.text, barsik.text],
    );
  });

  it("does not change through what it was given or what it returned", () => {
    const given = structuredClone(murka);
    const book = bookOf(given);
    const before = JSON.stringify(book);
    given.text = "Changed";
    given.sources[0].start = 5;
    given.sources.length = 0;
    const [shown] = book.visible();
    assert.throws(() => {
      shown.text = "Changed";
    }, TypeError);
    assert.throws(() => shown.sources.pop(), TypeError);
    assert.throws(() => {
      shown.sources[0].end = 1;
    }, TypeError);
    assert.throws(() => book.inspect("murka").replaces.push("m"), TypeError);
    book.visible().length = 0;
    book.toJSON().memories.length = 0;
    assert.equal(JSON.stringify(book), before);
  });

  it("keeps what it checked, even if the input changes while it is read", () => {
    let reads = 0;
    const shifty = {
      ...murka,
      get text() {
        reads += 1;
        return reads === 1 ? "Has a cat" : `ghp_${"A".repeat(36)}`;
      },
    };
    assert.equal(bookOf(shifty).visible()[0].text, "Has a cat");
    assert.equal(reads, 1);

    let walks = 0;
    const sources = [MURKA];
    sources[Symbol.iterator] = function* () {
      walks += 1;
      if (walks === 1) yield MURKA;
    };
    assert.deepEqual(bookOf({ ...murka, sources }).visible()[0].sources, [
      MURKA,
    ]);
  });

  it("refuses fields that are missing, unknown or malformed", () => {
    const cases = [
      ["memory", null],
      ["memory", "text"],
      ["id", { ...murka, id: undefined }],
      ["id", { ...murka, id: "" }],
      ["id", { ...murka, id: "two words" }],
      ["id", { ...murka, id: "murka\u200B" }],
      ["id", { ...murka, id: "m".repeat(201) }],
      ["author", { ...murka, author: "Operator" }],
      ["author", { ...murka, author: ["operator"] }],
      ["kind", { ...murka, kind: "Some Kind" }],
      ["text", { ...murka, text: " \n" }],
      ["text", { ...murka, text: "\u200B\u3164" }],
      ["text", { ...murka, text: "cat \uD83D" }],
      ["text", { ...murka, text: 42 }],
      ["sources", { ...murka, sources: "s1" }],
      ["source", { ...murka, sources: [null] }],
      ["source", { ...murka, sources: new Array(1) }],
      ["source", { ...murka, sources: [{ ...MURKA, memory: "m" }] }],
      ["start", { ...murka, sources: [{ session: "s1", turn: "t1" }] }],
      ["start", { ...murka, sources: [{ ...MURKA, start: 0.5 }] }],
      ["end", { ...murka, sources: [{ ...MURKA, end: "22" }] }],
      ["quote", { ...murka, sources: [{ ...MURKA, quote: "My cat" }] }],
      ["replaces", { ...murka, replaces: "m" }],
      ["replaces", { ...murka, replaces: [7] }],
      // A misspelt field would leave the old wording in use.
      ["replace", { ...barsik, replace: ["murka"] }],
    ];
    for (const [field, value] of cases) {
      refuses("invalid_input", () => bookOf(value), { field });
    }
    refuses("duplicate_id", () => bookOf(murka, murka), { memory: "murka" });
  });

  it("treats every id as a plain name", () => {
    const names = ["__proto__", "constructor", "toString", "0"];
    const book = names.reduce(
      (built, id, index) =>
        built.remember(
          draft(id, `Fact ${index}`, {
            sources: index ? [{ memory: names[index - 1] }] : [MURKA],
          }),
          readTurn,
        ),
      new MemoryBook(),
    );
    assert.deepEqual(ids(reopen(book).visible()), names);
    assert.deepEqual(
      reopen(book)
        .revoke([{ memory: "__proto__" }])
        .visible(),
      [],
    );
    refuses("unknown_memory", () => new MemoryBook().inspect("constructor"));
  });

  it("opens only a complete book that it can check", () => {
    const good = bookOf(murka, barsik).toJSON();
    refuses("unsupported_version", () =>
      MemoryBook.open({ ...good, version: 2 }),
    );
    for (const saved of [
      undefined,
      null,
      "{}",
      { ...good, memories: undefined },
      { ...good, revoked: undefined },
      { ...good, revoked: [{}] },
      { ...good, extra: true },
    ]) {
      refuses("invalid_input", () => MemoryBook.open(saved));
    }
    refuses("duplicate_id", () =>
      MemoryBook.open({ ...good, memories: [murka, murka] }),
    );
    refuses("missing_evidence", () =>
      MemoryBook.open({ ...good, memories: [{ ...murka, sources: [] }] }),
    );
    // This would look like an empty book, and saving it would lose the old one.
    assert.throws(() => new MemoryBook(good), TypeError);
    assert.throws(() => new MemoryBook(undefined), TypeError);
  });
});

describe("random histories", () => {
  const TEXT = "abcdefgh";
  // Several spellings of the same three statements.
  const STATEMENTS = [
    ["Likes tea", "likes TEA!", "Likes  te\u00ADa."],
    ["Has a cat", "has a cat", "HAS A CAT..."],
    ["Lives in Lisbon", "Lives in Lisbon.", "lives in lisbon"],
  ];
  const AUTHORS = ["operator", "companion", "sleep"];

  /** The same rules as plain recursion over the saved data, without any order. */
  function model({ memories, revoked }) {
    const statement = ({ text }) =>
      STATEMENTS.findIndex((spellings) => spellings.includes(text));
    const successor = ({ id }) =>
      memories.find(({ replaces }) => replaces.includes(id));
    const withdrawn = new Set();
    for (let size = -1; size < withdrawn.size; ) {
      size = withdrawn.size;
      for (const memory of memories) {
        const next = successor(memory);
        if (
          revoked.some((mark) => mark.memory === memory.id) ||
          next?.author === "operator" ||
          withdrawn.has(next?.id) ||
          (memory.author !== "operator" &&
            memories.some(
              (other) =>
                withdrawn.has(other.id) &&
                statement(other) === statement(memory),
            ))
        ) {
          withdrawn.add(memory.id);
        }
      }
    }
    const isRevokedAt = ({ turn }, position) =>
      revoked.some(
        (mark) =>
          mark.turn === turn &&
          (mark.start === undefined ||
            (mark.start <= position && position < mark.end)),
      );
    const usable = (id) =>
      !withdrawn.has(id) &&
      memories
        .find((memory) => memory.id === id)
        .sources.every((source) =>
          source.memory === undefined
            ? [...TEXT].every(
                (_, position) =>
                  position < source.start ||
                  position >= source.end ||
                  !isRevokedAt(source, position),
              )
            : usable(source.memory),
        );
    const visible = memories
      .filter((memory) => !successor(memory) && usable(memory.id))
      .map(({ id }) => id);
    return { visible, withdrawn, successor };
  }

  /** Whether the rules allow the draft. */
  function allows(data, memory) {
    const { withdrawn, successor } = model(data);
    if (memory.author !== "operator") {
      if (memory.sources.length === 0) return false;
      const old = data.memories.filter(({ id }) =>
        memory.replaces.includes(id),
      );
      if (old.some(({ author }) => author === "operator")) return false;
      if (old.some(({ id }) => withdrawn.has(id))) return false;
    }
    if (new Set(memory.replaces).size < memory.replaces.length) return false;
    if (memory.replaces.some((id) => successor({ id }))) return false;
    const next = { ...data, memories: [...data.memories, memory] };
    return model(next).visible.includes(memory.id);
  }

  function randomFrom(seed) {
    let state = seed;
    return (limit) => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
      return ((mixed ^ (mixed >>> 14)) >>> 0) % limit;
    };
  }

  it("follow the rules at every step and lose nothing", () => {
    const seen = {};
    const count = (name) => {
      seen[name] = (seen[name] ?? 0) + 1;
    };
    for (let seed = 1; seed <= 800; seed += 1) {
      const random = randomFrom(seed);
      const pick = (list) => list[random(list.length)];
      const some = (limit, make) => Array.from({ length: random(limit) }, make);
      const passage = () => {
        const start = random(TEXT.length);
        const end = start + 1 + random(TEXT.length - start);
        return { session: "s", turn: `t${random(3)}`, start, end };
      };
      let book = new MemoryBook();
      for (let step = 0; step < 14; step += 1) {
        const data = book.toJSON();
        const before = JSON.stringify(data);
        const known = ids(data.memories);
        const any = () =>
          known.length && random(2) ? { memory: pick(known) } : passage();
        let next = book;
        if (random(5) === 0) {
          const mark = random(3)
            ? any()
            : { session: "s", turn: `t${step % 3}` };
          next = book.revoke([mark]);
          count("revoked");
        } else {
          const memory = draft(`m${step}`, pick(pick(STATEMENTS)), {
            author: pick(AUTHORS),
            sources: some(4, any),
            replaces:
              random(3) || !known.length ? [] : some(3, () => pick(known)),
          });
          const allowed = allows(data, memory);
          try {
            next = book.remember(memory, () => TEXT);
            count("accepted");
          } catch (error) {
            if (!(error instanceof MemoryError)) throw error;
            count(error.code);
          }
          assert.equal(next !== book, allowed, `seed ${seed}, step ${step}`);
        }
        const after = next.toJSON();
        assert.deepEqual(ids(next.visible()), model(after).visible);
        assert.deepEqual(ids(reopen(next).visible()), ids(next.visible()));
        assert.deepEqual(
          after.memories.slice(0, data.memories.length),
          data.memories,
        );
        assert.equal(JSON.stringify(book), before);
        for (const { status } of next.all()) count(status);
        book = next;
      }
    }
    // A run that never got into a situation proves nothing about it.
    for (const name of [
      "accepted",
      "already_replaced",
      "missing_evidence",
      "operator_precedence",
      "revoked_source",
      "revoked_statement",
      "active",
      "replaced",
      "stale",
      "revoked",
    ]) {
      assert.ok(seen[name] >= 100, `${name}: ${seen[name]}`);
    }
  });
});

describe("archiving", () => {
  const nap = draft("nap", "Has a cat.", {
    author: "sleep",
    sources: [{ memory: "murka" }],
    replaces: ["murka"],
  });
  const later = draft("later", "Is a cat person.", {
    author: "sleep",
    sources: [{ memory: "nap" }],
  });

  it("undoes what sleep wrote and brings back what it replaced", () => {
    const before = bookOf(murka, nap, later);
    assert.deepEqual(ids(before.visible()), ["nap", "later"]);
    const book = reopen(before.archive(["nap"]));
    assert.deepEqual(ids(book.visible()), ["murka"]);
    assert.equal(book.inspect("nap").status, "archived");
    assert.equal(book.inspect("later").status, "stale");
    assert.equal(book.inspect("murka").replacedBy, null);
    const again = book.remember({ ...nap, id: "nap-2" }, readTurn);
    assert.equal(reopen(again).inspect("murka").replacedBy, "nap-2");
  });

  it("is for what sleep wrote, and forgetting still goes further", () => {
    const book = bookOf(murka, nap);
    refuses("not_from_sleep", () => book.archive(["murka"]));
    refuses("unknown_memory", () => book.archive(["nobody"]));
    const forgotten = book.archive(["nap"]).revoke([{ memory: "nap" }]);
    assert.deepEqual(ids(forgotten.visible()), []);
    assert.equal(forgotten.inspect("nap").status, "revoked");
  });
});
