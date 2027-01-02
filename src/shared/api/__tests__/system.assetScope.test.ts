import { beforeEach, describe, expect, it, vi } from "vitest";
import { allowAssetDirectories, allowAssetFile } from "../system";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe("system asset scope helpers", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it("caches allowed directories and retries folders that did not exist yet", async () => {
    mockInvoke.mockResolvedValueOnce(["E:/Projects/existing-root"]);

    await allowAssetDirectories([
      "E:/Projects/existing-root",
      "D:/Projects/created-later",
    ]);

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenLastCalledWith("allow_asset_directories", {
      paths: ["E:/Projects/existing-root", "D:/Projects/created-later"],
    });

    // Once created on disk, only the previously missing folder is requested again.
    mockInvoke.mockResolvedValueOnce(["D:/Projects/created-later"]);
    await allowAssetDirectories([
      "E:/Projects/existing-root",
      "D:/Projects/created-later",
    ]);

    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(mockInvoke).toHaveBeenLastCalledWith("allow_asset_directories", {
      paths: ["D:/Projects/created-later"],
    });
  });

  it("re-verifies single confirmed asset files on every call and rejects empty paths", async () => {
    await expect(allowAssetFile("")).rejects.toThrow(
      "Asset path cannot be empty",
    );
    expect(mockInvoke).not.toHaveBeenCalled();

    mockInvoke.mockResolvedValue(undefined);
    await allowAssetFile("D:/Artifacts/game/shot.png");
    await allowAssetFile("D:/Artifacts/game/shot.png");

    expect(mockInvoke).toHaveBeenCalledTimes(2);
    expect(mockInvoke).toHaveBeenNthCalledWith(1, "allow_asset_file", {
      path: "D:/Artifacts/game/shot.png",
    });
  });
});
