import { asciiEncode, utf8Encode } from "./bytes.js";
import {
  GAME_ITEM_NAMES,
  GAME_SLOT_NAMES,
  GAME_ITEM_LABELS_OBJ,
  CURATED_STAT_BASES,
  CURATED_STAT_PERMS,
} from "./gameNames.js";

export const ASAV_HEADER_JOAAT_SEED = 0x4bf672ed;

/**
 * Jenkins One-at-a-Time (signed bytes) partial update without final avalanche.
 */
export function joaatSignedPartial(buf, seed = 0) {
  let h = seed >>> 0;
  for (let i = 0; i < buf.length; i++) {
    const sb = buf[i] >= 128 ? buf[i] - 256 : buf[i];
    h = (h + sb) >>> 0;
    h = (h + (h << 10)) >>> 0;
    h = (h ^ (h >>> 6)) >>> 0;
  }
  return h >>> 0;
}

/**
 * Jenkins One-at-a-Time final avalanche step.
 */
export function joaatFinalize(h) {
  h = Math.imul(h >>> 0, 9) >>> 0;
  h = (h ^ (h >>> 11)) >>> 0;
  h = Math.imul(h, 0x8001) >>> 0;
  return h >>> 0;
}

/**
 * Full signed-byte Jenkins One-at-a-Time hash (RAGE atDataHash / atHashWithString).
 */
export function joaatSigned(buf, seed = 0) {
  return joaatFinalize(joaatSignedPartial(buf, seed));
}

/**
 * Lowercase ASCII JOAAT hash (matches RAGE atStringHash).
 */
export function joaatString(str, seed = 0) {
  return joaatSigned(asciiEncode(String(str).toLowerCase()), seed);
}

/**
 * Case-preserving ASCII JOAAT hash.
 */
export function joaatStringExact(str, seed = 0) {
  return joaatSigned(asciiEncode(String(str)), seed);
}

/**
 * Format uint32 as "$0x..." JSON key or "0x..." hex.
 */
export function formatHashHex(u32, dollarPrefix = true) {
  const hex = (u32 >>> 0).toString(16).padStart(8, "0");
  return dollarPrefix ? `$0x${hex}` : `0x${hex}`;
}

/**
 * 64-bit FNV-1a hash (used for Victory savegame folder suffixes `<Name>~<fnv1a64>`).
 */
export function fnv1a64(input) {
  const buf = typeof input === "string" ? utf8Encode(input) : input;
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < buf.length; i++) {
    h ^= BigInt(buf[i]);
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, "0");
}

/**
 * Known human-readable RAGE/GTA VI savegame keys (verified against SettingsProfileSettings & JSAV).
 */
const KNOWN_WORDS = [
  "Audio",
  "Camera",
  "Controls",
  "Display",
  "HUD",
  "Accessibility",
  "Subtitles",
  "Language",
  "General",
  "Vibration",
  "Targeting",
  "CodeSaveBlock",
  "CodeSaveBlocks",
  "ScriptSaveBlock",
  "ScriptSaveBlocks",
  "SaveGameHeader",
  "SaveGameData",
  "SettingsProfileSettings",
  "Player",
  "PlayerStats",
  "Inventory",
  "Money",
  "Cash",
  "Weapons",
  "Weapon",
  "Vehicles",
  "Garages",
  "Wardrobe",
  "Missions",
  "Map",
  "Stats",
  "Progress",
  "Weather",
  "Time",
  "Clock",
  "Radio",
  "World",
  "Scripts",
  "Network",
  "Profile",
  "Graphics",
  "Brightness",
  "Gamma",
  "HDR",
  "MasterVolume",
  "MusicVolume",
  "SfxVolume",
  "VoiceVolume",
  "Dialogue",
  "FirstPerson",
  "ThirdPerson",
  "Sensitivity",
  "InvertLook",
  "Radar",
  "Minimap",
  "Crosshair",
  "Reticle",
  "AimAssist",
  "AutoSave",
  "Notifications",
  "Feed",
  "Story000",
  "Jason",
  "Lucia",
  "PLAYER_JASON",
  "PLAYER_LUCIA",
  "sp_player",
  "currency_cash",
  "slotid_currency",
  "slotid_banks",
  "slotid_tool",
  "slotid_wardrobe",
  "slotid_locker",
  "slotid_trunk",
  "slotid_none",
  "bank_checking",
  "bank_savings",
  "moneyownednowbank",
  "moneyownednow",
  "Health",
  "Armor",
  "Armour",
  "Stamina",
  "Ammo",
  "KILLS",
  "HEADSHOTS",
  "DEATHS",
  "SHOTS",
  "HITS",
  "ACCURACY",
  "FOCUS",
  "CARDIO",
  "MUSCLE",
  "WEIGHT",
  "CharLucia",
  "CharJason",
  "CurrentLevel",
  "NumPickedUp",
  "DrivebyKills",
  "DamageDealt",
  "TotalTime",
  "TimeDriving",
  "Rank",
  "Points",
  "Busted",
  "NearMisses",
  "Stealth",
  "Shooting",
  "Melee",
  "Fire",
  "SpecialAbility",
  "Rifle",
  "Shotgun",
  "Bike",
  "Boat",
  "Car",
  "Plane",
  "Vehicle",
  "StuntJumps",
];

