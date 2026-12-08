import { loadStoryFromMemoryFiles, exportStoryToMemoryFiles } from "./lib/asav.js";
import { extractStoryQuickView, applyStoryQuickPatch } from "./lib/storyEditor.js";
import {
  validateKeysJsonObject,
  saveKeysToStorage,
  loadKeysFromStorage,
  clearKeysFromStorage,
} from "./lib/browserKeys.js";

const state = {
  keys: null,
  rawKeysObj: null,
  keysPersisted: false,
  container: null,
  latestExport: null,
  current: null,
  quickDraft: null,
  quickInitial: null,
  isDirty: false,
};

const $ = (id) => document.getElementById(id);

function renderGtaMeter(el, pct) {
  if (!el) return;
  const clamped = Math.min(100, Math.max(0, Number(pct) || 0));
  if (el.children.length !== 5) {
    el.innerHTML = Array.from({ length: 5 }, () => `<span class="gta-seg"><span class="gta-seg-fill"></span></span>`).join("");
  }
  const fills = el.querySelectorAll(".gta-seg-fill");
  for (let i = 0; i < 5; i++) {
    const segFill = Math.min(100, Math.max(0, ((clamped - i * 20) / 20) * 100));
    fills[i].style.width = `${segFill}%`;
  }
}

function setPauseView(mode = "overview") {
  const validMode = ["overview", "lucia", "jason", "stats"].includes(mode) ? mode : "overview";
  const panel = $("tab-quick");
  if (panel) {
    panel.classList.remove("view-overview", "view-lucia", "view-jason", "view-stats");
    panel.classList.add(`view-${validMode}`);
  }
  const nav = $("pauseNav");
  if (nav) {
    for (const btn of nav.querySelectorAll(".pause-tab")) {
      const isActive = btn.dataset.view === validMode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    }
  }
  if (validMode === "overview" && state.quickDraft) {
    renderCharacterSummaries();
  }
  const ws = document.querySelector(".workspace");
  if (ws) ws.scrollTop = 0;
}

function showToast(msg, isError = false) {
  const el = $("toast");
  el.textContent = msg;
  el.setAttribute("role", isError ? "alert" : "status");
  el.setAttribute("aria-live", isError ? "assertive" : "polite");
  el.classList.toggle("error", isError);
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 4500);
}

function downloadBytes(bytes, filename, mime = "application/octet-stream") {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setKeysCardVisible(visible) {
  $("keysSetupCard").classList.toggle("hidden", !visible);
  $("toggleKeysBtn")?.setAttribute("aria-expanded", String(Boolean(visible)));
}

function markDirty() {
  if (!state.container || state.isDirty) return;
  state.isDirty = true;
  $("unsavedBadge")?.classList.remove("hidden");
  if ($("resetDraftBtn")) $("resetDraftBtn").disabled = false;
}

function clearDirty() {
  state.isDirty = false;
  $("unsavedBadge")?.classList.add("hidden");
  if ($("resetDraftBtn")) $("resetDraftBtn").disabled = true;
}

function updateKeysUi() {
  const hasKeys = Boolean(state.keys);
  const badge = $("keysStatusBadge");
  if (hasKeys) {
    badge.textContent = state.keysPersisted ? "Keys: loaded (local)" : "Keys: loaded (session)";
    badge.className = "pill pill-ok";
    $("keysMetaText").textContent = state.keysPersisted
      ? "Crypto keys are saved in your browser's local storage. Full binary decryption, encryption, and HMAC signing are enabled."
      : "Crypto keys are active in memory for this tab session only (not saved to local storage).";
  } else {
    badge.textContent = "Keys: not loaded";
    badge.className = "pill pill-err";
    $("keysMetaText").textContent =
      "No key file loaded. Import your own compatible key JSON file to work with encrypted binary saves, or load a decrypted jsav.json directly.";
  }
  $("exportKeysBtn").disabled = !state.rawKeysObj;
  $("clearKeysBtn").disabled = !hasKeys;
  $("closeKeysBtn").classList.toggle("hidden", !hasKeys);
  $("dl0Btn").disabled = !hasKeys;
  $("saveQuickLabel").textContent = hasKeys ? "Save & Download ZIP" : "Save & Download jsav.json";
}

function buildViewFromContainer(container) {
  return {
    id: container.id,
    containerName: container.containerName,
    versionTag: container.versionTag,
    header: container.header,
    integrity: container.integrity,
    isJsonOnly: container.isJsonOnly,
    quick: extractStoryQuickView(container),
  };
}

async function readEntryFiles(entry, prefix = "") {
  if (entry.isFile) {
    return new Promise((resolve, reject) => {
      entry.file((file) => {
        resolve([{ file, relPath: prefix + file.name }]);
      }, reject);
    });
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const allEntries = [];
    while (true) {
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      allEntries.push(...batch);
    }
    const out = [];
    for (const child of allEntries) {
      out.push(...(await readEntryFiles(child, `${prefix}${entry.name}/`)));
    }
    return out;
  }
  return [];
}

async function extractDropPayload(dataTransfer) {
  const items = dataTransfer?.items;
  if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === "function") {
    const out = [];
    for (const item of items) {
      const entry = item.webkitGetAsEntry();
      if (entry) out.push(...(await readEntryFiles(entry)));
    }
    if (out.length > 0) return out;
  }
  return Array.from(dataTransfer?.files || []).map((file) => ({
    file,
    relPath: file.webkitRelativePath || file.name,
  }));
}

async function uploadSaveFiles(fileEntries) {
  if (!fileEntries || fileEntries.length === 0) return;
  try {
    showToast(`Loading ${fileEntries.length} file(s) locally…`);
    const files = [];
    for (const entry of fileEntries) {
      const file = entry.file || entry;
      const name = entry.relPath || file.webkitRelativePath || file.name;
      const ab = await file.arrayBuffer();
      files.push({
        name,
        bytes: new Uint8Array(ab),
      });
    }
    const container = loadStoryFromMemoryFiles(files, state.keys);
    state.container = container;
    state.latestExport = null;
    state.current = buildViewFromContainer(container);
    clearDirty();
    setPauseView("overview");
    renderCurrentSave();
    showToast(
      `Loaded "${state.current.header.displayName || state.current.containerName}" locally in browser!`
    );
  } catch (err) {
    if (!state.keys && /key json file is required|crypto keys are required/i.test(err.message)) {
      setKeysCardVisible(true);
    }
    showToast(`Load failed: ${err.message}`, true);
  }
}

