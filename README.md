# GTA VI Savegame Editor

An unofficial, non-commercial, zero-dependency **Single-Player Story Savegame Editor** that runs **100% locally in your browser** (ready for static hosting via GitHub Pages from `/docs`) as well as locally via Node.js.

> **Disclaimer & Legal Notice**
>
> - This is an **unofficial, non-commercial community project** intended strictly for **offline single-player / Story Mode savegames**. It does **not** support, target, or interact with any online or multiplayer services.
> - This project is **not affiliated with, endorsed by, sponsored by, or connected to Rockstar Games, Take-Two Interactive**, or any of their subsidiaries. All trademarks, game titles, and character names belong to their respective owners.
> - **No copyrighted game files, proprietary executables, game assets, savegame files, encryption keys, or key extraction tools** are included in, distributed by, or documented in this repository.
> - Provided **"AS IS"** without warranty of any kind (see [LICENSE](./LICENSE)). Always create a backup copy of your save files before modifying them.

---

## Features

- **100% Client-Side & Offline-Capable**: All savegame parsing, LZ4 block compression, crypto transforms, checksum recalculation, and ZIP packaging execute purely inside your browser via ES modules in [`docs/`](./docs). **Zero files or keys ever leave your device.**
- **Lucia & Jason Story Editor**:
  - **Shared Money & Stash** and individual **Cash (Wallet)** balances (with automatic stat mirroring)
  - **Lucia & Jason Relationship** level & unlock flag
  - **Capacity Bars**, **Levels & Physique**, **Special Meter**, **Skills**, **Profile**, **Body Armour**, and **Consumables (Pocket)**
  - **Weapons & Tools**, **Ammo**, **Attributes & Stats** (grouped), and **Inventory**
- **Flexible Export**: Save and download directly as a complete **ZIP archive**, raw **File `0`**, or decrypted **`jsav.json`**.

---

## How to Use

### Option 1: Browser Web Editor (GitHub Pages / Static Hosting)

Everything runs locally in memory inside your browser — no backend or account is required.

#### Mode A: Editing Decrypted `jsav.json` Files (No Keys Required)

1. Open the hosted GitHub Pages URL (or start the local preview server with `npm start`).
2. Drag & drop your `*.jsav.json` file into the dropzone (or click **Choose Files**).
3. Adjust Lucia's and Jason's values as needed.
4. Click **Save & Download jsav.json** (or **Reset** to discard uncommitted edits).

#### Mode B: Editing Encrypted Story Save Containers (`0`, `0 + 1 + manifest`, or Folder)

> **Important:** This repository includes **no encryption keys**, **no key extraction tools**, and **no instructions on how to obtain keys**. You must supply your own compatible key configuration file if you wish to open encrypted binary containers.

1. Click **Keys Setup -> Import Key JSON** and select your own compatible `.gtavi-keys.json` file.
   - Leave **Remember keys in this browser** checked to store them in `localStorage`, or uncheck it to keep keys in memory for the current session only.
   - You can remove stored keys at any time with **Clear Stored Keys**.
2. Drag & drop your story savegame file `0` (or the save container folder containing `0`, `1`, and `manifest`) into the dropzone, or click **Choose Files** / **Choose Folder**.
3. Edit the desired player values.
4. Click **Save & Download ZIP** (recommended: re-encrypts, signs, and downloads a ZIP containing updated `0`, `1`, and `manifest`), or export raw **File 0** / **jsav.json**.
5. Always keep a backup of your original save folder before replacing files on your system.

---

## Expected Key File Schema (Bring Your Own Keys)

If you use **Mode B**, the key importer expects a standard JSON object containing the following fields (matching user-supplied TFIT2 tables and HMAC-SHA256 midstates):

```json
{
  "iv": "<base64 string (16 bytes)>",
  "inBox": "<base64 string (4096 bytes)>",
  "T": "<base64 string (16384 bytes)>",
  "rk": "<base64 string (240 bytes)>",
  "outBox": "<base64 string (4096 bytes)>",
  "hmacInnerH": [0, 0, 0, 0, 0, 0, 0, 0],
  "hmacOuterH": [0, 0, 0, 0, 0, 0, 0, 0]
}
```

- `iv`, `inBox`, `T`, `rk`, `outBox`: base64-encoded binary tables.
- `hmacInnerH`, `hmacOuterH`: arrays of 8 unsigned 32-bit integers (`uint32`).

---

## Hosting on GitHub Pages

1. Push this repository to GitHub (`.gitignore` already excludes `savegame/`, `.gtavi-keys.json`, `uploads/`, `backups/`, and `*.bak`).
2. In your GitHub repository, open **Settings -> Pages**.
3. Under **Build and deployment**, choose:
   - **Source**: `Deploy from a branch`
   - **Branch**: `main`
   - **Folder**: `/docs`
4. Click **Save**. GitHub Pages serves [`docs/`](./docs) directly without any build step.

---

## Option 2: Local Node.js Server & CLI (Optional)

Requires **Node.js >= 20** (no third-party `npm` dependencies).

### Start local static server

```powershell
npm start
```

Open `http://127.0.0.1:3846` in your browser.

### CLI commands

```powershell
node src/cli.js list <save-dir> [--keys path/to/keys.json]
node src/cli.js inspect <container-dir> [--keys path/to/keys.json]
node src/cli.js export <container-dir> out.jsav.json [--keys path/to/keys.json]
node src/cli.js import <container-dir> out.jsav.json --out ./modified_save [--keys path/to/keys.json]
node src/cli.js patch-header <container-dir> --name "My Save" --progress 25.0 --out ./modified_save
node src/cli.js hash <string>
```

---

## License

Released under the **MIT License** — see [LICENSE](./LICENSE).
