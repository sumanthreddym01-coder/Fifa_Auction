const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const A = require("./auction-core.js");
require("./players.js");
require("./player-photos.js");
const players = globalThis.STARTER_PLAYERS;
const source = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

function openApp(state, { pool = null, confirm = true, readFailure = false, writeFailure = false, motion = null } = {}) {
  const storage = new Map();
  if (state) storage.set("pitchside.auction.v1", JSON.stringify(state));
  if (pool) storage.set("pitchside.player-pool.v1", JSON.stringify(pool));
  if (motion !== null) storage.set("pitchside.animations.v1", motion);
  let writes = 0;
  const downloads = [];
  const confirmations = [];
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) elements.set(selector, {
      textContent: "", innerHTML: "", listeners: {},
      addEventListener(type, callback) { this.listeners[type] = callback; },
      querySelectorAll(selector) {
        assert.equal(selector, "[data-delete-player]");
        return [...this.innerHTML.matchAll(/data-delete-player="([^"]+)"/g)].map(match => ({ dataset: { deletePlayer: match[1] } }));
      },
      attributes: {}, classList: { toggle() {}, remove() {} }, setAttribute(name, value) { this.attributes[name] = value; }, showModal() {}
    });
    return elements.get(selector);
  }
  const tabs = ["auction", "pool", "squads", "rules"].map(view => {
    const tab = element(`tab-${view}`);
    tab.dataset = { view };
    return tab;
  });
  vm.runInNewContext(source, {
    Auction: A, STARTER_PLAYERS: players, ROSTER_INFO: globalThis.ROSTER_INFO, PLAYER_PHOTOS: globalThis.PLAYER_PHOTOS,
    document: { querySelector: element, querySelectorAll: () => tabs, createElement: () => ({ click() {} }) },
    localStorage: {
      getItem(key) { if (readFailure) throw new Error("Storage blocked"); return storage.get(key) || null; },
      setItem(key, value) { if (writeFailure) throw new Error("Storage quota exceeded"); storage.set(key, value); writes++; },
      removeItem: key => storage.delete(key)
    },
    FormData: class {
      constructor(form) { this.values = form.values; }
      get(key) { return this.values[key] ?? null; }
    },
    crypto: require("node:crypto").webcrypto,
    window: { confirm(message) { confirmations.push(message); return confirm; } },
    Blob, URL: { createObjectURL(blob) { downloads.push(blob); return "blob:test"; }, revokeObjectURL() {} },
    setTimeout: () => 1, clearTimeout() {}
  });
  return {
    html: () => element("#main").innerHTML,
    saved: () => storage.get("pitchside.auction.v1") || null,
    savedPool: () => storage.get("pitchside.player-pool.v1") || null,
    toast: () => element("#toast").textContent,
    saveStatus: () => element("#save-status").textContent,
    confirmDescription: () => element("#confirm-description").textContent,
    downloadText: () => downloads.at(-1).text(),
    writes: () => writes,
    confirmations: () => confirmations.slice(),
    exportAuction() { element("#export-button").listeners.click(); },
    toggleAnimations() { element("#animations-button").listeners.click(); },
    animationPreference: () => storage.get("pitchside.animations.v1"),
    appearance: () => element("html").attributes["data-animations"],
    submit(id, values = {}) {
      element("#main").listeners.submit({ target: { id, values }, preventDefault() {} });
    },
    change(id, value) {
      return element("#main").listeners.change({ target: { id, value } });
    },
    selectUnsoldPosition(position, checked) {
      return element("#main").listeners.change({ target: { dataset: { unsoldPosition: position }, checked } });
    },
    selectPoolPlayer(playerId, checked = true) {
      return element("#main").listeners.change({ target: { dataset: { deletePlayer: playerId }, checked } });
    },
    importPool(pool, beforeRead = () => {}) {
      const text = JSON.stringify(pool);
      return element("#main").listeners.change({ target: { id: "pool-file", files: [{ size: text.length, async text() { beforeRead(); return text; } }] } });
    },
    importAuction(state, beforeRead = () => {}) {
      const text = JSON.stringify(state);
      return element("#import-file").listeners.change({ target: { files: [{ size: text.length, async text() { beforeRead(); return text; } }] } });
    },
    confirmTransfer(confirm = true) {
      const dialog = element("#confirm-dialog");
      dialog.returnValue = confirm ? "confirm" : "cancel";
      dialog.listeners.close({ target: dialog });
    },
    escapeTransfer() {
      const dialog = element("#confirm-dialog");
      dialog.listeners.close({ target: dialog });
    },
    tab(view) { element(`tab-${view}`).listeners.click(); },
    click(dataset, disabled = false) {
      const button = { dataset, disabled };
      element("#main").listeners.click({ target: { closest: () => button } });
    }
  };
}

function liveAuction() {
  const state = A.create(["Sam", "Jordan"], 100, players, 1);
  A.start(state, () => 0.5);
  A.bid(state, "participant-1");
  A.bid(state, "participant-2");
  A.bid(state, "participant-1");
  A.close(state);
  A.next(state);
  A.close(state);
  A.next(state);
  A.bid(state, "participant-2");
  return state;
}

function unsoldRound() {
  const state = A.create(["Sam", "Jordan"], 18, players, 1);
  A.start(state, () => 0.5);
  while (true) {
    A.close(state);
    if (!state.players.some(p => p.status === "upcoming")) break;
    A.next(state);
  }
  A.nextRound(state);
  A.close(state);
  return state;
}

function firstRoundFinished(budget = 18, pool = players) {
  const state = A.create(["Sam", "Jordan"], budget, pool);
  A.start(state, () => 0.5);
  while (true) {
    A.close(state);
    if (!state.players.some(p => p.status === "upcoming")) return state;
    A.next(state);
  }
}

test("next-player entrance follows successful navigation with immediately available bidding and no replay on browsing or restore", async () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, () => 0.5);
  const app = openApp(state), initial = app.saved();
  app.click({ action: "next" });
  assert.equal(app.saved(), initial);
  assert.doesNotMatch(app.html(), /card-enter/);
  app.click({ action: "close" });
  const before = JSON.parse(app.saved()), nextId = A.upcoming(before)[0].id;
  app.click({ action: "next" });
  const revealed = JSON.parse(app.saved());
  assert.equal(revealed.currentId, nextId);
  assert.equal(A.current(revealed).status, "bidding");
  assert.match(app.html(), /class="football-card [a-z]+ card-enter"/);
  assert.match(app.html(), /data-bidder="participant-1"[^>]*aria-label="Bid 1 credits \/ Sam" >/);
  assert.deepEqual(revealed.participants, before.participants);
  app.click({ bidder: "participant-1" });
  assert.deepEqual(JSON.parse(app.saved()).bids, ["participant-1"]);
  assert.deepEqual(JSON.parse(app.saved()).participants, before.participants);
  assert.doesNotMatch(app.html(), /card-enter/);
  const bidding = app.saved();
  app.click({ inspectPlayer: nextId }); app.click({ action: "return-auction" });
  assert.doesNotMatch(app.html(), /card-enter/);
  assert.equal(app.saved(), bidding);
  await app.importAuction(JSON.parse(bidding));
  assert.doesNotMatch(app.html(), /card-enter/);
  assert.doesNotMatch(openApp(JSON.parse(bidding)).html(), /card-enter/);
  app.click({ action: "close" }); app.confirmTransfer();
  assert.match(app.html(), /stamp-enter/);
  assert.doesNotMatch(app.html(), /card-enter/);
});

