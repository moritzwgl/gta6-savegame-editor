#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadKeys } from "./lib/crypto.js";
import { loadSaveContainer, saveSaveContainer, scanSaveDirectory } from "./lib/container.js";
import { fnv1a64, joaatString, joaatStringExact, resolveHashName } from "./lib/hashes.js";

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { cmd: pos[0], args: pos.slice(1), flags };
}

function tryLoadKeys(flags) {
  const keyPath = flags.keys ? path.resolve(flags.keys) : path.resolve(process.cwd(), ".gtavi-keys.json");
  return fs.existsSync(keyPath) ? loadKeys(keyPath) : null;
}

function printUsage() {
  console.log(`GTA VI Savegame Editor CLI

Usage:
  node src/cli.js list [saveDir] [--keys .gtavi-keys.json]
  node src/cli.js inspect <containerDir> [--keys .gtavi-keys.json]
  node src/cli.js export <containerDir> <outJsonPath> [--keys .gtavi-keys.json]
  node src/cli.js import <containerDir> <inJsonPath> [--out <targetDir>] [--no-backup] [--keys .gtavi-keys.json]
  node src/cli.js patch-header <containerDir> [--name "..."] [--progress 50.0] [--slot 15] [--out <targetDir>] [--no-backup]
  node src/cli.js hash <string>
`);
}

