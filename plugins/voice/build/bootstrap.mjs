// The host supplies Node. Extract only uv.exe from one pinned Windows wheel.
// Neither a user PATH nor a previously downloaded interpreter is trusted.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { voiceEnvironment } from "../backend/worker.mjs";
import { fetchBytes, installFile, InstallError, runProgram, verifyFile } from "./install-nano-runtime.mjs";

const URL_UV = "https://files.pythonhosted.org/packages/7c/9d/714523188aea3054644d8e69ae8089aac70325a3cee2d3d05509d4f23398/uv-0.13.6-py3-none-win_amd64.whl";
const WHEEL = {
  bytes: 15334118,
  sha256: "7c9bc35ccb65932d8dc10a0669f9c805eaa3c9827ce18ecbecb1bd67944b2cdf",
};
const UV = {
  bytes: 31803184,
  sha256: "81ea623608f8c17720c62efd0a380a8ead380c4d365ba6968e9d279a2319c674",
};

export function programs(root, signal, progress) {
  const env = voiceEnvironment(root);
  const uv = join(root, "uv.exe");
  const exec = (command, args) => {
    signal.throwIfAborted();
    return runProgram(command, args, { signal, env, cwd: root }).catch((error) => {
      if (command === uv && /no space|disk full|os error 112/i.test(error.message))
        throw new InstallError("ENOSPC", "Insufficient space");
      if (command === uv && /failed to download|connection|timed out|failed to fetch/i.test(error.message))
        throw new InstallError("program_network", "Download failed");
      throw error;
    });
  };
  async function run(command, args) {
    if (command !== "uv") {
      progress("checking-packages");
      return exec(command, args);
    }
    if (process.platform !== "win32" || process.arch !== "x64")
      throw new InstallError("unsupported_platform", "Windows x64 required");
    if (args[0] === "venv") {
      progress("downloading-uv");
      const path = join(root, "uv.whl");
      await installFile(path, fetchBytes(URL_UV, signal, WHEEL.bytes), WHEEL);
      await verifyFile(path, WHEEL);
      // Raw DEFLATE range of uv-0.13.6.data/scripts/uv.exe in exactly WHEEL.
      const binary = inflateRawSync((await readFile(path)).subarray(2309, 14883910),
        { maxOutputLength: UV.bytes });
      await installFile(uv, [binary], UV);
      await rm(path);
      progress("installing-python");
      await verifyFile(uv, UV);
      await exec(uv, ["python", "install", "--no-registry", "--no-bin", "cpython-3.12.16"]);
      env.UV_PYTHON_DOWNLOADS = "never";
    } else progress("installing-packages");
    await verifyFile(uv, UV);
    return exec(uv, args);
  }
  run.managed = true;
  return run;
}