test("next-player entrance obeys the saved animation preference and turning it on never replays the current card", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, () => 0.5); A.close(state);
  const app = openApp(state, { motion: "off" });
  app.click({ action: "next" });
  assert.doesNotMatch(app.html(), /card-enter/);
  assert.equal(A.current(JSON.parse(app.saved())).status, "bidding");
  const before = app.saved();
  app.toggleAnimations();
  assert.equal(app.saved(), before);
  assert.doesNotMatch(app.html(), /card-enter/);
  app.click({ action: "close" }); app.click({ action: "next" });
  assert.match(app.html(), /card-enter/);
  app.toggleAnimations();
  assert.equal(app.appearance(), "off");
});

test("transfer stamps animate only a newly confirmed sale and never charge on cancellation or replay on browsing", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, () => 0.5);
  const app = openApp(state);
  assert.doesNotMatch(app.html(), /transfer-stamp/);
  app.click({ bidder: "participant-1" });
  const before = app.saved();
  app.click({ action: "close" }); app.confirmTransfer(false);
  assert.equal(app.saved(), before);
  assert.doesNotMatch(app.html(), /transfer-stamp/);
  app.click({ action: "close" }); app.confirmTransfer();
  assert.match(app.html(), /class="transfer-stamp stamp-enter"/);
  assert.match(app.html(), /Sold to Sam for 1 credits/);
  assert.equal(JSON.parse(app.saved()).participants[0].balance, 99);
  const sold = app.saved(), id = JSON.parse(sold).currentId;
  app.click({ inspectPlayer: id });
  assert.match(app.html(), /class="transfer-stamp"/);
  assert.doesNotMatch(app.html(), /stamp-enter/);
  app.click({ action: "return-auction" });
  assert.doesNotMatch(app.html(), /stamp-enter/);
  assert.equal(app.saved(), sold);
  const reloaded = openApp(JSON.parse(sold));
  assert.doesNotMatch(reloaded.html(), /stamp-enter/);
  app.click({ action: "undo-sale" });
  assert.doesNotMatch(app.html(), /transfer-stamp/);
  assert.equal(JSON.parse(app.saved()).participants[0].balance, 100);
});

test("draw stamps display actual recorded prices including historical zero-credit and paid tie assignments", () => {
  for (const price of [0, 1, 2]) {
    const state = A.create(["Sam", "Jordan"], price === 2 ? 19 : 18, players);
    A.start(state, () => 0.5);
    if (price === 2) {
      A.bid(state, "participant-1"); A.bid(state, "participant-2");
      state.tieBids.push({ amount: 2, participantId: "participant-1" });
      A.close(state, () => 0.999999);
    } else {
      A.close(state); A.draw(state, ["participant-1"]);
      if (price === 0) {
        state.participants[0].squad[0].price = 0;
        state.participants[0].balance++;
        state.log.at(-1).price = 0;
      }
    }
    const app = openApp(A.restore(state)), before = app.saved();
    assert.match(app.html(), /class="transfer-stamp assigned"/);
    assert.match(app.html(), new RegExp(`Assigned to Sam for ${price} credits`));
    assert.doesNotMatch(app.html(), /stamp-enter|data-action="undo-sale"/);
    assert.equal(app.saved(), before);
  }
});

test("decorative motion preference persists separately without changing auction values or pending confirmations", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5); A.close(state);
  const app = openApp(state), before = app.saved();
  app.click({ drawParticipant: "participant-1" });
  app.click({ action: "draw-unsold" });
  app.toggleAnimations();
  assert.equal(app.appearance(), "off");
  assert.equal(app.animationPreference(), "off");
  assert.equal(app.saved(), before);
  app.confirmTransfer();
  assert.match(app.html(), /class="transfer-stamp assigned"/);
  assert.doesNotMatch(app.html(), /stamp-enter/);
  assert.equal(JSON.parse(app.saved()).participants[0].balance, 17);
  const reloaded = openApp(JSON.parse(app.saved()), { motion: app.animationPreference() });
  assert.equal(reloaded.appearance(), "off");
  const sold = reloaded.saved();
  reloaded.toggleAnimations();
  assert.equal(reloaded.appearance(), "on");
  assert.equal(reloaded.animationPreference(), "on");
  assert.equal(reloaded.saved(), sold);
});

test("animation preference remains usable when browser storage is blocked without hiding auction recovery warnings", () => {
  for (const options of [{ readFailure: true, writeFailure: true }, { writeFailure: true }]) {
    const app = openApp(null, options);
    app.toggleAnimations();
    assert.equal(app.appearance(), "off");
    assert.match(app.toast(), /preference changed for this session/);
    assert.equal(app.saved(), null);
    if (options.readFailure) assert.match(app.saveStatus(), /Local save unavailable/);
    app.toggleAnimations();
    assert.equal(app.appearance(), "on");
  }
});

test("new setup uses flexible squads and grouped order while old auctions retain their agreed rules", () => {
  const app = openApp(null);
  assert.match(app.html(), /2 goalkeepers \+ 16 outfield players in any mix/);
  app.submit("setup-form");
  assert.equal(JSON.parse(app.saved()).version, 2);
  app.click({ action: "start" });
  assert.equal(A.current(JSON.parse(app.saved())).position, "FWD");
  app.tab("squads");
  assert.match(app.html(), /any mix \/ no minimum/);
  assert.doesNotMatch(app.html(), /5 minimum|2 min, 3 max/);
  app.tab("rules");
  assert.match(app.html(), /FWD &rarr; MID &rarr; DEF &rarr; GK/);
  assert.match(app.html(), /exactly 2 GK \+ 16 outfield/);
  const old = openApp(liveAuction()), before = old.saved();
  old.tab("rules");
  assert.match(old.html(), /Legacy squad/);
  assert.equal(old.saved(), before);
  old.tab("squads");
  assert.match(old.html(), /5 minimum|2 min, 3 max/);
  old.click({ action: "reset" });
  old.submit("setup-form");
  assert.equal(JSON.parse(old.saved()).version, 2);
});

test("round-1 ST filters preserve unseen cards across reloads while immediate draws remain available", async () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5);
  const app = openApp(state), before = app.saved();
  assert.match(app.html(), /ROUND 1 AUCTION FILTER/);
  assert.match(app.html(), /<fieldset disabled>/);
  await app.change("unsold-group", "MID");
  assert.equal(app.saved(), before);
  assert.match(app.toast(), /close the current player/i);
  app.click({ action: "close" });
  const unseenBefore = JSON.parse(app.saved()).players.filter(p => p.status === "upcoming").length;
  await app.change("unsold-group", "FWD");
  for (const pos of ["LW", "RW", "LM", "RM"]) await app.selectUnsoldPosition(pos, false);
  app.click({ action: "apply-unsold-filter" });
  assert.equal(JSON.parse(app.saved()).players.filter(p => p.status === "upcoming").length, unseenBefore);
  while (A.upcoming(JSON.parse(app.saved())).length) {
    app.click({ action: "next" });
    assert.equal(A.current(JSON.parse(app.saved())).primaryPosition, "ST");
    app.click({ action: "close" });
  }
  const exhausted = JSON.parse(app.saved()), saved = app.saved();
  assert.equal(exhausted.round, 1);
  assert(exhausted.players.some(p => p.status === "upcoming"));
  assert.match(app.html(), /Selection finished, but \d+ unseen players remain/);
  assert.match(app.html(), />0 MATCHING</);
  assert.match(app.html(), /data-action="draw-unsold"/);
  assert.doesNotMatch(app.html(), /Draws are still locked|data-action="next-round"|data-action="next"/);
  app.click({ action: "next" });
  assert.match(app.toast(), /Change or clear the filter/);
  app.click({ action: "next-round" });
  assert.match(app.toast(), /Finish this round/);
  assert.equal(app.saved(), saved);
  const loaded = openApp(exhausted);
  assert.match(loaded.html(), /Selection finished/);
  assert.deepEqual(JSON.parse(loaded.saved()).roundFilter, { group: "FWD", positions: ["ST"] });
  loaded.tab("pool");
  loaded.click({ action: "return-auction" });
  assert.equal(loaded.saved(), saved);
  loaded.click({ action: "clear-auction-filter" });
  let resumed = JSON.parse(loaded.saved());
  assert.deepEqual(resumed.roundFilter, { group: "all", positions: null });
  assert(A.upcoming(resumed).length > 0);
  loaded.click({ action: "next" });
  resumed = JSON.parse(loaded.saved());
  assert.notEqual(A.current(resumed).primaryPosition, "ST");
  assert.equal(resumed.round, 1);
  assert.deepEqual(A.restore(resumed), resumed);
});

