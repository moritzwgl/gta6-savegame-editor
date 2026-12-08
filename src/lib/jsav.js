import {
  isLosslessInt64,
  parseJsav,
  parseLosslessJson,
  searchJsavBlocks,
  serializeJsav as serializeJsavBytes,
  stringifyLosslessJson,
} from "../../docs/lib/jsav.js";

export { isLosslessInt64, parseJsav, parseLosslessJson, searchJsavBlocks, stringifyLosslessJson };

export function serializeJsav(jsav) {
  const u8 = serializeJsavBytes(jsav);
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
}
