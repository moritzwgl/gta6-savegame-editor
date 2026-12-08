import {
  AMMO_HASHES,
  AMMO_SLOT_HASHES,
  GAME_ITEM_LABELS,
  WEAPON_HASHES,
  formatHashHex,
  joaatString,
  resolveHashName,
} from "./hashes.js";
import { isLosslessInt64 } from "./jsav.js";

export const HASH_BLOCK_INVENTORY = 0xd3f59a5e;
export const HASH_BLOCK_PLAYER = 0xe528fe31;
export const HASH_BLOCK_CLOCK = 0x765fb4e3;
export const HASH_BLOCK_STATS = 0x0635cbd9;
export const HASH_BLOCK_SCRIPT_COORDS = 0xec2a7ce9;
export const HASH_BLOCK_PLAYER_CHAR = 0x22a87829;
export const HASH_BLOCK_APPEARANCE = 0x9653b39d;
export const HASH_BLOCK_PHYSIQUE = 0x46f14889;
export const HASH_BLOCK_LEDGER = 0x6296c122;

export const HASH_CURRENCY_CASH = 0x7c407083;
export const HASH_SP_PLAYER = 0x48c58e62;
export const HASH_SLOT_CURRENCY = 0xce548cf5;
export const HASH_SLOT_BANK_CASH = 0xf8248dc6;
export const HASH_SLOT_BANKS = 0xc83ae766;
export const HASH_BANK_CHECKING = 0x33d93b8c;
export const HASH_BANK_SAVINGS = 0x3cc125de;
export const HASH_PLAYER_JASON = 0x072b3ff4;
export const HASH_PLAYER_LUCIA = 0xd058819f;
export const HASH_BASE_FEMALE = joaatString("base_female_player_character");
export const HASH_BASE_MALE = joaatString("base_male_player_character");
export const HASH_PROPERTY_STORAGE = joaatString("property_storage");
export const HASH_WALLET = joaatString("currency_container_wallet");
export const HASH_WALLET_001 = joaatString("currency_container_wallet_001");
export const HASH_PENDING_ACCOUNT = 0x72151ac3;
export const HASH_SLOT_POCKET = joaatString("slotid_pocket");
export const HASH_SLOT_CASH_20000 = joaatString("slotid_currency_cash_20000");
export const HASH_CHARACTER_ITEM = joaatString("character");
export const HASH_SAFEHOUSE_STASH = joaatString("property_jason_safehouse_cash_storage");

export const INVENTORY_ITEM_MAX = 5328;
export const SKILL_SLOTS = [9, 10, 13, 15, 19, 20, 35];
export const SPECIAL_METER_SLOT = 24;
export const MUSCLE_LOOK_SLOT = 29;
export const WEIGHT_LOOK_SLOT = 14;
export const MUSCLE_LOOK_VALUES = {
  lucia: [40, 60, 80, 90, 100],
  jason: [40, 60, 80, 100],
};
export const WEIGHT_LOOK_VALUES = [40, 60, 80, 100];

export const CONSUMABLE_DEFS = [
  { key: "adrenaline", itemName: "consumable_pocket_bullshark_001", label: "Adrenaline", max: 3 },
  { key: "zombix", itemName: "consumable_pocket_pills_001", label: "Zombix", max: 5 },
  { key: "cigarettes", itemName: "consumable_pocket_cigarettes_001", label: "Cigarettes", max: 40 },
  { key: "cigar", itemName: "consumable_pocket_cigars_001", label: "Macizo Cigar", max: 3 },
  { key: "vape", itemName: "consumable_pocket_vape_001", label: "Driip Vape", max: 2 },
  { key: "joint", itemName: "consumable_pocket_weed_420", label: "Joint", max: 1 },
  { key: "manifestick", itemName: "consumable_pocket_manifestick_001", label: "Vitality Manifestick", max: 5 },
  { key: "manifestick_pure", itemName: "consumable_pocket_manifestick_002", label: "Pure Manifestick", max: 5 },
];

const BUCKET_KEYS = [
  "$0xfc8f2620",
  "$0x6ebbccb1",
  "$0xc500ddf4",
  "$0x9098d12e",
  "$0x1085013f",
];

function unwrapBlockPayload(block) {
  if (!block?.data || typeof block.data !== "object") return null;
  const outerKey = Object.keys(block.data)[0];
  const outer = outerKey ? block.data[outerKey] : null;
  if (!outer || typeof outer !== "object") return null;
  const innerKey = Object.keys(outer)[0];
  return innerKey ? outer[innerKey] : null;
}

export function findBlockByHash(blocks, hash) {
  const target = hash >>> 0;
  return (blocks ?? []).find((b) => (b.hash >>> 0) === target) ?? null;
}

function guidKey(g) {
  if (isLosslessInt64(g)) return g.$int64;
  return String(g);
}

function resolveOwnerLabel(inv, invIndex) {
  const id = (inv?.["$0x3e226822"] ?? 0) >>> 0;
  if (id === 0xc0000002) return "Lucia";
  if (id === 0xc0000003) return "Jason";

  for (const bk of BUCKET_KEYS) {
    const items = inv?.[bk]?.["$0xbe8e255c"]?.["$data"] ?? [];
    for (const h of items) {
      const u = h >>> 0;
      if (u === HASH_BASE_FEMALE) return "Lucia";
      if (u === HASH_BASE_MALE) return "Jason";
    }
  }

  return `Inventory #${invIndex}`;
}

function buildGuidLookup(inv) {
  const parentGuids = inv?.["$0xd558e4da"]?.["$data"] ?? [];
  const guidMap = new Map();

  for (const bk of BUCKET_KEYS) {
    const bucket = inv?.[bk];
    const guids = bucket?.["$0xb4bfeab1"]?.["$data"] ?? [];
    const items = bucket?.["$0xbe8e255c"]?.["$data"] ?? [];
    const slots = bucket?.["$0x12ae4287"]?.["$data"] ?? [];
    const qtys = bucket?.["$0xe3fead7a"]?.["$data"] ?? [];
    const parentIdxs = bucket?.["$0xc5730137"]?.["$data"] ?? [];

    for (let i = 0; i < guids.length; i++) {
      const gk = guidKey(guids[i]);
      const pIdx = parentIdxs[i];
      guidMap.set(gk, {
        bucketKey: bk,
        index: i,
        guid: gk,
        itemHash: items[i] >>> 0,
        slotHash: slots[i] >>> 0,
        quantity: qtys[i] ?? 0,
        parentGuid: pIdx !== undefined && parentGuids[pIdx] !== undefined ? guidKey(parentGuids[pIdx]) : null,
      });
    }
  }
  return guidMap;
}

function buildParentChain(guidMap, startGuid) {
  const chain = [];
  let cur = guidMap.get(startGuid);
  let guard = 0;
  while (cur && guard++ < 10) {
    const iHex = formatHashHex(cur.itemHash, false);
    const sHex = formatHashHex(cur.slotHash, false);
    chain.push({
      itemHash: cur.itemHash,
      itemHashHex: iHex,
      itemName: resolveHashName(iHex),
      slotHash: cur.slotHash,
      slotHashHex: sHex,
      slotName: resolveHashName(sHex),
    });
    if (!cur.parentGuid || cur.parentGuid === cur.guid) break;
    cur = guidMap.get(cur.parentGuid);
  }
  return chain;
}

function titleCaseWords(text) {
  return String(text)
    .replace(/_/g, " ")
    .replace(/\b([a-z])/g, (_, ch) => ch.toUpperCase());
}

function classifyMoneyEntry(slotHash, parentChain, invOwnerLabel, invIndex, itemIndex) {
  if (parentChain.some((n) => n.itemHash === HASH_BANK_CHECKING)) {
    return {
      accountKind: "checking",
      accountLabel: "BuckMe Checking",
      ownerLabel: "Shared",
      maxRecommended: 2000000,
    };
  }
  if (parentChain.some((n) => n.itemHash === HASH_BANK_SAVINGS)) {
    return {
      accountKind: "savings",
      accountLabel: "Family Savings",
      ownerLabel: "Shared",
      maxRecommended: 2000000,
    };
  }
  if (parentChain.some((n) => n.itemHash === HASH_PENDING_ACCOUNT)) {
    return {
      accountKind: "pending",
      accountLabel: "BuckMe Pending",
      ownerLabel: "Shared",
      maxRecommended: 10000000,
    };
  }
  if (parentChain.some((n) => n.itemHash === HASH_PROPERTY_STORAGE)) {
    const immParent = parentChain[0];
    if (immParent?.itemHash === HASH_SAFEHOUSE_STASH) {
      return {
        accountKind: "stash",
        accountLabel: "Safehouse Bed Stash",
        ownerLabel: "Shared",
        maxRecommended: 20000,
      };
    }
    if (immParent?.itemName && immParent.itemName.startsWith("property_jason_mailbox_cash_storage")) {
      const m = immParent.itemName.match(/_from_([a-z0-9]+)$/i);
      const accountLabel = m ? `Mailbox Cash (${titleCaseWords(m[1])})` : "Mailbox Cash";
      return {
        accountKind: "mailbox",
        accountLabel,
        ownerLabel: "Shared",
        maxRecommended: 20000,
      };
    }
    return {
      accountKind: "stash",
      accountLabel: "Safehouse Cash Stash",
      ownerLabel: "Shared",
      maxRecommended: 20000,
    };
  }
  if (
    parentChain.some((n) => n.itemHash === HASH_WALLET || n.itemHash === HASH_WALLET_001) ||
    slotHash === HASH_SLOT_CASH_20000
  ) {
    return {
      accountKind: "cash",
      accountLabel: "Cash (Wallet)",
      ownerLabel: invOwnerLabel,
      maxRecommended: 20000,
    };
  }
  return {
    accountKind: "other",
    accountLabel: `Cash Account (${invIndex}:${itemIndex})`,
    ownerLabel: invOwnerLabel,
    maxRecommended: null,
  };
}