test("round-2 grouping remains available after a filtered first pass and still enforces draw budgets", async () => {
  for (const budget of [18, 100]) {
    const state = firstRoundFinished(budget);
    A.filterRound(state, { group: "FWD", positions: ["ST"] });
    const app = openApp(state);
    assert.match(app.html(), /Counts now preview unsold cards for round 2/);
    assert(app.html().includes(`>${state.players.filter(p => p.status === "unsold" && p.primaryPosition === "ST").length} MATCHING<`));
    assert.match(app.html(), /data-action="next-round"/);
    app.click({ action: "next-round" });
    let restored = JSON.parse(app.saved());
    assert.equal(restored.round, 2);
    assert.equal(A.current(restored).primaryPosition, "ST");
    app.click({ action: "close" });
    const before = app.saved();
    app.click({ drawParticipant: "participant-1" });
    app.click({ action: "draw-unsold" });
    app.confirmTransfer();
    restored = JSON.parse(app.saved());
    if (budget === 18) {
      assert.equal(restored.participants[0].balance, 17);
      assert.equal(restored.participants[0].squad[0].price, 1);
    } else {
      assert.equal(app.saved(), before);
      assert.match(app.html(), /data-draw-participant="participant-1"[^>]*disabled/);
    }
    await app.change("unsold-group", "DEF");
    for (const pos of ["LB", "RB"]) await app.selectUnsoldPosition(pos, false);
    app.click({ action: "apply-unsold-filter" });
    app.click({ action: "next" });
    restored = JSON.parse(app.saved());
    assert.equal(A.current(restored).primaryPosition, "CB");
    assert.deepEqual(restored.roundFilter, { group: "DEF", positions: ["CB"] });
    assert.deepEqual(A.restore(restored), restored);
  }
});

test("organizer selects CB and LB for an unsold round, reloads it and safely switches the remaining queue", async () => {
  const app = openApp(firstRoundFinished()), before = app.saved();
  await app.change("unsold-group", "DEF");
  assert.match(app.html(), /data-unsold-position="CB"/);
  assert.doesNotMatch(app.html(), /data-unsold-position="CM"/);
  await app.selectUnsoldPosition("RB", false);
  assert.equal(app.saved(), before);
  app.click({ action: "next-round" });
  let state = JSON.parse(app.saved());
  assert.deepEqual(state.roundFilter, { group: "DEF", positions: ["CB", "LB"] });
  assert(["CB", "LB"].includes(A.current(state).primaryPosition));
  assert(state.players.filter(p => p.status === "upcoming").every(p => ["CB", "LB"].includes(p.primaryPosition)));
  const restored = openApp(state), loaded = restored.saved();
  assert.match(restored.html(), /<fieldset disabled>/);
  assert.match(restored.html(), /data-unsold-position="RB" >/);
  await restored.change("unsold-group", "MID");
  assert.match(restored.toast(), /close the current player/i);
  assert.equal(restored.saved(), loaded);
  restored.click({ action: "close" });
  const previous = state.currentId;
  await restored.change("unsold-group", "MID");
  restored.click({ action: "apply-unsold-filter" });
  state = JSON.parse(restored.saved());
  assert.equal(state.currentId, previous);
  assert.equal(state.roundFilter.group, "MID");
  assert(state.players.filter(p => p.status === "upcoming").every(p => p.position === "MID"));
  restored.click({ action: "next" });
  state = JSON.parse(restored.saved());
  assert.equal(A.current(state).position, "MID");
  assert.equal(state.players.find(p => p.id === previous).status, "unsold");
  assert.deepEqual(A.restore(state), state);
});

test("empty or unavailable UI selections cannot start a round or lose cards", async () => {
  const pool = players.filter(p => p.position === "GK").slice(0, 4)
    .concat(players.filter(p => p.position === "MID").slice(0, 32));
  const app = openApp(firstRoundFinished(18, pool)), before = app.saved();
  await app.change("unsold-group", "FWD");
  app.click({ action: "next-round" });
  assert.match(app.toast(), /No unsold players match/);
  assert.equal(app.saved(), before);
  await app.change("unsold-group", "GK");
  await app.selectUnsoldPosition("GK", false);
  app.click({ action: "next-round" });
  assert.match(app.toast(), /Select at least one valid position/);
  assert.equal(app.saved(), before);
  app.click({ action: "all-unsold-positions" });
  app.click({ action: "next-round" });
  const state = JSON.parse(app.saved());
  assert.equal(A.current(state).position, "GK");
  assert.equal(state.players.filter(p => p.status === "sold").length, 0);
});

test("unsold filters expose legacy group-only roles and never make funded participants eligible for draws", async () => {
  const pool = players.map(({ primaryPosition, alternatePositions, ...player }) => player);
  const legacyRoles = openApp(firstRoundFinished(18, pool));
  await legacyRoles.change("unsold-group", "MID");
  for (const pos of ["CDM", "CM", "CAM"]) await legacyRoles.selectUnsoldPosition(pos, false);
  assert.match(legacyRoles.html(), /MID \(legacy\)/);
  legacyRoles.click({ action: "next-round" });
  assert.equal(A.current(JSON.parse(legacyRoles.saved())).position, "MID");
  const funded = openApp(firstRoundFinished(100));
  await funded.change("unsold-group", "FWD");
  funded.click({ action: "next-round" });
  funded.click({ action: "close" });
  const before = funded.saved();
  assert.match(funded.html(), /data-draw-participant="participant-1"[^>]*disabled/);
  funded.click({ drawParticipant: "participant-1" });
  funded.click({ action: "draw-unsold" });
  funded.confirmTransfer();
  assert.equal(funded.saved(), before);
});

test("sales and draws charge only on confirmation; cancelling or confirming twice cannot charge extra", () => {
  for (const draw of [false, true]) {
    const state = draw ? unsoldRound() : liveAuction(), app = openApp(state);
    if (draw) app.click({ drawParticipant: "participant-1" });
    const before = app.saved(), winner = draw ? state.participants[0] : A.leader(state);
    const open = () => app.click({ action: draw ? "draw-unsold" : "close" });
    open();
    assert.equal(app.saved(), before);
    app.confirmTransfer(false);
    assert.equal(app.saved(), before);
    open();
    app.confirmTransfer();
    const sold = JSON.parse(app.saved()), person = sold.participants.find(p => p.id === winner.id);
    assert.equal(person.balance, winner.balance - 1);
    assert.equal(person.squad.filter(item => item.playerId === state.currentId).length, 1);
    assert.deepEqual(A.restore(sold), sold);
    const after = app.saved();
    app.confirmTransfer();
    assert.equal(app.saved(), after);
  }
});

