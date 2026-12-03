(function () {
  "use strict";
  const A = globalThis.Auction;
  const KEY = "pitchside.auction.v1";
  const POOL_KEY = "pitchside.player-pool.v1";
  const MOTION_KEY = "pitchside.animations.v1";
  const main = document.querySelector("#main");
  const esc = value => String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = value => Number(value).toLocaleString("en-US");
  const labels = { GK: "Goalkeeper", DEF: "Defender", MID: "Midfielder", FWD: "Forward" };
  const positionLabels = { GK: "Goalkeeper", CB: "Centre back", LB: "Left back", RB: "Right back", CDM: "Defensive midfielder", CM: "Central midfielder", CAM: "Attacking midfielder", ST: "Striker", LW: "Left winger", RW: "Right winger", LM: "Left midfielder", RM: "Right midfielder" };
  const statKeys = ["PAC", "SHO", "PAS", "DRI", "DEF", "PHY"];
  const keeperLabels = ["DIV", "HAN", "KIC", "REF", "SPD", "POS"];
  const primaryPosition = player => player.primaryPosition || player.position;
  const ratingNotice = player => player.ratingSource ? `${player.ratingSource} published launch ratings / offline snapshot.` : "Custom or legacy illustrative ratings.";
  const rosterInfo = globalThis.ROSTER_INFO;
  const initials = name => name.split(/\s+/).slice(0, 2).map(s => s[0]).join("");
  const portraitFor = player => globalThis.PLAYER_PHOTOS?.[player.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[øØ]/g, "o").replace(/[łŁ]/g, "l").toLowerCase().replace(/[^a-z0-9]/g, "")];
  const thumbnail = player => {
    const portrait = portraitFor(player);
    return `<span class="mini-card">${portrait ? `<img src="${esc(portrait)}" alt="" loading="lazy">` : player.rating}</span>`;
  };
  let state = null, view = "auction", squadFilter = "all", poolPosition = "all", poolSearch = "";
  let customPool = null, toastTimer, pendingSale = null;
  let drawPlayerId = null, drawSelection = new Set();
  let inspectedPlayerId = null;
  let poolPrimaryPosition = "all";
  const poolDeleteSelection = new Set();
  let unsoldGroup = "all", unsoldPositions = null;
  const draft = { count: 5, budget: 100, names: ["Alex", "Jordan", "Sam", "Taylor", "Morgan"] };
  let storageAvailable = true;
  let animationsEnabled = true, transferAnimationId = null, cardAnimationId = null;
  try { animationsEnabled = localStorage.getItem(MOTION_KEY) !== "off"; } catch { /* Appearance still works without browser storage. */ }
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) state = A.restore(JSON.parse(saved));
    if (!state) {
      const savedPool = localStorage.getItem(POOL_KEY);
      if (savedPool) { const pool = JSON.parse(savedPool); A.validatePlayers(pool); customPool = pool; }
    }
  } catch {
    storageAvailable = false;
    toast("A local save could not be loaded. Import an exported auction to recover it.", true);
  }
  function resetUnsoldSelection() {
    unsoldGroup = state?.roundFilter?.group || "all";
    unsoldPositions = state?.roundFilter?.positions ? new Set(state.roundFilter.positions) : null;
  }
  resetUnsoldSelection();
  function toast(message, error = false) {
    const element = document.querySelector("#toast");
    element.textContent = message;
    element.className = `visible${error ? " error" : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { element.className = ""; }, 6000);
  }
  function save() {
    if (!state && !customPool) { updateSaveStatus(); return; }
    try {
      if (state) localStorage.setItem(KEY, JSON.stringify(state));
      else if (customPool) localStorage.setItem(POOL_KEY, JSON.stringify(customPool));
      storageAvailable = true;
    } catch { storageAvailable = false; }
    updateSaveStatus();
  }
  function updateSaveStatus() {
    document.querySelector("#save-status").textContent = state
      ? storageAvailable ? "Saved in this browser / Export to back up or move computers." : "Browser saving unavailable / Export your auction to keep progress."
      : customPool ? storageAvailable ? "Player pool saved in this browser / Export the pool to back up or move computers." : "Browser saving unavailable / Export your player pool to keep changes."
      : storageAvailable ? "Runs locally. No accounts. No server." : "Local save unavailable / Import an exported auction to recover progress.";
  }
  function act(callback, revealNext = false) {
    const auction = state, currentId = state?.currentId;
    const previouslySold = state && A.current(state)?.status === "sold";
    try {
      callback();
      transferAnimationId = state && state === auction && state.currentId === currentId && !previouslySold && A.current(state)?.status === "sold" ? currentId : null;
      cardAnimationId = revealNext && state && state === auction && state.currentId !== currentId && A.current(state)?.status === "bidding" ? state.currentId : null;
      save(); render();
    } catch (error) { toast(error.message, true); }
    finally { transferAnimationId = null; cardAnimationId = null; }
  }
  function replacePool(players) {
    if (state && state.phase !== "ready") throw new Error("The player pool is locked after the auction starts.");
    A.validatePlayers(players);
    const updated = state ? A.create(state.participants.map(p => p.name), state.budget, players, state.version) : null;
    state = updated;
    customPool = players;
    inspectedPlayerId = null;
    poolDeleteSelection.clear();
  }
  function heading(kicker, title, description, extra = "") {
    return `<section class="page-heading"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${description}</p></div>${extra}</section>`;
  }
  function render() {
    updateAppearance();
    document.querySelectorAll("[data-view]").forEach(b => {
      b.classList.toggle("active", b.dataset.view === view);
      b.setAttribute("aria-current", b.dataset.view === view ? "page" : "false");
    });
    document.querySelector("#export-button").disabled = !state;
    const inspected = (state?.players || customPool || STARTER_PLAYERS).find(p => p.id === inspectedPlayerId);
    main.innerHTML = view === "pool" ? renderPool() : view === "squads" ? renderSquads() : view === "rules" ? renderRules() : inspected ? renderInspection(inspected) : state ? renderRoom() : renderSetup();
    updateSaveStatus();
  }
  function renderSetup() {
    return `${heading("MATCHDAY STARTS HERE", "Build your squad. <em>Own the room.</em>", "One screen. Every bid. All the football drama, none of the spreadsheets.")}
      <div class="setup-layout">
        <section class="setup-showcase panel">
          <div class="section-top"><span class="eyebrow">WELCOME TO PITCHSIDE</span><span class="pill green">LOCAL & OFFLINE</span></div>
          <div class="showcase-title">The next great<br>team starts<br>with <em>your bid.</em></div>
          <div class="showcase-pitch"><div class="pitch-circle"></div><span>18</span><small>PLAYERS. ONE SQUAD.</small></div>
          <div class="feature-row"><span>01 <b>Set the room</b></span><span>02 <b>Make your bids</b></span><span>03 <b>Build your team</b></span></div>
        </section>
        <section class="panel setup-form"><span class="eyebrow">AUCTION SETUP</span><h2>Who's at the table?</h2>
          <p>Everyone starts equal. What happens next is up to you.</p>
          <form id="setup-form">
            <div class="form-grid"><label>Participants<input name="count" id="participant-count" type="number" min="2" max="50" value="${draft.count}" required></label>
            <label>Budget per person <span class="muted">(credits)</span><input name="budget" id="budget-input" type="number" min="18" max="1000000" step="1" value="${draft.budget}" required></label></div>
            <span class="field-label">PARTICIPANT NAMES</span>
            <div class="name-grid">${Array.from({ length: draft.count }, (_, i) => `<label class="name-input"><span>${String(i + 1).padStart(2, "0")}</span><input aria-label="Participant ${i + 1}" data-name-index="${i}" maxlength="40" value="${esc(draft.names[i] || "")}" placeholder="Participant ${i + 1}" required></label>`).join("")}</div>
            <div class="setup-summary"><span><strong>18</strong> players per squad</span><span><strong>${(customPool || STARTER_PLAYERS).length}</strong> players in the pool</span></div>
            <p class="fine-print"><strong>Flexible squads:</strong> exactly 2 goalkeepers + 16 outfield players in any mix. Use midfielders as forwards if you wish; no DEF/MID/FWD quotas.</p>
            <button type="submit" class="button primary wide">Create auction <span>&rarr;</span></button>
            <p class="fine-print">Review the full player pool before starting any bidding.</p>
          </form>
        </section>
      </div>`;
  }
  function playerCard(player) {
    const words = player.name.split(" "), last = words.pop(), first = words.join(" ");
    const portrait = portraitFor(player);
    const owner = player.status === "sold" ? state?.participants.find(p => p.squad.some(item => item.playerId === player.id)) : null;
    const purchase = owner?.squad.find(item => item.playerId === player.id);
    const assigned = purchase && ["draw", "tie-draw"].includes(purchase.method);
    return `<div class="football-card ${player.position.toLowerCase()}${cardAnimationId === player.id && animationsEnabled ? " card-enter" : ""}">
      <div class="card-corner"><strong>${player.rating}</strong><span>${primaryPosition(player)}</span></div>
      <span class="card-edition">PITCHSIDE<br>AUCTION EDITION</span>
      <div class="player-art" aria-hidden="true">${portrait ? `<img class="player-photo" src="${esc(portrait)}" alt="">` : `<div class="art-ring"></div><span class="player-initials">${esc(initials(player.name))}</span><svg viewBox="0 0 220 230"><circle cx="110" cy="58" r="32"/><path d="M66 103 20 127 0 190 44 204 56 174 56 230 164 230 164 174 176 204 220 190 200 127 154 103 136 119 84 119Z"/></svg>`}</div>
      <div class="card-name"><small>${esc(first)}</small><strong>${esc(last)}</strong></div>
      <div class="card-stats">${statKeys.map((key, index) => `<div><strong>${player.stats[key]}</strong><span>${player.primaryPosition === "GK" ? keeperLabels[index] : key}</span></div>`).join("")}</div>
      <span class="card-foot">${player.ratingSource ? esc(player.ratingSource) : "PITCHSIDE / CUSTOM RATINGS"}</span>
      ${purchase ? `<div class="transfer-stamp${assigned ? " assigned" : ""}${transferAnimationId === player.id && animationsEnabled ? " stamp-enter" : ""}" role="img" aria-label="${assigned ? "Assigned" : "Sold"} to ${esc(owner.name)} for ${num(purchase.price)} credits"><strong>${assigned ? "ASSIGNED" : "SOLD"}</strong><span>${esc(owner.name)} &middot; ${num(purchase.price)} CR</span></div>` : ""}
    </div>`;
  }
  function renderUnsoldDraw(player) {
    if (drawPlayerId !== player.id) { drawPlayerId = player.id; drawSelection.clear(); }
    drawSelection.forEach(id => { if (A.freeReason(state, id)) drawSelection.delete(id); });
    return `<section class="unsold-draw" aria-labelledby="draw-label">
      <div class="section-top"><span id="draw-label" class="field-label">UNSOLD / PLAYER DRAW</span><span class="pill green">1 CREDIT</span></div>
      <p class="draw-help">Organizer: select everyone interested. Only participants at their reserved-credit limit can enter; squad and position rules still apply.</p>
      <div class="bidder-buttons" role="group" aria-labelledby="draw-label">${state.participants.map(p => {
        const blocked = A.freeReason(state, p.id), selected = drawSelection.has(p.id);
        return `<button type="button" class="bidder-option ${selected ? "leading" : ""}" data-draw-participant="${esc(p.id)}" aria-pressed="${selected}" ${blocked ? "disabled" : ""}><span class="bidder-heading"><strong>${esc(p.name)}</strong><span>${selected ? "SELECTED" : "1 CR PICK"}</span></span><small>${num(p.balance)} cr / ${18 - p.squad.length} squad slots left</small><small>${esc(blocked || (selected ? "Interested / entered in draw" : "Eligible / click if interested"))}</small></button>`;
      }).join("")}</div>
      <p class="draw-help">One selected person gets the player directly; two or more enter a random draw. Only the winner pays 1 credit. The result is final: no undo, reroll or dropping the player.</p>
      <button class="button primary wide" data-action="draw-unsold" ${drawSelection.size ? "" : "disabled"}>${drawSelection.size === 1 ? "Assign for 1 credit" : "Random assign"}${drawSelection.size ? ` / ${drawSelection.size} selected` : ""} &rarr;</button>
      <p class="draw-help">Want to bid instead? Use Reopen bidding below. No interest? Use Next player. Unassigned players stay in the pool; revisit them only when needed.</p>
    </section>`;
  }
  function renderCardNavigation(player) {
    const players = state?.players || customPool || STARTER_PLAYERS;
    const index = players.findIndex(p => p.id === player.id);
    return `<div class="card-navigation" role="group" aria-label="Player card navigation"><div>
      <button type="button" class="button secondary small" data-inspect-player="${esc(players[index - 1]?.id || "")}" ${index <= 0 ? "disabled" : ""}>&larr; Previous card</button>
      <span class="muted">${index + 1} / ${players.length}</span>
      <button type="button" class="button secondary small" data-inspect-player="${esc(players[index + 1]?.id || "")}" ${index >= players.length - 1 ? "disabled" : ""}>Next card &rarr;</button>
      </div>${inspectedPlayerId ? `<button type="button" class="button primary small" data-action="return-auction">${state ? "Return to current player" : "Return to setup"}</button>` : ""}</div>`;
  }
  function renderInspection(player) {
    const owner = state?.participants.find(p => p.squad.some(item => item.playerId === player.id));
    const purchase = owner?.squad.find(item => item.playerId === player.id);
    const bidding = player.status === "bidding";
    const leader = bidding ? A.leader(state) : null;
    const status = player.status || "upcoming";
    const availableUnsold = state?.phase === "live" && (status === "unsold" || status === "upcoming" && state.round > 1);
    const selectionBlocked = state && A.current(state)?.status === "bidding";
    const method = purchase?.method === "draw" ? "Unsold draw / final assignment" : purchase?.method === "tie-draw" ? "Paid tie draw / final assignment" : "Auction purchase";
    return `${heading("PLAYER CARD / BROWSING", esc(player.name), "Browsing does not change bids or ownership. Open an unsold player explicitly to bid or assign an eligible 1-credit draw.")}
      ${renderCardNavigation(player)}
      <div class="auction-grid">
        <section class="panel player-panel"><div class="section-top"><span class="eyebrow">PLAYER CARD</span><span class="pill ${purchase ? "green" : ""}">${status.toUpperCase()}</span></div>
          ${playerCard(player)}
          <div class="player-caption"><span>${primaryPosition(player)} / ${labels[player.position]}</span><span>${player.rating} OVR</span></div>
          <p class="fine-print">${esc(ratingNotice(player))}</p>
        </section>
        <section class="panel bidding-panel"><div class="section-top"><span class="eyebrow">PLAYER DETAILS</span><span class="pill">READ ONLY</span></div>
          <div class="bid-price"><span>${purchase ? "PURCHASE PRICE" : bidding ? "CURRENT BID" : "NOT SOLD"}</span><strong>${purchase ? num(purchase.price) : bidding ? num(A.price(state)) : "&mdash;"}<small> CR</small></strong>
            <p>${owner ? `Sold to <strong>${esc(owner.name)}</strong>` : leader ? `Leading participant: <strong>${esc(leader.name)}</strong>` : status === "unsold" ? "Unsold / no participant assigned." : bidding ? "Bidding is open. No bids yet." : availableUnsold ? "Unsold / queued for bidding again." : "Upcoming / not auctioned yet."}</p></div>
          <div class="divider"></div>
          <div class="player-facts"><p><span>Position</span>${esc(positionLabels[player.primaryPosition] || "Unspecified legacy position")} / ${player.position}</p>
            ${player.alternatePositions?.length ? `<p><span>Alternate positions</span>${player.alternatePositions.map(esc).join(", ")} (informational)</p>` : ""}
            ${player.club ? `<p><span>Club</span>${esc(player.club)}</p>` : ""}${player.nation ? `<p><span>Nation</span>${esc(player.nation)}</p>` : ""}</div>
          <p class="eligibility">${purchase ? method : availableUnsold ? selectionBlocked ? "Close the current bidding before bringing this unsold player to the auction." : "Open this player in the auction room to rebid or select interested eligible draw entrants. Only the draw winner pays 1 credit." : bidding ? "Return to the current player to continue bidding." : "This card is a preview, not the current auction player."}</p>
          ${availableUnsold ? `<button type="button" class="button primary wide" data-auction-player="${esc(player.id)}" ${selectionBlocked ? "disabled" : ""}>${status === "upcoming" ? "Offer unsold player for bidding" : "Open unsold player / bid or draw"} &rarr;</button>` : ""}
          ${owner ? `<button type="button" class="button secondary wide" data-squad="${esc(owner.id)}">View ${esc(owner.name)}'s squad &rarr;</button>` : ""}
          <button type="button" class="button secondary wide" data-action="view-pool">Back to player pool &rarr;</button>
        </section>
        ${state ? renderManagers(owner || leader, owner ? "OWNER" : "LEADING") : `<aside class="panel participants-panel"><span class="eyebrow">PLAYER PREVIEW</span><p class="eligibility">Create an auction to start bidding and track each participant's squad.</p><button class="button primary wide" data-action="return-auction">Return to setup &rarr;</button></aside>`}
      </div>`;
  }
  function renderManagers(highlight, highlightLabel) {
    return `<aside class="panel participants-panel"><div class="section-top"><span class="eyebrow">THE MANAGERS</span><span class="pill">${state.participants.length} IN THE ROOM</span></div>
      <div class="manager-list">${state.participants.map((p, i) => {
        const c = A.counts(state, p);
        return `<button class="manager ${highlight?.id === p.id ? "leading" : ""}" data-squad="${esc(p.id)}" aria-label="View ${esc(p.name)} squad">
          <div class="manager-top"><span class="avatar color-${i % 5}">${esc(initials(p.name))}</span><span class="manager-name"><strong>${esc(p.name)}</strong><small>${p.squad.length}/18 players ${highlight?.id === p.id ? `<b class="green-text"> / ${highlightLabel}</b>` : ""}</small></span><span class="manager-budget"><strong>${num(p.balance)}</strong><small>CR LEFT</small></span></div>
          <div class="manager-meter"><i style="width:${p.squad.length / 18 * 100}%"></i></div>
          <div class="manager-bottom"><span>Spent <b>${num(state.budget - p.balance)}</b></span><span>GK ${c.GK} &middot; DEF ${c.DEF} &middot; MID ${c.MID} &middot; FWD ${c.FWD}</span></div>
          <div class="manager-bottom"><span>Still needed:</span><span>${state.version === 2 ? `${2 - c.GK} GK / ${16 - (p.squad.length - c.GK)} outfield` : Object.entries(A.limits(state).min).map(([pos, minimum]) => `${Math.max(0, minimum - c[pos])} ${pos}`).join(" / ")}</span></div>
        </button>`;
      }).join("")}</div>
      <div class="panel-note"><span class="green-text">&#9679;</span> Same budget. Same opportunity.<br><span class="muted">Click a manager to explore their squad.</span></div>
    </aside>`;
  }
  const unsoldSelection = () => ({ group: unsoldGroup, positions: unsoldPositions === null ? null : [...unsoldPositions] });
  function unsoldPositionOptions() {
    return [...Object.keys(A.POSITION_GROUPS), ...["DEF", "MID", "FWD"].filter(group => state.players.some(p => p.position === group && !p.primaryPosition))]
      .filter(pos => unsoldGroup === "all" || (A.POSITION_GROUPS[pos] || pos) === unsoldGroup);
  }
  function renderUnsoldFilters(open, canNext) {
    const first = state.round === 1;
    const unseen = state.players.filter(p => p.status === "upcoming").length;
    const firstPassFinished = first && !open && !unseen;
    const eligibleStatus = p => first && !firstPassFinished ? p.status === "upcoming" : ["unsold", "upcoming"].includes(p.status);
    const selection = unsoldSelection();
    const available = state.players.filter(p => eligibleStatus(p) && A.matchesFilter(p, selection));
    const active = state.roundFilter;
    return `<section class="panel unsold-filters" aria-labelledby="unsold-filter-title">
      <div class="section-top"><div><span class="eyebrow">ORGANIZER / ${first ? "ROUND 1 AUCTION FILTER" : "UNSOLD ROUND FILTER"}</span><h2 id="unsold-filter-title">Choose the positions to offer</h2></div><span class="pill">${available.length} MATCHING</span></div>
      <p class="fine-print">${firstPassFinished ? "The full first pass is finished. Counts now preview unsold cards for round 2. Optionally start a selected unsold round, or open individual unsold cards from the pool." : first ? `Round 1: ${unseen} unseen players remain across all groups. Filters choose what comes next; excluded cards stay unseen, not unsold. After zero bids, eligible 1-credit draws are available immediately.` : "Only selected unsold cards will loop. Other cards stay available for later. No cards or participants are assigned automatically."}</p>
      ${active ? `<p class="fine-print">Active round: ${esc(active.group === "all" ? "All groups" : active.group)} / ${active.positions === null ? "all positions" : active.positions.map(esc).join(", ")}.</p>` : ""}
      <fieldset ${open ? "disabled" : ""}><legend class="field-label">GROUP &amp; SPECIFIC POSITIONS</legend>
      <label class="position-filter">Group<select id="unsold-group"><option value="all">All groups</option>${A.GROUP_ORDER.map(group => `<option value="${group}" ${unsoldGroup === group ? "selected" : ""}>${group}</option>`).join("")}</select></label>
      <div class="unsold-position-options">${unsoldPositionOptions().map(pos => {
        const total = state.players.filter(p => eligibleStatus(p) && primaryPosition(p) === pos).length;
        return `<label><input type="checkbox" data-unsold-position="${pos}" ${unsoldPositions === null || unsoldPositions.has(pos) ? "checked" : ""}> ${pos}${["DEF", "MID", "FWD"].includes(pos) ? " (legacy)" : ""} <small>(${total})</small></label>`;
      }).join("")}</div>
      <div class="unsold-filter-actions"><button type="button" class="button secondary small" data-action="all-unsold-positions">Select all positions</button>
      <button type="button" class="button secondary small" data-action="apply-unsold-filter">Apply filter to this round</button>
      <button type="button" class="button secondary small" data-action="clear-auction-filter">Clear filter / all players</button>
      ${!canNext && (!first || !unseen) ? `<button type="button" class="button primary small" data-action="next-round">Start selected unsold round &rarr;</button>` : ""}</div></fieldset>
      <p class="fine-print">${open ? "Close this player's bidding before changing the queue." : first && !canNext && unseen
        ? `Selection finished, but ${unseen} unseen players remain. Change group/positions or clear the filter to continue round 1, or revisit an unsold player from the pool.`
        : "Apply filter changes only the remaining queue, not the current card. Revisit individual unsold cards from the pool, or start a selected unsold round. Empty selection? Choose positions first."}</p>
    </section>`;
  }
  function renderRoom() {
    const ready = state.phase === "ready", complete = state.phase === "complete";
    const player = A.current(state) || state.players[0], leader = A.leader(state), open = player.status === "bidding";
    const drawPurchase = leader?.squad.find(item => item.playerId === player.id && ["draw", "tie-draw"].includes(item.method));
    const freePick = !!drawPurchase;
    const paidDraw = drawPurchase?.method === "tie-draw";
    const tiedNames = open && A.contenders(state).length > 1
      ? A.contenders(state).map(id => state.participants.find(p => p.id === id).name) : null;
    if (player.status !== "unsold") { drawPlayerId = null; drawSelection.clear(); }
    const sold = state.players.filter(p => p.status === "sold").length, total = state.participants.length * 18;
    const canNext = A.upcoming(state).length > 0;
    const unseen = state.players.filter(p => p.status === "upcoming").length;
    const firstPassPending = state.round === 1 && unseen > 0;
    return `${heading(complete ? "FULL TIME" : ready ? "THE ROOM IS READY" : `LIVE AUCTION / ROUND ${state.round}`,
      complete ? "Every squad. <em>Assembled.</em>" : "Big players. <em>Bigger decisions.</em>",
      complete ? "Your squads are locked in. Explore the final lineups or export the auction." : "Click a participant's name to bid. Make the signing.",
      `<div class="progress-summary"><strong>${sold}<span> / ${total}</span></strong><span>PLAYERS SIGNED</span><div class="progress-track"><i style="width:${Math.min(100, sold / total * 100)}%"></i></div></div>`)}
      ${renderCardNavigation(player)}
      <div class="notice"><div><strong>${state.version === 2 ? "FLEXIBLE SQUADS / 2 GK + 16 OUTFIELD" : "LEGACY BALANCED SQUADS"}</strong><span>${state.version === 2 ? " No DEF/MID/FWD quotas. Your playing formation is your choice. Default order: FWD > MID > DEF > GK; filters can target another group." : " This saved auction keeps its original position limits and default ordering. Filters can target another group."}</span></div></div>
      ${ready ? `<div class="notice"><div><strong>Before the first bid</strong><span> Review all ${state.players.length} players. ${state.version === 2 ? "Complete FWD, then MID, then DEF, then GK; shuffled within each group." : "Original alternating group order is preserved."}</span></div><div><button class="button secondary small" data-action="view-pool">View player pool</button><button class="button primary small" data-action="start">Start auction &rarr;</button></div></div>` : ""}
      ${complete ? `<div class="notice"><strong>All squads have 18 players. Auction complete.</strong><button class="button primary small" data-action="view-squads">View final squads &rarr;</button></div>` : ""}
      ${!ready && !complete ? renderUnsoldFilters(open, canNext) : ""}
      <div class="auction-grid">
        <section class="panel player-panel"><div class="section-top"><span class="eyebrow">${ready ? "PLAYER PREVIEW" : "ON THE BLOCK"}</span><span class="pill ${open || freePick ? "green" : ""}">${ready ? "PREVIEW" : freePick ? paidDraw ? "PAID DRAW / FINAL" : "DRAW PICK / FINAL" : player.status.toUpperCase()}</span></div>
          ${playerCard(player)}
          <div class="player-caption"><span>${primaryPosition(player)} / ${labels[player.position]}</span><span>${A.upcoming(state).length} upcoming in selection</span></div>
          ${player.alternatePositions?.length ? `<p class="fine-print">Alt: ${player.alternatePositions.map(esc).join(", ")} / auction group stays ${player.position}.</p>` : ""}
          ${player.club ? `<p class="fine-print">${esc(player.club)}${player.nation ? ` / ${esc(player.nation)}` : ""}</p>` : ""}
          <p class="fine-print">${esc(ratingNotice(player))}</p>
        </section>
        <section class="panel bidding-panel"><div class="section-top"><span class="eyebrow">THE BIDDING DESK</span><span class="live-dot ${open ? "on" : ""}">${open ? "LIVE" : ready ? "WAITING" : "CLOSED"}</span></div>
          <div class="bid-price"><span>${freePick ? paidDraw ? "PAID DRAW ASSIGNMENT" : "DRAW ASSIGNMENT" : player.status === "sold" ? "WINNING BID" : "CURRENT BID"}</span><strong>${num(drawPurchase ? drawPurchase.price : A.price(state))}<small> CR</small></strong><p>${tiedNames ? `Saved tied bids: ${tiedNames.map(esc).join(", ")}. Closing selects one random winner.` : leader ? `<span class="leader-dot"></span> ${esc(leader.name)} ${freePick ? "receives this player permanently" : open ? "is leading" : "wins this player"}` : player.status === "unsold" ? "No bids. Eligible 1-credit draw selection is now open below." : "The first move is yours."}</p></div>
          <div class="divider"></div>
          ${player.status === "unsold" ? renderUnsoldDraw(player) : `<div class="section-top"><span id="participant-label" class="field-label">CLICK A NAME TO BID</span><span class="muted">Fixed +1 credit</span></div>
          <div class="bidder-buttons" role="group" aria-labelledby="participant-label">${state.participants.map(p => {
            const blocked = A.reason(state, p.id), leading = leader?.id === p.id;
            return `<button type="button" class="bidder-option ${leading ? "leading" : ""}" data-bidder="${esc(p.id)}" aria-label="${esc(blocked || `Bid ${num(A.price(state) + 1)} credits`)} / ${esc(p.name)}" ${blocked ? "disabled" : ""}><span class="bidder-heading"><strong>${esc(p.name)}</strong><span>+1 CR</span></span><small>${num(p.balance)} cr remaining</small>${leading ? `<small class="green-text">Leading at ${num(A.price(state))} cr</small>` : open && blocked ? `<small>${esc(blocked)}</small>` : ""}</button>`;
          }).join("")}</div>`}
          <p class="eligibility">${open ? `Click a name to place the next bid of ${num(A.price(state) + 1)} credits. Credits are deducted only when the sale is confirmed.` : ready ? "Bidding opens after you start the auction." : freePick ? `Draw assignment confirmed for ${num(drawPurchase.price)} credit(s). This player cannot be reversed or dropped.` : player.status === "sold" ? "Transfer confirmed. Ready for the next signing." : "Select interested eligible participants above, reopen bidding, or continue without an unsold pick."}</p>
          <div class="bid-actions">${open ? `<button class="button secondary" data-action="undo-bid" ${!state.bids.length ? "disabled" : ""}>Undo last bid</button><button class="button close-button" data-action="close">${state.bids.length ? "Close bidding" : "Mark unsold"} &rarr;</button>` :
            ready ? `<button class="button secondary wide" data-action="view-pool">Explore the player pool &rarr;</button>` :
              `${player.status === "unsold" ? `<button class="button secondary" data-action="reopen">Reopen bidding</button>` : ""}${player.status === "sold" && !freePick ? `<button class="button secondary" data-action="undo-sale">Reverse sale</button>` : ""}${complete ? `<button class="button primary" data-action="view-squads">Final squads &rarr;</button>` : canNext ? `<button class="button primary" data-action="next">Next player &rarr;</button>` : firstPassPending ? `<span class="fine-print">Selection finished. Change or clear the filter above; ${unseen} players still need their first bidding opportunity.</span>` : `<span class="fine-print">Choose positions above, then start the next unsold round.</span>`}`}</div>
          <div class="bid-history"><div class="section-top"><span class="eyebrow">BID HISTORY</span><span class="muted">${state.bids.length} bids</span></div>
            ${state.bids.length ? `<ol>${state.bids.slice(-5).reverse().map((id, i) => `<li><span><b>${i === 0 ? "LEADING" : `#${state.bids.length - i}`}</b> ${esc(state.participants.find(p => p.id === id).name)}</span><strong>${num(state.bids.length - i)} <small>CR</small></strong></li>`).join("")}</ol>` : `<div class="empty-small">No bids yet. Every great squad starts somewhere.</div>`}
          </div>
        </section>
        ${renderManagers(leader, freePick ? paidDraw ? "PAID DRAW" : "DRAW PICK" : "LEADING")}
      </div>
      <div class="room-bottom"><span>18-PLAYER SQUADS <b>/</b> +1 CREDIT BIDS <b>/</b> ${num(state.budget)} CREDIT STARTING BUDGET</span><button class="text-button" data-action="reset">New auction</button></div>`;
  }
  function renderPoolEditor() {
    return `<section class="panel pool-editor"><span class="eyebrow">CUSTOMIZE THE PLAYER POOL</span><h2>Add a player</h2>
      <form id="player-form">
        <div class="player-fields"><label>Name (required)<input name="name" maxlength="100" placeholder="Player name" required></label>
          <label>Position (required)<select name="position" required><option value="">Select specific position</option>${Object.keys(labels).map(group => `<optgroup label="${group}">${Object.entries(A.POSITION_GROUPS).filter(([, value]) => value === group).map(([position]) => `<option value="${position}">${position} / ${positionLabels[position]}</option>`).join("")}</optgroup>`).join("")}</select></label></div>
        <details><summary>Optional rating and stats</summary><div class="player-stat-fields">${["rating", ...statKeys].map((key, index) => `<label>${key === "rating" ? "Overall rating" : `${key} / ${keeperLabels[index - 1]} (GK)`}<input name="${key}" type="number" min="1" max="99" step="1" placeholder="50"></label>`).join("")}</div></details>
        <button type="submit" class="button primary">Add player to pool &rarr;</button>
        <p class="fine-print">Only name and position are required. Blank rating and stats use 50 as illustrative placeholders. Players without a saved portrait use initials.</p>
      </form>
      <p class="fine-print">Add players only before starting. Upcoming or unsold players may be deleted later, but the pool must still contain enough usable players to complete every squad.</p>
    </section>`;
  }
  function renderPool() {
    const players = state ? state.players : customPool || STARTER_PLAYERS;
    const editable = !state || state.phase === "ready";
    poolDeleteSelection.forEach(id => {
      if (!players.some(p => p.id === id && (!state || ["upcoming", "unsold"].includes(p.status)))) poolDeleteSelection.delete(id);
    });
    const groups = Object.keys(labels), positions = Object.keys(A.POSITION_GROUPS);
    const filtered = players.filter(p => (poolPosition === "all" || p.position === poolPosition) && (poolPrimaryPosition === "all" || p.primaryPosition === poolPrimaryPosition) && p.name.toLowerCase().includes(poolSearch.toLowerCase()))
      .sort((a, b) => groups.indexOf(a.position) - groups.indexOf(b.position) ||
        (a.primaryPosition ? positions.indexOf(a.primaryPosition) : 99) - (b.primaryPosition ? positions.indexOf(b.primaryPosition) : 99) || b.rating - a.rating || a.name.localeCompare(b.name));
    const columns = 15;
    const selectable = filtered.filter(p => !state || ["upcoming", "unsold"].includes(p.status));
    const hiddenSelections = poolDeleteSelection.size - filtered.filter(p => poolDeleteSelection.has(p.id)).length;
    let lastGroup = null;
    return `${heading("THE SCOUTING REPORT", "Know the pool. <em>Find your edge.</em>", "Click a player to open their auction-room details. Sold cards show owner and price; unsold cards can be opened for rebidding or an eligible 1-credit draw.")}
      ${editable ? renderPoolEditor() : `<div class="notice"><strong>Player additions and imports locked.</strong><span>You can still delete upcoming or unsold players if enough usable players remain for every squad. Sold players and open bidding are protected.</span></div>`}
      ${rosterInfo ? `<p class="fine-print">Bundled default: ${rosterInfo.count} men's players / top 20 per official primary position / ${esc(rosterInfo.edition)}, checked ${esc(rosterInfo.capturedAt.slice(0, 10))}. Launch-item ratings, not live-form updates. Saved auctions keep their original pool.</p>` : ""}
      <section class="panel pool-panel"><div class="pool-toolbar"><div class="tabs">${["all", "GK", "DEF", "MID", "FWD"].map(pos => `<button class="filter ${poolPosition === pos ? "active" : ""}" data-position="${pos}">${pos === "all" ? "All players" : pos} <span>${players.filter(p => pos === "all" || p.position === pos).length}</span></button>`).join("")}</div>
        <label class="position-filter">Specific position<select id="pool-primary-position"><option value="all">All positions</option>${positions.filter(pos => poolPosition === "all" || A.POSITION_GROUPS[pos] === poolPosition).map(pos => `<option value="${pos}" ${poolPrimaryPosition === pos ? "selected" : ""}>${pos} / ${positionLabels[pos]} (${players.filter(p => p.primaryPosition === pos).length})</option>`).join("")}</select></label>
        <input id="pool-search" type="search" aria-label="Search players" placeholder="Search a player..." value="${esc(poolSearch)}"></div>
      <div class="pool-bulk-actions"><span role="status">${poolDeleteSelection.size} selected${hiddenSelections ? ` / ${hiddenSelections} hidden by filters` : ""}</span>
        <button type="button" class="button secondary small" data-action="select-visible-players" ${selectable.length ? "" : "disabled"}>Select visible deletable players</button>
        <button type="button" class="button secondary small" data-action="clear-player-selection" ${poolDeleteSelection.size ? "" : "disabled"}>Clear selection</button>
        <button type="button" class="button close-button small" data-action="delete-selected-players" ${poolDeleteSelection.size ? "" : "disabled"}>Delete selected (${poolDeleteSelection.size})</button>
        <p class="fine-print">Selections stay selected across filters. Deletion is confirmed once and is all-or-nothing; sold players and open bidding are protected.</p></div>
      <div class="table-scroll"><table><thead><tr><th>SELECT</th><th>#</th><th>PLAYER</th><th>GROUP</th><th>POS</th><th>OVR</th>${statKeys.map((s, i) => `<th>${s} / ${keeperLabels[i]}</th>`).join("")}<th>STATUS / OWNER</th><th>PRICE</th><th>ACTIONS</th></tr></thead><tbody>${filtered.map((p, i) => {
        const owner = state?.participants.find(person => person.squad.some(item => item.playerId === p.id));
        const purchase = owner?.squad.find(item => item.playerId === p.id);
        const groupHeading = lastGroup !== p.position ? `<tr class="pool-group"><th colspan="${columns}" scope="rowgroup">${p.position} / ${labels[p.position]}s</th></tr>` : "";
        lastGroup = p.position;
        return `${groupHeading}<tr><td class="pool-select">${!state || ["upcoming", "unsold"].includes(p.status) ? `<input type="checkbox" data-delete-player="${esc(p.id)}" aria-label="Select ${esc(p.name)} for deletion" ${poolDeleteSelection.has(p.id) ? "checked" : ""}>` : "&mdash;"}</td><td class="muted">${String(i + 1).padStart(2, "0")}</td><td><button type="button" class="player-link" data-inspect-player="${esc(p.id)}" aria-label="View ${esc(p.name)} card">${thumbnail(p)}<strong>${esc(p.name)}</strong>${p.club ? `<small>${esc(p.club)}</small>` : ""}</button></td><td><span class="position-label">${p.position}</span></td><td><span class="position-label">${primaryPosition(p)}</span>${p.alternatePositions?.length ? `<small class="alternate-positions">Alt: ${p.alternatePositions.map(esc).join(", ")}</small>` : ""}</td><td><strong class="rating">${p.rating}</strong></td>${statKeys.map(s => `<td class="stat-cell">${p.stats[s]}</td>`).join("")}<td><span class="status-text ${p.status === "sold" || p.status === "bidding" ? "green-text" : ""}">${owner ? esc(owner.name) : p.status === "bidding" ? "Currently bidding" : p.status === "unsold" ? "Unsold" : state?.round > 1 ? "Unsold / queued" : "Upcoming"}</span></td><td>${purchase ? `${purchase.price} cr${purchase.method === "draw" ? " / final" : ""}` : "&mdash;"}</td><td>${!state || ["upcoming", "unsold"].includes(p.status) ? `<button type="button" class="button secondary small" data-remove-player="${esc(p.id)}" aria-label="Delete ${esc(p.name)} from pool">Delete</button>` : "&mdash;"}</td></tr>`;
      }).join("") || `<tr><td colspan="${columns}" class="empty-small">No players match your search.</td></tr>`}</tbody></table></div>
      <div class="pool-footer"><span>${filtered.length} of ${players.length} players / Sorted by group, primary position, then highest rating. GK columns use DIV / HAN / KIC / REF / SPD / POS.</span>${editable ? `<label class="button secondary small file-label">Import custom pool<input id="pool-file" type="file" accept=".json,application/json" hidden></label>` : ""}<button class="button secondary small" data-action="export-pool">Export player pool</button></div></section>
      <p class="fine-print">Custom JSON pools retain the card group in position (GK/DEF/MID/FWD); primaryPosition records the specific role. Older pools still load. LM/RM are grouped under FWD. New squads require 2 GK + 16 outfield in any mix; card positions do not restrict where you play them.</p>`;
  }
  function renderSquads() {
    if (!state) return `${heading("THE TEAM SHEET", "Your squad story <em>starts here.</em>", "Create an auction to track each participant's signings.")}<button class="button primary" data-action="view-auction">Set up an auction &rarr;</button>`;
    const people = state.participants.filter(p => squadFilter === "all" || p.id === squadFilter);
    const { min } = A.limits(state);
    return `${heading(state.phase === "complete" ? "FINAL TEAM SHEETS" : "THE TEAM SHEETS", "Different strategies. <em>Your squads.</em>", "Every signing, every credit, every position. All in one place.")}
      <div class="squad-toolbar"><label>Show squad <select id="squad-select"><option value="all">All participants</option>${state.participants.map(p => `<option value="${esc(p.id)}" ${squadFilter === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label><button class="button secondary" data-action="export-results">Download results CSV</button></div>
      <p class="fine-print">${state.version === 2 ? "Flexible squads: exactly 2 GK + 16 outfield players. No DEF/MID/FWD quotas; arrange your playing formation freely." : "Legacy balanced rules: exactly 2 GK, at least 5 DEF and 5 MID, and 2-3 FWD."}</p>
      <div class="squads-grid">${people.map(p => {
        const c = A.counts(state, p);
        return `<section class="panel squad-panel"><div class="section-top"><h2>${esc(p.name)}</h2><span class="pill ${p.squad.length === 18 ? "green" : ""}">${p.squad.length}/18 SIGNED</span></div>
          <div class="squad-money"><div><small>REMAINING</small><strong>${num(p.balance)} <span>CR</span></strong></div><div><small>TOTAL SPENT</small><strong>${num(state.budget - p.balance)} <span>CR</span></strong></div></div>
          ${Object.keys(min).map(pos => `<div class="squad-position"><div class="section-top"><span class="field-label">${labels[pos].toUpperCase()}S</span><span class="${c[pos] >= min[pos] ? "green-text" : "muted"}">${c[pos]} / ${pos === "GK" ? "2 required" : state.version === 2 ? "any mix / no minimum" : pos === "FWD" ? "2 min, 3 max" : "5 minimum"}</span></div>
            ${p.squad.filter(item => state.players.find(player => player.id === item.playerId).position === pos).map(item => {
              const player = state.players.find(player => player.id === item.playerId);
              return `<div class="squad-player">${thumbnail(player)}<strong>${esc(player.name)} <small>${primaryPosition(player)}</small></strong><span>${num(item.price)} <small>CR${item.method === "draw" ? " / FINAL" : ""}</small></span></div>`;
            }).join("") || '<p class="empty-position">Scouting your next signing...</p>'}</div>`).join("")}</section>`;
      }).join("")}</div>
      <section class="panel activity-panel"><span class="eyebrow">TRANSFER ACTIVITY</span><div>${state.log.length ? state.log.slice(-30).reverse().map(e => {
        const player = state.players.find(p => p.id === e.playerId), person = state.participants.find(p => p.id === e.participantId);
        return `<p><span class="pill">${e.type.toUpperCase()}</span> <strong>${esc(player.name)}</strong> ${e.type === "draw" ? `&rarr; ${esc(person.name)} <b>${e.price} CR / FINAL</b> / selected: ${e.participantIds.map(id => esc(state.participants.find(p => p.id === id).name)).join(", ")}` : e.type === "sale" ? `&rarr; ${esc(person.name)} <b>${e.price} cr</b>` : e.type === "reversal" ? `/ ${esc(person.name)} refunded` : e.type === "reopen" ? "/ bidding reopened" : "/ unsold; eligible 1-credit draw available after zero bids"}</p>`;
      }).join("") : '<p class="muted">No transfers yet.</p>'}</div></section>`;
  }
  function renderRules() {
    const legacy = state?.version === 1;
    const rules = [
      ["01", "Set up & review", [
        "Organizer sets unique participant names and the <strong>same whole-credit budget</strong> for everyone (minimum 18).",
        "Add/import players <strong>before starting only</strong>. New players need name + specific position; blank rating/stats become 50.",
        legacy ? "This saved auction retains its balanced quotas and default order. Filters can target another group." : "Pool needs 2 GK + 16 outfield players per person. Default: <strong>FWD &rarr; MID &rarr; DEF &rarr; GK</strong>, shuffled within groups; filters can change the next group."
      ]],
      ["02", "Build a valid squad", [
        legacy ? "<strong>Legacy squad:</strong> exactly 2 GK, at least 5 DEF, at least 5 MID, and 2-3 FWD; 18 total." : "<strong>18 players: exactly 2 GK + 16 outfield in any mix.</strong> No DEF/MID/FWD minimums or caps beyond those 16 slots.",
        "<strong>DEF:</strong> CB/LB/RB. <strong>MID:</strong> CDM/CM/CAM. <strong>FWD:</strong> ST/LW/RW/LM/RM.",
        legacy ? "Original group quotas still apply; alternate roles do not change groups. Each player has one owner." : "Card positions are scouting/filter labels, not formation restrictions. A midfielder may play as your forward. Each player has one owner."
      ]],
      ["03", "Bid with one click", [
        "One player at a time. Opening bid: <strong>1 credit</strong>. Organizer clicks a name to raise by <strong>exactly 1</strong>.",
        "No equal bids, manual amounts or self-outbidding. Full squads cannot bid."
      ]],
      ["04", "Protect your budget & squad", [
        "Reserve <strong>1 credit per empty slot</strong>. No spare credits above it? No bids, even at 1 credit.",
        legacy ? "After buying, reserve credits and slots for all original group minimums." : "After buying, keep enough credits and slots for 18 players, including your 2 goalkeepers.",
        "Every purchase must leave enough usable players for <strong>all squads to reach 18</strong>, including flexible slots and group limits."
      ]],
      ["05", "Close the bidding", [
        "Give a verbal warning, then <strong>Close bidding &rarr; Confirm sale</strong>. Highest bidder gets the player; payment happens only on confirmation. Cancel/Escape assigns nobody.",
        "No bids? <strong>Mark unsold</strong>. Close the current player before moving on. No automatic timer."
      ]],
      ["06", "Reveal, bid & move on", [
        "<strong>Filters work in every round:</strong> change group/positions only after closing the current player. In round 1, excluded cards stay unseen; finishing a selection does not finish the round.",
        "<strong>Draws are available from round 1:</strong> bid first; after zero bids, mark unsold and offer an eligible 1-credit draw immediately.",
        "No interest? Leave unsold. Revisit individual cards from the pool when wanted; after the first pass, an <strong>optional filtered unsold round</strong> can also reoffer them for bidding."
      ]],
      ["07", "Select interested draw entrants", [
        "<strong>Organizer selects</strong> who is interested; nobody enters automatically.",
        "Eligible: unfinished squad, at least 1 credit, and balance equal to the empty-slot reserve. Spare credits? Bid instead.",
        "Squad protections still apply, including 2 GK. No interested eligible person? Move on; nobody is assigned automatically."
      ]],
      ["08", "Assign the unsold player", [
        "<strong>One selected:</strong> direct assignment. <strong>Two or more:</strong> equal-chance random winner.",
        "<strong>Only the winner pays 1 credit</strong> on assignment; others pay nothing.",
        "<strong>Final:</strong> no undo, reroll, reversal or dropping. Winner remains at their reserve, unable to bid normally."
      ]],
      ["09", "Correct a mistake", [
        "<strong>Undo last bid:</strong> while bidding is open.",
        "<strong>Reopen bidding:</strong> current unassigned unsold player; clears draw selections. To revisit another unsold card, close current bidding, then open it from the pool.",
        "<strong>Reverse sale:</strong> latest normal paid sale only, before moving on; refunds credits and reopens bidding. Never a draw assignment. Pool <strong>Delete / Delete selected</strong> removes upcoming/unsold cards only, with confirmation and enough usable players left for every squad. Bulk deletion is all-or-nothing."
      ]],
      ["10", "Browse, save & finish", [
        "Pool clicks and Previous/Next card show details without changing bids. <strong>Open unsold player / bid or draw</strong> explicitly selects that card; sold cards stay read-only. No switching during open bidding.",
        legacy ? "<strong>Finish when everyone has 18 players and meets the original group quotas.</strong> Unspent credits are allowed." : "<strong>Finish when everyone has 18 players, including exactly 2 GK.</strong> Passing or finishing a filtered queue does not end the auction. Unspent credits are allowed.",
        "Browser autosaves. <strong>Export/Import auction</strong> backs up or moves progress; CSV saves results. <strong>New auction</strong> clears progress and restores defaults: export first."
      ]]
    ];
    return `${heading("THE GROUND RULES", "Set up. Bid. <em>Complete your squad.</em>", "Your quick guide from the first player to the final squad. Eligibility is checked automatically.")}
      <div class="rules-grid">${rules.map(([n, title, lines]) => `<section class="panel rule"><span>${n}</span><div><h2>${title}</h2><ul>${lines.map(line => `<li>${line}</li>`).join("")}</ul></div></section>`).join("")}</div>
      <div class="notice"><div><strong>Bundled pool: ${STARTER_PLAYERS.length} players.</strong><span> ${Object.keys(labels).map(group => `${STARTER_PLAYERS.filter(p => p.position === group).length} ${group}`).join(" / ")}. Top 20 men per official primary position; enough pool depth for different strategies.</span></div></div>
      <details class="rules-notes"><summary>Ratings, image sources &amp; offline use</summary><p class="fine-print">This is an independent, offline auction organizer, not affiliated with FIFA, EA Sports or Real Madrid. The bundled default uses EA SPORTS FC 27 published Ultimate Team launch ratings, not live-form updates; custom and older saved ratings may differ. EA currently publishes 12 primary-position filters, without CF/LWB/RWB; no missing positions were invented. Rating sources and retrieval dates are in assets/ratings-sources.json. Portraits were saved from public EA ratings and legacy Real Madrid pages; the gold background came from your supplied PDF. Image rights remain with their owners; public availability is not a redistribution license. Photo sources and unavailable portraits are documented in the assets folder; missing photos use initials. Copy the entire folder, including assets, to keep the app offline.</p></details>`;
  }
  function download(filename, text, mime = "application/json") {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const link = document.createElement("a");
    link.href = url; link.download = filename; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportResults() {
    const rows = [["Participant", "Starting budget", "Total spent", "Remaining budget", "Player", "Group", "Primary position", "Alternate positions", "Rating", "Purchase price"]];
    state.participants.forEach(p => {
      const base = [p.name, state.budget, state.budget - p.balance, p.balance];
      if (!p.squad.length) rows.push([...base, "", "", "", "", "", ""]);
      p.squad.forEach(item => {
        const player = state.players.find(p => p.id === item.playerId);
        rows.push([...base, player.name, player.position, primaryPosition(player), (player.alternatePositions || []).join(" / "), player.rating, item.price]);
      });
    });
    const cell = value => `"${String(typeof value === "string" && /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;
    download("pitchside-results.csv", "\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
  }
  document.querySelectorAll("[data-view]").forEach(button => button.addEventListener("click", () => { view = button.dataset.view; if (view === "auction") inspectedPlayerId = null; render(); }));
  main.addEventListener("submit", event => {
    if (event.target.id === "player-form") {
      event.preventDefault();
      act(() => {
        const fields = new FormData(event.target);
        const value = key => String(fields.get(key) || "").trim();
        const number = key => value(key) === "" ? 50 : Number(value(key));
        if (!Object.hasOwn(A.POSITION_GROUPS, value("position"))) throw new Error("Select a specific player position.");
        const player = {
          id: `custom-${crypto.randomUUID()}`, name: value("name"), position: A.POSITION_GROUPS[value("position")], primaryPosition: value("position"), alternatePositions: [],
          rating: number("rating"), stats: Object.fromEntries(statKeys.map(key => [key, number(key)]))
        };
        replacePool([...(state?.players || customPool || STARTER_PLAYERS), player]);
        poolPosition = "all"; poolPrimaryPosition = "all"; poolSearch = "";
        toast(`${player.name} added to the player pool.`);
      });
      return;
    }
    if (event.target.id !== "setup-form") return;
    event.preventDefault();
    act(() => {
      state = A.create(draft.names.slice(0, draft.count), Number(draft.budget), customPool || STARTER_PLAYERS);
      poolDeleteSelection.clear();
      inspectedPlayerId = null;
      view = "auction";
    });
  });
  main.addEventListener("input", event => {
    const target = event.target;
    if (target.dataset.nameIndex !== undefined) draft.names[Number(target.dataset.nameIndex)] = target.value;
    if (target.id === "budget-input") draft.budget = target.value;
    if (target.id === "pool-search") {
      poolSearch = target.value;
      const cursor = target.selectionStart;
      render();
      const input = document.querySelector("#pool-search");
      input.focus(); input.setSelectionRange(cursor, cursor);
    }
  });
  main.addEventListener("change", async event => {
    const target = event.target;
    if (target.dataset?.deletePlayer) {
      const player = (state?.players || customPool || STARTER_PLAYERS).find(p => p.id === target.dataset.deletePlayer);
      if (!player || state && !["upcoming", "unsold"].includes(player.status)) return;
      target.checked ? poolDeleteSelection.add(player.id) : poolDeleteSelection.delete(player.id);
      render();
      return;
    }
    if (target.id === "participant-count") {
      const count = Number(target.value);
      if (!Number.isInteger(count) || count < 2 || count > 50) { toast("Choose between 2 and 50 participants.", true); return; }
      draft.count = count;
      for (let i = 0; i < count; i++) if (draft.names[i] === undefined) draft.names[i] = `Manager ${i + 1}`;
      render();
    }
    if (target.id === "squad-select") { squadFilter = target.value; render(); }
    if (target.id === "pool-primary-position") { poolPrimaryPosition = target.value; render(); }
    if (target.id === "unsold-group" || target.dataset?.unsoldPosition) {
      if (!state || state.phase !== "live" || A.current(state)?.status === "bidding") {
        toast("Start the auction and close the current player before choosing positions.", true); return;
      }
      if (target.id === "unsold-group") { unsoldGroup = target.value; unsoldPositions = null; }
      else {
        if (unsoldPositions === null) unsoldPositions = new Set(unsoldPositionOptions());
        target.checked ? unsoldPositions.add(target.dataset.unsoldPosition) : unsoldPositions.delete(target.dataset.unsoldPosition);
      }
      render();
    }
    if (target.id === "pool-file") {
      try {
        if (!target.files[0]) return;
        if (target.files[0].size > 5000000) throw new Error("Player pool file must be smaller than 5 MB.");
        const players = JSON.parse(await target.files[0].text());
        replacePool(players);
        poolPosition = "all"; poolPrimaryPosition = "all"; poolSearch = "";
        save(); render(); toast(`Imported ${players.length} players.`);
      } catch (error) { toast(error.message, true); }
    }
  });
  main.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    if (button.dataset.removePlayer) {
      const players = state?.players || customPool || STARTER_PLAYERS;
      const player = players.find(p => p.id === button.dataset.removePlayer);
      if (!player) return;
      if (state && !["upcoming", "unsold"].includes(player.status)) {
        toast("Only upcoming or unsold players can be deleted. Sold players and open bidding are protected.", true); return;
      }
      if (!window.confirm(`Delete ${player.name} from the player pool?${state?.currentId === player.id ? " This closed card will be replaced by another available player." : ""}`)) return;
      act(() => {
        if (state) A.removePlayer(state, player.id);
        else replacePool(players.filter(p => p.id !== player.id));
        if (inspectedPlayerId === player.id) inspectedPlayerId = null;
        poolDeleteSelection.delete(player.id);
        pendingSale = null;
        toast(`${player.name} deleted from the player pool.`);
      });
      return;
    }
    if (button.dataset.inspectPlayer) {
      if ((state?.players || customPool || STARTER_PLAYERS).some(p => p.id === button.dataset.inspectPlayer)) {
        inspectedPlayerId = button.dataset.inspectPlayer; view = "auction"; render();
      }
      return;
    }
    if (button.dataset.auctionPlayer) {
      act(() => {
        A.selectUnsold(state, button.dataset.auctionPlayer);
        pendingSale = null;
        drawPlayerId = null; drawSelection.clear();
        inspectedPlayerId = null; view = "auction";
      });
      return;
    }
    if (button.dataset.drawParticipant) {
      const id = button.dataset.drawParticipant;
      if (!button.disabled && !A.freeReason(state, id)) {
        drawSelection.has(id) ? drawSelection.delete(id) : drawSelection.add(id);
        render();
      }
      return;
    }
    if (button.dataset.bidder) {
      if (!button.disabled) act(() => A.bid(state, button.dataset.bidder));
      return;
    }
    if (button.dataset.position) { poolPosition = button.dataset.position; poolPrimaryPosition = "all"; render(); return; }
    if (button.dataset.squad) { squadFilter = button.dataset.squad; view = "squads"; render(); return; }
    const action = button.dataset.action;
    if (!action) return;
    if (action === "select-visible-players") {
      main.querySelectorAll("[data-delete-player]").forEach(input => poolDeleteSelection.add(input.dataset.deletePlayer));
      render(); return;
    }
    if (action === "clear-player-selection") { poolDeleteSelection.clear(); render(); return; }
    if (action === "delete-selected-players") {
      if (!poolDeleteSelection.size) return;
      const ids = [...poolDeleteSelection];
      const players = state?.players || customPool || STARTER_PLAYERS;
      const selected = players.filter(p => poolDeleteSelection.has(p.id));
      const names = selected.slice(0, 10).map(p => p.name).join(", ");
      if (!window.confirm(`Delete ${ids.length} selected players from the pool? ${names}${selected.length > 10 ? `, and ${selected.length - 10} more` : ""}.${ids.includes(state?.currentId) ? " The current closed card will be replaced by another available player." : ""} No players will be deleted unless the whole selection is valid.`)) return;
      act(() => {
        if (state) A.removePlayers(state, ids);
        else replacePool(players.filter(p => !poolDeleteSelection.has(p.id)));
        if (ids.includes(inspectedPlayerId)) inspectedPlayerId = null;
        poolDeleteSelection.clear();
        pendingSale = null;
        toast(`${ids.length} players deleted from the pool.`);
      });
      return;
    }
    if (action === "all-unsold-positions") {
      if (A.current(state)?.status === "bidding") { toast("Close the current bidding first.", true); return; }
      unsoldPositions = null; render(); return;
    }
    if (action === "return-auction") { inspectedPlayerId = null; view = "auction"; render(); return; }
    if (action.startsWith("view-")) { view = action.slice(5); if (view === "auction") inspectedPlayerId = null; render(); return; }
    if (action === "draw-unsold") {
      if (!drawSelection.size) return;
      const participantIds = [...drawSelection];
      document.querySelector("#confirm-dialog .eyebrow").textContent = "FINAL 1-CREDIT ASSIGNMENT";
      document.querySelector('#confirm-dialog button[value="confirm"]').textContent = participantIds.length === 1 ? "Confirm 1-credit pick" : "Confirm random draw";
      document.querySelector("#confirm-title").textContent = `Assign ${A.current(state).name} for 1 credit?`;
      document.querySelector("#confirm-description").textContent = `${participantIds.length === 1 ? "Assign directly to" : "Randomly select one winner from"}: ${participantIds.map(id => state.participants.find(p => p.id === id).name).join(", ")}. Only the winner pays 1 credit, deducted on assignment. Others pay nothing. The result is final: no undo, reroll or dropping this player.`;
      pendingSale = { auction: state, type: "draw", playerId: state.currentId, participantIds };
      const dialog = document.querySelector("#confirm-dialog");
      dialog.returnValue = "";
      dialog.showModal();
      return;
    }
    if (action === "close" && state.bids.length) {
      const player = A.current(state), person = A.leader(state);
      const tied = A.contenders(state).length > 1;
      document.querySelector("#confirm-dialog .eyebrow").textContent = tied ? "FINAL PAID TIE DRAW" : "CONFIRM TRANSFER";
      document.querySelector('#confirm-dialog button[value="confirm"]').textContent = tied ? "Confirm paid draw" : "Confirm sale";
      document.querySelector("#confirm-title").textContent = tied ? `Resolve saved tied bids for ${player.name}?` : `Sign ${player.name}?`;
      document.querySelector("#confirm-description").textContent = tied
        ? `Randomly select one winner from: ${A.contenders(state).map(id => state.participants.find(p => p.id === id).name).join(", ")}. Only the winner pays ${A.price(state)} credits. This imported paid tie draw is final: no undo, reroll or dropping the player.`
        : `${person.name} wins for ${A.price(state)} credits. Remaining budget after signing: ${person.balance - A.price(state)} credits.`;
      pendingSale = { auction: state, playerId: player.id, bidCount: state.bids.length };
      const dialog = document.querySelector("#confirm-dialog");
      dialog.returnValue = "";
      dialog.showModal();
      return;
    }
    if (action === "reset") {
      if (!window.confirm("Start a new auction? Export first if you want to keep this auction. This replaces the browser save.")) return;
      state = null; squadFilter = "all"; customPool = null; inspectedPlayerId = null; poolPosition = "all"; poolPrimaryPosition = "all"; poolSearch = "";
      poolDeleteSelection.clear();
      resetUnsoldSelection();
      try { localStorage.removeItem(KEY); localStorage.removeItem(POOL_KEY); } catch { /* Export remains available when browser storage is blocked. */ }
      render(); return;
    }
    act(() => {
      if (action === "start") A.start(state);
      if (action === "undo-bid") A.undoBid(state);
      if (action === "close") A.close(state);
      if (action === "reopen") A.reopen(state);
      if (action === "undo-sale") A.undoSale(state);
      if (action === "next") A.next(state);
      if (action === "next-round") A.nextRound(state, unsoldSelection());
      if (action === "apply-unsold-filter") A.filterRound(state, unsoldSelection());
      if (action === "clear-auction-filter") {
        A.filterRound(state, { group: "all", positions: null });
        resetUnsoldSelection();
      }
      if (action === "export-pool") download("pitchside-player-pool.json", JSON.stringify((state?.players || customPool || STARTER_PLAYERS).map(({ status, offeredRound, ...player }) => player), null, 2));
      if (action === "export-results") exportResults();
    }, action === "next");
  });
  document.querySelector("#confirm-dialog").addEventListener("close", event => {
    const confirmation = pendingSale;
    pendingSale = null;
    if (event.target.returnValue !== "confirm" || !confirmation) return;
    act(() => {
      if (state !== confirmation.auction) throw new Error("The auction changed. Review the current player before confirming.");
      if (confirmation.type === "draw") {
        if (state.currentId !== confirmation.playerId) throw new Error("The current player changed. Review the unsold selection again.");
        const winner = A.draw(state, confirmation.participantIds, () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296);
        toast(`${winner.name} receives ${A.current(state).name} for 1 credit. Assignment is final.`);
        return;
      }
      if (state.currentId !== confirmation.playerId || state.bids.length !== confirmation.bidCount) throw new Error("Bidding changed. Review and close bidding again.");
      A.close(state);
    });
  });
  document.querySelector("#export-button").addEventListener("click", () => {
    if (state) { download("pitchside-auction.json", JSON.stringify(state, null, 2)); toast("Auction exported. Keep this file to restore on any computer."); }
  });
  document.querySelector("#import-file").addEventListener("change", async event => {
    try {
      const file = event.target.files[0];
      if (!file) return;
      if (file.size > 5000000) throw new Error("Auction file must be smaller than 5 MB.");
      const restored = A.restore(JSON.parse(await file.text()));
      if (state && !window.confirm("Replace the current auction with this saved auction? Export your current auction first if needed.")) return;
      state = restored; resetUnsoldSelection(); squadFilter = "all"; drawSelection.clear(); drawPlayerId = null; poolDeleteSelection.clear(); inspectedPlayerId = null; poolPosition = "all"; poolPrimaryPosition = "all"; poolSearch = ""; view = "auction"; save(); render(); toast("Auction restored. You're ready to continue.");
    } catch (error) { toast(`Import failed: ${error.message}`, true); }
    finally { event.target.value = ""; }
  });
  function updateAppearance() {
    document.querySelector("html").setAttribute("data-animations", animationsEnabled ? "on" : "off");
    const button = document.querySelector("#animations-button");
    button.setAttribute("aria-pressed", String(animationsEnabled));
    button.textContent = `Animations: ${animationsEnabled ? "On" : "Off"}`;
  }
  document.querySelector("#animations-button").addEventListener("click", () => {
    document.querySelectorAll(".card-enter, .stamp-enter").forEach(element => element.classList.remove("card-enter", "stamp-enter"));
    animationsEnabled = !animationsEnabled;
    updateAppearance();
    try { localStorage.setItem(MOTION_KEY, animationsEnabled ? "on" : "off"); }
    catch { toast("Animation preference changed for this session. Browser storage is unavailable.", true); }
  });
  render();
})();