function clearCurrentUpload() {
  if (!state.current) return;
  if (state.isDirty && !window.confirm("You have unsaved changes. Discard them and load another savegame?")) {
    return;
  }
  state.container = null;
  state.latestExport = null;
  state.current = null;
  state.quickDraft = null;
  state.quickInitial = null;
  clearDirty();
  renderCurrentSave();
  showToast("Savegame cleared from memory. You can load another savegame.");
}

function initKeysOnStartup() {
  const stored = loadKeysFromStorage();
  if (stored) {
    state.keys = stored.keys;
    state.rawKeysObj = stored.rawJsonObj;
    state.keysPersisted = true;
    if ($("rememberKeysChk")) $("rememberKeysChk").checked = true;
    setKeysCardVisible(false);
  } else {
    state.keys = null;
    state.rawKeysObj = null;
    state.keysPersisted = false;
    setKeysCardVisible(true);
  }
  updateKeysUi();
  renderCurrentSave();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderCurrentSave() {
  const c = state.current;
  if (!c || c.error) {
    $("emptyState").classList.remove("hidden");
    $("editorPane").classList.add("hidden");
    return;
  }
  $("emptyState").classList.add("hidden");
  $("editorPane").classList.remove("hidden");

  $("currentTitle").textContent = c.header.displayName || c.header.slotName || "Story Savegame";
  $("currentTypeBadge").textContent = "Story Savegame";
  const pill = $("currentIntegrityPill");
  pill.textContent = c.integrity.allValid ? "ALL CHECKSUMS OK" : "INTEGRITY ERROR";
  pill.className = `pill ${c.integrity.allValid ? "pill-ok" : "pill-err"}`;
  $("currentSubmeta").textContent = `Slot ${c.header.slotName || "—"} • Version ${c.versionTag}${
    c.isJsonOnly ? " • JSON mode (no keys)" : ""
  }`;
  updateKeysUi();

  if (c.header.saveType === 1 && c.quick) {
    state.quickDraft = JSON.parse(JSON.stringify(c.quick));
    state.quickInitial = {
      playerStats: new Map(
        (c.quick.playerStats || []).map((st) => [`${st.section}:${st.index}`, st.value])
      ),
      inventoryItems: new Map(
        (c.quick.inventoryItems || []).map((it) => [`${it.invIndex}:${it.itemIndex}`, it.quantity])
      ),
    };
    renderQuickEditor();
  } else {
    state.quickDraft = null;
    state.quickInitial = null;
  }
}

function createMoneyCard(m) {
  const card = document.createElement("div");
  card.className = "money-card";
  const showSlot = m.slotLabel && m.slotLabel.toLowerCase() !== m.accountLabel.toLowerCase();
  const isSmallCash = m.accountKind === "cash" || m.accountKind === "stash" || m.accountKind === "mailbox";
  const chipsHtml = isSmallCash
    ? `
      <button type="button" class="quick-chip" data-add="1000">+$1k</button>
      <button type="button" class="quick-chip" data-add="5000">+$5k</button>
      <button type="button" class="quick-chip" data-set="20000">Max $20k</button>
    `
    : `
      <button type="button" class="quick-chip" data-add="10000">+$10k</button>
      <button type="button" class="quick-chip" data-add="100000">+$100k</button>
      <button type="button" class="quick-chip" data-add="1000000">+$1M</button>
      <button type="button" class="quick-chip" data-set="2000000">Max $2M</button>
    `;
  const moneyLabel = `${m.ownerLabel ? `${m.ownerLabel} ` : ""}${m.accountLabel} amount`;
  card.innerHTML = `
    <div class="money-card-head">
      <strong>${escapeHtml(m.accountLabel)}</strong>
      ${showSlot ? `<span class="muted">${escapeHtml(m.slotLabel)}</span>` : ""}
    </div>
    <div class="money-input-row">
      <input type="number" min="0" step="1" value="${m.quantity}" aria-label="${escapeHtml(moneyLabel)}" />
      <div class="quick-chips">${chipsHtml}</div>
    </div>
  `;
  const inp = card.querySelector("input");
  inp.addEventListener("input", () => {
    m.quantity = Math.max(0, Math.trunc(Number(inp.value) || 0));
  });
  card.querySelectorAll(".quick-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.add) m.quantity += Number(btn.dataset.add);
      if (btn.dataset.set) m.quantity = Number(btn.dataset.set);
      inp.value = String(m.quantity);
    });
  });
  return card;
}

function estimateRelLevel(val) {
  if (val >= 100) return 4;
  if (val >= 91) return 3;
  if (val >= 47) return 2;
  if (val >= 20) return 1;
  return 0;
}

function renderSharedSection() {
  const q = state.quickDraft;
  const sharedMoneyCard = $("sharedMoneyCard");
  const sharedMoneyList = $("sharedMoneyList");
  sharedMoneyList.innerHTML = "";
  const sharedItems = (q?.money || []).filter((m) => m.ownerLabel === "Shared");
  sharedMoneyCard.classList.toggle("hidden", sharedItems.length === 0);
  for (const m of sharedItems) {
    sharedMoneyList.appendChild(createMoneyCard(m));
  }

  const relCard = $("relationshipCard");
  const rel = q?.characterData?.relationship;
  if (!rel || !rel.available) {
    relCard.classList.add("hidden");
    return;
  }
  relCard.classList.remove("hidden");

  const rangeInp = $("relRangeInput");
  const numInp = $("relNumInput");
  const badge = $("relLevelBadge");
  const metaLine = $("relMetaLine");
  const unlockWrap = $("relForceUnlockWrap");
  const unlockChk = $("relForceUnlock");

  const isHeld = Boolean(rel.locked || rel.disabled);
  const canEdit = !isHeld || Boolean(rel.forceUnlock);

  rangeInp.value = String(rel.value);
  numInp.value = String(rel.value);
  rangeInp.disabled = !canEdit;
  numInp.disabled = !canEdit;

  const estLvl = canEdit ? estimateRelLevel(rel.value) : rel.level;
  badge.textContent = `Level ${estLvl} / 4`;
  badge.className = `pill ${isHeld && !rel.forceUnlock ? "pill-err" : "pill-ok"}`;
  renderGtaMeter($("relSegmentedBar"), rel.value);
  metaLine.textContent = `Story bounds: ${rel.lowerCap} – ${rel.cap}${isHeld ? " • Locked/Disabled by story" : ""}`;
  unlockWrap.classList.toggle("hidden", !isHeld);
  unlockChk.checked = Boolean(rel.forceUnlock);
}