test("startup storage failures and invalid local saves keep a persistent recovery warning instead of claiming offline readiness", () => {
  for (const app of [openApp(liveAuction(), { readFailure: true }), openApp({ broken: true })]) {
    assert.match(app.toast(), /local save could not be loaded/i);
    assert.match(app.saveStatus(), /unavailable.*Import/i);
    assert.equal(app.writes(), 0);
    app.tab("rules"); app.tab("auction");
    assert.match(app.saveStatus(), /unavailable.*Import/i);
    app.click({ action: "export-pool" });
    assert.match(app.saveStatus(), /unavailable.*Import/i);
    assert.equal(app.writes(), 0);
  }
});

test("storage write failures warn clearly while export still preserves the latest in-memory bid and values", async () => {
  const state = liveAuction(), app = openApp(state, { writeFailure: true }), before = app.saved();
  app.click({ bidder: "participant-1" });
  assert.equal(app.saved(), before);
  assert.match(app.saveStatus(), /Browser saving unavailable.*Export/);
  app.exportAuction();
  const exported = JSON.parse(await app.downloadText());
  assert.equal(exported.bids.length, state.bids.length + 1);
  assert.equal(exported.bids.at(-1), "participant-1");
  assert.deepEqual(exported.participants, state.participants);
  assert.deepEqual(A.restore(exported), exported);
  assert.deepEqual(JSON.parse(openApp(exported).saved()), exported);
});

test("importing while a sale or draw confirmation is pending cannot apply that old confirmation to the imported auction", async () => {
  for (const draw of [false, true]) {
    const state = draw ? unsoldRound() : liveAuction(), app = openApp(state);
    const replacement = JSON.parse(JSON.stringify(state));
    if (draw) {
      [replacement.participants[0].name, replacement.participants[1].name] = [replacement.participants[1].name, replacement.participants[0].name];
      app.click({ drawParticipant: "participant-1" });
    } else {
      A.undoBid(replacement);
      A.bid(replacement, "participant-1");
    }
    await app.importAuction(replacement, () => app.click({ action: draw ? "draw-unsold" : "close" }));
    const imported = app.saved();
    assert.deepEqual(JSON.parse(imported), replacement);
    app.confirmTransfer();
    assert(app.saved() === imported, "A stale confirmation changed the imported auction.");
    assert.match(app.toast(), /auction changed/i);
  }
});

test("Escape after a previous confirmation cannot sell or draw the next player", () => {
  for (const draw of [false, true]) {
    const app = openApp(draw ? unsoldRound() : liveAuction());
    const open = () => {
      if (draw) app.click({ drawParticipant: "participant-1" });
      app.click({ action: draw ? "draw-unsold" : "close" });
    };
    open();
    app.confirmTransfer();
    app.click({ action: "next" });
    if (draw) app.click({ action: "close" });
    else app.click({ bidder: "participant-1" });
    open();
    const before = app.saved();
    app.escapeTransfer();
    assert(app.saved() === before, "Escape reused the previous confirmation and assigned a player.");
  }
});

test("first-round draws require zero bids, respect reserves and charge only after confirmation", () => {
  for (const budget of [18, 100]) {
    const state = A.create(["Sam", "Jordan"], budget, players);
    A.start(state, () => 0.5);
    const app = openApp(state), playerId = state.currentId;
    if (budget === 18) {
      for (const id of ["participant-1", "participant-2"]) {
        assert.match(app.html(), new RegExp(`data-bidder="${id}"[^>]*disabled`));
      }
    }
    assert.doesNotMatch(app.html(), /data-action="draw-unsold"/);
    app.click({ action: "close" });
    assert.match(app.html(), /UNSOLD \/ PLAYER DRAW/);
    assert.doesNotMatch(app.html(), /DRAW LOCKED|Draws unlock in round 2/);
    const before = app.saved();
    for (const id of ["participant-1", "participant-2"]) app.click({ drawParticipant: id });
    app.click({ action: "draw-unsold" });
    app.confirmTransfer(false);
    assert.equal(app.saved(), before);
    app.click({ action: "draw-unsold" });
    app.confirmTransfer();
    const assigned = JSON.parse(app.saved());
    if (budget === 18) {
      assert.equal(assigned.round, 1);
      assert.equal(assigned.players.find(p => p.id === playerId).status, "sold");
      assert.deepEqual(assigned.participants.map(p => p.balance).sort(), [17, 18]);
      assert.equal(assigned.participants.flatMap(p => p.squad).length, 1);
      assert.match(openApp(assigned).html(), /DRAW PICK \/ FINAL/);
    } else {
      assert.equal(app.saved(), before);
      assert.equal(A.current(assigned).status, "unsold");
      assert.match(app.html(), /data-draw-participant="participant-1"[^>]*disabled/);
    }
  }
});

test("pool unsold actions cannot interrupt bidding, but reopen an earlier card for a confirmed paid sale", () => {
  const state = liveAuction(), app = openApp(state), before = app.saved();
  const unsoldId = state.players[1].id;
  app.tab("pool");
  app.click({ inspectPlayer: unsoldId });
  assert.match(app.html(), new RegExp(`data-auction-player="${unsoldId}" disabled`));
  assert.match(app.html(), /Close the current bidding/);
  app.click({ auctionPlayer: unsoldId });
  assert.match(app.toast(), /Close the current bidding/);
  assert.equal(app.saved(), before);
  app.click({ action: "return-auction" });
  app.click({ action: "close" }); app.confirmTransfer();
  const closed = JSON.parse(app.saved());
  app.tab("pool"); app.click({ inspectPlayer: unsoldId });
  assert.match(app.html(), /Open unsold player \/ bid or draw/);
  const browsing = app.saved();
  assert.equal(browsing, JSON.stringify(closed));
  app.click({ auctionPlayer: unsoldId });
  let selected = JSON.parse(app.saved());
  assert.equal(selected.currentId, unsoldId);
  assert.deepEqual(selected.participants, closed.participants);
  assert.deepEqual(selected.bids, []);
  assert.match(app.html(), /THE BIDDING DESK/);
  assert.match(app.html(), /data-draw-participant="participant-1"[^>]*disabled/);
  app.click({ action: "reopen" });
  app.click({ bidder: "participant-1" });
  app.click({ action: "close" });
  assert.equal(JSON.parse(app.saved()).participants[0].squad.length, 1);
  app.confirmTransfer();
  selected = JSON.parse(app.saved());
  assert.equal(selected.participants[0].balance, closed.participants[0].balance - 1);
  assert.equal(selected.participants[0].squad.at(-1).playerId, unsoldId);
  const loaded = openApp(selected);
  loaded.tab("pool"); loaded.click({ inspectPlayer: unsoldId });
  assert.match(loaded.html(), /Sold to <strong>Sam/);
  assert.match(loaded.html(), /PURCHASE PRICE<\/span><strong>1<small> CR/);
  assert.doesNotMatch(loaded.html(), /data-auction-player=/);
});

test("pool-selected unsold draws reset entrants, preserve unseen cards and assign only one final winner", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5);
  const unsoldId = state.currentId;
  A.close(state); A.next(state); A.close(state);
  const app = openApp(state), before = app.saved();
  app.click({ drawParticipant: "participant-1" });
  assert.match(app.html(), /1 selected/);
  app.tab("pool"); app.click({ inspectPlayer: unsoldId });
  assert.equal(app.saved(), before);
  app.click({ auctionPlayer: unsoldId });
  assert.doesNotMatch(app.html(), /1 selected/);
  assert.match(app.html(), /data-action="draw-unsold" disabled/);
  const selected = JSON.parse(app.saved());
  assert.deepEqual(A.upcoming(selected), A.upcoming(state));
  assert.equal(selected.currentId, unsoldId);
  app.click({ drawParticipant: "participant-1" });
  app.click({ drawParticipant: "participant-2" });
  app.click({ action: "draw-unsold" }); app.confirmTransfer();
  const assigned = JSON.parse(app.saved()), finalSave = app.saved();
  app.confirmTransfer();
  assert.equal(app.saved(), finalSave);
  assert.deepEqual(assigned.participants.map(p => p.balance).sort(), [17, 18]);
  assert.equal(assigned.participants.flatMap(p => p.squad)[0].playerId, unsoldId);
  assert.equal(assigned.players.find(p => p.id === state.currentId).status, "unsold");
  assert.deepEqual(A.restore(assigned), assigned);
  const loaded = openApp(assigned);
  loaded.click({ inspectPlayer: unsoldId });
  assert.match(loaded.html(), /Unsold draw \/ final assignment/);
  assert.doesNotMatch(loaded.html(), /data-auction-player=|data-action="undo-sale"/);
  app.click({ action: "next" });
  assert.equal(JSON.parse(app.saved()).currentId, A.upcoming(state)[0].id);
});

