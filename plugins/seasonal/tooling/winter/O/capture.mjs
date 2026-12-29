import assert from "node:assert/strict";
import { crc32, deflateSync, inflateSync } from "node:zlib";

function chunk(type, bytes) {
  const result = Buffer.alloc(12 + bytes.length);
  result.writeUInt32BE(bytes.length);
  result.write(type, 4);
  bytes.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

// Chromium 159 can round the last row of radial gradients differently on
// repaint. Keep the artwork a full raster tile (256 device pixels) away from
// the lower viewport edge. Playwright's clip reintroduces the edge at capture.
export async function capture(page, { width, height }, density) {
  const viewport = page.viewportSize();
  const padded = viewport.height;
  assert.equal(width, viewport.width);
  assert((padded - height) * density >= 256, "Atlas exceeds padded viewport");
  await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    if (document.getAnimations().length)
      throw Error("Ornament atlas still moving");
  });
  const png = await page.screenshot({ omitBackground: true });
  const header = Buffer.from(png.subarray(16, 29));
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  assert.equal(header.readUInt32BE(), width * density);
  assert.equal(header.readUInt32BE(4), padded * density);
  assert.deepEqual([...header.subarray(8)], [8, 6, 0, 0, 0]);

  // PNG filters depend only on the current and previous rows. Keeping the
  // prefix preserves every RGBA value, even in nearly transparent pixels.
  const parts = [];
  let at = 33;
  while (at < png.length - 12) {
    const end = at + 8 + png.readUInt32BE(at);
    assert.equal(png.toString("ascii", at + 4, at + 8), "IDAT");
    parts.push(png.subarray(at + 8, end));
    at = end + 4;
  }
  assert.equal(at, png.length - 12);
  assert.equal(png.toString("ascii", at + 4, at + 8), "IEND");
  const stride = 1 + 4 * width * density;
  const maxOutputLength = stride * padded * density;
  const rows = inflateSync(Buffer.concat(parts), { maxOutputLength });
  assert.equal(rows.length, maxOutputLength);
  header.writeUInt32BE(height * density, 4);
  return Buffer.concat([
    png.subarray(0, 8),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows.subarray(0, stride * height * density))),
    png.subarray(at),
  ]);
}