function renderCharacterMoney(prefix, ownerName) {
  const q = state.quickDraft;
  const box = $(`${prefix}MoneyList`);
  box.innerHTML = "";
  const items = (q?.money || []).filter((m) => m.ownerLabel === ownerName);

  if (items.length === 0) {
    box.innerHTML = `<div class="muted" style="font-size:14px;">No wallet cash found for ${escapeHtml(ownerName)}.</div>`;
    return;
  }

  for (const m of items) {
    box.appendChild(createMoneyCard(m));
  }
}

function renderCharacterCapacities(prefix, who) {
  const q = state.quickDraft;
  const card = $(`${prefix}CapCard`);
  const grid = $(`${prefix}CapGrid`);
  grid.innerHTML = "";
  const cap = q?.characterData?.[who]?.capacities;
  card.classList.toggle("hidden", !cap?.available);
  if (!cap?.available) return;

  const defs = [
    ["healthmax", "Health Capacity", "ico-heart"],
    ["staminamax", "Stamina Capacity", "ico-bolt"],
    ["meleestaminamax", "Melee Stamina Capacity", "ico-shield"],
    ["specialabilitymax", "Focus Capacity", "ico-crosshair"],
  ];
  for (const [key, label, iconId] of defs) {
    const inputId = `${prefix}-cap-${key}`;
    const row = document.createElement("div");
    row.className = "cap-row";
    row.innerHTML = `
      <label for="${inputId}"><span class="cap-label-inner"><svg class="hud-icon hud-icon-sm" aria-hidden="true"><use href="#${iconId}"></use></svg>${escapeHtml(label)}</span> <span>0–100</span></label>
      <input id="${inputId}" type="number" min="0" max="100" step="1" value="${cap[key]}" />
      <div class="gta-meter" aria-hidden="true"></div>
    `;
    const inp = row.querySelector("input");
    const meter = row.querySelector(".gta-meter");
    renderGtaMeter(meter, cap[key]);
    inp.addEventListener("input", () => {
      cap[key] = Math.min(100, Math.max(0, Math.trunc(Number(inp.value) || 0)));
      renderGtaMeter(meter, cap[key]);
    });
    grid.appendChild(row);
  }
}

function renderCharacterLevels(prefix, who) {
  const q = state.quickDraft;
  const card = $(`${prefix}LevelsCard`);
  const grid = $(`${prefix}LevelsGrid`);
  const bodyBadge = $(`${prefix}BodyBadge`);
  grid.innerHTML = "";
  const lv = q?.characterData?.[who]?.levels;
  card.classList.toggle("hidden", !lv?.available);
  if (!lv?.available) return;

  const updateBodyBadge = () => {
    const bv = 4 * (lv.muscle || 0) + (lv.weight || 0);
    lv.bodyValue = bv;
    bodyBadge.textContent = `Body: ${bv}`;
  };
  updateBodyBadge();

  const defs = [
    ["muscle", "Strength Level", lv.max?.muscle ?? (who === "lucia" ? 4 : 3)],
    ["cardio", "Cardio Level", lv.max?.cardio ?? 3],
    ["focus", "Focus Level", lv.max?.focus ?? 3],
    ["weight", "Weight Level", lv.max?.weight ?? 3],
  ];
  for (const [key, label, maxVal] of defs) {
    const inputId = `${prefix}-lvl-${key}`;
    const row = document.createElement("div");
    row.className = "cap-row";
    row.innerHTML = `
      <label for="${inputId}">${escapeHtml(label)} <span>0–${maxVal}</span></label>
      <input id="${inputId}" type="number" min="0" max="${maxVal}" step="1" value="${lv[key]}" />
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => {
      lv[key] = Math.min(maxVal, Math.max(0, Math.trunc(Number(inp.value) || 0)));
      updateBodyBadge();
    });
    grid.appendChild(row);
  }
}

function renderCharacterCore(prefix, who) {
  const q = state.quickDraft;
  const card = $(`${prefix}CoreCard`);
  const box = $(`${prefix}CoreBox`);
  box.innerHTML = "";
  const cd = q?.characterData?.[who];
  const anyAvail = Boolean(
    cd && (cd.specialMeter?.available || cd.skills?.available || cd.profile?.available || cd.armour?.available)
  );
  card.classList.toggle("hidden", !anyAvail);
  if (!anyAvail) return;

  if (cd.specialMeter?.available) {
    const row = document.createElement("div");
    row.className = "core-row";
    row.innerHTML = `
      <div class="core-row-head">
        <strong>Special Meter</strong>
        <span class="muted">0–100</span>
      </div>
      <div class="inline-control">
        <input type="number" min="0" max="100" step="1" value="${cd.specialMeter.value}" aria-label="${escapeHtml(who)} special meter (0 to 100)" />
        <div class="quick-chips">
          <button type="button" class="quick-chip" data-set="100">Full (100)</button>
        </div>
      </div>
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => {
      cd.specialMeter.value = Math.min(100, Math.max(0, Math.trunc(Number(inp.value) || 0)));
    });
    row.querySelector(".quick-chip").addEventListener("click", () => {
      cd.specialMeter.value = 100;
      inp.value = "100";
    });
    box.appendChild(row);
  }

  if (cd.skills?.available) {
    const row = document.createElement("div");
    row.className = "core-row";
    row.innerHTML = `
      <div class="core-row-head">
        <strong>Character Skills (7 Slots)</strong>
        <span class="muted">1–99</span>
      </div>
      <div class="inline-control">
        <input type="number" min="1" max="99" step="1" value="${cd.skills.value}" aria-label="${escapeHtml(who)} character skills (1 to 99)" />
        <div class="quick-chips">
          <button type="button" class="quick-chip" data-set="60">Game Max (60)</button>
          <button type="button" class="quick-chip" data-set="99">Max (99)</button>
        </div>
      </div>
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => {
      cd.skills.value = Math.min(99, Math.max(1, Math.trunc(Number(inp.value) || 1)));
    });
    row.querySelectorAll(".quick-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        cd.skills.value = Number(btn.dataset.set);
        inp.value = String(cd.skills.value);
      });
    });
    box.appendChild(row);
  }

  if (cd.profile?.available) {
    const row = document.createElement("div");
    row.className = "core-row";
    const bpLevel = Number(cd.profile.level ?? 0);
    row.innerHTML = `
      <div class="core-row-head">
        <strong>Criminal Profile</strong>
        <span class="muted">-100 to +4 • Level ${bpLevel}${bpLevel >= 3 ? " (Irredeemable)" : ""}</span>
      </div>
      <div class="inline-control">
        <input type="number" min="-100" max="4" step="0.5" value="${cd.profile.score}" aria-label="${escapeHtml(who)} criminal profile score" />
        <div class="quick-chips">
          <button type="button" class="quick-chip" data-set="4">Professional (+4)</button>
          <button type="button" class="quick-chip" data-set="-25">Hardened (-25)</button>
        </div>
      </div>
      ${bpLevel > 0 ? `
        <label class="checkbox-inline">
          <input type="checkbox" class="bp-reset-chk" ${cd.profile.resetBreakingPoints ? "checked" : ""} />
          <span>Reset breaking points (Level ${bpLevel} &rarr; 0)</span>
        </label>
      ` : ""}
    `;
    const inp = row.querySelector("input[type='number']");
    inp.addEventListener("input", () => {
      const n = Number(inp.value);
      cd.profile.score = Number.isFinite(n) ? Math.min(4, Math.max(-100, n)) : 0;
    });
    row.querySelectorAll(".quick-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        cd.profile.score = Number(btn.dataset.set);
        inp.value = String(cd.profile.score);
      });
    });
    const bpChk = row.querySelector(".bp-reset-chk");
    if (bpChk) {
      bpChk.addEventListener("change", () => {
        cd.profile.resetBreakingPoints = bpChk.checked;
      });
    }
    box.appendChild(row);
  }

  if (cd.armour?.available) {
    const row = document.createElement("div");
    row.className = "core-row";
    row.innerHTML = `
      <div class="core-row-head">
        <strong>Body Armour</strong>
        <span class="muted">0–150</span>
      </div>
      <div class="inline-control">
        <input type="number" min="0" max="150" step="1" value="${cd.armour.current}" aria-label="${escapeHtml(who)} body armour (0 to 150)" />
        <div class="quick-chips">
          <button type="button" class="quick-chip" data-set="0">None (0)</button>
          <button type="button" class="quick-chip" data-set="150">Full (150)</button>
        </div>
      </div>
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => {
      cd.armour.current = Math.min(150, Math.max(0, Number(inp.value) || 0));
    });
    row.querySelectorAll(".quick-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        cd.armour.current = Number(btn.dataset.set);
        inp.value = String(cd.armour.current);
      });
    });
    box.appendChild(row);
  }
}