test("explicit unsold selection invalidates old draw confirmations even after returning to the same card", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5);
  const first = state.currentId;
  A.close(state); A.next(state); A.close(state);
  const second = state.currentId, app = openApp(state);
  app.click({ drawParticipant: "participant-1" });
  app.click({ action: "draw-unsold" });
  app.click({ auctionPlayer: first });
  app.click({ auctionPlayer: second });
  const before = app.saved();
  app.confirmTransfer();
  assert.equal(app.saved(), before);
  assert.equal(JSON.parse(app.saved()).participants.flatMap(p => p.squad).length, 0);
});

test("queued unsold pool cards open for fresh bidding before a draw", () => {
  const state = firstRoundFinished();
  A.nextRound(state); A.close(state);
  const queued = A.upcoming(state).at(-1), app = openApp(state);
  app.tab("pool");
  assert.match(app.html(), /Unsold \/ queued/);
  app.click({ inspectPlayer: queued.id });
  assert.match(app.html(), /Offer unsold player for bidding/);
  app.click({ auctionPlayer: queued.id });
  assert.equal(A.current(JSON.parse(app.saved())).status, "bidding");
  assert.doesNotMatch(app.html(), /data-action="draw-unsold"/);
  app.click({ action: "close" });
  assert.match(app.html(), /data-action="draw-unsold"/);
});

test("pool selection shows the sold card, actual owner and price without changing the active auction", () => {
  const state = liveAuction(), app = openApp(state), before = app.saved();
  const sold = state.players[0];
  app.tab("pool");
  assert.match(app.html(), new RegExp(`data-inspect-player="${sold.id}"`));
  app.click({ inspectPlayer: sold.id });
  assert(app.html().includes(sold.name));
  assert.match(app.html(), /PURCHASE PRICE<\/span><strong>3<small> CR/);
  assert.match(app.html(), /Sold to <strong>Sam<\/strong>/);
  assert.match(app.html(), /Auction purchase/);
  assert.doesNotMatch(app.html(), /data-bidder=|data-action="(?:close|next|reopen|undo-sale)"/);
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
  app.click({ action: "return-auction" });
  assert.match(app.html(), /THE BIDDING DESK/);
  assert.match(app.html(), /Jordan is leading/);
  app.click({ bidder: "participant-1" });
  const resumed = JSON.parse(app.saved());
  assert.equal(resumed.currentId, state.currentId);
  assert.equal(A.price(resumed), 2);
  assert.equal(resumed.participants[0].squad[0].playerId, sold.id);
});

test("previous and next cards support every status, stop at pool boundaries and preserve active bids", () => {
  const state = liveAuction(), app = openApp(state), before = app.saved();
  assert.match(app.html(), new RegExp(`data-inspect-player="${state.players[1].id}"[^>]*>.*Previous card`));
  assert.match(app.html(), new RegExp(`data-inspect-player="${state.players[3].id}"[^>]*>Next card`));
  app.click({ inspectPlayer: state.players[1].id });
  assert.match(app.html(), /Unsold \/ no participant assigned/);
  app.click({ inspectPlayer: state.players[0].id });
  assert.match(app.html(), /data-inspect-player="" disabled>&larr; Previous card/);
  app.click({ inspectPlayer: "" }, true);
  assert.match(app.html(), /Sold to <strong>Sam/);
  app.click({ inspectPlayer: state.currentId });
  assert.match(app.html(), /Leading participant: <strong>Jordan/);
  assert.match(app.html(), /CURRENT BID<\/span><strong>1<small> CR/);
  app.click({ inspectPlayer: state.players.at(-1).id });
  assert.match(app.html(), /Upcoming \/ not auctioned yet/);
  assert.match(app.html(), /data-inspect-player="" disabled>Next card/);
  app.click({ inspectPlayer: "not-a-player" });
  assert.match(app.html(), /Upcoming \/ not auctioned yet/);
  app.tab("auction");
  assert.match(app.html(), /THE BIDDING DESK/);
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
});

test("draw-assigned cards display their recorded price, including historical free assignments", () => {
  const state = unsoldRound();
  const winner = A.draw(state, ["participant-2"], () => 0);
  for (const price of [1, 0]) {
    if (price === 0) {
      winner.squad[0].price = 0;
      winner.balance++;
      state.log.at(-1).price = 0;
    }
    const app = openApp(state), before = app.saved();
    app.click({ inspectPlayer: state.currentId });
    assert.match(app.html(), new RegExp(`PURCHASE PRICE</span><strong>${price}<small> CR`));
    assert.match(app.html(), /Sold to <strong>Jordan/);
    assert.match(app.html(), /Unsold draw \/ final assignment/);
    assert.doesNotMatch(app.html(), /data-action="undo-sale"|data-action="draw-unsold"/);
    assert.equal(app.saved(), before);
  }
});

test("imported legacy tied bids explain the paid random draw instead of promising the leading participant the player", () => {
  const state = A.create(["Sam", "Jordan"], 19, players);
  A.start(state, () => 0.5);
  A.bid(state, "participant-1"); A.bid(state, "participant-2");
  state.tieBids.push({ amount: 2, participantId: "participant-1" });
  const app = openApp(A.restore(state));
  app.click({ action: "close" });
  assert.match(app.confirmDescription(), /[Rr]andom/);
  assert.match(app.confirmDescription(), /Sam/);
  assert.match(app.confirmDescription(), /Jordan/);
  assert.match(app.confirmDescription(), /2 credits/);
  assert.doesNotMatch(app.confirmDescription(), /Jordan wins/);
  app.confirmTransfer();
  assert.equal(app.toast(), "");
  const sold = JSON.parse(app.saved());
  assert.deepEqual(sold.participants.map(p => p.balance).sort(), [17, 19]);
  assert.equal(sold.participants.flatMap(p => p.squad)[0].method, "tie-draw");
  assert.deepEqual(A.restore(sold), sold);
});

test("paid legacy tie-draw assignments show the actual winner, price and finality without a Reverse sale button", () => {
  const state = A.create(["Sam", "Jordan"], 19, players);
  A.start(state, () => 0.5);
  A.bid(state, "participant-1"); A.bid(state, "participant-2");
  state.tieBids.push({ amount: 2, participantId: "participant-1" });
  A.close(state, () => 0.999999);
  assert.equal(A.leader(state).name, "Sam");
  const app = openApp(A.restore(state)), before = app.saved();
  assert.match(app.html(), /PAID DRAW \/ FINAL/);
  assert.match(app.html(), /PAID DRAW ASSIGNMENT<\/span><strong>2<small> CR/);
  assert.doesNotMatch(app.html(), /data-action="undo-sale"/);
  assert.equal(app.saved(), before);
});

