import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dimensionsForProviderHistory,
  resizeImage,
  sniffAcceptedImageMimeType,
} from "../resizeImage";

const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46];
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GIF_HEADER = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const WEBP_HEADER = [
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
];

function bytes(values: number[]): Uint8Array {
  return new Uint8Array(values);
}

describe("sniffAcceptedImageMimeType", () => {
  it("identifies JPEG, PNG, GIF, and WEBP magic bytes and rejects unknown payloads", () => {
    expect(sniffAcceptedImageMimeType(bytes(JPEG_HEADER))).toBe("image/jpeg");
    expect(sniffAcceptedImageMimeType(bytes(PNG_HEADER))).toBe("image/png");
    expect(sniffAcceptedImageMimeType(bytes(GIF_HEADER))).toBe("image/gif");
    expect(sniffAcceptedImageMimeType(bytes(WEBP_HEADER))).toBe("image/webp");
    expect(
      sniffAcceptedImageMimeType(bytes([0x00, 0x01, 0x02])),
    ).toBeUndefined();
  });
});

describe("dimensionsForProviderHistory", () => {
  it("keeps images at the many-image request limit unchanged", () => {
    expect(dimensionsForProviderHistory(2_000, 1_500)).toEqual({
      width: 2_000,
      height: 1_500,
    });
  });

  it("scales a 2048px screenshot down to the 2000px multi-image provider limit", () => {
    expect(dimensionsForProviderHistory(2_048, 1_338)).toEqual({
      width: 2_000,
      height: 1_307,
    });
    expect(dimensionsForProviderHistory(1_731, 2_048)).toEqual({
      width: 1_690,
      height: 2_000,
    });
  });
});

describe("resizeImage", () => {
  const originalImage = globalThis.Image;
  const originalCreateElement = document.createElement.bind(document);
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  let sourceWidth = 0;
  let sourceHeight = 0;
  let canvas: HTMLCanvasElement;
  let drawImage: ReturnType<typeof vi.fn>;
  let toDataURL: ReturnType<typeof vi.fn>;

  function imageBlob(): Blob {
    const source = Uint8Array.from(PNG_HEADER);
    const blob = new Blob([source.buffer], { type: "image/png" });
    Object.defineProperty(blob, "arrayBuffer", {
      value: async () => source.buffer,
    });
    const originalSlice = blob.slice.bind(blob);
    Object.defineProperty(blob, "slice", {
      value: (...args: Parameters<Blob["slice"]>) => {
        const slice = originalSlice(...args);
        const slicedSource = source.slice(args[0] ?? 0, args[1]);
        Object.defineProperty(slice, "arrayBuffer", {
          value: async () => slicedSource.buffer,
        });
        return slice;
      },
    });
    return blob;
  }

  beforeEach(() => {
    class MockImage {
      width = sourceWidth;
      height = sourceHeight;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      set src(_value: string) {
        this.width = sourceWidth;
        this.height = sourceHeight;
        queueMicrotask(() => this.onload?.());
      }
    }

    drawImage = vi.fn();
    toDataURL = vi.fn(() => "data:image/png;base64,cmVzaXplZA==");
    canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toDataURL,
    } as unknown as HTMLCanvasElement;

    globalThis.Image = MockImage as unknown as typeof Image;
    URL.createObjectURL = vi.fn(() => "blob:mock-image");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(document, "createElement").mockImplementation(((
      tagName: string,
    ) =>
      tagName === "canvas"
        ? canvas
        : originalCreateElement(tagName)) as typeof document.createElement);
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it("re-encodes a 2048px screenshot down to 2000px", async () => {
    sourceWidth = 2_048;
    sourceHeight = 1_338;

    const result = await resizeImage(imageBlob());

    expect(canvas.width).toBe(2_000);
    expect(canvas.height).toBe(1_307);
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      2_000,
      1_307,
    );
    expect(result).toEqual({
      base64: "cmVzaXplZA==",
      mimeType: "image/png",
    });
  });

  it("passes through an accepted image already at 2000px without canvas re-encode", async () => {
    sourceWidth = 2_000;
    sourceHeight = 1_200;

    const result = await resizeImage(imageBlob());

    expect(drawImage).not.toHaveBeenCalled();
    expect(result.mimeType).toBe("image/png");
  });
});
