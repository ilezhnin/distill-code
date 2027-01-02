import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FileStatPayload } from "@/shared/api/system";
import { ArtifactViewer } from "../ArtifactViewer";

const mocks = vi.hoisted(() => ({
  statFile: vi.fn<(path: string) => Promise<FileStatPayload>>(),
  readTextFile: vi.fn(),
  openResolvedPath: vi.fn<(path: string) => Promise<void>>(async () => {}),
  isPathWithinTrustedRoots: vi.fn<(path: string) => boolean>(() => false),
  ensureAssetAccess: vi.fn<() => Promise<void>>(async () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, scheme?: string) =>
    `${scheme ?? "asset"}://${path}`,
}));

vi.mock("@/shared/api/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/system")>();
  return {
    ...actual,
    statFile: (path: string) => mocks.statFile(path),
    readTextFile: (path: string) => mocks.readTextFile(path),
  };
});

vi.mock("@/features/chat/hooks/ArtifactPolicyContext", () => ({
  useArtifactActionsContext: () => ({
    openResolvedPath: mocks.openResolvedPath,
    isPathWithinTrustedRoots: mocks.isPathWithinTrustedRoots,
    ensureAssetAccess: mocks.ensureAssetAccess,
  }),
}));

vi.mock("@/shared/lib/fileManager", () => ({
  revealInFileManager: vi.fn(async () => {}),
}));

interface PendingImageLoad {
  src: string;
  succeed: () => void;
  fail: () => void;
}

const pendingImages: PendingImageLoad[] = [];
let autoResolveImages = true;
let imageOutcome: "load" | "error" = "load";

class MockImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = "";

  get src() {
    return this._src;
  }

  set src(value: string) {
    this._src = value;
    const entry: PendingImageLoad = {
      src: value,
      succeed: () => this.onload?.(),
      fail: () => this.onerror?.(),
    };
    pendingImages.push(entry);
    if (autoResolveImages) {
      queueMicrotask(() => {
        if (imageOutcome === "load") {
          entry.succeed();
        } else {
          entry.fail();
        }
      });
    }
  }
}

const fingerprintA: FileStatPayload = {
  byteSize: "1024",
  modifiedAtNs: "1000",
  changedAtNs: "1000",
};

const fingerprintB: FileStatPayload = {
  byteSize: "2048",
  modifiedAtNs: "2000",
  changedAtNs: "2000",
};

describe("ArtifactViewer image lifecycle", () => {
  beforeEach(() => {
    pendingImages.length = 0;
    autoResolveImages = true;
    imageOutcome = "load";
    mocks.statFile.mockReset().mockResolvedValue(fingerprintA);
    mocks.readTextFile.mockReset();
    mocks.openResolvedPath.mockReset().mockResolvedValue(undefined);
    mocks.isPathWithinTrustedRoots.mockReset().mockReturnValue(false);
    mocks.ensureAssetAccess.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal("Image", MockImage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("waits for trusted asset access and image decode before rendering the img element", async () => {
    let resolveAccess!: () => void;
    mocks.isPathWithinTrustedRoots.mockReturnValue(true);
    mocks.ensureAssetAccess.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveAccess = resolve;
        }),
    );

    const { container } = render(
      <ArtifactViewer
        artifact={{
          resolvedPath: "E:/Projects/game/shot.png",
          filename: "shot.png",
          revision: 0,
        }}
        onClose={() => {}}
      />,
    );

    expect(screen.getByLabelText("Loading file…")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(pendingImages).toHaveLength(0);

    resolveAccess();

    const img = await screen.findByAltText("Preview of shot.png");
    expect(img).toHaveAttribute("src", "asset://E:/Projects/game/shot.png");
    expect(screen.queryByText("File changed but can't be read.")).toBeNull();
  });

  it("shows a clean load error with reload (not a stale-file banner or broken img) when initial decode fails", async () => {
    imageOutcome = "error";

    const { container } = render(
      <ArtifactViewer
        artifact={{
          resolvedPath: "D:/Artifacts/game/shot.png",
          filename: "shot.png",
          revision: 0,
        }}
        onClose={() => {}}
      />,
    );

    await screen.findByText("Couldn't load this file.");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("File changed but can't be read.")).toBeNull();

    // Once the image becomes decodable, clicking Reload busts cache and renders it.
    imageOutcome = "load";
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));

    const img = await screen.findByAltText("Preview of shot.png");
    expect(img).toHaveAttribute(
      "src",
      "asset://D:/Artifacts/game/shot.png?rev=1",
    );
    expect(screen.queryByText("Couldn't load this file.")).toBeNull();
  });

  it("shows file deleted with no broken img or reload button when the image is missing on open", async () => {
    mocks.statFile.mockRejectedValue({
      kind: "missing",
      message: "Not found",
    });

    const { container } = render(
      <ArtifactViewer
        artifact={{
          resolvedPath: "D:/Artifacts/game/missing.png",
          filename: "missing.png",
          revision: 0,
        }}
        onClose={() => {}}
      />,
    );

    await screen.findByText("File deleted from disk.");
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
  });

  it("preserves the last-good image and honors the grace period on transient ACP re-open failures", async () => {
    const { rerender } = render(
      <ArtifactViewer
        artifact={{
          resolvedPath: "D:/Artifacts/game/shot.png",
          filename: "shot.png",
          revision: 0,
        }}
        onClose={() => {}}
      />,
    );

    await screen.findByAltText("Preview of shot.png");

    // First failed ACP refresh is absorbed by the 2-strike grace period while
    // keeping the last-good image intact.
    imageOutcome = "error";
    rerender(
      <ArtifactViewer
        artifact={{
          resolvedPath: "D:/Artifacts/game/shot.png",
          filename: "shot.png",
          revision: 1,
        }}
        onClose={() => {}}
      />,
    );

    await waitFor(() => expect(pendingImages).toHaveLength(2));
    expect(screen.getByAltText("Preview of shot.png")).toHaveAttribute(
      "src",
      "asset://D:/Artifacts/game/shot.png",
    );
    expect(screen.queryByText("File changed but can't be read.")).toBeNull();

    // Second consecutive failure surfaces the stale banner over the dimmed image.
    rerender(
      <ArtifactViewer
        artifact={{
          resolvedPath: "D:/Artifacts/game/shot.png",
          filename: "shot.png",
          revision: 2,
        }}
        onClose={() => {}}
      />,
    );

    await screen.findByText("File changed but can't be read.");
    expect(screen.getByAltText("Preview of shot.png")).toHaveAttribute(
      "src",
      "asset://D:/Artifacts/game/shot.png",
    );
    expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("ignores a torn write when the file fingerprint moves during image decode", async () => {
    autoResolveImages = false;
    mocks.statFile
      .mockResolvedValueOnce(fingerprintA)
      .mockResolvedValueOnce(fingerprintB);

    const { container } = render(
      <ArtifactViewer
        artifact={{
          resolvedPath: "D:/Artifacts/game/shot.png",
          filename: "shot.png",
          revision: 0,
        }}
        onClose={() => {}}
      />,
    );

    await waitFor(() => expect(pendingImages).toHaveLength(1));
    pendingImages[0]?.succeed();

    await waitFor(() => expect(mocks.statFile).toHaveBeenCalledTimes(2));
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("Couldn't load this file.")).toBeNull();
    expect(screen.queryByText("File changed but can't be read.")).toBeNull();
  });
});