test("browsing during an unsold draw keeps organizer selections and credits unchanged", () => {
  const state = unsoldRound(), app = openApp(state), before = app.saved();
  app.click({ drawParticipant: "participant-1" });
  app.click({ drawParticipant: "participant-2" });
  assert.match(app.html(), /2 selected/);
  app.click({ inspectPlayer: state.players[1].id });
  assert.match(app.html(), /READ ONLY/);
  app.click({ action: "return-auction" });
  assert.match(app.html(), /2 selected/);
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
});

test("player cards can be previewed before setup and before starting an auction", () => {
  for (const state of [null, A.create(["Sam", "Jordan"], 100, players)]) {
    const app = openApp(state), before = app.saved();
    app.tab("pool");
    app.click({ inspectPlayer: players[1].id });
    assert.match(app.html(), /READ ONLY/);
    assert.match(app.html(), /Upcoming \/ not auctioned yet/);
    app.click({ action: "return-auction" });
    assert.match(app.html(), state ? /Start auction/ : /AUCTION SETUP/);
    assert.equal(app.saved(), before);
    assert.equal(app.writes(), 0);
  }
});

test("adding just name and position persists the draft pool and includes the new player in the auction", () => {
  const app = openApp(null);
  app.tab("pool");
  assert.match(app.html(), /name="name"[^>]*required/);
  assert.match(app.html(), /name="position" required/);
  assert.doesNotMatch(app.html(), /name="(?:rating|PAC|SHO|PAS|DRI|DEF|PHY)"[^>]*required/);
  app.click({ position: "FWD" });
  app.submit("player-form", { name: "  New Defender  ", position: "CB" });
  const pool = JSON.parse(app.savedPool()), added = pool.at(-1);
  assert.equal(added.name, "New Defender");
  assert.equal(added.position, "DEF");
  assert.equal(added.primaryPosition, "CB");
  assert.equal(added.rating, 50);
  assert(Object.values(added.stats).every(value => value === 50));
  assert(app.html().includes("New Defender"));
  const reloaded = openApp(null, { pool });
  reloaded.tab("pool");
  assert(reloaded.html().includes("New Defender"));
  reloaded.submit("setup-form");
  let auction = JSON.parse(reloaded.saved());
  assert.equal(auction.players.length, players.length + 1);
  assert(auction.players.some(p => p.id === added.id && p.status === "upcoming"));
  reloaded.click({ action: "start" });
  auction = JSON.parse(reloaded.saved());
  assert.equal(auction.phase, "live");
  assert(auction.players.some(p => p.id === added.id));
});

test("optional rating and individual stats are used, while invalid or duplicate players leave the pool unchanged", () => {
  const app = openApp(A.create(["Sam", "Jordan"], 100, players));
  app.tab("pool");
  app.submit("player-form", { name: "Custom Forward", position: "ST", rating: "88", PAC: "95", SHO: "90" });
  const state = JSON.parse(app.saved()), added = state.players.at(-1);
  assert.equal(added.rating, 88);
  assert.deepEqual(added.stats, { PAC: 95, SHO: 90, PAS: 50, DRI: 50, DEF: 50, PHY: 50 });
  assert.deepEqual(A.restore(state), state);
  const before = app.saved(), writes = app.writes();
  for (const fields of [
    { name: " ", position: "GK" },
    { name: "Missing Position" },
    { name: "Wrong Position", position: "FWD" },
    { name: " custom FORWARD ", position: "CB" },
    { name: "Too High", position: "CM", rating: "100" },
    { name: "Too Low", position: "CM", PAC: "0" },
    { name: "Fractional", position: "CM", SHO: "12.5" }
  ]) {
    app.submit("player-form", fields);
    assert.equal(app.saved(), before);
    assert.equal(app.writes(), writes);
  }
});

test("confirmed removal updates saved and auction pools; cancellation and unknown players change nothing", () => {
  const initial = A.create(["Sam", "Jordan"], 100, players);
  for (const state of [null, initial]) {
    const app = openApp(state);
    app.tab("pool");
    app.click({ removePlayer: players[0].id });
    const pool = state ? JSON.parse(app.saved()).players : JSON.parse(app.savedPool());
    assert.equal(pool.length, players.length - 1);
    assert(!pool.some(p => p.id === players[0].id));
    app.tab("auction");
    if (!state) app.submit("setup-form");
    app.click({ action: "start" });
    assert(!JSON.parse(app.saved()).players.some(p => p.id === players[0].id));
  }
  const cancelled = openApp(initial, { confirm: false }), before = cancelled.saved();
  cancelled.click({ removePlayer: players[0].id });
  cancelled.click({ removePlayer: "unknown" });
  assert.equal(cancelled.saved(), before);
  assert.equal(cancelled.writes(), 0);
});

test("removal cannot make a configured auction unable to fill its squads", () => {
  const limits = { GK: 4, DEF: 14, MID: 14, FWD: 4 };
  const pool = players.filter(p => limits[p.position]-- > 0);
  const state = A.create(["Sam", "Jordan"], 100, pool);
  const app = openApp(state), before = app.saved();
  app.click({ removePlayer: pool[0].id });
  assert.match(app.toast(), /at least 36 players/);
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
});