function isAmmoEntry(itemHash, slotHash, itemName, slotName) {
  if (AMMO_HASHES.has(itemHash)) return true;
  if (AMMO_SLOT_HASHES.has(slotHash)) return true;
  if (itemName && itemName.toUpperCase().startsWith("AMMO_")) return true;
  if (slotName && slotName.toLowerCase().startsWith("slotid_ammo")) return true;
  return false;
}

function isPlayerInventory(inv, invIndex) {
  const id = (inv?.["$0x3e226822"] ?? 0) >>> 0;
  if (id === 0xc0000002 || id === 0xc0000003) return true;
  const items = inv?.["$0xfc8f2620"]?.["$0xbe8e255c"]?.["$data"] ?? [];
  return items.some((x) => (x >>> 0) === HASH_SP_PLAYER);
}

function parseHexHash(val) {
  if (typeof val === "string") {
    const m = val.match(/^0x([0-9a-fA-F]+)$/);
    if (m) return parseInt(m[1], 16) >>> 0;
  }
  if (typeof val === "number") return val >>> 0;
  return 0;
}

const ITEM_LABELS_EN = {
  currency_cash: "Cash",
  bank_checking: "Checking Account",
  bank_savings: "Savings Account",
  sp_player: "Player Profile",
  wardrobe: "Wardrobe",
  ammo_pistol: "Pistol Ammo",
  ammo_pistol_normal: "Pistol Ammo (Standard)",
  ammo_pistol_fmj: "Pistol Ammo (FMJ)",
  ammo_pistol_hollowpoint: "Pistol Ammo (Hollow Point)",
  ammo_pistol_ap: "Pistol Ammo (Armor Piercing)",
  ammo_pistol_incendiary: "Pistol Ammo (Incendiary)",
  ammo_smg: "SMG Ammo",
  ammo_smg_normal: "SMG Ammo (Standard)",
  ammo_rifle: "Rifle Ammo",
  ammo_rifle_normal: "Rifle Ammo (Standard)",
  ammo_assaultrifle: "Assault Rifle Ammo",
  ammo_shotgun: "Shotgun Ammo",
  ammo_shotgun_normal: "Shotgun Ammo (Standard)",
  ammo_shotgun_buckshot: "Shotgun Ammo (Buckshot)",
  ammo_shotgun_slug: "Shotgun Ammo (Slug)",
  ammo_sniper: "Sniper Ammo",
  ammo_sniper_normal: "Sniper Ammo (Standard)",
  ammo_mg: "MG Ammo",
  ammo_lmg: "Light MG Ammo",
  ammo_revolver: "Revolver Ammo",
  ammo_revolver_normal: "Revolver Ammo (Standard)",
  ammo_rpg: "RPG Ammo",
  ammo_rocket: "Rocket Ammo",
  ammo_grenade: "Grenades",
  ammo_grenadelauncher: "Grenade Launcher Ammo",
  ammo_molotov: "Molotovs",
  ammo_stickybomb: "Sticky Bombs",
  ammo_minigun: "Minigun Ammo",
  ammo_stungun: "Stun Gun Charge",
  ammo_taser: "Taser Charge",
  ammo_flare: "Flares",
  ammo_9mm: "9mm Ammo",
  ammo_45acp: ".45 ACP Ammo",
  ammo_556: "5.56mm Ammo",
  ammo_762: "7.62mm Ammo",
  ammo_12gauge: "12 Gauge Ammo",
  ammo_308: ".308 Ammo",
  ammo_50cal: ".50 Cal Ammo",
  weapon_pistol: "Pistol",
  weapon_pistol_mk2: "Pistol Mk II",
  weapon_combatpistol: "Combat Pistol",
  weapon_appistol: "AP Pistol",
  weapon_heavypistol: "Heavy Pistol",
  weapon_pistol50: "Pistol .50",
  weapon_snspistol: "SNS Pistol",
  weapon_microsmg: "Micro SMG",
  weapon_smg: "SMG",
  weapon_assaultsmg: "Assault SMG",
  weapon_assaultrifle: "Assault Rifle",
  weapon_carbinerifle: "Carbine Rifle",
  weapon_specialcarbine: "Special Carbine",
  weapon_pumpshotgun: "Pump Shotgun",
  weapon_sawnoffshotgun: "Sawed-Off Shotgun",
  weapon_sniperrifle: "Sniper Rifle",
  weapon_heavysniper: "Heavy Sniper",
  weapon_mg: "Machine Gun",
  weapon_combatmg: "Combat MG",
  weapon_rpg: "RPG",
  weapon_minigun: "Minigun",
  weapon_knife: "Knife",
  weapon_bat: "Baseball Bat",
  weapon_crowbar: "Crowbar",
  weapon_machete: "Machete",
  weapon_flashlight: "Flashlight",
  weapon_stungun: "Stun Gun",
  weapon_grenade: "Grenade",
  weapon_molotov: "Molotov Cocktail",
  weapon_stickybomb: "Sticky Bomb",
  weapon_unarmed: "Unarmed",
};

const SLOT_LABELS_EN = {
  slotid_currency: "Wallet",
  slotid_currency_cash_20000: "Wallet Cash",
  slotid_currency_cash_container: "Cash Box",
  slotid_owned_weapons_0: "Weapon",
  slotid_pocket: "Pocket",
  slotid_document: "Document",
  slotid_bank_cash: "Bank Account",
  slotid_banks: "Bank",
  slotid_tool: "Tool",
  slotid_wardrobe: "Wardrobe",
  slotid_locker: "Locker",
  slotid_trunk: "Trunk",
  slotid_none: "Base",
  slotid_ammo: "Ammo",
};

const STAT_BASE_LABELS_EN = {
  kills: "Kills",
  drivebykills: "Drive-by Kills",
  headshots: "Headshots",
  shots: "Shots",
  deaths: "Deaths",
  busted: "Busted",
  nearmisses: "Near Misses",
  damagedealt: "Damage Dealt",
  hits: "Hits",
  accuracy: "Accuracy",
  numpickedup: "Picked Up",
  currentlevel: "Level",
  numlevelups: "Level Ups",
  numleveldowns: "Level Downs",
  moneyownednow: "Money Owned (Total)",
  moneyownednowbank: "Money Owned (Bank)",
  moneyownednowpocket: "Cash in Wallet",
  moneyownednowsavings: "Family Savings",
  moneyownednowstash: "Safehouse Cash Stash",
  lifetimemoneyearned: "Lifetime Money Earned",
  lifetimemoneyspent: "Lifetime Money Spent",
  lifetimemoneylost: "Lifetime Money Lost",
  bankmoneymax: "Max Bank Balance",
  carjackings: "Carjackings",
  holdups: "Holdups",
  robbedcashvalue: "Robbed Cash Value",
  robbedsafes: "Safes Robbed",
  robbedtills: "Registers Robbed",
  robbedvaults: "Vaults Robbed",
  evadedwantedlevel: "Wanted Levels Evaded",
  reachedwantedlevel: "Wanted Levels Reached",
  timeinwantedlevel: "Time with Wanted Level",
  longesttimeinwantedlevel: "Longest Wanted Level",
  numworkouts: "Workouts Started",
  numworkoutscompleted: "Workouts Completed",
  gymmembershipowned: "Gym Memberships Purchased",
  caloriesconsumed: "Calories Consumed",
  stuntscompleted: "Stunts Completed",
  uniquestuntscompleted: "Unique Stunts Completed",
  challengescompleted: "Challenges Completed",
  raceswon: "Races Won",
  racesplayed: "Races Played",
  totalcaught: "Fish Caught",
  tirespoppedbygunshot: "Tires Shot Out",
  knockouts: "Knockouts",
  meleecounters: "Melee Counters",
  damagereceived: "Damage Received",
  suicides: "Suicides",
  totalplayingtimems: "Total Play Time (ms)",
  totaldist: "Total Distance",
  distdriving: "Distance Driven",
  fastestspeed: "Top Speed",
  highestjump: "Highest Jump",
  maxairtime: "Longest Air Time",
  hotwired: "Vehicles Hotwired",
  stolen: "Vehicles Stolen",
  vehiclesimpounded: "Vehicles Impounded",
  timescheated: "Cheats Used",
  specialabilityactivenum: "Focus Activations",
  specialabilityactivetime: "Focus Active Time",
  numnegativetemperamentevents: "Negative Temperament Events",
  numpositivetemperamentevents: "Positive Temperament Events",
  timedriving: "Driving Time",
  totaltime: "Total Time",
  time: "Time",
  rank: "Rank",
  points: "Points",
};

