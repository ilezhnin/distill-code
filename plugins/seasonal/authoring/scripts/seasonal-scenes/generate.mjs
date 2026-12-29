// Compiles the scores of the seasonal scenes into css.
//
// A score, scores/<occasion>/<scene>.mjs, says how the paper puppets of a rare
// scene move. The compiler solves legs and loose parts and writes one keyframe
// animation for each part and property, so that only the compositor works while
// a scene plays. A loop, loops/<occasion>/<name>.mjs, computes a long flight or a
// wind for the art around the chat. The css, scenes.css and loops.css of the
// occasion, is committed. After changing a script run:
//
//   node scripts/seasonal-scenes/generate.mjs [occasion ...]
//
// It names feet that slide, legs that are too short and values that jump, and
// fails when it finds one. `--check` writes nothing and fails when a file is not
// what its scripts say.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assemble, compile, inspect, writeCss } from "./puppet.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const visuals = path.join(repoRoot, "src/shared/seasonal/visuals");

const scripts = (...folder) =>
  existsSync(path.join(here, ...folder))
    ? readdirSync(path.join(here, ...folder))
        .filter((name) => name.endsWith(".mjs"))
        .sort()
    : [];
const load = async (...file) =>
  (await import(pathToFileURL(path.join(here, ...file)).href)).default;

export const occasions = () =>
  readdirSync(path.join(here, "scores"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();

const sheet = (
  source,
  ...blocks
) => `/* Generated from scripts/seasonal-scenes/${source}. Do not edit:
   change it there and run node scripts/seasonal-scenes/generate.mjs. */

${blocks.join("\n\n")}
`;

/** The css files of one occasion, and what is wrong with its scenes. */
export async function generate(occasion) {
  const targets = new Set();
  const problems = [];
  const blocks = [];
  for (const file of scripts("scores", occasion)) {
    const score = await load("scores", occasion, file);
    const puppets = assemble(score);
    const compiled = compile(puppets);
    problems.push(
      ...inspect(puppets, compiled).map((problem) => `${file}: ${problem}`),
    );
    targets.add(score.css ?? `themes/${occasion}/scenes.css`);
    blocks.push(
      `/* ${score.scene}: ${file} */\n${writeCss(puppets, compiled)}`,
    );
  }
  if (targets.size !== 1) {
    throw new Error(`The scores of ${occasion} name ${targets.size} css files`);
  }
  const files = new Map([[...targets, sheet(`scores/${occasion}`, ...blocks)]]);
  const loops = [];
  for (const file of scripts("loops", occasion)) {
    const loop = await load("loops", occasion, file);
    loops.push(`/* ${file} */\n${loop()}`);
  }
  if (loops.length) {
    files.set(
      `themes/${occasion}/loops.css`,
      sheet(`loops/${occasion}`, ...loops),
    );
  }
  return { files, problems };
}

async function main(words) {
  const check = words.includes("--check");
  const named = words.filter((word) => word !== "--check");
  const all = occasions();
  const unknown = named.filter((name) => !all.includes(name));
  if (unknown.length) {
    throw new Error(
      `No scores for ${unknown.join(", ")}. There are: ${all.join(", ")}`,
    );
  }
  for (const occasion of named.length ? named : all) {
    const { files, problems } = await generate(occasion);
    for (const problem of problems) console.error(`${occasion}/${problem}`);
    if (problems.length) process.exitCode = 1;
    for (const [name, css] of files) {
      const target = path.join(visuals, name);
      const file = path.relative(repoRoot, target).replaceAll("\\", "/");
      const old = existsSync(target) ? readFileSync(target, "utf8") : undefined;
      if (old === css) continue;
      if (check) {
        console.error(`${file} is not what its scripts say.`);
        process.exitCode = 1;
      } else {
        writeFileSync(target, css);
        console.log(`Wrote ${file}`);
      }
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