// Case-sensitive (exact ASCII JOAAT) RAGE reflection field names found in JSAV
const KNOWN_EXACT_WORDS = [
  "Inventories",
  "Items",
  "Guids",
  "Quantities",
  "Position",
  "Balance",
  "Hours",
  "Minutes",
  "Name",
  "Id",
  "Hash",
  "Type",
  "Flags",
  "Version",
  "Data",
  "Key",
  "Value",
  "Slot",
];

// Explicit hex mappings for verified JSAV blocks and slots whose exact preimage string is inferred by structure
const EXPLICIT_KNOWN_HEX = {
  "$0xd3f59a5e": "Inventory",
  "$0x0635cbd9": "Stats",
  "$0xe528fe31": "PlayerState",
  "$0x765fb4e3": "ClockWeather",
  "$0x7e56d644": "Vehicles",
  "$0xb86613ff": "Audio",
  "$0x9653b39d": "Wardrobe",
  "$0xe576e2f2": "Characters",
  "$0xec2a7ce9": "ScriptPlayerCoords",
  "$0x6296c122": "ScriptBank",
  "$0xf8248dc6": "slotid_bank_cash",
};

export const AMMO_NAMES = [
  "AMMO_PISTOL",
  "AMMO_PISTOL_NORMAL",
  "AMMO_PISTOL_FMJ",
  "AMMO_PISTOL_HOLLOWPOINT",
  "AMMO_PISTOL_AP",
  "AMMO_PISTOL_INCENDIARY",
  "AMMO_SMG",
  "AMMO_SMG_NORMAL",
  "AMMO_RIFLE",
  "AMMO_RIFLE_NORMAL",
  "AMMO_ASSAULTRIFLE",
  "AMMO_SHOTGUN",
  "AMMO_SHOTGUN_NORMAL",
  "AMMO_SHOTGUN_BUCKSHOT",
  "AMMO_SHOTGUN_SLUG",
  "AMMO_SNIPER",
  "AMMO_SNIPER_NORMAL",
  "AMMO_MG",
  "AMMO_LMG",
  "AMMO_REVOLVER",
  "AMMO_REVOLVER_NORMAL",
  "AMMO_RPG",
  "AMMO_ROCKET",
  "AMMO_GRENADE",
  "AMMO_GRENADELAUNCHER",
  "AMMO_MOLOTOV",
  "AMMO_STICKYBOMB",
  "AMMO_MINIGUN",
  "AMMO_STUNGUN",
  "AMMO_TASER",
  "AMMO_FLARE",
  "AMMO_9MM",
  "AMMO_45ACP",
  "AMMO_556",
  "AMMO_762",
  "AMMO_12GAUGE",
  "AMMO_308",
  "AMMO_50CAL",
];

export const AMMO_SLOT_NAMES = [
  "SLOTID_AMMO",
  "SLOTID_AMMO_PISTOL",
  "SLOTID_AMMO_SMG",
  "SLOTID_AMMO_RIFLE",
  "SLOTID_AMMO_SHOTGUN",
  "SLOTID_AMMO_SNIPER",
  "SLOTID_AMMO_MG",
  "SLOTID_AMMO_THROWN",
  "SLOTID_AMMO_HEAVY",
];