const STAT_PERM_LABELS_EN = {
  focus: "Focus",
  cardio: "Cardio",
  muscle: "Muscle",
  weight: "Weight",
  health: "Health",
  healthmax: "Health Capacity",
  stamina: "Stamina",
  staminamax: "Stamina Capacity",
  meleestaminamax: "Melee Stamina Capacity",
  specialability: "Special Ability",
  specialabilitymax: "Focus Capacity",
  armor: "Armor",
  armour: "Armor",
  ammo: "Ammo",
  money: "Money",
  weapon: "Weapons",
  weapons: "Weapons",
  shooting: "Shooting",
  melee: "Melee",
  stealth: "Stealth",
  fire: "Fire",
  rifle: "Rifle",
  shotgun: "Shotgun",
  pistol: "Pistol",
  revolver: "Revolver",
  smg: "SMG",
  sniper: "Sniper",
  marksman: "Marksman Rifle",
  mg: "Machine Gun",
  minigun: "Minigun",
  sporting: "Small Game Rifle",
  grenade: "Grenade",
  bomb: "Sticky Bomb",
  rpg: "RPG",
  spear: "Speargun",
  bike: "Bike",
  boat: "Boat",
  car: "Car",
  plane: "Plane",
  vehicle: "Vehicle",
  stuntjumps: "Stunt Jumps",
  all: "All",
  any: "Any",
  animal: "Animal",
  animals: "Animals",
  law: "Law Enforcement",
  ped: "Pedestrians",
  player: "Player",
  alcohol: "Alcohol",
  food: "Food",
  adrenaline: "Adrenaline",
};

export function formatItemName(rawName, itemHash = undefined) {
  if (itemHash !== undefined) {
    const official = GAME_ITEM_LABELS.get(itemHash >>> 0);
    if (official) return official;
  }
  if (!rawName) return null;
  const low = String(rawName).toLowerCase();
  const officialByName = GAME_ITEM_LABELS.get(joaatString(low) >>> 0);
  if (officialByName) return officialByName;
  if (ITEM_LABELS_EN[low]) return ITEM_LABELS_EN[low];
  if (low.startsWith("ammo_")) {
    return `${titleCaseWords(rawName.slice(5))} Ammo`;
  }
  if (low.startsWith("weaponspec_")) {
    return titleCaseWords(rawName.slice(11));
  }
  if (low.startsWith("weapon_")) {
    return titleCaseWords(rawName.slice(7));
  }
  if (low.startsWith("consumable_pocket_")) {
    return titleCaseWords(rawName.slice(18).replace(/_00\d$/, ""));
  }
  if (low.startsWith("consumable_")) {
    return titleCaseWords(rawName.slice(11).replace(/_00\d$/, ""));
  }
  if (low.startsWith("garment_s01_")) {
    return titleCaseWords(rawName.slice(12));
  }
  if (low.startsWith("property_")) {
    return titleCaseWords(rawName.slice(9));
  }
  if (low.startsWith("document_")) {
    return titleCaseWords(rawName.slice(9));
  }
  return titleCaseWords(rawName);
}

export function formatSlotName(rawName) {
  if (!rawName) return null;
  const low = String(rawName).toLowerCase();
  if (SLOT_LABELS_EN[low]) return SLOT_LABELS_EN[low];
  if (low.startsWith("slotid_ammo")) return "Ammo";
  if (low.startsWith("slotid_")) return titleCaseWords(rawName.slice(7));
  return titleCaseWords(rawName);
}

export function formatStatLabel(baseName, permName) {
  const bLow = String(baseName || "").toLowerCase();
  const pLow = String(permName || "").toLowerCase();
  const pLabel = pLow ? (STAT_PERM_LABELS_EN[pLow] || formatItemName(permName) || permName) : null;

  if (bLow === "currentlevel" && pLabel) return `${pLabel} Level`;
  if (bLow === "numlevelups" && pLabel) return `Level Ups (${pLabel})`;
  if (bLow === "numleveldowns" && pLabel) return `Level Downs (${pLabel})`;
  if (bLow === "numpickedup" && pLabel) return `Picked Up (${pLabel})`;
  if (bLow === "timedriving" && pLabel) return `Driving Time (${pLabel})`;
  if (bLow === "totaltime" && pLabel) return `Total Time (${pLabel})`;

  const bLabel = STAT_BASE_LABELS_EN[bLow] || titleCaseWords(baseName);
  if (pLabel) return `${bLabel} (${pLabel})`;
  if (["kills", "shots", "deaths"].includes(bLow)) return `${bLabel} (Total)`;
  return bLabel;
}

const LEVEL_SORT_ORDER = new Map([
  ["focus", 1],
  ["cardio", 2],
  ["muscle", 3],
  ["weight", 4],
]);

const ACTIVITY_STAT_BASES = new Set([
  "carjackings",
  "holdups",
  "robbedcashvalue",
  "robbedsafes",
  "robbedtills",
  "robbedvaults",
  "evadedwantedlevel",
  "reachedwantedlevel",
  "numworkouts",
  "numworkoutscompleted",
  "gymmembershipowned",
  "caloriesconsumed",
  "stuntscompleted",
  "uniquestuntscompleted",
  "challengescompleted",
  "raceswon",
  "racesplayed",
  "totalcaught",
  "hotwired",
  "stolen",
  "vehiclesimpounded",
  "timescheated",
  "specialabilityactivenum",
]);

function getStatGroupMeta(baseName, permName) {
  const bLow = String(baseName || "").toLowerCase();
  const pLow = String(permName || "").toLowerCase();

  if (bLow === "currentlevel" || bLow === "numlevelups" || bLow === "numleveldowns") {
    let itemOrder = LEVEL_SORT_ORDER.get(pLow) ?? 50;
    if (bLow === "numlevelups") itemOrder += 100;
    else if (bLow === "numleveldowns") itemOrder += 200;
    return {
      group: "Levels",
      groupOrder: 1,
      itemOrder,
    };
  }
  if (bLow === "kills" || bLow === "drivebykills" || bLow === "knockouts" || bLow === "meleecounters") {
    let itemOrder = 2;
    if (bLow === "kills" && !pLow) itemOrder = 0;
    else if (bLow === "drivebykills") itemOrder = 1;
    else if (bLow === "knockouts" || bLow === "meleecounters") itemOrder = 2;
    else if (pLow.startsWith("ammo_")) itemOrder = 3;
    return { group: "Kills", groupOrder: 2, itemOrder };
  }
  if (bLow === "headshots") {
    return { group: "Headshots", groupOrder: 3, itemOrder: pLow ? 1 : 0 };
  }
  if (bLow === "shots" || bLow === "hits" || bLow === "damagedealt" || bLow === "damagereceived" || bLow === "accuracy" || bLow === "tirespoppedbygunshot") {
    let itemOrder = 6;
    if (bLow === "shots") itemOrder = pLow ? 1 : 0;
    else if (bLow === "hits") itemOrder = pLow ? 3 : 2;
    else if (bLow === "damagedealt") itemOrder = 4;
    else if (bLow === "damagereceived") itemOrder = 5;
    return { group: "Shots & Hits", groupOrder: 4, itemOrder };
  }
  if (bLow === "deaths" || bLow === "busted" || bLow === "suicides") {
    let itemOrder = 2;
    if (bLow === "deaths") itemOrder = pLow ? 1 : 0;
    else if (bLow === "suicides") itemOrder = 3;
    return { group: "Deaths & Wanted", groupOrder: 5, itemOrder };
  }
  if (bLow === "numpickedup") {
    return { group: "Pickups", groupOrder: 6, itemOrder: 0 };
  }
  if (
    bLow === "timedriving" ||
    bLow === "totaltime" ||
    bLow === "time" ||
    bLow === "nearmisses" ||
    bLow === "timeinwantedlevel" ||
    bLow === "longesttimeinwantedlevel" ||
    bLow === "totalplayingtimems" ||
    bLow === "specialabilityactivetime" ||
    bLow === "totaldist" ||
    bLow === "distdriving" ||
    bLow === "fastestspeed" ||
    bLow === "highestjump" ||
    bLow === "maxairtime"
  ) {
    let itemOrder = 3;
    if (bLow === "timedriving") itemOrder = 0;
    else if (bLow === "totaltime") itemOrder = 1;
    else if (bLow === "time") itemOrder = 2;
    return { group: "Time & Driving", groupOrder: 7, itemOrder };
  }
  if (bLow.startsWith("money") || bLow.startsWith("lifetimemoney") || bLow === "bankmoneymax") {
    let itemOrder = 3;
    if (bLow === "moneyownednow") itemOrder = 0;
    else if (bLow === "moneyownednowbank") itemOrder = 1;
    else if (bLow === "moneyownednowpocket") itemOrder = 2;
    return { group: "Money", groupOrder: 8, itemOrder };
  }
  if (ACTIVITY_STAT_BASES.has(bLow)) {
    return { group: "Crimes & Activities", groupOrder: 9, itemOrder: 0 };
  }
  return { group: "Other", groupOrder: 10, itemOrder: 0 };
}

/**
 * Extract structured story quick-edit fields (Money, Ammo, Weapons, Inventory, Player, Clock, Stats)
 * from a loaded SARC (`saveType === 1`) container.
 */