function renderCharacterConsumables(prefix, who) {
  const q = state.quickDraft;
  const card = $(`${prefix}ConsumablesCard`);
  const listEl = $(`${prefix}ConsumablesList`);
  listEl.innerHTML = "";
  const items = q?.characterData?.[who]?.consumables || [];
  card.classList.toggle("hidden", items.length === 0);
  if (items.length === 0) return;

  for (const item of items) {
    const row = document.createElement("div");
    row.className = "consumable-row";
    row.innerHTML = `
      <div class="consumable-label">
        <strong title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</strong>
        <span>Max ${item.max}</span>
      </div>
      <input type="number" min="0" max="${item.max}" step="1" value="${item.quantity}" aria-label="${escapeHtml(who)} ${escapeHtml(item.label)} quantity" />
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => {
      item.quantity = Math.min(item.max, Math.max(0, Math.trunc(Number(inp.value) || 0)));
    });
    listEl.appendChild(row);
  }
}

function renderCharacterAmmo(prefix, ownerName) {
  const q = state.quickDraft;
  const box = $(`${prefix}AmmoList`);
  const hint = $(`${prefix}AmmoHint`);
  const maxBtn = $(`${prefix}MaxAmmoBtn`);
  box.innerHTML = "";

  const items = (q?.ammo || []).filter((a) => a.ownerLabel === ownerName && (a.displayName || a.itemName));
  maxBtn.classList.toggle("hidden", items.length === 0);

  if (items.length === 0) {
    hint.textContent = "No ammo stacks found in this savegame.";
    return;
  }

  hint.textContent = `${items.length} ammo stack(s) found:`;
  for (const a of items) {
    const card = document.createElement("div");
    card.className = "ammo-card";
    card.innerHTML = `
      <div class="money-card-head">
        <strong>${escapeHtml(a.displayName || a.itemName)}</strong>
        ${a.slotLabel ? `<span class="muted">${escapeHtml(a.slotLabel)}</span>` : ""}
      </div>
      <div class="money-input-row">
        <input type="number" min="0" step="1" value="${a.quantity}" aria-label="${escapeHtml(ownerName)} ${escapeHtml(a.displayName || a.itemName)} ammo quantity" />
        <div class="quick-chips">
          <button type="button" class="quick-chip" data-add="500">+500</button>
          <button type="button" class="quick-chip" data-set="9999">9999</button>
        </div>
      </div>
    `;
    const inp = card.querySelector("input");
    inp.addEventListener("input", () => {
      a.quantity = Math.max(0, Math.trunc(Number(inp.value) || 0));
    });
    card.querySelectorAll(".quick-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.add) a.quantity += Number(btn.dataset.add);
        if (btn.dataset.set) a.quantity = Number(btn.dataset.set);
        inp.value = String(a.quantity);
      });
    });
    box.appendChild(card);
  }
}

function renderCharacterWeapons(prefix, ownerName) {
  const q = state.quickDraft;
  const tbody = $(`${prefix}WeaponsBody`);
  const emptyEl = $(`${prefix}WeaponsEmpty`);
  const tableEl = $(`${prefix}WeaponsTable`);
  tbody.innerHTML = "";

  const items = (q?.weapons || []).filter((w) => w.ownerLabel === ownerName && (w.displayName || w.itemName));
  emptyEl.classList.toggle("hidden", items.length > 0);
  tableEl.classList.toggle("hidden", items.length === 0);

  for (const w of items) {
    const wName = w.displayName || w.itemName;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(wName)}</td>
      <td class="muted">${escapeHtml(w.slotLabel || "—")}</td>
      <td><input type="number" class="w-clip" min="0" step="1" value="${w.clipAmmo}" aria-label="${escapeHtml(ownerName)} ${escapeHtml(wName)} clip ammo" /></td>
      <td><input type="number" class="w-wear" min="0" max="255" step="1" value="${w.wear}" aria-label="${escapeHtml(ownerName)} ${escapeHtml(wName)} wear" /></td>
      <td><input type="number" class="w-qty" min="0" step="1" value="${w.quantity}" aria-label="${escapeHtml(ownerName)} ${escapeHtml(wName)} quantity" /></td>
    `;
    const cInp = tr.querySelector(".w-clip");
    const wrInp = tr.querySelector(".w-wear");
    const qInp = tr.querySelector(".w-qty");
    cInp.addEventListener("input", () => { w.clipAmmo = Math.max(0, Math.trunc(Number(cInp.value) || 0)); });
    wrInp.addEventListener("input", () => { w.wear = Math.min(255, Math.max(0, Math.trunc(Number(wrInp.value) || 0))); });
    qInp.addEventListener("input", () => { w.quantity = Math.max(0, Math.trunc(Number(qInp.value) || 0)); });
    tbody.appendChild(tr);
  }
}