function copyContainerDir(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(dstDir, entry.name);
    if (entry.isDirectory()) copyContainerDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  const { cmd, args, flags } = parseArgs(process.argv.slice(2));
  if (!cmd || flags.help) {
    printUsage();
    process.exit(0);
  }

  if (cmd === "hash") {
    const str = args[0];
    if (str === undefined) throw new Error("Missing <string>");
    const jLower = joaatString(str);
    const jExact = joaatStringExact(str);
    const f64 = fnv1a64(str);
    console.log(`Input:          ${JSON.stringify(str)}`);
    console.log(`JOAAT (lower):  0x${jLower.toString(16).padStart(8, "0")} ($0x${jLower.toString(16).padStart(8, "0")})`);
    console.log(`JOAAT (exact):  0x${jExact.toString(16).padStart(8, "0")} ($0x${jExact.toString(16).padStart(8, "0")})`);
    console.log(`FNV-1a 64-bit:  ${f64}`);
    return;
  }

  const keys = tryLoadKeys(flags);

  if (cmd === "list") {
    const saveDir = args[0] ? path.resolve(args[0]) : path.resolve(process.cwd(), "savegame");
    const list = scanSaveDirectory(saveDir, keys);
    if (list.length === 0) {
      console.log(`No save containers found in ${saveDir}`);
      return;
    }
    for (const c of list) {
      if (c.error) {
        console.log(`[ERR] ${c.id}: ${c.error}`);
        continue;
      }
      const status = c.integrity.allValid ? "OK" : "FAIL";
      const pct = c.header.saveType === 1 ? ` | ${c.header.completionPct.toFixed(2)}%` : "";
      console.log(
        `[${status}] ${c.id}/${c.versionTag} | type=${c.header.saveTypeName} | "${c.header.displayName}"${pct} | ${c.header.totalFileSize} B`
      );
    }
    return;
  }

  if (cmd === "inspect") {
    const dir = args[0];
    if (!dir) throw new Error("Missing <containerDir>");
    const c = loadSaveContainer(dir, keys);
    console.log(`Container: ${c.id} (${c.versionTag})`);
    console.log(`Manifest:  ${JSON.stringify(c.manifest)}`);
    console.log(`ASAV Header:`, {
      formatVersion: c.header.formatVersion,
      saveType: `${c.header.saveType} (${c.header.saveTypeName})`,
      cryptoFlags: `0x${c.header.cryptoFlags.toString(16)}`,
      displayName: c.header.displayName,
      slotName: c.header.slotName,
      completionPct: c.header.completionPct,
      slotIndex: c.header.slotIndex,
      timestamp: new Date(c.header.timestamp * 1000).toISOString(),
      totalFileSize: c.header.totalFileSize,
      uncompressedTotalSize: c.header.uncompressedTotalSize,
    });
    console.log(`Integrity:`, c.integrity);
    if (c.header.saveType === 3) {
      console.log(`Player Entries (${c.payload.entries.length}):`);
      for (const e of c.payload.entries) {
        console.log(`  key=${e.key} (0x${e.key.toString(16)}) -> value=${e.value} (0x${e.value.toString(16)})`);
      }
    } else if (c.header.saveType === 2) {
      const rootKey = Object.keys(c.payload.data)[0];
      const cats = Object.keys(c.payload.data[rootKey] ?? {});
      console.log(`Settings Categories (${cats.length}):`);
      for (const k of cats) {
        console.log(`  ${k}${resolveHashName(k) ? ` (${resolveHashName(k)})` : ""}`);
      }
    } else if (c.header.saveType === 1) {
      console.log(
        `JSAV v${c.payload.version}: ${c.payload.codeCount} CodeSaveBlocks, ${c.payload.scriptCount} ScriptSaveBlocks`
      );
    }
    return;
  }

  if (cmd === "export") {
    const [dir, outJson] = args;
    if (!dir || !outJson) throw new Error("Usage: export <containerDir> <outJsonPath>");
    const c = loadSaveContainer(dir, keys);
    let outObj;
    if (c.header.saveType === 1) {
      outObj = {
        version: c.payload.version,
        CodeSaveBlocks: c.payload.codeBlocks.map((b) => ({
          hash: b.hashHex,
          flags: b.flags,
          reserved: b.reserved,
          data: b.data,
        })),
        ScriptSaveBlocks: c.payload.scriptBlocks.map((b) => ({
          hash: b.hashHex,
          flags: b.flags,
          reserved: b.reserved,
          data: b.data,
        })),
      };
    } else if (c.header.saveType === 2) {
      outObj = c.payload.data;
    } else if (c.header.saveType === 3) {
      outObj = c.payload;
    }
    fs.writeFileSync(path.resolve(outJson), JSON.stringify(outObj, null, 2) + "\n", "utf8");
    console.log(`Exported ${c.id} to ${path.resolve(outJson)}`);
    return;
  }

  if (cmd === "import") {
    const [dir, inJson] = args;
    if (!dir || !inJson) throw new Error("Usage: import <containerDir> <inJsonPath> [--out <targetDir>]");
    let targetDir = dir;
    if (flags.out) {
      copyContainerDir(path.resolve(dir), path.resolve(flags.out));
      targetDir = flags.out;
    }
    const c = loadSaveContainer(targetDir, keys);
    const imported = JSON.parse(fs.readFileSync(path.resolve(inJson), "utf8"));

    if (c.header.saveType === 1) {
      c.payload.codeBlocks = (imported.CodeSaveBlocks ?? []).map((b, idx) => ({
        index: idx,
        kind: "code",
        hash: typeof b.hash === "string" ? parseInt(b.hash, 16) >>> 0 : b.hash >>> 0,
        flags: b.flags ?? 1,
        reserved: b.reserved ?? 0,
        data: b.data ?? b,
        rawJson: null,
      }));
      c.payload.scriptBlocks = (imported.ScriptSaveBlocks ?? []).map((b, idx) => ({
        index: idx,
        kind: "script",
        hash: typeof b.hash === "string" ? parseInt(b.hash, 16) >>> 0 : b.hash >>> 0,
        flags: b.flags ?? 1,
        reserved: b.reserved ?? 0,
        data: b.data ?? b,
        rawJson: null,
      }));
    } else if (c.header.saveType === 2) {
      c.payload.data = imported;
      c.payload.rawText = null;
    } else if (c.header.saveType === 3) {
      c.payload.entries = imported.entries ?? imported;
      if (imported.version !== undefined) c.payload.version = imported.version;
    }

    const saved = saveSaveContainer(targetDir, c, keys, { createBackup: !flags["no-backup"] });
    console.log(`Imported & re-signed ${saved.id} -> integrity allValid=${saved.integrity.allValid}`);
    return;
  }

  if (cmd === "patch-header") {
    const dir = args[0];
    if (!dir) throw new Error("Missing <containerDir>");
    let targetDir = dir;
    if (flags.out) {
      copyContainerDir(path.resolve(dir), path.resolve(flags.out));
      targetDir = flags.out;
    }
    const c = loadSaveContainer(targetDir, keys);
    if (flags.name !== undefined) c.header.displayName = String(flags.name);
    if (flags.progress !== undefined) c.header.completionPct = Number(flags.progress);
    if (flags.slot !== undefined) c.header.slotIndex = Number(flags.slot);
    if (flags.timestamp !== undefined) c.header.timestamp = Number(flags.timestamp);

    const saved = saveSaveContainer(targetDir, c, keys, { createBackup: !flags["no-backup"] });
    console.log(`Updated header for ${saved.id} -> allValid=${saved.integrity.allValid}`);
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

try {
  main();
} catch (err) {
  console.error("Error:", err.message);
  process.exit(1);
}