export function extractStoryQuickView(container) {
  if (container?.header?.saveType !== 1) {
    throw new Error("Quick Editor is only available for story savegames (JSAV / saveType=1).");
  }

  const codeBlocks = container.payload?.codeBlocks ?? [];
  const invBlock = findBlockByHash(codeBlocks, HASH_BLOCK_INVENTORY);
  const invRoot = unwrapBlockPayload(invBlock);
  const invArray = invRoot?.["$0x789bdd41"] ?? [];

  const money = [];
  const ammo = [];
  const weapons = [];
  const inventoryItems = [];

  invArray.forEach((inv, invIndex) => {
    const ownerLabel = resolveOwnerLabel(inv, invIndex);
    const playerInv = isPlayerInventory(inv, invIndex);
    const guidMap = buildGuidLookup(inv);

    const basic = inv?.["$0xfc8f2620"];
    const bGuids = basic?.["$0xb4bfeab1"]?.["$data"] ?? [];
    const bItems = basic?.["$0xbe8e255c"]?.["$data"] ?? [];
    const bSlots = basic?.["$0x12ae4287"]?.["$data"] ?? [];
    const bQtys = basic?.["$0xe3fead7a"]?.["$data"] ?? [];

    for (let itemIndex = 0; itemIndex < bItems.length; itemIndex++) {
      const itemHash = bItems[itemIndex] >>> 0;
      const slotHash = bSlots[itemIndex] >>> 0;
      const itemHashHex = formatHashHex(itemHash, false);
      const slotHashHex = formatHashHex(slotHash, false);
      const itemName = resolveHashName(itemHashHex);
      const slotName = resolveHashName(slotHashHex);
      const displayName = itemName || GAME_ITEM_LABELS.has(itemHash) ? formatItemName(itemName, itemHash) : null;
      const slotLabel = formatSlotName(slotName);
      const quantity = Number(isLosslessInt64(bQtys[itemIndex]) ? bQtys[itemIndex].$int64 : (bQtys[itemIndex] ?? 0));
      const isCurrency = itemHash === HASH_CURRENCY_CASH;
      const ammoFlag = isAmmoEntry(itemHash, slotHash, itemName, slotName);

      if (isCurrency) {
        const gKey = bGuids[itemIndex] !== undefined ? guidKey(bGuids[itemIndex]) : null;
        const chain = gKey ? buildParentChain(guidMap, gKey) : [];
        // chain[0] is the currency row itself; classify from its parents.
        const parents = chain.slice(1);
        const cls = classifyMoneyEntry(slotHash, parents, ownerLabel, invIndex, itemIndex);
        money.push({
          invIndex,
          invOwnerLabel: ownerLabel,
          ownerLabel: cls.ownerLabel,
          itemIndex,
          slotHashHex,
          slotName,
          slotLabel,
          accountKind: cls.accountKind,
          accountLabel: cls.accountLabel,
          maxRecommended: cls.maxRecommended,
          quantity,
        });
      }

      if (ammoFlag) {
        ammo.push({
          invIndex,
          ownerLabel,
          itemIndex,
          itemHashHex,
          itemName,
          displayName,
          slotHashHex,
          slotName,
          slotLabel,
          quantity,
        });
      }

      if (playerInv) {
        inventoryItems.push({
          invIndex,
          ownerLabel,
          itemIndex,
          itemHashHex,
          itemName,
          displayName,
          slotHashHex,
          slotName,
          slotLabel,
          quantity,
          isCurrency,
          isAmmo: ammoFlag,
        });
      }
    }

    const wpn = inv?.["$0xc500ddf4"];
    const wItems = wpn?.["$0xbe8e255c"]?.["$data"] ?? [];
    const wSlots = wpn?.["$0x12ae4287"]?.["$data"] ?? [];
    const wQtys = wpn?.["$0xe3fead7a"]?.["$data"] ?? [];
    const wClips = wpn?.["$0x4b22373a"]?.["$data"] ?? [];
    const wLoadedAmmo = wpn?.["$0xc0251e62"]?.["$data"] ?? [];
    const wWear = wpn?.["$0x73d707b5"]?.["$data"] ?? [];

    for (let itemIndex = 0; itemIndex < wItems.length; itemIndex++) {
      const itemHash = wItems[itemIndex] >>> 0;
      const slotHash = wSlots[itemIndex] >>> 0;
      const loadedAmmoHash = (wLoadedAmmo[itemIndex] ?? 0) >>> 0;
      const itemHashHex = formatHashHex(itemHash, false);
      const slotHashHex = formatHashHex(slotHash, false);
      const loadedAmmoHashHex = formatHashHex(loadedAmmoHash, false);
      const itemName = WEAPON_HASHES.get(itemHash) ?? resolveHashName(itemHashHex);
      const slotName = resolveHashName(slotHashHex);

      weapons.push({
        invIndex,
        ownerLabel,
        itemIndex,
        itemHashHex,
        itemName,
        displayName: itemName || GAME_ITEM_LABELS.has(itemHash) ? formatItemName(itemName, itemHash) : null,
        slotHashHex,
        slotName,
        slotLabel: formatSlotName(slotName),
        quantity: Number(wQtys[itemIndex] ?? 0),
        clipAmmo: Number(wClips[itemIndex] ?? 0),
        loadedAmmoHashHex,
        loadedAmmoName: AMMO_HASHES.get(loadedAmmoHash) ?? resolveHashName(loadedAmmoHashHex),
        wear: Number(wWear[itemIndex] ?? 0),
      });
    }
  });

  // PlayerState (Code 0xe528fe31)
  const playerBlock = findBlockByHash(codeBlocks, HASH_BLOCK_PLAYER);
  const pData = unwrapBlockPayload(playerBlock);
  const charHash = pData ? (pData["$0x4e97df33"] >>> 0) : 0;
  const charHashHex = formatHashHex(charHash, false);
  const posObj = pData?.["$0x0c928991"];
  const player = pData
    ? {
        available: true,
        characterHashHex: charHashHex,
        characterName: resolveHashName(charHashHex),
        position: {
          x: Number(posObj?.["$x"] ?? 0),
          y: Number(posObj?.["$y"] ?? 0),
          z: Number(posObj?.["$z"] ?? 0),
        },
        heading: Number(pData["$0x0834e1d0"] ?? 0),
        health: Number(pData["$0x4802abf7"] ?? 0),
        hasPosition: Boolean(pData["$0x2b1468f0"]),
      }
    : { available: false };

  // ClockWeather (Code 0x765fb4e3)
  const clockBlock = findBlockByHash(codeBlocks, HASH_BLOCK_CLOCK);
  const cData = unwrapBlockPayload(clockBlock);
  const clock = cData
    ? {
        available: true,
        hour: Number(cData["$0xc8893d05"] ?? 0),
        minute: Number(cData["$0xfb8c5018"] ?? 0),
        second: Number(cData["$0xae65d6cb"] ?? 0),
        day: Number(cData["$0xdbcb068b"] ?? 1),
        month: Number(cData["$0xbb64a995"] ?? 1),
        year: Number(cData["$0x9ebbbabf"] ?? 2019),
      }
    : { available: false };

  // Stats (Code 0x0635cbd9) — extract moneyownednow / moneyownednowbank summary + hex-free named playerStats
  const statsBlock = findBlockByHash(codeBlocks, HASH_BLOCK_STATS);
  const sData = unwrapBlockPayload(statsBlock);
  const stats = [];
  const playerStats = [];
  if (sData) {
    const baseIds = (sData["$0x50983a95"]?.["$data"] ?? []).map((x) => x >>> 0);
    const permIds = (sData["$0x592f1d24"]?.["$data"] ?? []).map((x) => x >>> 0);
    const ctxIds = (sData["$0xe93457ea"]?.["$data"] ?? []).map((x) => x >>> 0);

    const moneyBankH = joaatString("moneyownednowbank");
    const moneyNowH = joaatString("moneyownednow");
    const ctxOwnerMap = new Map([
      [joaatString("CharLucia"), "Lucia"],
      [joaatString("CharJason"), "Jason"],
      [joaatString("Story000"), "Overall"],
    ]);

    const sec64 = sData["$0x97232209"];
    if (sec64) {
      const bIdxArr = sec64["$0x92f37a48"]?.["$data"] ?? [];
      const cIdxArr = sec64["$0x46be9d78"]?.["$data"] ?? [];
      const valArr = sec64["$0x450ce2f0"]?.["$data"] ?? [];

      for (let i = 0; i < bIdxArr.length; i++) {
        const bh = baseIds[bIdxArr[i]] >>> 0;
        if (bh === moneyBankH || bh === moneyNowH) {
          const bHex = formatHashHex(bh, false);
          const cHex = formatHashHex(ctxIds[cIdxArr[i]] ?? 0, false);
          stats.push({
            section: "$0x97232209",
            index: i,
            baseName: resolveHashName(bHex) ?? bHex,
            ctxHex: cHex,
            value: Number(valArr[i] ?? 0),
          });
        }
      }
    }

    for (const section of ["$0x085ee24c", "$0x0d49085d", "$0x40ee3695", "$0x97232209"]) {
      const sec = sData[section];
      if (!sec) continue;
      const bIdxArr = sec["$0x92f37a48"]?.["$data"] ?? [];
      const pIdxArr = sec["$0x4d20ff5b"]?.["$data"] ?? [];
      const cIdxArr = sec["$0x46be9d78"]?.["$data"] ?? [];
      const valArr = sec["$0x450ce2f0"]?.["$data"] ?? [];

      for (let i = 0; i < bIdxArr.length; i++) {
        const bh = baseIds[bIdxArr[i]] >>> 0;
        const ph = permIds[pIdxArr[i]] >>> 0;
        const ch = ctxIds[cIdxArr[i]] >>> 0;

        const ownerLabel = ctxOwnerMap.get(ch);
        if (!ownerLabel) continue;

        const baseName = resolveHashName(formatHashHex(bh, false));
        if (!baseName) continue;

        const permName = ph === 0 ? null : resolveHashName(formatHashHex(ph, false));
        if (ph !== 0 && !permName) continue;

        const displayName = formatStatLabel(baseName, permName);
        const meta = getStatGroupMeta(baseName, permName);
        playerStats.push({
          section,
          index: i,
          ownerLabel,
          group: meta.group,
          displayName,
          baseName,
          permName,
          value: Number(valArr[i] ?? 0),
          _groupOrder: meta.groupOrder,
          _itemOrder: meta.itemOrder,
        });
      }
    }
  }

  playerStats.sort((a, b) => {
    if (a._groupOrder !== b._groupOrder) return a._groupOrder - b._groupOrder;
    if (a._itemOrder !== b._itemOrder) return a._itemOrder - b._itemOrder;
    return a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" });
  });
  for (const st of playerStats) {
    delete st._groupOrder;
    delete st._itemOrder;
  }

  return {
    header: {
      displayName: container.header.displayName,
      completionPct: container.header.completionPct,
      slotIndex: container.header.slotIndex,
      slotName: container.header.slotName,
      timestamp: container.header.timestamp,
    },
    money,
    ammo,
    weapons,
    inventoryItems,
    player,
    clock,
    stats,
    playerStats,
    characterData: extractCharacterData(container, invArray),
  };
}

