import { inflateRawSync } from 'node:zlib';
import { crc32 } from '../src/core.js';

// Reads the archive through its central directory and verifies every checksum.
export function unzip(bytes) {
  const b = Buffer.from(bytes);
  const end = b.length - 22;
  if (b.readUInt32LE(end) !== 0x06054b50) throw Error('Not a ZIP file');
  const files = new Map();
  let at = b.readUInt32LE(end + 16);
  for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
    const [method, crc, size, nameLength, offset] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 16), b.readUInt32LE(at + 20), b.readUInt16LE(at + 28), b.readUInt32LE(at + 42)];
    const name = b.toString('utf8', at + 46, at + 46 + nameLength);
    const start = offset + 30 + b.readUInt16LE(offset + 26) + b.readUInt16LE(offset + 28);
    const raw = b.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(raw) : raw;
    if (crc32(data) !== crc) throw Error('Bad checksum: ' + name);
    files.set(name, data);
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return files;
}
