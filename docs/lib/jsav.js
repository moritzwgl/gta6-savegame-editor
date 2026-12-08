import { asciiDecode, asciiEncode, concatBytes, readU32LE, utf8Decode, utf8Encode, writeU32LE } from "./bytes.js";
import { resolveHashName } from "./hashes.js";

const JSAV_MAGIC = "JSAV";
const JSAV_PREFIX = utf8Encode('{"CodeSaveBlocks":[\r\n');
const JSAV_MIDDLE = utf8Encode('],\r\n"ScriptSaveBlocks":[\r\n');
const JSAV_SUFFIX = utf8Encode("]\r\n}");
const JSAV_SEP = utf8Encode(",\r\n");

let HAS_LOSSLESS_NATIVE = false;
try {
  let sawSource = false;
  JSON.parse("9007199254740993", (_k, v, ctx) => {
    if (ctx && typeof ctx.source === "string") sawSource = true;
    return v;
  });
  HAS_LOSSLESS_NATIVE = sawSource && typeof JSON.rawJSON === "function";
} catch {
  HAS_LOSSLESS_NATIVE = false;
}

const MAX_SAFE_BI = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BI = BigInt(Number.MIN_SAFE_INTEGER);

export function isLosslessInt64(val) {
  return (
    val !== null &&
    typeof val === "object" &&
    !Array.isArray(val) &&
    typeof val.$int64 === "string" &&
    Object.keys(val).length === 1 &&
    /^-?\d+$/.test(val.$int64)
  );
}