const CHARACTER_KEYS = ["lucia", "jason"];
const CHAR_INV_INDEX = { lucia: 0, jason: 1 };
const CHAR_STAT_OWNER = { lucia: "CharLucia", jason: "CharJason" };
const PHYSIQUE_RECORD = { lucia: "$0x149f1b42", jason: "$0x6e3c5198" };
const CAPACITY_SLOTS = { healthmax: 0, staminamax: 1, meleestaminamax: 2, specialabilitymax: 3 };
const LEVEL_FIELDS = {
  muscle: { level: "$0x2c4379f2", points: "$0x6d5fdcac", meter: "$0x9e5680ec" },
  cardio: { level: "$0x381bd0ae", points: "$0xbbacaf36", meter: "$0x62d12a89" },
  focus: { level: "$0xd3de8c6b", points: "$0x168792d9", meter: null },
  weight: { level: "$0x1f03ac22", points: "$0x08afad69", meter: null },
};
const BODY_VALUE_FIELD = "$0x98a91935";

function levelMax(who) {
  return { muscle: who === "lucia" ? 4 : 3, cardio: 3, focus: 3, weight: 3 };
}

function typedArray(obj) {
  if (Array.isArray(obj)) return obj;
  if (obj && Array.isArray(obj.$data)) return obj.$data;
  return null;
}

function findAttrSet(pcData, charKey) {
  const target = joaatString(charKey) >>> 0;
  const sets = pcData?.["$0xdad204f6"];
  if (!Array.isArray(sets)) return null;
  return sets.find((e) => parseHexHash(e?.["$0xacec22be"]?.["$data"] ?? e?.["$0xacec22be"]) === target) ?? null;
}

function findAppearanceOutfit(appData, playerKey) {
  const target = joaatString(playerKey) >>> 0;
  const outfits = appData?.["$0x32fe6867"];
  if (!Array.isArray(outfits)) return null;
  return outfits.find((e) => parseHexHash(e?.["$key"]?.["$data"] ?? e?.["$key"]) === target) ?? null;
}

function getPhysiqueRecords(scriptBlocks) {
  const block = findBlockByHash(scriptBlocks, HASH_BLOCK_PHYSIQUE);
  const data = unwrapBlockPayload(block);
  return { block, records: data?.["$0x45a134ec"] ?? null };
}

function extractCharacterData(container, invArray) {
  const codeBlocks = container.payload?.codeBlocks ?? [];
  const scriptBlocks = container.payload?.scriptBlocks ?? [];
  const pcData = unwrapBlockPayload(findBlockByHash(codeBlocks, HASH_BLOCK_PLAYER_CHAR));
  const appData = unwrapBlockPayload(findBlockByHash(codeBlocks, HASH_BLOCK_APPEARANCE));
  const { records: physRecords } = getPhysiqueRecords(scriptBlocks);

  const out = {};
  for (const who of CHARACTER_KEYS) {
    const set = findAttrSet(pcData, who);
    const attrs = typedArray(set?.["$0x749dbb9e"]);
    const hasAttrs = Array.isArray(attrs) && attrs.length >= 36;

    const capacities = { available: hasAttrs };
    for (const [k, i] of Object.entries(CAPACITY_SLOTS)) capacities[k] = hasAttrs ? Number(attrs[i]) : 0;

    const rec = physRecords?.[PHYSIQUE_RECORD[who]];
    const levels = { available: Boolean(rec), max: levelMax(who) };
    for (const [k, f] of Object.entries(LEVEL_FIELDS)) levels[k] = rec ? Number(rec[f.level] ?? 0) : 0;
    levels.bodyValue = rec ? Number(rec[BODY_VALUE_FIELD] ?? 0) : 0;

    const skillVals = hasAttrs ? SKILL_SLOTS.map((i) => Number(attrs[i])) : [];
    const skills = {
      available: hasAttrs,
      slots: skillVals,
      value: skillVals.length ? Math.round(skillVals.reduce((a, b) => a + b, 0) / skillVals.length) : 0,
      min: skillVals.length ? Math.min(...skillVals) : 0,
      max: skillVals.length ? Math.max(...skillVals) : 0,
    };

    const profile = {
      available: Boolean(set) && set["$0x177caa16"] !== undefined,
      score: Number(set?.["$0x177caa16"] ?? 0),
      level: Number(set?.["$0x5a5b3473"] ?? 0),
    };

    const outfit = findAppearanceOutfit(appData, `player_${who}`);
    const part1 = Array.isArray(outfit?.["$0x5e8a4ee1"]) ? outfit["$0x5e8a4ee1"][1] : null;
    const armour = {
      available: Boolean(part1),
      current: Number(part1?.["$0x45b925e3"] ?? 0),
      max: Number(part1?.["$0x9f8e2fa0"] ?? 0),
      cached: Boolean(outfit?.["$0x65be54f8"]),
    };

    const inv = invArray[CHAR_INV_INDEX[who]];
    const main = inv?.["$0xfc8f2620"];
    const mItems = main?.["$0xbe8e255c"]?.["$data"] ?? [];
    const mSlots = main?.["$0x12ae4287"]?.["$data"] ?? [];
    const mQtys = main?.["$0xe3fead7a"]?.["$data"] ?? [];
    const consumables = CONSUMABLE_DEFS.map((def) => {
      const h = joaatString(def.itemName) >>> 0;
      const row = mItems.findIndex((x, r) => (x >>> 0) === h && (mSlots[r] >>> 0) === HASH_SLOT_POCKET);
      const q = row >= 0 ? mQtys[row] : 0;
      return {
        key: def.key,
        itemName: def.itemName,
        label: GAME_ITEM_LABELS.get(h) || def.label,
        quantity: Number(isLosslessInt64(q) ? q.$int64 : q ?? 0),
        max: def.max,
        rowIndex: row,
      };
    });

    out[who] = {
      available: Boolean(inv),
      capacities,
      levels,
      specialMeter: { available: hasAttrs, value: hasAttrs ? Number(attrs[SPECIAL_METER_SLOT]) : 0 },
      skills,
      profile,
      armour,
      consumables,
    };
  }

  out.relationship = pcData && pcData["$0xab1347a3"] !== undefined
    ? {
        available: true,
        value: Number(pcData["$0xab1347a3"]),
        lowerCap: Number(pcData["$0xe32a3fbf"] ?? 0),
        cap: Number(pcData["$0x41319109"] ?? 100),
        level: Number(pcData["$0x650b110b"] ?? 0),
        locked: Boolean(pcData["$0x5a51aa09"]),
        disabled: Boolean(pcData["$0xa166f47a"]),
      }
    : { available: false };

  return out;
}