test("additions and pool imports remain locked after starting, while deletion is visible only for unsold and upcoming cards", async () => {
  const state = liveAuction(), app = openApp(state), before = app.saved();
  app.tab("pool");
  assert.match(app.html(), /Player additions and imports locked/);
  assert.doesNotMatch(app.html(), /id="player-form"|id="pool-file"/);
  const buttons = [...app.html().matchAll(/data-remove-player="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(buttons.sort(), state.players.filter(p => ["upcoming", "unsold"].includes(p.status)).map(p => p.id).sort());
  app.submit("player-form", { name: "Too Late", position: "GK" });
  app.click({ removePlayer: players[0].id });
  await app.importPool(players);
  assert.match(app.toast(), /locked after the auction starts/);
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
  const ready = openApp(A.create(["Sam", "Jordan"], 100, players));
  await ready.importPool(players.slice(1), () => ready.click({ action: "start" }));
  const started = JSON.parse(ready.saved());
  assert.equal(started.phase, "live");
  assert.equal(started.players.length, players.length);
  assert.match(ready.toast(), /locked after the auction starts/);
});

test("confirmed live deletion persists for unsold and upcoming cards without disturbing the current bids", () => {
  const state = liveAuction(), app = openApp(state), before = JSON.parse(app.saved());
  const unsoldId = state.players[1].id, upcomingId = A.upcoming(state).at(-1).id;
  app.tab("pool");
  for (const id of [unsoldId, upcomingId]) {
    assert.match(app.html(), new RegExp(`data-remove-player="${id}"`));
    app.click({ removePlayer: id });
    assert(!JSON.parse(app.saved()).players.some(p => p.id === id));
    assert.doesNotMatch(app.html(), new RegExp(`data-inspect-player="${id}"`));
  }
  const deleted = JSON.parse(app.saved());
  assert.equal(deleted.currentId, before.currentId);
  assert.deepEqual(deleted.bids, before.bids);
  assert.deepEqual(deleted.participants, before.participants);
  assert.deepEqual(A.restore(deleted), deleted);
  const loaded = openApp(deleted);
  loaded.tab("pool");
  assert.doesNotMatch(loaded.html(), new RegExp(`data-inspect-player="${unsoldId}"|data-inspect-player="${upcomingId}"`));
  const cancelled = openApp(state, { confirm: false }), saved = cancelled.saved();
  cancelled.click({ removePlayer: unsoldId });
  assert.equal(cancelled.saved(), saved);
});

test("bulk selection follows filters, shows hidden selections, excludes protected cards and does not save until confirmed", async () => {
  const state = liveAuction(), app = openApp(state), before = app.saved();
  app.tab("pool");
  const selectable = [...app.html().matchAll(/data-delete-player="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(selectable.sort(), state.players.filter(p => ["upcoming", "unsold"].includes(p.status)).map(p => p.id).sort());
  const keeper = state.players.find(p => p.position === "GK" && p.status === "upcoming");
  await app.selectPoolPlayer(keeper.id);
  app.click({ position: "FWD" });
  assert.match(app.html(), /1 selected \/ 1 hidden by filters/);
  app.click({ action: "select-visible-players" });
  const forwards = state.players.filter(p => p.position === "FWD" && ["upcoming", "unsold"].includes(p.status));
  assert(app.html().includes(`${forwards.length + 1} selected / 1 hidden by filters`));
  await app.selectPoolPlayer(forwards[0].id, false);
  assert(app.html().includes(`${forwards.length} selected / 1 hidden by filters`));
  app.click({ position: "GK" });
  assert.match(app.html(), new RegExp(`data-delete-player="${keeper.id}"[^>]*checked`));
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
  app.click({ action: "clear-player-selection" });
  assert.match(app.html(), /0 selected/);
  assert.match(app.html(), /data-action="delete-selected-players" disabled/);
  assert.equal(app.saved(), before);
  for (const id of [state.currentId, state.players[0].id, "unknown"]) await app.selectPoolPlayer(id);
  assert.match(app.html(), /0 selected/);
});

test("bulk deletion confirms once, removes the entire selection and persists without changing current bids or assignments", async () => {
  const state = liveAuction(), ids = [state.players[1].id, ...A.upcoming(state).slice(-2).map(p => p.id)];
  for (const confirm of [true, false]) {
    const app = openApp(state, { confirm }), before = app.saved();
    app.tab("pool");
    for (const id of ids) await app.selectPoolPlayer(id);
    app.click({ action: "delete-selected-players" });
    assert.equal(app.confirmations().length, 1);
    assert.match(app.confirmations()[0], /Delete 3 selected players/);
    if (!confirm) {
      assert.equal(app.saved(), before);
      assert.equal(app.writes(), 0);
      assert.match(app.html(), /3 selected/);
      continue;
    }
    const deleted = JSON.parse(app.saved());
    assert(ids.every(id => !deleted.players.some(p => p.id === id)));
    assert.equal(deleted.currentId, state.currentId);
    assert.deepEqual(deleted.bids, state.bids);
    assert.deepEqual(deleted.participants, state.participants);
    assert.deepEqual(A.restore(deleted), deleted);
    assert.match(app.html(), /0 selected/);
    const loaded = openApp(deleted);
    loaded.tab("pool");
    for (const id of ids) assert.doesNotMatch(loaded.html(), new RegExp(`data-delete-player="${id}"`));
  }
});

test("draft bulk deletion persists before setup and failed combined deletion keeps all selected players", async () => {
  const draft = openApp(null);
  draft.tab("pool");
  const ids = players.slice(-2).map(p => p.id);
  for (const id of ids) await draft.selectPoolPlayer(id);
  draft.click({ action: "delete-selected-players" });
  const pool = JSON.parse(draft.savedPool());
  assert.equal(pool.length, players.length - 2);
  assert(ids.every(id => !pool.some(p => p.id === id)));
  const loaded = openApp(null, { pool });
  loaded.tab("pool");
  assert.match(loaded.html(), /0 selected/);
  for (const id of ids) assert.doesNotMatch(loaded.html(), new RegExp(`data-delete-player="${id}"`));
  const livePool = players.filter(p => p.position === "GK").slice(0, 5)
    .concat(players.filter(p => p.position !== "GK").slice(0, 40));
  const state = A.create(["Sam", "Jordan"], 18, livePool);
  A.start(state, () => 0.5);
  const app = openApp(state), before = app.saved();
  app.tab("pool");
  for (const player of livePool.slice(0, 2)) await app.selectPoolPlayer(player.id);
  app.click({ action: "delete-selected-players" });
  assert.match(app.toast(), /Not enough GK/);
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
  assert.match(app.html(), /2 selected/);
});

test("bulk deleting the current unsold card skips all deleted replacements and invalidates pending draws", async () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5); A.close(state);
  const ids = [state.currentId, ...A.upcoming(state).slice(0, 2).map(p => p.id)];
  const expectedNext = A.upcoming(state)[2].id, app = openApp(state);
  app.click({ drawParticipant: "participant-1" }); app.click({ action: "draw-unsold" });
  app.tab("pool");
  for (const id of ids) await app.selectPoolPlayer(id);
  app.click({ action: "delete-selected-players" });
  const before = app.saved(), deleted = JSON.parse(before);
  assert.equal(deleted.currentId, expectedNext);
  assert.equal(A.current(deleted).status, "bidding");
  assert(ids.every(id => !deleted.players.some(p => p.id === id)));
  app.confirmTransfer();
  assert.equal(app.saved(), before);
  assert.equal(deleted.participants.flatMap(p => p.squad).length, 0);
  assert.deepEqual(A.restore(deleted), deleted);
});

test("bulk selections are cleared on auction replacement, pool imports and new-auction reset", async () => {
  const state = A.create(["Sam", "Jordan"], 100, players), app = openApp(state);
  app.tab("pool");
  await app.selectPoolPlayer(players[0].id);
  await app.importAuction(state);
  app.tab("pool");
  assert.match(app.html(), /0 selected/);
  await app.selectPoolPlayer(players[0].id);
  await app.importPool(players);
  assert.match(app.html(), /0 selected/);
  await app.selectPoolPlayer(players[0].id);
  app.click({ action: "reset" });
  app.tab("pool");
  assert.match(app.html(), /0 selected/);
});

test("full UI trial completes squads with filtered first-round draws, pool reoffers, bulk deletion, cancellation and import", async () => {
  const pool = players.filter(p => p.position === "GK").slice(0, 6)
    .concat(players.filter(p => p.position === "MID").slice(0, 36), players.filter(p => p.position === "FWD").slice(0, 4));
  const state = A.create(["Sam", "Jordan"], 18, pool);
  A.start(state, () => 0.5);
  const firstId = state.currentId, app = openApp(state);
  app.tab("pool");
  const removed = [pool[5].id, ...pool.filter(p => p.position === "MID").slice(-2).map(p => p.id)];
  for (const id of removed) await app.selectPoolPlayer(id);
  app.click({ action: "delete-selected-players" });
  assert(removed.every(id => !JSON.parse(app.saved()).players.some(p => p.id === id)));
  app.tab("auction"); app.click({ action: "close" });
  await app.change("unsold-group", "MID");
  for (const position of ["CDM", "CAM"]) await app.selectUnsoldPosition(position, false);
  app.click({ action: "apply-unsold-filter" });
  let cancelled = false;
  const assignCurrent = () => {
    const snapshot = JSON.parse(app.saved());
    const entrants = snapshot.participants.filter(p => !A.freeReason(snapshot, p.id));
    if (!entrants.length) return;
    for (const person of entrants) app.click({ drawParticipant: person.id });
    app.click({ action: "draw-unsold" });
    if (!cancelled) {
      const before = app.saved();
      app.confirmTransfer(false);
      assert.equal(app.saved(), before);
      cancelled = true;
      app.click({ action: "draw-unsold" });
    }
    app.confirmTransfer();
    assert.deepEqual(A.restore(JSON.parse(app.saved())), JSON.parse(app.saved()));
  };
  while (A.upcoming(JSON.parse(app.saved())).length) {
    app.click({ action: "next" }); app.click({ action: "close" }); assignCurrent();
  }
  assert.match(app.html(), /Selection finished, but \d+ unseen players remain/);
  app.tab("pool"); app.click({ inspectPlayer: firstId }); app.click({ auctionPlayer: firstId });
  assignCurrent();
  await app.importAuction(JSON.parse(app.saved()));
  app.click({ action: "clear-auction-filter" });
  let turns = 0;
  while (JSON.parse(app.saved()).phase !== "complete" && turns++ < pool.length * 3) {
    const snapshot = JSON.parse(app.saved());
    if (A.current(snapshot).status !== "bidding") {
      app.click({ action: A.upcoming(snapshot).length ? "next" : "next-round" });
    }
    app.click({ action: "close" }); assignCurrent();
  }
  const complete = JSON.parse(app.saved());
  assert.equal(complete.phase, "complete");
  for (const person of complete.participants) {
    assert.equal(person.squad.length, 18);
    assert.equal(person.balance, 0);
    assert.equal(A.counts(complete, person).GK, 2);
  }
  assert.equal(new Set(complete.participants.flatMap(p => p.squad.map(item => item.playerId))).size, 36);
  app.tab("pool"); app.click({ action: "select-visible-players" }); app.click({ action: "delete-selected-players" });
  const trimmed = JSON.parse(app.saved());
  assert.equal(trimmed.players.length, 36);
  assert.deepEqual(trimmed.participants, complete.participants);
  assert.deepEqual(A.restore(trimmed), trimmed);
  const loaded = openApp(trimmed);
  assert.match(loaded.html(), /Auction complete/);
});

test("deleting the current unsold card clears stale draw confirmation and preserves a valid auction", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5); A.close(state);
  const removed = state.currentId, app = openApp(state);
  app.click({ drawParticipant: "participant-1" });
  app.click({ action: "draw-unsold" });
  app.tab("pool"); app.click({ removePlayer: removed });
  const deleted = JSON.parse(app.saved()), before = app.saved();
  assert(!deleted.players.some(p => p.id === removed));
  assert.equal(A.current(deleted).status, "bidding");
  app.confirmTransfer();
  assert.equal(app.saved(), before);
  app.tab("auction");
  assert.match(app.html(), /THE BIDDING DESK/);
  assert.doesNotMatch(app.html(), /1 selected/);
  assert.deepEqual(A.restore(deleted), deleted);
});

