import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LocalMarkdownLinkProvider } from "@/shared/ui/ai-elements/local-link-context";
import { MarkdownImage } from "../MarkdownImage";

const mocks = vi.hoisted(() => ({
  resolveMarkdownHref: vi.fn(),
  pathExists: vi.fn<(path: string) => Promise<boolean>>(),
  isPathWithinTrustedRoots: vi.fn<(path: string) => boolean>(),
  ensureAssetAccess: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, scheme: string) => `${scheme}://${path}`,
}));

vi.mock("@/features/chat/hooks/ArtifactPolicyContext", () => ({
  useArtifactActionsContext: () => ({
    resolveMarkdownHref: mocks.resolveMarkdownHref,
    pathExists: mocks.pathExists,
    isPathWithinTrustedRoots: mocks.isPathWithinTrustedRoots,
    ensureAssetAccess: mocks.ensureAssetAccess,
  }),
}));

vi.mock("@/features/chat/ui/ClickableImage", () => ({
  ClickableImage: ({ src, alt }: { src: string; alt: string }) => (
    <img data-testid="clickable-image" src={src} alt={alt} />
  ),
}));

describe("MarkdownImage", () => {
  beforeEach(() => {
    mocks.resolveMarkdownHref.mockReset();
    mocks.pathExists.mockReset();
    mocks.isPathWithinTrustedRoots.mockReset();
    mocks.isPathWithinTrustedRoots.mockReturnValue(false);
  });

  it("renders an eligible local image via the asset: scheme by default", async () => {
    mocks.resolveMarkdownHref.mockReturnValue({
      rawPath: "./puppy.jpg",
      resolvedPath: "/work/puppy.jpg",
      isWithinSessionCwd: true,
    });
    mocks.pathExists.mockResolvedValue(true);

    render(<MarkdownImage src="./puppy.jpg" alt="puppy" />);

    const img = await screen.findByTestId("clickable-image");
    expect(img.getAttribute("src")).toBe("asset:///work/puppy.jpg");
    expect(img.getAttribute("alt")).toBe("puppy");
    expect(mocks.pathExists).toHaveBeenCalledWith("/work/puppy.jpg");
  });

  it("links to a local image it may not show instead of drawing a broken one", () => {
    mocks.resolveMarkdownHref.mockReturnValue({
      rawPath: "/elsewhere/ring.png",
      resolvedPath: "/elsewhere/ring.png",
      isWithinSessionCwd: false,
    });
    const opened: string[] = [];

    const { container } = render(
      <LocalMarkdownLinkProvider value={(href) => opened.push(href)}>
        <MarkdownImage src="/elsewhere/ring.png" alt="The ring" />
        <MarkdownImage src="/elsewhere/ring.png" alt="" />
      </LocalMarkdownLinkProvider>,
    );

    expect(container.querySelector("img")).toBeNull();
    screen.getByRole("link", { name: "The ring" }).click();
    // Without words of its own it goes by the name of the file.
    screen.getByRole("link", { name: "ring.png" }).click();
    expect(opened).toEqual(["/elsewhere/ring.png", "/elsewhere/ring.png"]);
  });

  it("leaves a remote image to the browser", () => {
    render(<MarkdownImage src="https://example.com/ring.png" alt="Ring" />);
    expect(screen.getByAltText("Ring").getAttribute("src")).toBe(
      "https://example.com/ring.png",
    );
  });

  it("does not rescue a path resolved outside the chat's folders", () => {
    mocks.resolveMarkdownHref.mockReturnValue({
      rawPath: "../../secret.png",
      resolvedPath: "/secret.png",
      isWithinSessionCwd: false,
    });
    mocks.isPathWithinTrustedRoots.mockReturnValue(false);
    mocks.pathExists.mockResolvedValue(true);

    render(<MarkdownImage src="../../secret.png" alt="escape" />);

    // Paths outside the session cwd, attached workspaces, and artifact root
    // are rejected before any existence check.
    expect(mocks.pathExists).not.toHaveBeenCalled();
    expect(screen.queryByTestId("clickable-image")).toBeNull();
    expect(screen.queryByAltText("escape")).toBeNull();
  });

  it("rescues a path outside cwd when it sits in a trusted chat folder", async () => {
    mocks.resolveMarkdownHref.mockReturnValue({
      rawPath: "/work/assets/puppy.jpg",
      resolvedPath: "/work/assets/puppy.jpg",
      isWithinSessionCwd: false,
    });
    mocks.isPathWithinTrustedRoots.mockReturnValue(true);
    mocks.pathExists.mockResolvedValue(true);

    render(<MarkdownImage src="/work/assets/puppy.jpg" alt="puppy" />);

    const img = await screen.findByTestId("clickable-image");
    expect(img.getAttribute("src")).toBe("asset:///work/assets/puppy.jpg");
    expect(mocks.pathExists).toHaveBeenCalledWith("/work/assets/puppy.jpg");
  });

  it("clears the stale image when src switches to a new local image", async () => {
    mocks.resolveMarkdownHref.mockImplementation((href: string) => ({
      rawPath: href,
      resolvedPath: `/work/${href}`,
      isWithinSessionCwd: true,
    }));
    // First image resolves immediately; second stays pending so the stale
    // first image can be checked while the new existence check is in flight.
    let resolveSecond: ((value: boolean) => void) | undefined;
    mocks.pathExists.mockResolvedValueOnce(true).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveSecond = resolve;
        }),
    );

    const { rerender } = render(<MarkdownImage src="a.png" alt="first" />);
    const first = await screen.findByTestId("clickable-image");
    expect(first.getAttribute("src")).toBe("asset:///work/a.png");

    rerender(<MarkdownImage src="b.png" alt="second" />);

    await waitFor(() => {
      expect(screen.queryByTestId("clickable-image")).toBeNull();
    });

    resolveSecond?.(true);
    const second = await screen.findByTestId("clickable-image");
    expect(second.getAttribute("src")).toBe("asset:///work/b.png");
  });

  // `http://asset.localhost/<encoded path>` names a local file while looking
  // remote. Markdown can spell one directly, and the asset scope the webview
  // enforces covers all of $HOME, so it gets the same scoping as `./photo.png`
  // instead of being passed to the browser as a remote URL.
  describe("asset: URLs in Markdown", () => {
    const privateAssetSrc =
      "http://asset.localhost/C%3A%2FUsers%2Fme%2FPictures%2Fprivate.png";

    it("renders nothing for an asset url outside the chat's folders", () => {
      mocks.isPathWithinTrustedRoots.mockReturnValue(false);
      mocks.pathExists.mockResolvedValue(true);

      const { container } = render(
        <MarkdownImage src={privateAssetSrc} alt="private" />,
      );

      expect(mocks.isPathWithinTrustedRoots).toHaveBeenCalledWith(
        "C:/Users/me/Pictures/private.png",
      );
      // Neither the rescued image nor a plain <img> that the webview would
      // fetch anyway.
      expect(screen.queryByTestId("clickable-image")).toBeNull();
      expect(container.querySelector("img")).toBeNull();
      expect(mocks.pathExists).not.toHaveBeenCalled();
      // The asset URL is local, so it never goes through the Markdown-href
      // resolution used for relative destinations.
      expect(mocks.resolveMarkdownHref).not.toHaveBeenCalled();
    });
  });
});