function clampInt(val, min, max) {
  const n = Math.trunc(Number(val));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function findStatRowIndex(sData, secKey, baseName, permName, ctxName) {
  const sec = sData?.[secKey];
  if (!sec) return -1;
  const baseIds = (sData["$0x50983a95"]?.["$data"] ?? []).map((x) => x >>> 0);
  const permIds = (sData["$0x592f1d24"]?.["$data"] ?? []).map((x) => x >>> 0);
  const ctxIds = (sData["$0xe93457ea"]?.["$data"] ?? []).map((x) => x >>> 0);
  const bIdxArr = sec["$0x92f37a48"]?.["$data"] ?? [];
  const pIdxArr = sec["$0x4d20ff5b"]?.["$data"] ?? [];
  const cIdxArr = sec["$0x46be9d78"]?.["$data"] ?? [];

  const bTarget = joaatString(baseName) >>> 0;
  const pTarget = permName ? (joaatString(permName) >>> 0) : 0;
  const cTarget = joaatString(ctxName) >>> 0;

  for (let i = 0; i < bIdxArr.length; i++) {
    const bh = baseIds[bIdxArr[i]] >>> 0;
    const ph = (permIds[pIdxArr[i]] ?? 0) >>> 0;
    const ch = ctxIds[cIdxArr[i]] >>> 0;
    if (bh === bTarget && ph === pTarget && ch === cTarget) return i;
  }
  return -1;
}

function getStatValue(sData, secKey, baseName, permName, ctxName) {
  const idx = findStatRowIndex(sData, secKey, baseName, permName, ctxName);
  if (idx < 0) return null;
  const raw = sData[secKey]?.["$0x450ce2f0"]?.["$data"]?.[idx];
  if (raw === undefined) return null;
  return Number(isLosslessInt64(raw) ? raw.$int64 : raw);
}

function setStatValue(sData, secKey, baseName, permName, ctxName, newValue) {
  const idx = findStatRowIndex(sData, secKey, baseName, permName, ctxName);
  if (idx < 0) return false;
  const valArr = sData[secKey]?.["$0x450ce2f0"]?.["$data"];
  if (!valArr) return false;
  const val = Math.trunc(Number(newValue));
  if (!Number.isFinite(val)) return false;
  const cur = Number(isLosslessInt64(valArr[idx]) ? valArr[idx].$int64 : valArr[idx]);
  if (cur === val) return false;
  valArr[idx] = val;
  return true;
}

function computeEstimatedRelLevel(val) {
  if (val >= 100) return 4;
  if (val >= 91) return 3;
  if (val >= 47) return 2;
  if (val >= 20) return 1;
  return 0;
}

function createGuidAllocator(invArray) {
  let high = null;
  const used = new Set();
  const inv0 = invArray[0];
  const m0 = inv0?.["$0xfc8f2620"];
  const m0Items = m0?.["$0xbe8e255c"]?.["$data"] ?? [];
  const m0Guids = m0?.["$0xb4bfeab1"]?.["$data"] ?? [];
  const spIdx = m0Items.findIndex((x) => (x >>> 0) === HASH_SP_PLAYER);
  if (spIdx >= 0 && m0Guids[spIdx] !== undefined) {
    const u = BigInt.asUintN(64, BigInt(guidKey(m0Guids[spIdx])));
    high = u >> 32n;
  }

  for (const inv of invArray) {
    if (!inv) continue;
    for (const pg of inv["$0xd558e4da"]?.["$data"] ?? []) {
      const u = BigInt.asUintN(64, BigInt(guidKey(pg)));
      used.add(u);
      if (high === null) high = u >> 32n;
    }
    for (const bk of BUCKET_KEYS) {
      for (const g of inv[bk]?.["$0xb4bfeab1"]?.["$data"] ?? []) {
        const u = BigInt.asUintN(64, BigInt(guidKey(g)));
        used.add(u);
        if (high === null) high = u >> 32n;
      }
    }
  }
  if (high === null) high = 0n;

  let maxLow = 0n;
  for (const u of used) {
    if ((u >> 32n) === high) {
      const low = u & 0xffffffffn;
      if (low > maxLow) maxLow = low;
    }
  }

  let cursor = maxLow;
  return () => {
    while (true) {
      cursor += 1n;
      if (cursor > 0xffffffffn) {
        throw new Error("Inventory GUID low-32 overflow.");
      }
      const u = (high << 32n) | cursor;
      if (!used.has(u)) {
        used.add(u);
        return { $int64: BigInt.asIntN(64, u).toString() };
      }
    }
  };
}

function findCharacterRootGuid(inv) {
  const list5 = inv?.["$0x1085013f"];
  const items = list5?.["$0xbe8e255c"]?.["$data"] ?? [];
  const guids = list5?.["$0xb4bfeab1"]?.["$data"] ?? [];
  const idx = items.findIndex((x) => (x >>> 0) === HASH_CHARACTER_ITEM);
  if (idx >= 0 && guids[idx] !== undefined) return guids[idx];
  return null;
}

function appendMainListRow(inv, parentGuidObj, itemHash, slotHash, quantity, allocGuid) {
  const itemsArr = inv?.["$0xabb1e011"]?.["$data"];
  const parentsArr = inv?.["$0xd558e4da"]?.["$data"];
  const main = inv?.["$0xfc8f2620"];
  const guidsArr = main?.["$0xb4bfeab1"]?.["$data"];
  const pIdxArr = main?.["$0xc5730137"]?.["$data"];
  const itemIdsArr = main?.["$0xbe8e255c"]?.["$data"];
  const slotIdsArr = main?.["$0x12ae4287"]?.["$data"];
  const qtysArr = main?.["$0xe3fead7a"]?.["$data"];
  const eqArr = typedArray(main?.["$0x63b44f39"]);

  if (!itemsArr || !parentsArr || !guidsArr || !pIdxArr || !itemIdsArr || !slotIdsArr || !qtysArr || !eqArr) {
    throw new Error("Unexpected inventory main-list layout; cannot append item row.");
  }
  if (itemsArr.length >= INVENTORY_ITEM_MAX) {
    throw new Error(`Inventory item limit reached (${INVENTORY_ITEM_MAX}).`);
  }

  const targetParentKey = guidKey(parentGuidObj);
  let parentIdx = parentsArr.findIndex((pg) => guidKey(pg) === targetParentKey);
  if (parentIdx < 0) {
    parentIdx = parentsArr.length;
    parentsArr.push(isLosslessInt64(parentGuidObj) ? { $int64: parentGuidObj.$int64 } : parentGuidObj);
  }

  const newRowIdx = guidsArr.length;
  const newGuidObj = allocGuid();
  guidsArr.push(newGuidObj);
  pIdxArr.push(parentIdx);
  itemIdsArr.push(itemHash >>> 0);
  slotIdsArr.push(slotHash >>> 0);
  qtysArr.push(Math.max(0, Math.trunc(Number(quantity))));
  eqArr.push(false);
  itemsArr.push((newRowIdx << 4) | 1);
  return newRowIdx;
}

function mirrorMoneyToStatsAndLedger(invArray, statsBlock, sData, scriptBlocks) {
  let luciaCash = 0;
  let jasonCash = 0;
  let checkingTotal = 0;
  let savingsTotal = 0;
  let stashTotal = 0;

  for (let invIndex = 0; invIndex < Math.min(2, invArray.length); invIndex++) {
    const inv = invArray[invIndex];
    if (!inv) continue;
    const invOwnerLabel = resolveOwnerLabel(inv, invIndex);
    const guidMap = buildGuidLookup(inv);
    const basic = inv["$0xfc8f2620"];
    const bGuids = basic?.["$0xb4bfeab1"]?.["$data"] ?? [];
    const bItems = basic?.["$0xbe8e255c"]?.["$data"] ?? [];
    const bSlots = basic?.["$0x12ae4287"]?.["$data"] ?? [];
    const bQtys = basic?.["$0xe3fead7a"]?.["$data"] ?? [];

    for (let r = 0; r < bItems.length; r++) {
      if ((bItems[r] >>> 0) !== HASH_CURRENCY_CASH) continue;
      const gKey = bGuids[r] !== undefined ? guidKey(bGuids[r]) : null;
      const chain = gKey ? buildParentChain(guidMap, gKey) : [];
      const cls = classifyMoneyEntry(bSlots[r] >>> 0, chain.slice(1), invOwnerLabel, invIndex, r);
      const qty = Number(isLosslessInt64(bQtys[r]) ? bQtys[r].$int64 : (bQtys[r] ?? 0));
      if (cls.accountKind === "cash") {
        if (invIndex === 0) luciaCash += qty;
        else if (invIndex === 1) jasonCash += qty;
      } else if (cls.accountKind === "checking") {
        checkingTotal += qty;
      } else if (cls.accountKind === "savings") {
        savingsTotal += qty;
      } else if (cls.accountKind === "stash") {
        stashTotal += qty;
      }
    }
  }

  let statsDirty = false;
  if (sData) {
    if (setStatValue(sData, "$0x97232209", "moneyownednowpocket", null, "CharLucia", luciaCash)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowpocket", null, "CharJason", jasonCash)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowbank", null, "CharLucia", checkingTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowbank", null, "CharJason", checkingTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednow", null, "CharLucia", luciaCash + checkingTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednow", null, "CharJason", jasonCash + checkingTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowsavings", null, "CharLucia", savingsTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowsavings", null, "CharJason", savingsTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowstash", null, "CharLucia", stashTotal)) statsDirty = true;
    if (setStatValue(sData, "$0x97232209", "moneyownednowstash", null, "CharJason", stashTotal)) statsDirty = true;
    if (statsDirty && statsBlock) statsBlock.rawJson = null;
  }

  const ledgerBlock = findBlockByHash(scriptBlocks, HASH_BLOCK_LEDGER);
  const ledgerData = unwrapBlockPayload(ledgerBlock)?.["$0x45a134ec"];
  if (ledgerData && typeof ledgerData === "object") {
    let ledgerDirty = false;

    const checkingArr = ledgerData["$0x1e1e8a08"];
    if (Array.isArray(checkingArr) && checkingArr.length > 0) {
      const realEntries = checkingArr.filter((e) => Number(e?.["$0x9d8e7980"] ?? 0) > 0);
      if (realEntries.length > 0) {
        const last = realEntries.reduce((a, b) => (Number(b["$0x9d8e7980"]) >= Number(a["$0x9d8e7980"]) ? b : a));
        const oldBal = Number(last["$0x818f6f6d"] ?? 0);
        if (oldBal !== checkingTotal) {
          last["$0xa662d8be"] = Number(last["$0xa662d8be"] ?? 0) + (checkingTotal - oldBal);
          last["$0x818f6f6d"] = checkingTotal;
          ledgerDirty = true;
        }
      }
    }

    const savingsArr = ledgerData["$0xf4a14422"];
    if (Array.isArray(savingsArr) && savingsArr.length > 0) {
      const realEntries = savingsArr.filter((e) => Number(e?.["$0x9d8e7980"] ?? 0) > 0);
      if (realEntries.length > 0) {
        const last = realEntries[realEntries.length - 1];
        const oldBal = Number(last["$0x818f6f6d"] ?? 0);
        if (oldBal !== savingsTotal) {
          last["$0xa662d8be"] = Number(last["$0xa662d8be"] ?? 0) + (savingsTotal - oldBal);
          last["$0x818f6f6d"] = savingsTotal;
          ledgerDirty = true;
        }
      }
    }

    if (ledgerDirty) ledgerBlock.rawJson = null;
  }
}

/**
 * Apply a quick-edit patch onto a loaded SARC container, marking only touched JSAV blocks dirty (`rawJson = null`).
 */
