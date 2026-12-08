import { createZipBytes } from "../../docs/lib/zip.js";

export function createZipBuffer(entries) {
  const u8 = createZipBytes(entries);
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
}
