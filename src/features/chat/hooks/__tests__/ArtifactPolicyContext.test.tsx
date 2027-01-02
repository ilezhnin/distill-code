import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useOpenLocalMarkdownLink } from "@/shared/ui/ai-elements/local-link-context";
import { useArtifactViewerStore } from "@/features/chat/stores/artifactViewerStore";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  ArtifactPolicyProvider,
  useArtifactActionsContext,
} from "../ArtifactPolicyContext";

const mockPathExists = vi.fn<(path: string) => Promise<boolean>>();
const mockAllowAssetDirectories = vi.fn<
  (paths: readonly string[]) => Promise<void>
>(async () => {});
const mockAllowAssetFile = vi.fn<(path: string) => Promise<void>>(
  async () => {},
);

const inspect = vi.fn<(path: string) => Promise<"file" | "directory">>();
const mockCheckedOpen = vi.fn<(path: string) => Promise<void>>();

const mockWorktrees = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("@/shared/hooks/useGitState", () => ({
  useGitState: () => ({
    data: {
      worktrees: mockWorktrees.paths.map((path) => ({
        path,
        branch: null,
        isMain: false,
      })),
    },
  }),
}));

vi.mock("@/shared/api/system", () => ({
  localArtifactExists: (path: string) => mockPathExists(path),
  allowAssetDirectories: (paths: readonly string[]) =>
    mockAllowAssetDirectories(paths),
  allowAssetFile: (path: string) => mockAllowAssetFile(path),
  inspectLocalTarget: (path: string) => inspect(path),
  openLocalFileChecked: (path: string) => mockCheckedOpen(path),
}));

function LinkProbe({ href }: { href: string }) {
  const { resolveMarkdownHref } = useArtifactActionsContext();
  const candidate = resolveMarkdownHref(href);

  return (
    <div>
      <span data-testid="link-has-candidate">{String(candidate !== null)}</span>
      <span data-testid="link-path">{candidate?.resolvedPath ?? ""}</span>
      <span data-testid="link-within-cwd">
        {String(candidate?.isWithinSessionCwd ?? false)}
      </span>
    </div>
  );
}

function TrustProbe({ path }: { path: string }) {
  const { isPathWithinTrustedRoots } = useArtifactActionsContext();
  return (
    <span data-testid="path-is-trusted">
      {String(isPathWithinTrustedRoots(path))}
    </span>
  );
}

describe("ArtifactPolicyContext", () => {
  beforeEach(() => {
    mockWorktrees.paths = [];
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,<h1>hello</h1>",
    "vbscript:msgbox(1)",
    "https://example.com/report.md",
    "mailto:hello@example.com",
    "flock://session/session-1",
    "flock:///session/session-1",
    "#anchor",
  ])("does not resolve blocked markdown href %s", (href) => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="/Users/test/app">
        <LinkProbe href={href} />
      </ArtifactPolicyProvider>,
    );

    expect(screen.getByTestId("link-has-candidate")).toHaveTextContent("false");
    expect(screen.getByTestId("link-path")).toHaveTextContent("");
  });

  it("lets the asset scheme serve the chat's own folders once shown", () => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="E:/Projects/game">
        <LinkProbe href="./shot.png" />
      </ArtifactPolicyProvider>,
    );

    expect(mockAllowAssetDirectories).toHaveBeenCalledWith(
      expect.arrayContaining(["E:/Projects/game"]),
    );
  });

  it.each([
    ["E:/Projects/game-winter/.plans/ring.png", "true"],
    ["file:///E:/Projects/game-winter/.plans/ring.png", "true"],
    ["E:/Projects/game-winter-private/ring.png", "false"],
  ])("counts the repository's worktrees as the chat's folders: %s", (path, trusted) => {
    mockWorktrees.paths = ["E:/Projects/game", "E:/Projects/game-winter"];
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="E:/Projects/game">
        <TrustProbe path={path} />
      </ArtifactPolicyProvider>,
    );

    expect(screen.getByTestId("path-is-trusted")).toHaveTextContent(trusted);
    expect(mockAllowAssetDirectories).toHaveBeenCalledWith(
      expect.arrayContaining(["E:/Projects/game-winter"]),
    );
  });

  it.each([
    ["E:/Projects/game/client/ring.png", "true"],
    ["E:/Projects/game-winter/client/ring.png", "true"],
    ["E:/Projects/game/private/ring.png", "false"],
  ])("does not give a chat in a subfolder the repository above it: %s", (path, trusted) => {
    mockWorktrees.paths = ["E:/Projects/game", "E:/Projects/game-winter"];
    render(
      <ArtifactPolicyProvider
        messages={[]}
        sessionCwd="E:/Projects/game/client"
      >
        <TrustProbe path={path} />
      </ArtifactPolicyProvider>,
    );

    expect(screen.getByTestId("path-is-trusted")).toHaveTextContent(trusted);
  });

  it("marks a ..-escaping relative path as not within cwd", () => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="/Users/test/app">
        <LinkProbe href="../../secrets/private.png" />
      </ArtifactPolicyProvider>,
    );

    expect(screen.getByTestId("link-path")).toHaveTextContent(
      "/Users/secrets/private.png",
    );
    expect(screen.getByTestId("link-within-cwd")).toHaveTextContent("false");
  });

  it("does not treat a sibling directory with a shared prefix as within cwd", () => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="/Users/test/app">
        <LinkProbe href="/Users/test/app-secrets/private.png" />
      </ArtifactPolicyProvider>,
    );

    expect(screen.getByTestId("link-within-cwd")).toHaveTextContent("false");
  });

  it.each([
    "file:report.md",
    "file:./report.md",
    "file:../report.md",
    "file:///tmp/report%ZZ.md",
    "file:///tmp/report.md?download=1",
    "file:///tmp/report.md#preview",
  ])("rejects an unsafe file markdown href %s", (href) => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="/Users/test/app">
        <LinkProbe href={href} />
      </ArtifactPolicyProvider>,
    );

    expect(screen.getByTestId("link-has-candidate")).toHaveTextContent("false");
    expect(screen.getByTestId("link-path")).toHaveTextContent("");
  });
});