export function applyStoryQuickPatch(container, patch = {}) {
  if (container?.header?.saveType !== 1) {
    throw new Error("Quick Editor patch is only available for story savegames (saveType=1).");
  }

  const codeBlocks = container.payload?.codeBlocks ?? [];
  const scriptBlocks = container.payload?.scriptBlocks ?? [];
  const statsBlock = findBlockByHash(codeBlocks, HASH_BLOCK_STATS);
  const sData = unwrapBlockPayload(statsBlock);
  let statsDirty = false;

  // 1. Header fields
  if (patch.header && typeof patch.header === "object") {
    if (patch.header.displayName !== undefined) {
      container.header.displayName = String(patch.header.displayName);
    }
    if (patch.header.completionPct !== undefined) {
      const pct = Number(patch.header.completionPct);
      if (Number.isFinite(pct)) {
        container.header.completionPct = Math.min(100, Math.max(0, pct));
      }
    }
    if (patch.header.slotIndex !== undefined) {
      const idx = Math.trunc(Number(patch.header.slotIndex));
      if (Number.isFinite(idx) && idx >= 0) container.header.slotIndex = idx;
    }
  }

  // 2. Generic Player Stats first (so dedicated mirrors in Money / Capacities / Levels always take precedence)
  if (Array.isArray(patch.playerStats) && patch.playerStats.length > 0 && sData) {
    const allowedSections = new Set(["$0x085ee24c", "$0x0d49085d", "$0x40ee3695", "$0x97232209"]);
    for (const entry of patch.playerStats) {
      if (!entry || !allowedSections.has(entry.section)) continue;
      const valArr = sData[entry.section]?.["$0x450ce2f0"]?.["$data"];
      const idx = Math.trunc(Number(entry.index));
      const rawNum = Number(entry.value);
      if (!valArr || idx < 0 || idx >= valArr.length || !Number.isFinite(rawNum)) continue;
      let val;
      if (entry.section === "$0x0d49085d") {
        val = rawNum;
      } else if (entry.section === "$0x40ee3695") {
        val = Math.max(0, Math.trunc(rawNum));
      } else {
        val = Math.trunc(rawNum);
      }
      if (valArr[idx] !== val) {
        valArr[idx] = val;
        statsDirty = true;
      }
    }
  }

  // 3. Inventory block mutations (inventoryItems, ammo, money + mirrors, weapons)
  const invBlock = findBlockByHash(codeBlocks, HASH_BLOCK_INVENTORY);
  const invRoot = unwrapBlockPayload(invBlock);
  const invArray = invRoot?.["$0x789bdd41"] ?? [];
  let invDirty = false;

  const setBasicQuantity = (invIndex, itemIndex, quantity, requireCurrency = false) => {
    const inv = invArray[invIndex];
    const basic = inv?.["$0xfc8f2620"];
    const items = basic?.["$0xbe8e255c"]?.["$data"];
    const qtys = basic?.["$0xe3fead7a"]?.["$data"];
    if (!items || !qtys || itemIndex < 0 || itemIndex >= qtys.length) {
      throw new Error(`Invalid inventory index (${invIndex}:${itemIndex}).`);
    }
    if (requireCurrency && (items[itemIndex] >>> 0) !== HASH_CURRENCY_CASH) {
      throw new Error(`Inventory entry (${invIndex}:${itemIndex}) is not currency_cash.`);
    }
    const q = Math.max(0, Math.trunc(Number(quantity)));
    if (!Number.isFinite(q)) throw new Error("Invalid quantity.");
    qtys[itemIndex] = q;
    invDirty = true;
  };

  if (Array.isArray(patch.inventoryItems)) {
    for (const item of patch.inventoryItems) {
      setBasicQuantity(Number(item.invIndex), Number(item.itemIndex), item.quantity, false);
    }
  }
  if (Array.isArray(patch.ammo)) {
    for (const item of patch.ammo) {
      setBasicQuantity(Number(item.invIndex), Number(item.itemIndex), item.quantity, false);
    }
  }
  if (Array.isArray(patch.money) && patch.money.length > 0) {
    for (const item of patch.money) {
      setBasicQuantity(Number(item.invIndex), Number(item.itemIndex), item.quantity, true);
    }
    mirrorMoneyToStatsAndLedger(invArray, statsBlock, sData, scriptBlocks);
  }

  if (Array.isArray(patch.weapons)) {
    for (const w of patch.weapons) {
      const inv = invArray[Number(w.invIndex)];
      const wpn = inv?.["$0xc500ddf4"];
      const wQtys = wpn?.["$0xe3fead7a"]?.["$data"];
      const wClips = wpn?.["$0x4b22373a"]?.["$data"];
      const wWear = wpn?.["$0x73d707b5"]?.["$data"];
      const idx = Number(w.itemIndex);
      if (!wQtys || idx < 0 || idx >= wQtys.length) {
        throw new Error(`Invalid weapon index (${w.invIndex}:${idx}).`);
      }
      if (w.quantity !== undefined) {
        wQtys[idx] = Math.max(0, Math.trunc(Number(w.quantity)));
        invDirty = true;
      }
      if (w.clipAmmo !== undefined && wClips) {
        wClips[idx] = Math.max(0, Math.trunc(Number(w.clipAmmo)));
        invDirty = true;
      }
      if (w.wear !== undefined && wWear) {
        wWear[idx] = clampInt(w.wear, 0, 255);
        invDirty = true;
      }
    }
  }

  // 4. Core Character Data (Capacities, Levels & Physique, Special Meter, Skills, Profile, Relationship, Armour, Consumables)
  if (patch.characterData && typeof patch.characterData === "object") {
    const pcBlock = findBlockByHash(codeBlocks, HASH_BLOCK_PLAYER_CHAR);
    const pcData = unwrapBlockPayload(pcBlock);
    let pcDirty = false;

    const appBlock = findBlockByHash(codeBlocks, HASH_BLOCK_APPEARANCE);
    const appData = unwrapBlockPayload(appBlock);
    let appDirty = false;

    const { block: physBlock, records: physRecords } = getPhysiqueRecords(scriptBlocks);
    let physDirty = false;

    let allocGuid = null;

    for (const who of CHARACTER_KEYS) {
      const cp = patch.characterData[who];
      if (!cp || typeof cp !== "object") continue;

      const statOwner = CHAR_STAT_OWNER[who];
      const pcSet = findAttrSet(pcData, who);
      const attrs = typedArray(pcSet?.["$0x749dbb9e"]);
      const hasAttrs = Array.isArray(attrs) && attrs.length >= 36;

      // 4a. Capacity Bars (4-copy sync: attrs[0..3], attrs[30..33], Stats points & rank)
      if (cp.capacities && typeof cp.capacities === "object") {
        for (const [qual, slotIdx] of Object.entries(CAPACITY_SLOTS)) {
          if (cp.capacities[qual] === undefined) continue;
          const val = clampInt(cp.capacities[qual], 0, 100);
          if (hasAttrs) {
            if (attrs[slotIdx] !== val) {
              attrs[slotIdx] = val;
              pcDirty = true;
            }
            if (attrs[slotIdx + 30] !== val) {
              attrs[slotIdx + 30] = val;
              pcDirty = true;
            }
          }
          if (sData) {
            if (setStatValue(sData, "$0x085ee24c", "points", qual, statOwner, val)) statsDirty = true;
            if (setStatValue(sData, "$0x085ee24c", "rank", qual, statOwner, val)) statsDirty = true;
          }
        }
      }

      // 4b. Levels & Physique (ScriptCharacterPhysique + Stats + Look slots 29 & 14)
      if (cp.levels && typeof cp.levels === "object") {
        const rec = physRecords?.[PHYSIQUE_RECORD[who]];
        const limits = levelMax(who);
        if (rec) {
          const updated = {};
          for (const [attr, f] of Object.entries(LEVEL_FIELDS)) {
            const oldVal = Number(rec[f.level] ?? 0);
            const rawTarget = cp.levels[attr] !== undefined ? cp.levels[attr] : oldVal;
            const newVal = clampInt(rawTarget, 0, limits[attr]);
            updated[attr] = newVal;
            if (newVal !== oldVal) {
              rec[f.level] = newVal;
              if (rec[f.points] !== undefined) rec[f.points] = 0;
              if (f.meter && rec[f.meter] !== undefined) rec[f.meter] = 0;
              physDirty = true;
            }
            if (sData) {
              if (setStatValue(sData, "$0x085ee24c", "currentlevel", attr, statOwner, newVal)) statsDirty = true;
              if (attr !== "muscle") {
                const downs = getStatValue(sData, "$0x085ee24c", "numleveldowns", attr, statOwner) ?? 0;
                if (setStatValue(sData, "$0x085ee24c", "numlevelups", attr, statOwner, newVal + downs)) statsDirty = true;
              }
            }
          }

          const bodyVal = 4 * updated.muscle + updated.weight;
          if (Number(rec[BODY_VALUE_FIELD] ?? -1) !== bodyVal) {
            rec[BODY_VALUE_FIELD] = bodyVal;
            physDirty = true;
          }
          if (hasAttrs) {
            const muscleLook = MUSCLE_LOOK_VALUES[who][updated.muscle];
            const weightLook = WEIGHT_LOOK_VALUES[updated.weight];
            if (muscleLook !== undefined && attrs[MUSCLE_LOOK_SLOT] !== muscleLook) {
              attrs[MUSCLE_LOOK_SLOT] = muscleLook;
              pcDirty = true;
            }
            if (weightLook !== undefined && attrs[WEIGHT_LOOK_SLOT] !== weightLook) {
              attrs[WEIGHT_LOOK_SLOT] = weightLook;
              pcDirty = true;
            }
          }
        }
      }

      // 4c. Special Meter (slot 24)
      if (cp.specialMeter !== undefined && hasAttrs) {
        const rawVal = typeof cp.specialMeter === "object" ? cp.specialMeter.value : cp.specialMeter;
        if (rawVal !== undefined) {
          const val = clampInt(rawVal, 0, 100);
          if (attrs[SPECIAL_METER_SLOT] !== val) {
            attrs[SPECIAL_METER_SLOT] = val;
            pcDirty = true;
          }
        }
      }

      // 4d. Character Skills (7 skill slots: 9, 10, 13, 15, 19, 20, 35 — NEVER slot 14!)
      if (cp.skills !== undefined && hasAttrs) {
        const rawVal = typeof cp.skills === "object" ? cp.skills.value : cp.skills;
        if (rawVal !== undefined) {
          const val = clampInt(rawVal, 1, 99);
          for (const slotIdx of SKILL_SLOTS) {
            if (attrs[slotIdx] !== val) {
              attrs[slotIdx] = val;
              pcDirty = true;
            }
          }
        }
      }

      // 4e. Criminal Profile (score -100..+4 + optional breaking-point reset)
      if (cp.profile && typeof cp.profile === "object" && pcSet) {
        if (cp.profile.score !== undefined && Number.isFinite(Number(cp.profile.score))) {
          const clamped = Math.min(4.0, Math.max(-100.0, Number(cp.profile.score)));
          const rounded = Number(clamped.toFixed(6));
          if (Number(pcSet["$0x177caa16"]) !== rounded) {
            pcSet["$0x177caa16"] = rounded;
            pcDirty = true;
          }
        }
        if (cp.profile.resetBreakingPoints === true && pcSet["$0x5a5b3473"] !== undefined) {
          if (Number(pcSet["$0x5a5b3473"]) !== 0) {
            pcSet["$0x5a5b3473"] = 0;
            pcDirty = true;
          }
        }
      }

      // 4f. Body Armour (PlayerAppearance part 1 + bCachedArmourValues)
      if (cp.armour && typeof cp.armour === "object" && appData) {
        const outfit = findAppearanceOutfit(appData, `player_${who}`);
        const part1 = Array.isArray(outfit?.["$0x5e8a4ee1"]) ? outfit["$0x5e8a4ee1"][1] : null;
        if (part1 && cp.armour.current !== undefined && Number.isFinite(Number(cp.armour.current))) {
          const val = Math.min(150, Math.max(0, Number(cp.armour.current)));
          const newMax = val > 0 ? Math.max(Number(part1["$0x9f8e2fa0"] ?? 0), 150) : 0;
          const newCached = val > 0;
          if (
            Number(part1["$0x45b925e3"]) !== val ||
            Number(part1["$0x9f8e2fa0"]) !== newMax ||
            Boolean(outfit["$0x65be54f8"]) !== newCached
          ) {
            part1["$0x45b925e3"] = val;
            part1["$0x9f8e2fa0"] = newMax;
            outfit["$0x65be54f8"] = newCached;
            appDirty = true;
          }
        }
      }

      // 4g. Pocket Consumables (update in place or safely append row with console 64-bit GUID)
      if (Array.isArray(cp.consumables) && cp.consumables.length > 0) {
        const inv = invArray[CHAR_INV_INDEX[who]];
        const main = inv?.["$0xfc8f2620"];
        const mItems = main?.["$0xbe8e255c"]?.["$data"];
        const mSlots = main?.["$0x12ae4287"]?.["$data"];
        const mQtys = main?.["$0xe3fead7a"]?.["$data"];
        if (inv && mItems && mSlots && mQtys) {
          const charRootGuid = findCharacterRootGuid(inv);
          for (const entry of cp.consumables) {
            if (!entry || !entry.key) continue;
            const def = CONSUMABLE_DEFS.find((d) => d.key === entry.key);
            if (!def) continue;
            const qty = clampInt(entry.quantity, 0, def.max);
            const itemHash = joaatString(def.itemName) >>> 0;
            const row = mItems.findIndex((x, r) => (x >>> 0) === itemHash && (mSlots[r] >>> 0) === HASH_SLOT_POCKET);
            if (row >= 0) {
              const oldQty = Number(isLosslessInt64(mQtys[row]) ? mQtys[row].$int64 : mQtys[row]);
              if (oldQty !== qty) {
                mQtys[row] = qty;
                invDirty = true;
              }
            } else if (qty > 0) {
              if (!charRootGuid) {
                throw new Error(`Cannot locate character root row in ${who}'s inventory.`);
              }
              if (!allocGuid) allocGuid = createGuidAllocator(invArray);
              appendMainListRow(inv, charRootGuid, itemHash, HASH_SLOT_POCKET, qty, allocGuid);
              invDirty = true;
            }
          }
        }
      }
    }

    // 4h. Shared Relationship (Lucia & Jason)
    const rel = patch.characterData.relationship;
    if (rel && typeof rel === "object" && pcData && pcData["$0xab1347a3"] !== undefined) {
      if (rel.forceUnlock === true) {
        if (pcData["$0x5a51aa09"] !== false) {
          pcData["$0x5a51aa09"] = false;
          pcDirty = true;
        }
        if (pcData["$0xa166f47a"] !== false) {
          pcData["$0xa166f47a"] = false;
          pcDirty = true;
        }
      }
      const isLocked = Boolean(pcData["$0x5a51aa09"]);
      const isDisabled = Boolean(pcData["$0xa166f47a"]);
      if (rel.value !== undefined && (!isLocked && !isDisabled)) {
        const val = clampInt(rel.value, 0, 100);
        const lvl = computeEstimatedRelLevel(val);
        if (Number(pcData["$0xab1347a3"]) !== val) {
          pcData["$0xab1347a3"] = val;
          pcDirty = true;
        }
        if (Number(pcData["$0x650b110b"]) !== lvl) {
          pcData["$0x650b110b"] = lvl;
          pcDirty = true;
        }
      }
    }

    if (pcDirty && pcBlock) pcBlock.rawJson = null;
    if (appDirty && appBlock) appBlock.rawJson = null;
    if (physDirty && physBlock) physBlock.rawJson = null;
  }

  if (invDirty && invBlock) {
    invBlock.rawJson = null;
  }
  if (statsDirty && statsBlock) {
    statsBlock.rawJson = null;
  }

  // 5. PlayerState + sync ScriptPlayerCoords
  if (patch.player && typeof patch.player === "object") {
    const playerBlock = findBlockByHash(codeBlocks, HASH_BLOCK_PLAYER);
    const pData = unwrapBlockPayload(playerBlock);
    let playerDirty = false;

    if (pData) {
      if (patch.player.position && typeof patch.player.position === "object") {
        pData["$0x0c928991"] = pData["$0x0c928991"] ?? {};
        const pos = pData["$0x0c928991"];
        if (patch.player.position.x !== undefined && Number.isFinite(Number(patch.player.position.x))) {
          pos["$x"] = Number(patch.player.position.x);
          playerDirty = true;
        }
        if (patch.player.position.y !== undefined && Number.isFinite(Number(patch.player.position.y))) {
          pos["$y"] = Number(patch.player.position.y);
          playerDirty = true;
        }
        if (patch.player.position.z !== undefined && Number.isFinite(Number(patch.player.position.z))) {
          pos["$z"] = Number(patch.player.position.z);
          playerDirty = true;
        }

        // Sync ScriptPlayerCoords block if present
        const scriptCoordsBlock = findBlockByHash(scriptBlocks, HASH_BLOCK_SCRIPT_COORDS);
        const scData = unwrapBlockPayload(scriptCoordsBlock);
        const scPos = scData?.["$0xdee94c27"]?.["$0x2118c848"];
        if (scPos && typeof scPos === "object") {
          scPos["$x"] = pos["$x"];
          scPos["$y"] = pos["$y"];
          scPos["$z"] = pos["$z"];
          scriptCoordsBlock.rawJson = null;
        }
      }
      if (patch.player.heading !== undefined && Number.isFinite(Number(patch.player.heading))) {
        pData["$0x0834e1d0"] = Number(patch.player.heading);
        playerDirty = true;
      }
      if (patch.player.health !== undefined && Number.isFinite(Number(patch.player.health))) {
        pData["$0x4802abf7"] = Number(patch.player.health);
        playerDirty = true;
      }
      if (playerDirty) playerBlock.rawJson = null;
    }
  }

  // 6. ClockWeather
  if (patch.clock && typeof patch.clock === "object") {
    const clockBlock = findBlockByHash(codeBlocks, HASH_BLOCK_CLOCK);
    const cData = unwrapBlockPayload(clockBlock);
    let clockDirty = false;
    if (cData) {
      if (patch.clock.hour !== undefined) {
        cData["$0xc8893d05"] = clampInt(patch.clock.hour, 0, 23);
        clockDirty = true;
      }
      if (patch.clock.minute !== undefined) {
        cData["$0xfb8c5018"] = clampInt(patch.clock.minute, 0, 59);
        clockDirty = true;
      }
      if (patch.clock.second !== undefined) {
        cData["$0xae65d6cb"] = clampInt(patch.clock.second, 0, 59);
        clockDirty = true;
      }
      if (patch.clock.day !== undefined) {
        cData["$0xdbcb068b"] = clampInt(patch.clock.day, 1, 31);
        clockDirty = true;
      }
      if (patch.clock.month !== undefined) {
        cData["$0xbb64a995"] = clampInt(patch.clock.month, 1, 12);
        clockDirty = true;
      }
      if (patch.clock.year !== undefined) {
        cData["$0x9ebbbabf"] = clampInt(patch.clock.year, 1900, 2100);
        clockDirty = true;
      }
      if (clockDirty) clockBlock.rawJson = null;
    }
  }

  return container;
}