export const WEAPON_NAMES = [
  "WEAPON_PISTOL",
  "WEAPON_PISTOL_MK2",
  "WEAPON_COMBATPISTOL",
  "WEAPON_APPISTOL",
  "WEAPON_HEAVYPISTOL",
  "WEAPON_PISTOL50",
  "WEAPON_SNSPISTOL",
  "WEAPON_MICROSMG",
  "WEAPON_SMG",
  "WEAPON_ASSAULTSMG",
  "WEAPON_ASSAULTRIFLE",
  "WEAPON_CARBINERIFLE",
  "WEAPON_SPECIALCARBINE",
  "WEAPON_PUMPSHOTGUN",
  "WEAPON_SAWNOFFSHOTGUN",
  "WEAPON_SNIPERRIFLE",
  "WEAPON_HEAVYSNIPER",
  "WEAPON_MG",
  "WEAPON_COMBATMG",
  "WEAPON_RPG",
  "WEAPON_MINIGUN",
  "WEAPON_KNIFE",
  "WEAPON_BAT",
  "WEAPON_CROWBAR",
  "WEAPON_MACHETE",
  "WEAPON_FLASHLIGHT",
  "WEAPON_STUNGUN",
  "WEAPON_GRENADE",
  "WEAPON_MOLOTOV",
  "WEAPON_STICKYBOMB",
  "WEAPON_UNARMED",
];

export const AMMO_HASHES = new Map();
export const AMMO_SLOT_HASHES = new Map();
export const WEAPON_HASHES = new Map();

const knownMap = { ...EXPLICIT_KNOWN_HEX };
for (const word of KNOWN_WORDS) {
  const h = joaatString(word);
  knownMap[formatHashHex(h, true)] = word;
}
for (const word of KNOWN_EXACT_WORDS) {
  const h = joaatStringExact(word);
  const k = formatHashHex(h, true);
  if (!knownMap[k]) knownMap[k] = word;
}
for (const name of AMMO_NAMES) {
  const h = joaatString(name);
  AMMO_HASHES.set(h, name);
  knownMap[formatHashHex(h, true)] = name;
}
for (const name of AMMO_SLOT_NAMES) {
  const h = joaatString(name);
  AMMO_SLOT_HASHES.set(h, name);
  knownMap[formatHashHex(h, true)] = name;
}
for (const name of WEAPON_NAMES) {
  const h = joaatString(name);
  WEAPON_HASHES.set(h, name);
  knownMap[formatHashHex(h, true)] = name;
}
for (const name of GAME_ITEM_NAMES) {
  const h = joaatString(name);
  const k = formatHashHex(h, true);
  if (!knownMap[k]) knownMap[k] = name;
  if (name.startsWith("weaponspec_") && !WEAPON_HASHES.has(h)) {
    WEAPON_HASHES.set(h, name);
  }
  if (name.startsWith("ammo_") && !AMMO_HASHES.has(h)) {
    AMMO_HASHES.set(h, name);
  }
}
for (const name of GAME_SLOT_NAMES) {
  const h = joaatString(name);
  const k = formatHashHex(h, true);
  if (!knownMap[k]) knownMap[k] = name;
}
for (const name of CURATED_STAT_BASES) {
  const h = joaatString(name);
  const k = formatHashHex(h, true);
  if (!knownMap[k]) knownMap[k] = name;
}
for (const name of CURATED_STAT_PERMS) {
  const h = joaatString(name);
  const k = formatHashHex(h, true);
  if (!knownMap[k]) knownMap[k] = name;
}

export const GAME_ITEM_LABELS = new Map(
  Object.entries(GAME_ITEM_LABELS_OBJ).map(([hex, label]) => [parseInt(hex, 16) >>> 0, label])
);

export const KNOWN_HASHES = Object.freeze(knownMap);

/**
 * Resolve a "$0x..." key or hex string to a known human-readable name if available.
 */
export function resolveHashName(keyOrHex) {
  if (!keyOrHex) return null;
  const norm = keyOrHex.startsWith("$")
    ? keyOrHex.toLowerCase()
    : `$${keyOrHex.toLowerCase()}`;
  return KNOWN_HASHES[norm] ?? null;
}
