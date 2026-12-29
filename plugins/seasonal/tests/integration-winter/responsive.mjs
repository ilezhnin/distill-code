import assert from "node:assert/strict";

// After structural validation, follow the winter bindings all the way to
// measured inputs. A valid unused table or a constant gain is insufficient.
function dependencies(rows) {
  const prior = [];
  for (const { terms, when } of rows) {
    const sources = new Set();
    if (when?.clear !== undefined) {
      assert.deepEqual(when, { minHeight: 980, maxWidth: 1600, clear: true });
      sources.add("clear");
    }
    for (const [source, weight] of terms) {
      if (!weight) continue;
      if (typeof source === "string") sources.add(source);
      else for (const input of prior[source]) sources.add(input);
    }
    prior.push(sources);
  }
  return prior;
}

export function responsive(pack, scheme) {
  const fields = {};
  const margins = {};
  let rows = 0,
    terms = 0,
    bindings = 0;
  const moon = [];
  for (const { slot, layers } of pack.slots) {
    for (const { when, layout = [], root } of layers ?? []) {
      if (when.scheme && when.scheme !== scheme) continue;
      const view = slot === "shell-corner" ? "strip" : (when.view ?? "chat");
      rows += layout.length;
      for (const row of layout) terms += row.terms.length;
      const sources = dependencies(layout);
      function visit(node) {
        const { bind, tracks, when: gate } = node;
        if (bind) bindings++;
        if (
          slot === "shell-corner" &&
          node.image &&
          (gate?.minViewportWidth !== undefined ||
            gate?.maxViewportWidth !== undefined)
        )
          moon.push({ image: node.image, gate });
        if (bind?.above) {
          const [index] = bind.above;
          const scale = sources[index];
          assert(
            scale.has("availableWidth") && scale.has("availableHeight"),
            "Fixed margin",
          );
          if (view === "home")
            assert(scale.has("clear"), "Missing Home clearance");
          if (bind.sx !== undefined) {
            assert.equal(bind.sx, index);
            assert.equal(bind.sy, index);
          }
          margins[view] = (margins[view] ?? 0) + 1;
        }
        if (layout.length && when.minHeight === 40 && tracks?.length) {
          for (const { fields: channels } of tracks) {
            if (!channels.includes("tx")) continue;
            for (const axis of ["txGain", "tyGain"])
              assert(
                sources[bind?.[axis]]?.size,
                "Missing wind or travel gain",
              );
            if (!channels.includes("uy")) continue;
            assert(sources[bind.txGain].has("height"), "Fixed travel");
            assert(
              sources[bind.x]?.has("width") && sources[bind.y]?.size,
              "Fixed origin",
            );
            if (view === "home") {
              // The right margin derives its inset from W - availableWidth.
              const input = gate?.minWidth ? "availableWidth" : "insetLeft";
              assert(sources[bind.x].has(input), "Fixed sidebar");
            }
            assert(
              [40, 480, 820, 1160].includes(gate?.minHeight),
              "Missing height tier",
            );
            if (gate.minWidth !== undefined)
              assert([960, 1220, 1460, 1700, 1940].includes(gate.minWidth));
            if (gate.maxWidth !== undefined) assert.equal(gate.maxWidth, 1100);
            if (["strip", "page"].includes(view))
              assert.deepEqual(Object.keys(gate), ["minHeight"]);
            fields[view] = (fields[view] ?? 0) + 1;
          }
        }
        for (const child of node.children ?? []) visit(child);
      }
      visit(root);
    }
  }
  assert.deepEqual(
    Object.keys(fields).sort(),
    ["chat", "home", "page", "strip"],
    "Missing responsive snow",
  );
  for (const view of ["home", "chat"])
    assert(margins[view] >= 3, "Missing margin gates");
  if (pack.id === "w-afterglow") {
    assert.deepEqual(
      moon.map(({ gate }) => gate),
      [{ maxViewportWidth: 1540 }, { minViewportWidth: 1540 }],
    );
    assert.notEqual(moon[0].image, moon[1].image);
  }
  return { rows, terms, bindings, fields, margins, moon };
}
