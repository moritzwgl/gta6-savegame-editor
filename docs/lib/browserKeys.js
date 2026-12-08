import { parseKeysJson } from "./cryptoCore.js";

export const KEYS_STORAGE_KEY = "gtavi_save_editor_keys_v1";

/**
 * Validate a user-provided key JSON object and parse it into typed key tables.
 */
export function validateKeysJsonObject(rawObj) {
  if (!rawObj || typeof rawObj !== "object") {
    throw new Error("Invalid keys file: expected JSON object.");
  }
  const keys = parseKeysJson(rawObj);
  return { rawJsonObj: rawObj, keys };
}

export function saveKeysToStorage(rawJsonObj, storage = globalThis.localStorage) {
  if (!storage) return false;
  storage.setItem(KEYS_STORAGE_KEY, JSON.stringify(rawJsonObj));
  return true;
}

export function loadKeysFromStorage(storage = globalThis.localStorage) {
  if (!storage) return null;
  const text = storage.getItem(KEYS_STORAGE_KEY);
  if (!text) return null;
  try {
    const rawJsonObj = JSON.parse(text);
    const keys = parseKeysJson(rawJsonObj);
    return { rawJsonObj, keys };
  } catch {
    return null;
  }
}

export function clearKeysFromStorage(storage = globalThis.localStorage) {
  if (!storage) return;
  storage.removeItem(KEYS_STORAGE_KEY);
}
