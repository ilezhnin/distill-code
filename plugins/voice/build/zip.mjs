// The part of the zip format a package needs: plain files, stored as they are.
// Without compression and with a fixed date, equal files give equal bytes with
// every version of Node.

import { crc32 } from "node:zlib";

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const VERSION = 20;
const UTF8_NAMES = 0x0800;
/** 1 January 1980, the first date the format knows. */
const DATE = 0x0021;
const END_SIZE = 22;

/** The fields both headers of a file share. */
function describe(name, data) {
  const fields = Buffer.alloc(26);
  fields.writeUInt16LE(VERSION, 0);
  fields.writeUInt16LE(UTF8_NAMES, 2);
  fields.writeUInt16LE(DATE, 8);
  fields.writeUInt32LE(crc32(data), 10);
  fields.writeUInt32LE(data.length, 14);
  fields.writeUInt32LE(data.length, 18);
  fields.writeUInt16LE(name.length, 22);
  return fields;
}

const uint16 = (value) => Buffer.from(Uint16Array.of(value).buffer);
const uint32 = (value) => Buffer.from(Uint32Array.of(value).buffer);

/** @param {[string, Buffer][]} files Names with "/", in the order to write. */
export function writeZip(files) {
  const body = [];
  const directory = [];
  let offset = 0;
  for (const [path, data] of files) {
    const name = Buffer.from(path);
    const fields = describe(name, data);
    body.push(uint32(LOCAL), fields, name, data);
    directory.push(
      uint32(CENTRAL),
      uint16(VERSION),
      fields,
      Buffer.alloc(10), // comment, disk and attributes: none
      uint32(offset),
      name,
    );
    offset += 4 + fields.length + name.length + data.length;
  }
  const central = Buffer.concat(directory);
  const count = uint16(files.length);
  return Buffer.concat([
    ...body,
    central,
    uint32(END),
    Buffer.alloc(4),
    count,
    count,
    uint32(central.length),
    uint32(offset),
    uint16(0),
  ]);
}

/** Reads what `writeZip` wrote. Anything else is refused, not guessed at. */
export function readZip(bytes) {
  const check = (valid) => {
    if (!valid) throw new Error("This is not a package this builder made.");
  };
  const end = bytes.length - END_SIZE;
  check(end >= 0 && bytes.readUInt32LE(end) === END);
  const files = new Map();
  let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left > 0; left -= 1) {
    check(
      bytes.readUInt32LE(at) === CENTRAL && bytes.readUInt16LE(at + 10) === 0,
    );
    const crc = bytes.readUInt32LE(at + 16);
    const size = bytes.readUInt32LE(at + 24);
    const nameSize = bytes.readUInt16LE(at + 28);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameSize);
    check(bytes.readUInt32LE(local) === LOCAL && !files.has(name));
    const data = bytes.subarray(local + 30 + nameSize).subarray(0, size);
    check(data.length === size && crc32(data) === crc);
    files.set(name, data);
    at += 46 + nameSize;
  }
  check(at === end);
  return files;
}
