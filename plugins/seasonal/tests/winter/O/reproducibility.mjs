// node tests/winter/O/reproducibility.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chromium } from "playwright-core";
import { compile } from "../../../tooling/winter/O/index.mjs";

const stages = [
  "new-year",
  "new-year-countdown",
  "afterglow",
  "celebration",
  "buildup",
  "ambient",
];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Exercise the same packed DOM across independent paints. Just taking more
// screenshots can reuse the compositor's previous pixels indefinitely.
async function checkRepaints(page) {
  const capture = page.screenshot.bind(page);
  page.screenshot = async (options) => {
    const first = await capture(options);
    const hashes = new Set([sha(first)]);
    for (let i = 0; i < 24; i++) {
      await page.evaluate(() => {
        document.body.style.visibility = "hidden";
      });
      await capture(options);
      await page.evaluate(() => {
        document.body.style.visibility = "visible";
      });
      hashes.add(sha(await capture(options)));
    }
    console.log("New Year dark, 25 paints", ...hashes);
    assert.equal(hashes.size, 1, "Same atlas changed after repaint");
    return first;
  };
}

async function build(label, stress = false) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    if (stress) {
      const open = browser.newPage.bind(browser);
      browser.newPage = async (options) => {
        browser.newPage = open;
        const page = await open(options);
        await checkRepaints(page);
        return page;
      };
    }
    const hashes = {};
    for (const stage of stages) {
      const { resources, ...data } = await compile(stage, browser);
      hashes[stage] = sha(JSON.stringify(data));
      assert.equal(resources.size, 2);
      for (const [image, bytes] of resources) hashes[image] = sha(bytes);
    }
    console.log(label, browser.version(), JSON.stringify(hashes));
    return hashes;
  } finally {
    await browser.close();
  }
}

const reference = await build("isolated-1", true);
assert.deepEqual(await build("isolated-2"), reference);
const results = await Promise.allSettled([
  build("concurrent-1"),
  build("concurrent-2"),
  build("concurrent-3"),
]);
for (const result of results) {
  if (result.status === "rejected") throw result.reason;
  assert.deepEqual(result.value, reference);
}
console.log("All six stages and both palettes matched across five builds");