const mockRevealInFileManager = vi.fn<(path: string) => Promise<void>>();
const mockToastMessage = vi.fn();
let mockArtifactRoot: string | null = null;

vi.mock("@/shared/lib/fileManager", () => ({
  revealInFileManager: (path: string) => mockRevealInFileManager(path),
}));

vi.mock("sonner", () => ({
  toast: {
    message: (...args: unknown[]) => mockToastMessage(...args),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("@/shared/artifacts/useResolvedArtifactRoot", () => ({
  useResolvedArtifactRoot: () => mockArtifactRoot,
}));

function OpenProbe({
  path,
  mode = "external",
}: {
  path: string;
  mode?: "external" | "app" | "markdown";
}) {
  const localLink = useOpenLocalMarkdownLink();
  const { openResolvedPath, openInApp } = useArtifactActionsContext();
  const [error, setError] = useState<string | null>(null);
  const [settled, setSettled] = useState(false);

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (mode === "markdown") return localLink?.(path);
          setSettled(false);
          void (mode === "app" ? openInApp(path) : openResolvedPath(path))
            .then(() => setSettled(true))
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : String(err));
              setSettled(true);
            });
        }}
      >
        open
      </button>
      <span data-testid="open-error">{error ?? ""}</span>
      <span data-testid="open-settled">{String(settled)}</span>
    </div>
  );
}

