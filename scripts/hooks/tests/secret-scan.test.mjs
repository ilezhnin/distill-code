import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, it } from "node:test";

const script = resolve(import.meta.dirname, "../secret-scan.mjs");
const temporary = [];
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
);
function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
async function repository() {
  const cwd = await mkdtemp(join(tmpdir(), "flock-secret-fixture-"));
  temporary.push(cwd);
  git(cwd, "init", "--quiet");
  git(cwd, "config", "user.name", "Example Developer");
  git(cwd, "config", "user.email", "developer@example.invalid");
  git(cwd, "config", "commit.gpgsign", "false");
  git(cwd, "commit", "--quiet", "--allow-empty", "-m", "Initial fixture");
  return cwd;
}
function scan(cwd, mode, input) {
  const result = spawnSync(process.execPath, [script, mode], {
    cwd,
    env,
    input,
    encoding: "utf8",
    timeout: 150_000,
  });
  assert.ifError(result.error);
  return result;
}
// Random, unissued values assembled at runtime, never actual credentials.
const fakeToken = () => ["ghp", randomBytes(18).toString("hex")].join("_");
afterEach(async () => {
  await Promise.all(
    temporary
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("secret publication guard", () => {
  it("audit_f6_control allows clean history and pending source", async () => {
    const cwd = await repository();
    await writeFile(join(cwd, "source.txt"), "ordinary source\n");
    git(cwd, "add", "source.txt");
    assert.equal(scan(cwd, "check").status, 0);
  });
  it("audit_f6_regression extracts the verified bytes even if the cache changes", async () => {
    const cwd = await repository();
    const temp = await mkdtemp(join(tmpdir(), "scan-cache-"));
    temporary.push(temp);
    // Populate an isolated cache using a normal cold scan.
    const isolated = { ...env, TMP: temp, TEMP: temp, TMPDIR: temp };
    const cold = spawnSync(process.execPath, [script, "check"], {
      cwd,
      env: isolated,
      encoding: "utf8",
    });
    assert.equal(cold.status, 0, cold.stderr);
    // Replace only this fixture's cache at the actual extraction boundary.
    async function replaceCache() {
      const { default: child } = await import("node:child_process");
      const { syncBuiltinESMExports } = await import("node:module");
      const { readFileSync, writeFileSync, statSync } = await import("node:fs");
      const { default: check } = await import("node:assert/strict");
      const spawn = child.spawnSync;
      child.spawnSync = (exe, args, options) => {
        if (args[0] === "-xf") {
          const cache = process.env.FIXTURE_ARCHIVE;
          const original = readFileSync(cache);
          writeFileSync(cache, "changed");
          check.ok(original.equals(readFileSync(args[1])));
          if (process.platform !== "win32") {
            check.equal(statSync(args[1]).mode & 0o077, 0);
            check.equal(statSync(args[3]).mode & 0o077, 0);
          }
          console.log("verified private bytes");
          if (process.env.FAIL_EXTRACTION) return { status: 2 };
        }
        return spawn(exe, args, options);
      };
      syncBuiltinESMExports();
    }
    const base = join(temp, "flock-gitleaks");
    const cache = join(base, (await readdir(base))[0]);
    const archive = join(cache, (await readdir(cache))[0]);
    const original = await readFile(archive);
    const preload = `await (${replaceCache})()`;
    const hook = `data:text/javascript,${encodeURIComponent(preload)}`;
    for (const fail of ["", "yes"]) {
      await writeFile(archive, original);
      const warm = spawnSync(
        process.execPath,
        ["--import", hook, script, "check"],
        {
          cwd,
          env: { ...isolated, FIXTURE_ARCHIVE: archive, FAIL_EXTRACTION: fail },
          encoding: "utf8",
        },
      );
      assert.match(warm.stdout, /verified private bytes/);
      if (fail) assert.match(warm.stderr, /Could not extract/);
      else assert.equal(warm.status, 0, warm.stderr);
      assert.deepEqual(await readdir(temp), ["flock-gitleaks"]);
    }
    const bad = spawnSync(process.execPath, [script, "check"], {
      cwd,
      env: isolated,
      encoding: "utf8",
    });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /checksum mismatch/);
  });

  it("rejects a staged credential even when the working file was cleaned", async () => {
    const cwd = await repository();
    const token = fakeToken();
    await writeFile(join(cwd, "source.txt"), `${token}\n`);
    git(cwd, "add", "source.txt");
    await writeFile(join(cwd, "source.txt"), "clean working copy\n");
    const result = scan(cwd, "staged");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Secret detected: source\.txt/);
    assert.ok(!(result.stdout + result.stderr).includes(token));
  });
  it("rejects outgoing history even if the credential was later removed", async () => {
    const cwd = await repository();
    const token = fakeToken();
    await writeFile(join(cwd, "source.txt"), `${token}\n`);
    git(cwd, "add", "source.txt");
    git(cwd, "commit", "--quiet", "-m", "Invented leaked fixture");
    await writeFile(join(cwd, "source.txt"), "clean tip\n");
    git(cwd, "commit", "--quiet", "-am", "Remove invented fixture");
    const sha = git(cwd, "rev-parse", "HEAD");
    const result = scan(
      cwd,
      "push",
      `refs/heads/main ${sha} refs/heads/main ${"0".repeat(40)}\n`,
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Secret detected/);
    assert.ok(!(result.stdout + result.stderr).includes(token));
  });
  it("fails closed on malformed ref input and non-repositories", async () => {
    const cwd = await repository();
    assert.notEqual(scan(cwd, "push", "bad-ref-input\n").status, 0);
    const outside = await mkdtemp(join(tmpdir(), "flock-secret-no-git-"));
    temporary.push(outside);
    assert.notEqual(scan(outside, "history").status, 0);
  });
});