test("deletion never removes assigned draw cards and refuses loss of required live inventory", () => {
  const state = unsoldRound();
  A.draw(state, ["participant-1"], () => 0);
  const app = openApp(state), before = app.saved();
  app.tab("pool");
  assert.doesNotMatch(app.html(), new RegExp(`data-remove-player="${state.currentId}"`));
  app.click({ removePlayer: state.currentId });
  assert.match(app.toast(), /Sold players/);
  assert.equal(app.saved(), before);
  const pool = players.filter(p => p.position === "GK").slice(0, 4)
    .concat(players.filter(p => p.position !== "GK").slice(0, 40));
  const live = A.create(["Sam", "Jordan"], 18, pool);
  A.start(live, () => 0.5);
  const protectedPool = openApp(live), saved = protectedPool.saved();
  protectedPool.click({ removePlayer: pool[0].id });
  assert.match(protectedPool.toast(), /Not enough GK/);
  assert.equal(protectedPool.saved(), saved);
});

test("the pool groups and sorts specific positions by rating without changing the auction order", async () => {
  const state = liveAuction(), app = openApp(state), before = app.saved();
  app.tab("pool");
  const listed = () => [...app.html().matchAll(/data-inspect-player="([^"]+)"/g)].map(match => state.players.find(p => p.id === match[1]));
  const all = listed(), groups = ["GK", "DEF", "MID", "FWD"], positions = Object.keys(A.POSITION_GROUPS);
  assert.equal(all.length, state.players.length);
  for (let i = 1; i < all.length; i++) {
    const previous = all[i - 1], current = all[i];
    assert(groups.indexOf(current.position) >= groups.indexOf(previous.position));
    if (current.position === previous.position) assert(positions.indexOf(current.primaryPosition) >= positions.indexOf(previous.primaryPosition));
    if (current.primaryPosition === previous.primaryPosition) assert(current.rating <= previous.rating);
  }
  await app.change("pool-primary-position", "LM");
  assert.equal(listed().length, 20);
  assert(listed().every(p => p.primaryPosition === "LM" && p.position === "FWD"));
  app.click({ position: "MID" });
  assert(listed().some(p => p.primaryPosition === "CDM"));
  assert(listed().some(p => p.primaryPosition === "CAM"));
  assert(listed().every(p => p.position === "MID"));
  assert.equal(app.saved(), before);
  assert.equal(app.writes(), 0);
});

test("cards display specific roles, alternate positions, clubs and goalkeeper headline labels", () => {
  const app = openApp(A.create(["Sam", "Jordan"], 100, players));
  const winger = players.find(p => p.primaryPosition === "LM" && p.alternatePositions.length);
  app.click({ inspectPlayer: winger.id });
  assert.match(app.html(), /<span>LM<\/span>/);
  assert.match(app.html(), /Left midfielder \/ FWD/);
  assert.match(app.html(), /Alternate positions/);
  assert(app.html().includes(winger.club));
  assert.match(app.html(), /EA SPORTS FC 27 published launch ratings/);
  app.click({ inspectPlayer: players.find(p => p.primaryPosition === "GK").id });
  for (const label of ["DIV", "HAN", "KIC", "REF", "SPD", "POS"]) assert(app.html().includes(`<span>${label}</span>`));
});

test("specific-position additions and pool exports preserve the four-group schema and source details", async () => {
  const app = openApp(A.create(["Sam", "Jordan"], 100, players));
  app.tab("pool");
  app.submit("player-form", { name: "Custom Left Midfielder", position: "LM" });
  app.submit("player-form", { name: "Custom Defensive Midfielder", position: "CDM" });
  const state = JSON.parse(app.saved());
  assert.equal(state.players.at(-2).position, "FWD");
  assert.equal(state.players.at(-2).primaryPosition, "LM");
  assert.equal(state.players.at(-1).position, "MID");
  assert.equal(state.players.at(-1).primaryPosition, "CDM");
  app.click({ action: "export-pool" });
  const exported = JSON.parse(await app.downloadText());
  assert(exported.every(p => !Object.hasOwn(p, "status")));
  const sourced = exported.find(p => p.eaPlayerId);
  assert(sourced.primaryPosition && sourced.sourceUrl && sourced.club && sourced.ratingSource);
  const imported = openApp(A.create(["Sam", "Jordan"], 100, players));
  await imported.importPool(exported);
  assert.deepEqual(JSON.parse(imported.saved()).players, state.players);
});

test("legacy group-only pools still load and retain ownership without invented specific roles", () => {
  const state = liveAuction();
  for (const player of state.players) {
    delete player.primaryPosition;
    delete player.alternatePositions;
    delete player.ratingSource;
  }
  const app = openApp(state);
  app.click({ inspectPlayer: state.players[0].id });
  assert.match(app.html(), /Unspecified legacy position/);
  assert.match(app.html(), /Sold to <strong>Sam/);
  assert.deepEqual(JSON.parse(app.saved()), state);
});

test("results CSV includes primary and alternate positions with consistent rows for empty squads", async () => {
  const state = liveAuction(), app = openApp(state), player = state.players[0];
  app.click({ action: "export-results" });
  const text = await app.downloadText();
  const rows = text.replace(/^\uFEFF/, "").split("\r\n").map(row => row.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/));
  assert(rows.every(row => row.length === 10));
  assert.equal(rows[0][6], '"Primary position"');
  assert.equal(rows[0][7], '"Alternate positions"');
  assert.equal(rows[1][6], `"${player.primaryPosition}"`);
  assert.equal(rows[1][7], `"${player.alternatePositions.join(" / ")}"`);
});