describe("ArtifactPolicyContext open gate", () => {
  beforeEach(() => {
    mockArtifactRoot = null;
    mockPathExists.mockReset();
    mockPathExists.mockResolvedValue(true);
    mockAllowAssetDirectories.mockReset();
    mockAllowAssetDirectories.mockResolvedValue(undefined);
    mockAllowAssetFile.mockReset();
    mockAllowAssetFile.mockResolvedValue(undefined);
    inspect.mockReset().mockResolvedValue("file");
    useArtifactViewerStore.setState({
      tabsBySession: {},
      activePathBySession: {},
      openBySession: {},
      lastClosedPathBySession: {},
    });
    mockRevealInFileManager.mockReset();
    mockRevealInFileManager.mockResolvedValue(undefined);
    mockToastMessage.mockReset();
    mockCheckedOpen.mockReset();
    useChatSessionStore.setState({ sessions: [] });
  });

  it.each([
    "C:/Users/me/AppData/Local/Temp/report.cmd",
    "C:/Users/me/repo/setup.bat",
    "C:/Users/me/Downloads/report.pdf.lnk",
    "C:/Users/me/repo/notes.PS1",
    "C:/Users/me/repo/tool.exe.",
    "scripts/run.js",
  ])("reveals %s in the file manager instead of running it", async (path) => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path={path} />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );

    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(mockRevealInFileManager).toHaveBeenCalledTimes(1);
    expect(mockToastMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("open-error")).toHaveTextContent("");
  });

  // A file the agent wrote into the session cwd is inside the trusted roots,
  // so nothing else in the gate would stop it: these types must be refused by
  // the file type check itself.
  it.each([
    "add.xll",
    "launch.wsb",
    "sheet.xlsm",
    "solution.sln",
    "folder.lnk",
    "report.exe.pdf",
    "report.pdf.exe",
    "data.unknown",
    "summary.py",
    "helper.pyw",
    "tool.jar",
    "console.msc",
    "share.scf",
    "theme.settingcontent-ms",
    "recent.library-ms",
    "manual.chm",
    "runner.sct",
    "runner.wsc",
    "patch.mst",
    "app.appinstaller",
    "wizard.diagcab",
    // Git for Windows runs these in Git Bash on a stock install.
    "setup.sh",
    "module.pyc",
    "task.rb",
    "macro.ahk",
    "look.theme",
    "found.search-ms",
    "patch.msu",
    // A name that is nothing but the extension is still that type.
    ".bat",
    ".cmd",
    // An alternate-data-stream suffix hides the real extension from the
    // extension check.
    "payload.exe::$DATA",
    "summary.py:extra",
    // A stream suffix on an otherwise ordinary name is not a document either.
    "notes.txt::$DATA",
  ])("reveals the run-on-open type %s written inside the cwd", async (name) => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path={name} />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );

    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(mockRevealInFileManager).toHaveBeenCalledWith(
      `C:/Users/me/repo/${name}`,
    );
    expect(screen.getByTestId("open-error")).toHaveTextContent("");
  });

  // Asked to open `gradlew`, the Windows shell starts the `gradlew.bat`
  // beside it. Nothing here can see the sibling, so a file the shell reads no
  // extension off never reaches the shell.
  it.each([
    "gradlew",
    "NOTES",
    "node_modules/.bin/tsc",
    "LICENSE.",
    "run.x y",
  ])("reveals the file %s, whose name has no extension", async (name) => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path={name} />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );

    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(mockRevealInFileManager).toHaveBeenCalledWith(
      `C:/Users/me/repo/${name}`,
    );
    expect(mockToastMessage).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("open-error")).toHaveTextContent("");
  });

  it("reveals an ordinary folder and never hands it to the default verb", async () => {
    inspect.mockResolvedValue("directory");
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path="docs/reports" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(mockRevealInFileManager).toHaveBeenCalledWith(
        "C:/Users/me/repo/docs/reports",
      ),
    );
    expect(mockCheckedOpen).not.toHaveBeenCalled();
  });

  it("does not open what it cannot tell from a file", async () => {
    inspect.mockRejectedValue(new Error("redirected"));
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path="redirected.pdf" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );

    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(mockRevealInFileManager).not.toHaveBeenCalled();
    expect(screen.getByTestId("open-error")).not.toBeEmptyDOMElement();
  });

  it.each([
    "app",
    "external",
    "markdown",
  ] as const)("audit_l_1_control prefers a real local image in the viewer via %s", async (mode) => {
    render(
      <ArtifactPolicyProvider
        sessionId="viewer"
        messages={[]}
        sessionCwd="C:/repo"
      >
        <OpenProbe path="pic.png" mode={mode} />
      </ArtifactPolicyProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(
        useArtifactViewerStore.getState().openBySession.viewer?.resolvedPath,
      ).toBe("C:/repo/pic.png"),
    );
    expect(mockCheckedOpen).not.toHaveBeenCalled();
  });

  it.each([
    "app",
    "external",
    "markdown",
  ] as const)("audit_l_1_regression does not launch a double extension outside the workspace via %s", async (mode) => {
    render(
      <ArtifactPolicyProvider
        sessionId="viewer"
        messages={[]}
        sessionCwd="C:/repo"
      >
        <OpenProbe path="D:/other/start.lnk.pdf" mode={mode} />
      </ArtifactPolicyProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(mockRevealInFileManager).toHaveBeenCalledWith(
        "D:/other/start.lnk.pdf",
      ),
    );
    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(
      useArtifactViewerStore.getState().openBySession.viewer,
    ).toBeUndefined();
  });

  it("asks before opening a document outside every known root, and opens on confirm", async () => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path="D:/elsewhere/report.pdf" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("D:/elsewhere/report.pdf");
    expect(mockCheckedOpen).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() =>
      expect(mockCheckedOpen).toHaveBeenCalledWith("D:/elsewhere/report.pdf"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );
    expect(screen.getByTestId("open-error")).toHaveTextContent("");
  });

  it("grants single-file asset access after confirming an image outside trusted roots", async () => {
    let resolveAllow!: () => void;
    mockAllowAssetFile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveAllow = resolve;
        }),
    );

    render(
      <ArtifactPolicyProvider
        sessionId="viewer"
        messages={[]}
        sessionCwd="E:/Projects/game"
      >
        <OpenProbe path="D:/Artifacts/game/shot.png" mode="markdown" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("D:/Artifacts/game/shot.png");
    expect(mockAllowAssetFile).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole("button", { name: "Open" }));
    await waitFor(() =>
      expect(mockAllowAssetFile).toHaveBeenCalledWith(
        "D:/Artifacts/game/shot.png",
      ),
    );
    // Viewer waits for the asset scope grant before opening so <img> never races a 403.
    expect(
      useArtifactViewerStore.getState().openBySession.viewer,
    ).toBeUndefined();

    resolveAllow();
    await waitFor(() =>
      expect(
        useArtifactViewerStore.getState().openBySession.viewer?.resolvedPath,
      ).toBe("D:/Artifacts/game/shot.png"),
    );
    expect(mockAllowAssetDirectories).not.toHaveBeenCalledWith(
      expect.arrayContaining(["D:/Artifacts/game"]),
    );
  });

  it("does not open the viewer when single-file asset access is refused", async () => {
    mockAllowAssetFile.mockRejectedValueOnce(
      new Error("This folder belongs to the plugin host"),
    );

    render(
      <ArtifactPolicyProvider
        sessionId="viewer"
        messages={[]}
        sessionCwd="E:/Projects/game"
      >
        <OpenProbe path="D:/Artifacts/game/shot.png" mode="app" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Open" }));

    await waitFor(() =>
      expect(screen.getByTestId("open-error")).toHaveTextContent(
        "This folder belongs to the plugin host",
      ),
    );
    expect(
      useArtifactViewerStore.getState().openBySession.viewer,
    ).toBeUndefined();
  });

  it("does not request single-file asset access for trusted images or non-image files", async () => {
    render(
      <ArtifactPolicyProvider
        sessionId="viewer"
        messages={[]}
        sessionCwd="E:/Projects/game"
      >
        <OpenProbe path="E:/Projects/game/shot.png" mode="app" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(
        useArtifactViewerStore.getState().openBySession.viewer?.resolvedPath,
      ).toBe("E:/Projects/game/shot.png"),
    );
    expect(mockAllowAssetFile).not.toHaveBeenCalled();
    expect(mockAllowAssetDirectories).toHaveBeenCalledWith(
      expect.arrayContaining(["E:/Projects/game"]),
    );
  });

  it("opens a confirmed text file outside trusted roots without requesting asset file access", async () => {
    render(
      <ArtifactPolicyProvider
        sessionId="viewer"
        messages={[]}
        sessionCwd="E:/Projects/game"
      >
        <OpenProbe path="D:/Artifacts/game/report.xml" mode="app" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Open" }));

    await waitFor(() =>
      expect(
        useArtifactViewerStore.getState().openBySession.viewer?.resolvedPath,
      ).toBe("D:/Artifacts/game/report.xml"),
    );
    expect(mockAllowAssetFile).not.toHaveBeenCalled();
  });

  it("does not open a document outside every known root when the user cancels", async () => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path="../secrets/report.pdf" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));

    const dialog = await screen.findByRole("dialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );
    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId("open-error")).toHaveTextContent("");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it.each([
    "\\\\attacker\\share\\x.md",
    "//attacker/share/x.md",
    "file://attacker/share/x.md",
  ])("never probes or opens the UNC target %s", async (path) => {
    render(
      <ArtifactPolicyProvider messages={[]} sessionCwd="C:/Users/me/repo">
        <OpenProbe path={path} />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(screen.getByTestId("open-settled")).toHaveTextContent("true"),
    );

    // The SMB/NTLM handshake happens on the `path_exists` call, so that call
    // is what must not be made — being blocked at `mockCheckedOpen` would be too late.
    expect(inspect).not.toHaveBeenCalled();
    expect(mockPathExists).not.toHaveBeenCalled();
    expect(mockCheckedOpen).not.toHaveBeenCalled();
    expect(mockRevealInFileManager).not.toHaveBeenCalled();
  });

  it("clears the retry debounce when opening fails or the user cancels confirmation", async () => {
    mockCheckedOpen.mockRejectedValueOnce(new Error("OS busy"));
    render(
      <ArtifactPolicyProvider
        sessionId="s-retry"
        messages={[]}
        sessionCwd="C:/Users/me/repo"
      >
        <OpenProbe path="docs/notes.pdf" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() =>
      expect(screen.getByTestId("open-error")).toHaveTextContent("OS busy"),
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() => expect(mockCheckedOpen).toHaveBeenCalledTimes(2));
  });

  it("resets debounce state when the provider session identity changes without remounting", async () => {
    const view = render(
      <ArtifactPolicyProvider
        sessionId="s-one"
        messages={[]}
        sessionCwd="C:/Users/me/repo"
      >
        <OpenProbe path="docs/notes.pdf" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() => expect(mockCheckedOpen).toHaveBeenCalledTimes(1));

    view.rerender(
      <ArtifactPolicyProvider
        sessionId="s-two"
        messages={[]}
        sessionCwd="C:/Users/me/repo"
      >
        <OpenProbe path="docs/notes.pdf" />
      </ArtifactPolicyProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "open" }));
    await waitFor(() => expect(mockCheckedOpen).toHaveBeenCalledTimes(2));
  });
});
