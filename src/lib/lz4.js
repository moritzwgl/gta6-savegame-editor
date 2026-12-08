import {
  lz4CompressBlock as lz4CompressBytes,
  lz4DecompressBlock as lz4DecompressBytes,
} from "../../docs/lib/lz4.js";

function toNodeBuf(u8) {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
}

export function lz4DecompressBlock(src, maxOut) {
  return toNodeBuf(lz4DecompressBytes(src, maxOut));
}

export function lz4CompressBlock(src) {
  return toNodeBuf(lz4CompressBytes(src));
}
