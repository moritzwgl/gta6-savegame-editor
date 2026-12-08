import fs from "node:fs";
import path from "node:path";
import {
  computeSarcTrailer as computeSarcTrailerBytes,
  parseKeysJson,
  pkcs7Pad as pkcs7PadBytes,
  pkcs7Unpad as pkcs7UnpadBytes,
  sha256FromMidstate as sha256FromMidstateBytes,
  tfitAesBlock,
  tfitAesCtr as tfitAesCtrBytes,
  verifySarcTrailer,
} from "../../docs/lib/cryptoCore.js";

function toNodeBuf(u8) {
  return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
}

export { tfitAesBlock, verifySarcTrailer, parseKeysJson };

export function loadKeys(keysPath = path.resolve(process.cwd(), ".gtavi-keys.json")) {
  if (!fs.existsSync(keysPath)) {
    throw new Error(
      `Key file not found at ${keysPath}. Provide your own compatible .gtavi-keys.json file.`
    );
  }
  const raw = JSON.parse(fs.readFileSync(keysPath, "utf8"));
  const keys = parseKeysJson(raw);
  return {
    ...keys,
    iv: toNodeBuf(keys.iv),
    inBox: keys.inBox.map(toNodeBuf),
    outBox: keys.outBox.map(toNodeBuf),
  };
}

export function tfitAesCtr(data, keys) {
  return toNodeBuf(tfitAesCtrBytes(data, keys));
}

export function pkcs7Pad(buf, blockSize = 16) {
  return toNodeBuf(pkcs7PadBytes(buf, blockSize));
}

export function pkcs7Unpad(buf, blockSize = 16) {
  return toNodeBuf(pkcs7UnpadBytes(buf, blockSize));
}

export function sha256FromMidstate(initH, prefixBytes, msg) {
  return toNodeBuf(sha256FromMidstateBytes(initH, prefixBytes, msg));
}

export function computeSarcTrailer(file0WithoutTrailer, keys) {
  return toNodeBuf(computeSarcTrailerBytes(file0WithoutTrailer, keys));
}