function renderGroupedStatRows(tbody, items, inputStyle = "") {
  let lastGroup = null;
  for (const st of items) {
    const group = st.group || "Other";
    if (group !== lastGroup) {
      const groupTr = document.createElement("tr");
      groupTr.className = "stat-group-row";
      groupTr.innerHTML = `<th colspan="2" scope="colgroup">${escapeHtml(group)}</th>`;
      tbody.appendChild(groupTr);
      lastGroup = group;
    }

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(st.displayName)}</td>
      <td><input type="number" step="any" value="${st.value}" aria-label="${escapeHtml(st.displayName)} value"${inputStyle ? ` style="${inputStyle}"` : ""} /></td>
    `;
    const inp = tr.querySelector("input");
    inp.addEventListener("input", () => {
      const n = Number(inp.value);
      st.value = Number.isFinite(n) ? n : 0;
    });
    tbody.appendChild(tr);
  }
}

function renderCharacterStats(prefix, ownerName) {
  const q = state.quickDraft;
  const tbody = $(`${prefix}StatsBody`);
  const emptyEl = $(`${prefix}StatsEmpty`);
  const tableEl = $(`${prefix}StatsTable`);
  const filter = ($(`${prefix}StatsSearch`).value || "").trim().toLowerCase();
  tbody.innerHTML = "";

  const items = (q?.playerStats || []).filter((st) => {
    if (st.ownerLabel !== ownerName || !st.displayName) return false;
    if (!filter) return true;
    return (
      st.displayName.toLowerCase().includes(filter) ||
      (st.group && st.group.toLowerCase().includes(filter)) ||
      st.baseName.toLowerCase().includes(filter) ||
      (st.permName && st.permName.toLowerCase().includes(filter))
    );
  });
  emptyEl.classList.toggle("hidden", items.length > 0);
  tableEl.classList.toggle("hidden", items.length === 0);

  renderGroupedStatRows(tbody, items);
}

function renderCharacterInventory(prefix, ownerName) {
  const q = state.quickDraft;
  if (!q) return;
  const items = q.inventoryItems.filter(
    (it) => it.ownerLabel === ownerName && (it.displayName || it.itemName)
  );
  $(`${prefix}InvCount`).textContent = String(items.length);

  const filter = ($(`${prefix}InvSearch`).value || "").trim().toLowerCase();
  const tbody = $(`${prefix}InvBody`);
  tbody.innerHTML = "";

  const rows = items.filter((it) => {
    if (!filter) return true;
    return (
      (it.displayName && it.displayName.toLowerCase().includes(filter)) ||
      (it.itemName && it.itemName.toLowerCase().includes(filter)) ||
      (it.slotLabel && it.slotLabel.toLowerCase().includes(filter))
    );
  });

  for (const it of rows) {
    const itemName = it.displayName || it.itemName;
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="muted">${it.itemIndex}</td>
      <td>${escapeHtml(itemName)}</td>
      <td>${escapeHtml(it.slotLabel || "—")}</td>
      <td><input type="number" min="0" step="1" value="${it.quantity}" aria-label="${escapeHtml(ownerName)} ${escapeHtml(itemName)} quantity" /></td>
    `;
    const inp = tr.querySelector("input");
    inp.addEventListener("input", () => {
      it.quantity = Math.max(0, Math.trunc(Number(inp.value) || 0));
    });
    tbody.appendChild(tr);
  }
}

function renderCharacterColumn(prefix, ownerName) {
  const who = ownerName.toLowerCase();
  renderCharacterMoney(prefix, ownerName);
  renderCharacterCapacities(prefix, who);
  renderCharacterLevels(prefix, who);
  renderCharacterCore(prefix, who);
  renderCharacterConsumables(prefix, who);
  renderCharacterAmmo(prefix, ownerName);
  renderCharacterWeapons(prefix, ownerName);
  renderCharacterStats(prefix, ownerName);
  renderCharacterInventory(prefix, ownerName);
}

