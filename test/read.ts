import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

/** A gzipped file in public/data. */
export function readUnzipped(name: string): ArrayBuffer {
  const file = gunzipSync(readFileSync(`public/data/${name}`));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}
