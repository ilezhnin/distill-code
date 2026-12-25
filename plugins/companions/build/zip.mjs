// Writes and reads the small zip files that packages are. Node has no zip of its
// own. The same files always give the same bytes: the order is the caller's and
// every entry has the same date.

import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_BYTES = 22;
const DEFLATE = 8;
/** 1980-01-01, the first day that a zip can name. */
const DATE = 0x21;

/**
 * @param {[name: string, content: Buffer][]} files Names in ASCII.
 * @returns {Buffer}
 */
export function writeZip(files) {
  const entries = [];
  const directory = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = deflateRawSync(content, { level: 9 });
    const names = Buffer.from(name, "ascii");
    // From "version needed" to "extra length", the same in both headers.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0);
    shared.writeUInt16LE(DEFLATE, 4);
    shared.writeUInt16LE(DATE, 8);
    shared.writeUInt32LE(crc32(content), 10);
    shared.writeUInt32LE(data.length, 14);
    shared.writeUInt32LE(content.length, 18);
    shared.writeUInt16LE(names.length, 22);
    entries.push(uint32(LOCAL), shared, names, data);

    const madeBy = Buffer.from([20, 0]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    directory.push(uint32(CENTRAL), madeBy, shared, rest, names);
    offset += 4 + shared.length + names.length + data.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(END_BYTES);
  end.writeUInt32LE(END, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...entries, central, end]);
}

function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

/**
 * Reads a zip without a comment, such as `writeZip` makes.
 * @param {Buffer} zip
 * @returns {[name: string, content: Buffer][]}
 */
export function readZip(zip) {
  const end = zip.length - END_BYTES;
  if (end < 0 || zip.readUInt32LE(end) !== END) throw new Error("Not a zip.");
  const files = [];
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    if (zip.readUInt32LE(at) !== CENTRAL) throw new Error("A damaged zip.");
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extra = zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
    const start =
      local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + packed);
    if (method !== 0 && method !== DEFLATE) throw new Error("Unknown method.");
    const content = method === DEFLATE ? inflateRawSync(data) : data;
    if (crc32(content) !== zip.readUInt32LE(at + 16)) {
      throw new Error(`${name} is damaged.`);
    }
    files.push([name, content]);
    at += 46 + nameLength + extra;
  }
  return files;
}