function renderOtherCharacters() {
  const q = state.quickDraft;
  const card = $("otherCharCard");
  const content = $("otherCharContent");
  content.innerHTML = "";

  const isKnown = (owner) => owner === "Lucia" || owner === "Jason" || owner === "Shared";
  const extraMoney = (q?.money || []).filter((m) => !isKnown(m.ownerLabel));
  const extraAmmo = (q?.ammo || []).filter((a) => !isKnown(a.ownerLabel) && (a.displayName || a.itemName));

  card.classList.toggle("hidden", extraMoney.length === 0 && extraAmmo.length === 0);
  for (const m of extraMoney) {
    const row = document.createElement("div");
    row.className = "money-card";
    const showSlot = m.slotLabel && m.slotLabel.toLowerCase() !== m.accountLabel.toLowerCase();
    row.innerHTML = `
      <div class="money-card-head">
        <strong>${escapeHtml(m.ownerLabel)} — ${escapeHtml(m.accountLabel)}</strong>
        ${showSlot ? `<span class="muted">${escapeHtml(m.slotLabel)}</span>` : ""}
      </div>
      <div class="money-input-row"><input type="number" min="0" step="1" value="${m.quantity}" aria-label="${escapeHtml(m.ownerLabel)} ${escapeHtml(m.accountLabel)} amount" /></div>
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => { m.quantity = Math.max(0, Math.trunc(Number(inp.value) || 0)); });
    content.appendChild(row);
  }
  for (const a of extraAmmo) {
    const row = document.createElement("div");
    row.className = "ammo-card";
    row.innerHTML = `
      <div class="money-card-head">
        <strong>${escapeHtml(a.ownerLabel)} — ${escapeHtml(a.displayName || a.itemName)}</strong>
        ${a.slotLabel ? `<span class="muted">${escapeHtml(a.slotLabel)}</span>` : ""}
      </div>
      <div class="money-input-row"><input type="number" min="0" step="1" value="${a.quantity}" aria-label="${escapeHtml(a.ownerLabel)} ${escapeHtml(a.displayName || a.itemName)} ammo quantity" /></div>
    `;
    const inp = row.querySelector("input");
    inp.addEventListener("input", () => { a.quantity = Math.max(0, Math.trunc(Number(inp.value) || 0)); });
    content.appendChild(row);
  }
}

function renderCharacterSummaries() {
  const q = state.quickDraft;
  if (!q) return;

  const activeChar = q.player?.characterName;
  $("luciaOverviewActiveBadge").classList.toggle("hidden", activeChar !== "PLAYER_LUCIA");
  $("jasonOverviewActiveBadge").classList.toggle("hidden", activeChar !== "PLAYER_JASON");

  for (const [who, ownerName] of [["lucia", "Lucia"], ["jason", "Jason"]]) {
    const wallets = (q.money || []).filter((m) => m.ownerLabel === ownerName);
    const totalCash = wallets.reduce((acc, m) => acc + (Number(m.quantity) || 0), 0);
    $(`${who}SummaryCash`).textContent = wallets.length ? `$${totalCash.toLocaleString("en-US")}` : "—";

    const cd = q.characterData?.[who];
    $(`${who}SummaryArmour`).textContent = cd?.armour?.available ? `${cd.armour.current} / 150` : "—";
    $(`${who}SummaryBody`).textContent = cd?.levels?.available ? `Body ${cd.levels.bodyValue}` : "—";

    const cap = cd?.capacities;
    renderGtaMeter($(`${who}SummaryHealth`), cap?.available ? cap.healthmax : 0);
    renderGtaMeter($(`${who}SummaryStamina`), cap?.available ? cap.staminamax : 0);
    renderGtaMeter($(`${who}SummaryFocus`), cap?.available ? cap.specialabilitymax : 0);
  }
}

function renderQuickEditor() {
  const q = state.quickDraft;
  if (!q) return;

  const activeChar = q.player?.characterName;
  $("luciaActiveBadge").classList.toggle("hidden", activeChar !== "PLAYER_LUCIA");
  $("jasonActiveBadge").classList.toggle("hidden", activeChar !== "PLAYER_JASON");

  renderSharedSection();
  renderCharacterSummaries();
  renderCharacterColumn("lucia", "Lucia");
  renderCharacterColumn("jason", "Jason");
  renderOtherCharacters();

  // Player Stats (Global Story Stats)
  const globalStats = (q.playerStats || []).filter((st) => st.ownerLabel === "Overall" && st.displayName);
  $("quickStatsCount").textContent = String(globalStats.length);
  renderQuickStatsTable();
}

function renderQuickStatsTable() {
  const q = state.quickDraft;
  if (!q) return;
  const filter = ($("quickStatsSearch").value || "").trim().toLowerCase();
  const tbody = $("quickStatsBody");
  tbody.innerHTML = "";

  const rows = (q.playerStats || []).filter((st) => {
    if (st.ownerLabel !== "Overall" || !st.displayName) return false;
    if (!filter) return true;
    return (
      st.displayName.toLowerCase().includes(filter) ||
      (st.group && st.group.toLowerCase().includes(filter)) ||
      st.baseName.toLowerCase().includes(filter) ||
      (st.permName && st.permName.toLowerCase().includes(filter))
    );
  });

  renderGroupedStatRows(tbody, rows, "width:104px;");
}

function buildQuickPatchFromDraft() {
  const q = state.quickDraft;
  const initStats = state.quickInitial?.playerStats;
  const initInv = state.quickInitial?.inventoryItems;

  const changedInv = q.inventoryItems
    .filter((it) => !initInv || initInv.get(`${it.invIndex}:${it.itemIndex}`) !== it.quantity)
    .map((it) => ({
      invIndex: it.invIndex,
      itemIndex: it.itemIndex,
      quantity: it.quantity,
    }));

  const changedStats = (q.playerStats || [])
    .filter((st) => !initStats || initStats.get(`${st.section}:${st.index}`) !== st.value)
    .map((st) => ({
      section: st.section,
      index: st.index,
      value: st.value,
    }));

  const characterData = {};
  if (q.characterData) {
    for (const who of ["lucia", "jason"]) {
      const cd = q.characterData[who];
      if (!cd) continue;
      characterData[who] = {
        capacities: cd.capacities?.available
          ? {
              healthmax: cd.capacities.healthmax,
              staminamax: cd.capacities.staminamax,
              meleestaminamax: cd.capacities.meleestaminamax,
              specialabilitymax: cd.capacities.specialabilitymax,
            }
          : undefined,
        levels: cd.levels?.available
          ? {
              muscle: cd.levels.muscle,
              cardio: cd.levels.cardio,
              focus: cd.levels.focus,
              weight: cd.levels.weight,
            }
          : undefined,
        specialMeter: cd.specialMeter?.available ? cd.specialMeter.value : undefined,
        skills: cd.skills?.available ? cd.skills.value : undefined,
        profile: cd.profile?.available
          ? {
              score: cd.profile.score,
              resetBreakingPoints: Boolean(cd.profile.resetBreakingPoints),
            }
          : undefined,
        armour: cd.armour?.available ? { current: cd.armour.current } : undefined,
        consumables: Array.isArray(cd.consumables)
          ? cd.consumables.map((c) => ({ key: c.key, quantity: c.quantity }))
          : undefined,
      };
    }
    if (q.characterData.relationship?.available) {
      characterData.relationship = {
        value: q.characterData.relationship.value,
        forceUnlock: Boolean(q.characterData.relationship.forceUnlock),
      };
    }
  }

  return {
    inventoryItems: changedInv,
    money: q.money.map((m) => ({
      invIndex: m.invIndex,
      itemIndex: m.itemIndex,
      quantity: m.quantity,
    })),
    ammo: q.ammo.map((a) => ({
      invIndex: a.invIndex,
      itemIndex: a.itemIndex,
      quantity: a.quantity,
    })),
    weapons: q.weapons.map((w) => ({
      invIndex: w.invIndex,
      itemIndex: w.itemIndex,
      clipAmmo: w.clipAmmo,
      wear: w.wear,
      quantity: w.quantity,
    })),
    playerStats: changedStats,
    characterData,
  };
}

function commitDraftAndExport() {
  if (!state.container || !state.quickDraft) return null;
  const patch = buildQuickPatchFromDraft();
  applyStoryQuickPatch(state.container, patch);
  const exported = exportStoryToMemoryFiles(state.container, state.keys);
  state.latestExport = exported;
  state.current = buildViewFromContainer(state.container);
  renderCurrentSave();
  return exported;
}

function saveAndDownloadPrimary() {
  if (!state.container || !state.quickDraft) return;
  try {
    const exported = commitDraftAndExport();
    if (!exported) return;
    if (state.keys && exported.zipBytes) {
      downloadBytes(exported.zipBytes, `${exported.containerName}.zip`, "application/zip");
      clearDirty();
      showToast(
        `Saved, re-encrypted & downloaded ${exported.containerName}.zip (allValid=${exported.integrity.allValid}).`
      );
    } else {
      downloadBytes(exported.jsavJsonBytes, `${exported.containerName || "story"}.jsav.json`, "application/json");
      clearDirty();
      showToast(
        `Saved & downloaded ${exported.containerName || "story"}.jsav.json (JSON mode — no crypto keys loaded).`
      );
    }
  } catch (err) {
    showToast(err.message, true);
  }
}

function resetQuickDraft() {
  if (!state.container) return;
  state.current = buildViewFromContainer(state.container);
  clearDirty();
  renderCurrentSave();
  showToast("Unsaved changes reset.");
}

$("resetDraftBtn").addEventListener("click", resetQuickDraft);

$("dlJsavBtn").addEventListener("click", () => {
  try {
    const exported = commitDraftAndExport();
    if (!exported) return;
    downloadBytes(exported.jsavJsonBytes, `${exported.containerName || "story"}.jsav.json`, "application/json");
    clearDirty();
    showToast("Saved & downloaded updated jsav.json.");
  } catch (err) {
    showToast(err.message, true);
  }
});

$("dl0Btn").addEventListener("click", () => {
  if (!state.keys) {
    setKeysCardVisible(true);
    showToast("Crypto keys are required to export encrypted File 0.", true);
    return;
  }
  try {
    const exported = commitDraftAndExport();
    if (!exported?.file0Bytes) return;
    downloadBytes(exported.file0Bytes, "0", "application/octet-stream");
    clearDirty();
    showToast(`Saved, signed & downloaded File 0 (allValid=${exported.integrity.allValid}).`);
  } catch (err) {
    showToast(err.message, true);
  }
});

// Event wiring
$("saveQuickBtn").addEventListener("click", saveAndDownloadPrimary);

const SEARCH_INPUT_IDS = new Set([
  "luciaStatsSearch",
  "luciaInvSearch",
  "jasonStatsSearch",
  "jasonInvSearch",
  "quickStatsSearch",
]);

const tabQuickEl = $("tab-quick");
tabQuickEl.addEventListener("input", (e) => {
  if (e.target && !SEARCH_INPUT_IDS.has(e.target.id)) markDirty();
});
tabQuickEl.addEventListener("change", (e) => {
  if (e.target && !SEARCH_INPUT_IDS.has(e.target.id)) markDirty();
});
tabQuickEl.addEventListener("click", (e) => {
  const btn = e.target?.closest?.(".quick-chip, #luciaMaxCapBtn, #luciaMaxLvlBtn, #luciaMaxConsBtn, #luciaMaxAmmoBtn, #jasonMaxCapBtn, #jasonMaxLvlBtn, #jasonMaxConsBtn, #jasonMaxAmmoBtn");
  if (btn) markDirty();
});

window.addEventListener("beforeunload", (e) => {
  if (state.container && state.isDirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});
const wireMaxAmmo = (prefix, ownerName) => {
  $(`${prefix}MaxAmmoBtn`).addEventListener("click", () => {
    if (!state.quickDraft) return;
    for (const a of state.quickDraft.ammo) {
      if (a.ownerLabel === ownerName) a.quantity = 9999;
    }
    renderCharacterAmmo(prefix, ownerName);
    showToast(`All ammo fields for ${ownerName} set to 9999 (click Save to apply!).`);
  });
};
wireMaxAmmo("lucia", "Lucia");
wireMaxAmmo("jason", "Jason");

const wireCharacterQuickBtns = (prefix, ownerName) => {
  const who = ownerName.toLowerCase();
  $(`${prefix}MaxCapBtn`).addEventListener("click", () => {
    const cap = state.quickDraft?.characterData?.[who]?.capacities;
    if (!cap?.available) return;
    cap.healthmax = 100;
    cap.staminamax = 100;
    cap.meleestaminamax = 100;
    cap.specialabilitymax = 100;
    renderCharacterCapacities(prefix, who);
    showToast(`All capacities for ${ownerName} set to 100 (click Save to apply!).`);
  });

  $(`${prefix}MaxLvlBtn`).addEventListener("click", () => {
    const lv = state.quickDraft?.characterData?.[who]?.levels;
    if (!lv?.available) return;
    lv.muscle = lv.max?.muscle ?? (who === "lucia" ? 4 : 3);
    lv.cardio = lv.max?.cardio ?? 3;
    lv.focus = lv.max?.focus ?? 3;
    renderCharacterLevels(prefix, who);
    showToast(`Safe max levels set for ${ownerName} (click Save to apply!).`);
  });

  $(`${prefix}MaxConsBtn`).addEventListener("click", () => {
    const items = state.quickDraft?.characterData?.[who]?.consumables;
    if (!items) return;
    for (const it of items) it.quantity = it.max;
    renderCharacterConsumables(prefix, who);
    showToast(`All consumables for ${ownerName} maxed (click Save to apply!).`);
  });

  $(`${prefix}StatsSearch`).addEventListener("input", () => renderCharacterStats(prefix, ownerName));
};
wireCharacterQuickBtns("lucia", "Lucia");
wireCharacterQuickBtns("jason", "Jason");

$("relRangeInput").addEventListener("input", (e) => {
  const rel = state.quickDraft?.characterData?.relationship;
  if (!rel?.available) return;
  rel.value = Math.min(100, Math.max(0, Math.trunc(Number(e.target.value) || 0)));
  $("relNumInput").value = String(rel.value);
  $("relLevelBadge").textContent = `Level ${estimateRelLevel(rel.value)} / 4`;
  renderGtaMeter($("relSegmentedBar"), rel.value);
});
$("relNumInput").addEventListener("input", (e) => {
  const rel = state.quickDraft?.characterData?.relationship;
  if (!rel?.available) return;
  rel.value = Math.min(100, Math.max(0, Math.trunc(Number(e.target.value) || 0)));
  $("relRangeInput").value = String(rel.value);
  $("relLevelBadge").textContent = `Level ${estimateRelLevel(rel.value)} / 4`;
  renderGtaMeter($("relSegmentedBar"), rel.value);
});
$("relForceUnlock").addEventListener("change", (e) => {
  const rel = state.quickDraft?.characterData?.relationship;
  if (!rel?.available) return;
  rel.forceUnlock = Boolean(e.target.checked);
  renderSharedSection();
});

$("luciaInvSearch").addEventListener("input", () => renderCharacterInventory("lucia", "Lucia"));
$("jasonInvSearch").addEventListener("input", () => renderCharacterInventory("jason", "Jason"));
$("quickStatsSearch").addEventListener("input", renderQuickStatsTable);

if ($("pauseNav")) {
  const tabs = Array.from($("pauseNav").querySelectorAll(".pause-tab"));
  for (let i = 0; i < tabs.length; i++) {
    const btn = tabs[i];
    btn.addEventListener("click", () => setPauseView(btn.dataset.view || "overview"));
    btn.addEventListener("keydown", (e) => {
      let nextIdx = -1;
      if (e.key === "ArrowRight") nextIdx = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") nextIdx = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") nextIdx = 0;
      else if (e.key === "End") nextIdx = tabs.length - 1;
      if (nextIdx !== -1) {
        e.preventDefault();
        tabs[nextIdx].focus();
        setPauseView(tabs[nextIdx].dataset.view || "overview");
      }
    });
  }
}
$("selectLuciaCard")?.addEventListener("click", () => setPauseView("lucia"));
$("selectJasonCard")?.addEventListener("click", () => setPauseView("jason"));

function bindDropzone(el) {
  el.addEventListener("dragover", (e) => {
    e.preventDefault();
    el.classList.add("dragover");
  });
  el.addEventListener("dragleave", () => el.classList.remove("dragover"));
  el.addEventListener("drop", async (e) => {
    e.preventDefault();
    el.classList.remove("dragover");
    const dropped = await extractDropPayload(e.dataTransfer);
    await uploadSaveFiles(dropped);
  });
}
bindDropzone($("uploadDropzone"));

$("uploadFilesBtn").addEventListener("click", () => $("uploadFilesInput").click());
$("uploadFolderBtn").addEventListener("click", () => $("uploadFolderInput").click());

$("uploadFilesInput").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  await uploadSaveFiles(files);
});
$("uploadFolderInput").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  await uploadSaveFiles(files);
});

$("toggleKeysBtn").addEventListener("click", () => {
  setKeysCardVisible($("keysSetupCard").classList.contains("hidden"));
});
$("closeKeysBtn").addEventListener("click", () => setKeysCardVisible(false));

$("importKeysBtn").addEventListener("click", () => $("keysFileInput").click());
$("keysFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const { rawJsonObj, keys } = validateKeysJsonObject(parsed);
    const persist = Boolean($("rememberKeysChk")?.checked);
    if (persist) {
      saveKeysToStorage(rawJsonObj);
      state.keysPersisted = true;
    } else {
      clearKeysFromStorage();
      state.keysPersisted = false;
    }
    state.keys = keys;
    state.rawKeysObj = rawJsonObj;
    updateKeysUi();
    setKeysCardVisible(false);
    showToast(
      persist
        ? "Imported keys file & saved to browser storage!"
        : "Imported keys file for this session only (not saved to localStorage)."
    );
  } catch (err) {
    showToast(`Key import failed: ${err.message}`, true);
  }
});

$("rememberKeysChk")?.addEventListener("change", (e) => {
  const persist = Boolean(e.target.checked);
  if (!state.rawKeysObj) return;
  if (persist) {
    saveKeysToStorage(state.rawKeysObj);
    state.keysPersisted = true;
    updateKeysUi();
    showToast("Keys saved to browser storage.");
  } else {
    clearKeysFromStorage();
    state.keysPersisted = false;
    updateKeysUi();
    showToast("Removed keys from browser storage — kept in memory for this session only.");
  }
});

$("exportKeysBtn").addEventListener("click", () => {
  if (!state.rawKeysObj) return;
  const text = `${JSON.stringify(state.rawKeysObj, null, 2)}\n`;
  downloadBytes(new TextEncoder().encode(text), ".gtavi-keys.json", "application/json");
  showToast("Exported .gtavi-keys.json locally.");
});

$("clearKeysBtn").addEventListener("click", () => {
  clearKeysFromStorage();
  state.keys = null;
  state.rawKeysObj = null;
  state.keysPersisted = false;
  updateKeysUi();
  setKeysCardVisible(true);
  showToast("Cleared stored keys from browser storage.");
});

$("clearSaveBtn").addEventListener("click", clearCurrentUpload);

initKeysOnStartup();
