import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LocalImageLinkPreviews } from "../LocalImageLinkPreviews";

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

describe("LocalImageLinkPreviews", () => {
  beforeEach(() => {
    mocks.resolveMarkdownHref.mockReset();
    mocks.pathExists.mockReset();
    mocks.isPathWithinTrustedRoots.mockReset();
    mocks.isPathWithinTrustedRoots.mockReturnValue(false);
    mocks.resolveMarkdownHref.mockImplementation((href: string) =>
      href.startsWith("/outside/")
        ? { rawPath: href, resolvedPath: href, isWithinSessionCwd: false }
        : {
            rawPath: href,
            resolvedPath: `/work/${href}`,
            isWithinSessionCwd: true,
          },
    );
  });

  it("previews the existing images a reply links to, with captions", async () => {
    mocks.pathExists.mockImplementation(
      async (path) => path !== "/work/shots/missing.png",
    );

    render(
      <LocalImageLinkPreviews text="[Volley](shots/volley.jpg) · [Gone](shots/missing.png) · [Report](report.md)" />,
    );

    const images = await screen.findAllByTestId("clickable-image");
    expect(images).toHaveLength(1);
    expect(images[0].getAttribute("src")).toBe(
      "asset:///work/shots/volley.jpg",
    );
    expect(images[0].getAttribute("alt")).toBe("Volley");
    expect(screen.getByText("Volley").tagName).toBe("FIGCAPTION");
    expect(mocks.pathExists).not.toHaveBeenCalledWith("/work/report.md");
  });

  it("shows no preview for an image outside the chat's folders", async () => {
    mocks.pathExists.mockResolvedValue(true);

    const { container } = render(
      <LocalImageLinkPreviews text="[Private](/outside/private.png)" />,
    );

    await waitFor(() => {
      expect(mocks.isPathWithinTrustedRoots).toHaveBeenCalledWith(
        "/outside/private.png",
      );
    });
    expect(mocks.pathExists).not.toHaveBeenCalled();
    expect(container.querySelector("img")).toBeNull();
  });

  it("renders nothing for a reply without image links", () => {
    const { container } = render(
      <LocalImageLinkPreviews text="Done, see [notes](notes.md)." />,
    );
    expect(container.firstChild).toBeNull();
  });
});