function wrapLargeIntegersFallback(jsonText) {
  let out = "";
  let i = 0;
  const n = jsonText.length;
  while (i < n) {
    const ch = jsonText[i];
    if (ch === '"') {
      const start = i++;
      while (i < n) {
        if (jsonText[i] === "\\") i += 2;
        else if (jsonText[i] === '"') {
          i++;
          break;
        } else i++;
      }
      out += jsonText.slice(start, i);
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "-" && i + 1 < n && jsonText[i + 1] >= "0" && jsonText[i + 1] <= "9")) {
      const start = i;
      if (ch === "-") i++;
      while (i < n && jsonText[i] >= "0" && jsonText[i] <= "9") i++;
      const next = i < n ? jsonText[i] : "";
      const token = jsonText.slice(start, i);
      if (next !== "." && next !== "e" && next !== "E" && token.length >= 16) {
        const bi = BigInt(token);
        if (bi > MAX_SAFE_BI || bi < MIN_SAFE_BI) {
          out += `{"$int64":"${token}"}`;
          continue;
        }
      }
      out += token;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Parse JSON while preserving signed/unsigned 64-bit integers outside MAX_SAFE_INTEGER
 * as `{ $int64: "<decimal>" }` markers.
 */
export function parseLosslessJson(rawText) {
  if (HAS_LOSSLESS_NATIVE) {
    return JSON.parse(rawText, (_key, value, ctx) => {
      if (typeof value === "number" && ctx?.source && /^-?\d+$/.test(ctx.source)) {
        const bi = BigInt(ctx.source);
        if (bi > MAX_SAFE_BI || bi < MIN_SAFE_BI) {
          return { $int64: ctx.source };
        }
      }
      return value;
    });
  }
  return JSON.parse(wrapLargeIntegersFallback(rawText));
}

/**
 * Serialize JSON while emitting `{ $int64: "<decimal>" }` markers verbatim.
 */
export function stringifyLosslessJson(obj, space) {
  if (HAS_LOSSLESS_NATIVE) {
    return JSON.stringify(
      obj,
      (_key, value) => {
        if (isLosslessInt64(value)) {
          return JSON.rawJSON(value.$int64);
        }
        return value;
      },
      space
    );
  }
  const sentinel = "__GTAVI_INT64_SENTINEL__";
  const text = JSON.stringify(
    obj,
    (_key, value) => {
      if (isLosslessInt64(value)) {
        return `${sentinel}${value.$int64}__`;
      }
      return value;
    },
    space
  );
  return text.replace(/"__GTAVI_INT64_SENTINEL__(-?\d+)__"/g, "$1");
}

function extractBlockHashFromObj(obj, fallbackHash = 0) {
  if (!obj || typeof obj !== "object") return fallbackHash >>> 0;
  const outerKeys = Object.keys(obj);
  if (outerKeys.length === 0) return fallbackHash >>> 0;
  const inner = obj[outerKeys[0]];
  if (!inner || typeof inner !== "object") return fallbackHash >>> 0;
  const innerKeys = Object.keys(inner);
  if (innerKeys.length === 0) return fallbackHash >>> 0;
  const m = innerKeys[0].match(/^\$0x([0-9a-fA-F]{1,8})$/);
  return m ? (parseInt(m[1], 16) >>> 0) : (fallbackHash >>> 0);
}

/**
 * Parse a decrypted & decompressed JSAV v3 Uint8Array.
 */
export function parseJsav(buf) {
  if (buf.length < 16 || asciiDecode(buf.subarray(0, 4)) !== JSAV_MAGIC) {
    throw new Error("Invalid JSAV magic");
  }
  const version = readU32LE(buf, 4);
  if (version !== 3) {
    throw new Error(`Unsupported JSAV version: ${version}`);
  }
  const codeCount = readU32LE(buf, 8);
  const scriptCount = readU32LE(buf, 12);
  const total = codeCount + scriptCount;
  const tableEnd = 16 + total * 20;
  if (tableEnd > buf.length) {
    throw new Error("JSAV index table exceeds buffer length");
  }

  const codeBlocks = [];
  const scriptBlocks = [];

  for (let i = 0; i < total; i++) {
    const o = 16 + i * 20;
    const hash = readU32LE(buf, o);
    const flags = readU32LE(buf, o + 4);
    const reserved = readU32LE(buf, o + 8);
    const offset = readU32LE(buf, o + 12);
    const length = readU32LE(buf, o + 16);
    if (offset + length > buf.length) {
      throw new Error(`JSAV block ${i} out of bounds (${offset}+${length} > ${buf.length})`);
    }

    const rawJson = utf8Decode(buf.subarray(offset, offset + length));
    const data = parseLosslessJson(rawJson);
    const hashHex = `0x${hash.toString(16).padStart(8, "0")}`;
    const entry = {
      index: i < codeCount ? i : i - codeCount,
      kind: i < codeCount ? "code" : "script",
      hash,
      hashHex,
      knownName: resolveHashName(hashHex),
      flags,
      reserved,
      offset,
      length,
      rawJson,
      data,
    };

    if (i < codeCount) codeBlocks.push(entry);
    else scriptBlocks.push(entry);
  }

  return {
    version,
    codeCount,
    scriptCount,
    codeBlocks,
    scriptBlocks,
  };
}

/**
 * Rebuild a JSAV v3 Uint8Array from parsed/edited block objects,
 * recomputing every 20-byte index entry (offset & length) and 16-byte alignment.
 */
export function serializeJsav(jsav) {
  const codeBlocks = jsav.codeBlocks ?? [];
  const scriptBlocks = jsav.scriptBlocks ?? [];
  const codeCount = codeBlocks.length;
  const scriptCount = scriptBlocks.length;
  const total = codeCount + scriptCount;
  const jsonStart = (16 + total * 20 + 15) & ~15;

  const chunks = [JSAV_PREFIX];
  let cursor = jsonStart + JSAV_PREFIX.length;

  const newEntries = [];
  const pushBlocks = (blocks) => {
    for (let i = 0; i < blocks.length; i++) {
      if (i > 0) {
        chunks.push(JSAV_SEP);
        cursor += JSAV_SEP.length;
      }
      const b = blocks[i];
      const text = b.rawJson != null ? b.rawJson : stringifyLosslessJson(b.data);
      const byteBuf = utf8Encode(text);
      const hash = b.hash !== undefined ? (b.hash >>> 0) : extractBlockHashFromObj(b.data);
      newEntries.push({
        hash,
        flags: b.flags ?? 1,
        reserved: b.reserved ?? 0,
        offset: cursor,
        length: byteBuf.length,
      });
      chunks.push(byteBuf);
      cursor += byteBuf.length;
    }
  };

  pushBlocks(codeBlocks);
  chunks.push(JSAV_MIDDLE);
  cursor += JSAV_MIDDLE.length;
  pushBlocks(scriptBlocks);
  chunks.push(JSAV_SUFFIX);
  cursor += JSAV_SUFFIX.length;

  // At least 1 NUL byte, padded to 16-byte alignment
  const totalLen = (cursor + 1 + 15) & ~15;
  const out = new Uint8Array(totalLen);

  out.set(asciiEncode(JSAV_MAGIC), 0);
  writeU32LE(out, jsav.version ?? 3, 4);
  writeU32LE(out, codeCount, 8);
  writeU32LE(out, scriptCount, 12);

  for (let i = 0; i < newEntries.length; i++) {
    const o = 16 + i * 20;
    const e = newEntries[i];
    writeU32LE(out, e.hash >>> 0, o);
    writeU32LE(out, e.flags >>> 0, o + 4);
    writeU32LE(out, e.reserved >>> 0, o + 8);
    writeU32LE(out, e.offset >>> 0, o + 12);
    writeU32LE(out, e.length >>> 0, o + 16);
  }

  let writePos = jsonStart;
  for (const ch of chunks) {
    out.set(ch, writePos);
    writePos += ch.length;
  }
  return out;
}

/**
 * Search across all JSAV blocks by hash, plain string (auto-hashed via JOAAT), or value substring.
 */
export function searchJsavBlocks(jsav, query, joaatFn) {
  const q = String(query || "").trim();
  if (!q) return [];
  const qLower = q.toLowerCase();
  const autoHash = joaatFn ? `$0x${joaatFn(q).toString(16).padStart(8, "0")}` : null;
  const results = [];

  const scanValue = (val, pathStr, blockMeta, hits) => {
    if (hits.length >= 25) return;
    if (val === null || typeof val !== "object" || isLosslessInt64(val)) {
      const s = isLosslessInt64(val) ? val.$int64 : String(val);
      if (s.toLowerCase().includes(qLower)) {
        hits.push({ path: pathStr, value: s });
      }
      return;
    }
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        scanValue(val[i], `${pathStr}[${i}]`, blockMeta, hits);
        if (hits.length >= 25) return;
      }
      return;
    }
    for (const [k, v] of Object.entries(val)) {
      const kLower = k.toLowerCase();
      const name = resolveHashName(k);
      const nextPath = pathStr ? `${pathStr}.${k}` : k;
      if (
        kLower.includes(qLower) ||
        (autoHash && kLower === autoHash) ||
        (name && name.toLowerCase().includes(qLower))
      ) {
        hits.push({
          path: nextPath,
          keyName: name,
          value: typeof v === "object" && v !== null ? `[${Array.isArray(v) ? `Array(${v.length})` : `Object(${Object.keys(v).length})`}]` : v,
        });
      }
      scanValue(v, nextPath, blockMeta, hits);
      if (hits.length >= 25) return;
    }
  };

  for (const block of [...jsav.codeBlocks, ...jsav.scriptBlocks]) {
    const hits = [];
    if (
      block.hashHex.toLowerCase().includes(qLower) ||
      (autoHash && `$${block.hashHex.toLowerCase()}` === autoHash) ||
      (block.knownName && block.knownName.toLowerCase().includes(qLower))
    ) {
      hits.push({ path: "<block>", value: block.hashHex });
    }
    scanValue(block.data, "", block, hits);
    if (hits.length > 0) {
      results.push({
        kind: block.kind,
        index: block.index,
        hashHex: block.hashHex,
        knownName: block.knownName,
        matches: hits,
      });
    }
  }
  return results;
}
