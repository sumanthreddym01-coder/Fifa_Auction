(function (root) {
  "use strict";
  const MIN = { GK: 2, DEF: 5, MID: 5, FWD: 2 };
  const MAX = { GK: 2, DEF: 18, MID: 18, FWD: 3 };
  const SIZE = 18;
  const FLEX_MIN = Object.freeze({ GK: 2, DEF: 0, MID: 0, FWD: 0 });
  const FLEX_MAX = Object.freeze({ GK: 2, DEF: 16, MID: 16, FWD: 16 });
  const GROUP_ORDER = Object.freeze(["FWD", "MID", "DEF", "GK"]);
  const limits = state => state.version === 2 ? { min: FLEX_MIN, max: FLEX_MAX } : { min: MIN, max: MAX };
  const POSITION_GROUPS = Object.freeze({
    GK: "GK", CB: "DEF", LB: "DEF", RB: "DEF",
    CDM: "MID", CM: "MID", CAM: "MID",
    ST: "FWD", LW: "FWD", RW: "FWD", LM: "FWD", RM: "FWD"
  });
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const clone = value => JSON.parse(JSON.stringify(value));
  const counts = (state, participant) => {
    const result = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    participant.squad.forEach(item => { result[state.players.find(p => p.id === item.playerId).position]++; });
    return result;
  };
  function validatePlayers(players) {
    assert(Array.isArray(players) && players.length > 0 && players.length <= 2000, "Provide a player pool containing 1 to 2,000 players.");
    const ids = new Set(), names = new Set();
    players.forEach(p => {
      assert(p && typeof p.id === "string" && p.id.length > 0 && p.id.length <= 100 && !ids.has(p.id), "Player IDs must be unique nonempty text.");
      assert(typeof p.name === "string" && p.name.trim().length > 0 && p.name.length <= 100 && !names.has(p.name.trim().toLowerCase()), "Player names must be nonempty and unique.");
      assert(Object.hasOwn(MIN, p.position), "Player positions must be GK, DEF, MID, or FWD.");
      if (p.primaryPosition !== undefined) assert(Object.hasOwn(POSITION_GROUPS, p.primaryPosition) && POSITION_GROUPS[p.primaryPosition] === p.position, "Specific position must belong to the player's auction group.");
      if (p.alternatePositions !== undefined) assert(Array.isArray(p.alternatePositions) && p.alternatePositions.length <= 12 && new Set(p.alternatePositions).size === p.alternatePositions.length && p.alternatePositions.every(pos => Object.hasOwn(POSITION_GROUPS, pos)), "Invalid alternate positions.");
      assert(Number.isInteger(p.rating) && p.rating >= 1 && p.rating <= 99, "Player ratings must be between 1 and 99.");
      assert(p.stats && ["PAC", "SHO", "PAS", "DRI", "DEF", "PHY"].every(k => Number.isInteger(p.stats[k]) && p.stats[k] >= 1 && p.stats[k] <= 99), "Every player needs six stats between 1 and 99.");
      ids.add(p.id); names.add(p.name.trim().toLowerCase());
    });
  }
  function create(names, budget, players, version = 2) {
    assert([1, 2].includes(version), "Unsupported auction rules.");
    const { min, max } = limits({ version });
    assert(Array.isArray(names) && names.length >= 2 && names.length <= 50, "Enter between 2 and 50 participants.");
    names = names.map(name => typeof name === "string" ? name.trim() : "");
    assert(names.every(n => n.length > 0 && n.length <= 40) && new Set(names.map(n => n.toLowerCase())).size === names.length, "Use unique participant names, each 1 to 40 characters.");
    assert(Number.isSafeInteger(budget) && budget >= SIZE && budget <= 1000000, "Starting budget must be a whole number between 18 and 1,000,000.");
    validatePlayers(players);
    assert(players.length >= names.length * SIZE, `You need at least ${names.length * SIZE} players for ${names.length} participants. Import a larger pool or reduce participants.`);
    Object.keys(min).forEach(pos => assert(players.filter(p => p.position === pos).length >= min[pos] * names.length, `Not enough ${pos} players for everyone's minimum.`));
    const usable = Object.keys(min).reduce((sum, pos) => sum + Math.min(players.filter(p => p.position === pos).length, max[pos] * names.length), 0);
    assert(usable >= names.length * SIZE, "The player pool cannot fill all squads within the position limits.");
    return {
      version, budget, phase: "ready", players: clone(players).map(p => {
        const { offeredRound, ...player } = p;
        return { ...player, status: "upcoming" };
      }),
      participants: names.map((name, i) => ({ id: `participant-${i + 1}`, name, balance: budget, squad: [] })),
      currentId: null, bids: [], tieBids: [], log: [], round: 1
    };
  }
  function shuffled(items, random) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  function start(state, random = Math.random) {
    assert(state.phase === "ready", "The auction has already started.");
    const buckets = (state.version === 2 ? GROUP_ORDER : Object.keys(MIN)).map(pos => shuffled(state.players.filter(p => p.position === pos), random));
    const ordered = [];
    if (state.version === 2) ordered.push(...buckets.flat());
    else while (buckets.some(b => b.length)) buckets.forEach(bucket => { if (bucket.length) ordered.push(bucket.shift()); });
    state.players = ordered;
    state.phase = "live";
    next(state);
  }
  const current = state => state.players.find(p => p.id === state.currentId);
  const price = state => state.bids.length;
  const leader = state => current(state)?.status === "sold"
    ? state.participants.find(p => p.squad.some(item => item.playerId === state.currentId)) || null
    : state.bids.length ? state.participants.find(p => p.id === state.bids.at(-1)) : null;
  const contenders = state => state.bids.length
    ? [state.bids.at(-1), ...(state.tieBids || []).filter(e => e.amount === price(state)).map(e => e.participantId)] : [];
  function maxBid(state, participantId) {
    const person = state.participants.find(p => p.id === participantId);
    return person && person.squad.length < SIZE ? Math.max(0, person.balance - (SIZE - person.squad.length - 1)) : 0;
  }
  function reason(state, participantId, allowLegacyReserveBid = false) {
    const player = current(state), person = state.participants.find(p => p.id === participantId);
    if (state.phase !== "live" || !player || player.status !== "bidding") return "Bidding is not open.";
    if (!person) return "Participant not found.";
    if (leader(state)?.id === participantId && contenders(state).length === 1) return "Already the leading bidder.";
    if (person.squad.length >= SIZE) return "Squad is full.";
    if (!allowLegacyReserveBid && person.balance <= SIZE - person.squad.length) return "No spare credits above your squad reserve. Wait for an unsold draw (1 credit).";
    const amount = price(state) + 1, slotsLeft = SIZE - person.squad.length - 1;
    if (person.balance - amount < slotsLeft) return "Must reserve 1 credit per remaining squad slot.";
    return placementReason(state, person, player);
  }
  function placementReason(state, person, player) {
    const { min, max } = limits(state);
    if (person.squad.length >= SIZE) return "Squad is full.";
    const slotsLeft = SIZE - person.squad.length - 1;
    const owned = counts(state, person);
    owned[player.position]++;
    if (owned[player.position] > max[player.position]) return `Maximum ${max[player.position]} ${player.position} players.`;
    const needed = Object.keys(min).reduce((sum, pos) => sum + Math.max(0, min[pos] - owned[pos]), 0);
    if (needed > slotsLeft) return "Keep enough squad slots for required positions.";
    return completionReason(state, person, player);
  }
  function completionReason(state, buyer = null, player = null) {
    const { min, max } = limits(state);
    const positions = Object.keys(MIN);
    const available = Object.fromEntries(positions.map(pos => [pos, 0]));
    state.players.forEach(p => { if (p.status !== "sold" && p.id !== player?.id) available[p.position]++; });
    const squads = state.participants.map(person => {
      const owned = counts(state, person), buying = person.id === buyer?.id;
      if (buying) owned[player.position]++;
      let slots = SIZE - person.squad.length - (buying ? 1 : 0);
      const room = {};
      positions.forEach(pos => {
        const needed = Math.max(0, min[pos] - owned[pos]);
        available[pos] -= needed;
        slots -= needed;
        room[pos] = max[pos] - owned[pos] - needed;
      });
      return { slots, room };
    });
    for (const pos of positions) {
      if (available[pos] < 0) return `Reserved ${pos} players are needed by other squads.`;
    }
    const required = squads.reduce((sum, squad) => sum + squad.slots, 0);
    // After reserving minimums, check every cut of the four-group allocation network.
    for (let mask = 0; mask < (1 << positions.length); mask++) {
      let capacity = positions.reduce((sum, pos, i) => sum + (mask & (1 << i) ? 0 : available[pos]), 0);
      squads.forEach(squad => {
        const room = positions.reduce((sum, pos, i) => sum + (mask & (1 << i) ? squad.room[pos] : 0), 0);
        capacity += Math.min(squad.slots, room);
      });
      if (capacity < required) return "Not enough usable players to complete all squads within the position limits.";
    }
    return "";
  }
  function freeReason(state, participantId) {
    const player = current(state), person = state.participants.find(p => p.id === participantId);
    if (state.phase !== "live" || player?.status !== "unsold" || state.bids.length) return "Draws open only after a player goes unsold with no bids.";
    if (!person) return "Participant not found.";
    if (person.squad.length >= SIZE) return "Squad is full.";
    if (person.balance < 1) return "You need 1 credit for an unsold draw.";
    if (person.balance > SIZE - person.squad.length) return "Credits remain above your squad reserve. Get players through bidding.";
    return placementReason(state, person, player);
  }
  function tieReason(state, participantId) {
    return "Matching bids are not allowed. Raise by 1 credit or wait for an unsold draw (1 credit).";
  }
  function joinTie(state, participantId) {
    const error = tieReason(state, participantId);
    assert(!error, error);
    (state.tieBids ||= []).push({ amount: price(state), participantId });
  }
  function randomWinner(ids, random) {
    const value = random();
    assert(Number.isFinite(value) && value >= 0 && value < 1, "Invalid random draw.");
    return ids[Math.floor(value * ids.length)];
  }
  function draw(state, participantIds, random = Math.random) {
    assert(Array.isArray(participantIds) && participantIds.length > 0, "Select at least one interested participant.");
    assert(new Set(participantIds).size === participantIds.length, "Each participant can enter only once.");
    participantIds.forEach(id => { const error = freeReason(state, id); assert(!error, error); });
    const winnerId = randomWinner(participantIds, random);
    const winner = state.participants.find(p => p.id === winnerId);
    const player = current(state);
    winner.balance -= 1;
    winner.squad.push({ playerId: player.id, price: 1, method: "draw" });
    player.status = "sold";
    state.log.push({ type: "draw", playerId: player.id, participantId: winner.id, price: 1, participantIds: participantIds.slice() });
    if (state.participants.every(p => p.squad.length === SIZE)) state.phase = "complete";
    return winner;
  }
  function bid(state, participantId) {
    const error = reason(state, participantId);
    assert(!error, error);
    state.bids.push(participantId);
  }
  function undoBid(state) {
    assert(current(state)?.status === "bidding" && state.bids.length, "No open bid to undo.");
    if (state.tieBids?.at(-1)?.amount === price(state)) state.tieBids.pop();
    else {
      state.bids.pop();
      state.tieBids = (state.tieBids || []).filter(e => e.amount <= price(state));
    }
  }
  function close(state, random = Math.random) {
    const player = current(state);
    assert(state.phase === "live" && player?.status === "bidding", "There is no open bidding.");
    const participantIds = contenders(state), tied = participantIds.length > 1;
    const winnerId = tied ? randomWinner(participantIds, random) : null;
    const winner = tied ? state.participants.find(p => p.id === winnerId) : leader(state);
    if (winner) {
      winner.balance -= price(state);
      winner.squad.push({ playerId: player.id, price: price(state), ...(tied ? { method: "tie-draw" } : {}) });
      player.status = "sold";
      state.log.push({ type: "sale", playerId: player.id, participantId: winner.id, price: price(state),
        ...(tied ? { method: "tie-draw", participantIds: participantIds.slice() } : {}) });
    } else {
      player.status = "unsold";
      state.log.push({ type: "unsold", playerId: player.id });
    }
    if (state.participants.every(p => p.squad.length === SIZE)) state.phase = "complete";
  }
  function reopen(state) {
    const player = current(state);
    assert(state.phase === "live" && player?.status === "unsold" && !state.bids.length, "Only the current unassigned unsold player can be reopened.");
    player.status = "bidding";
    state.log.push({ type: "reopen", playerId: player.id });
  }
  function selectUnsold(state, playerId) {
    assert(state.phase === "live", "Unsold players can only be selected during a live auction.");
    assert(current(state)?.status !== "bidding", "Close the current bidding before selecting an unsold player.");
    const player = state.players.find(p => p.id === playerId);
    assert(player && (player.status === "unsold" || state.round > 1 && player.status === "upcoming"),
      "Select an unassigned player that has already been offered for bidding.");
    if (player.status === "upcoming") player.status = "bidding";
    player.offeredRound = state.round;
    state.currentId = player.id;
    state.bids = [];
    state.tieBids = [];
  }
  function removePlayer(state, playerId) {
    removePlayers(state, [playerId]);
  }
  function removePlayers(state, playerIds) {
    assert(Array.isArray(playerIds) && playerIds.length > 0 && new Set(playerIds).size === playerIds.length,
      "Select at least one player, with no duplicate selections.");
    const ids = new Set(playerIds), selected = state.players.filter(p => ids.has(p.id));
    assert(selected.length === ids.size && selected.every(p => ["upcoming", "unsold"].includes(p.status)),
      "Only upcoming or unsold players can be deleted. Sold players and open bidding are protected.");
    const updated = clone(state);
    updated.players = updated.players.filter(p => !ids.has(p.id));
    updated.log = updated.log.filter(entry => !ids.has(entry.playerId));
    if (ids.has(updated.currentId)) {
      const replacement = upcoming(updated)[0] || updated.players.find(p => p.status === "unsold") ||
        updated.players.find(p => p.status === "upcoming");
      assert(replacement, "There is no unassigned card to display after deleting the current player.");
      updated.currentId = replacement.id;
      if (replacement.status === "upcoming") replacement.status = "bidding";
      replacement.offeredRound = updated.round;
      updated.bids = [];
      updated.tieBids = [];
    }
    Object.assign(state, restore(updated));
  }
  function undoSale(state) {
    const player = current(state), winner = leader(state);
    assert(player?.status === "sold" && winner, "Only the latest sale can be reversed before the next player.");
    const purchase = winner.squad.find(item => item.playerId === player.id);
    assert(purchase, "Purchase not found.");
    assert(!["draw", "tie-draw"].includes(purchase.method), "Random draw assignments are final and cannot be reversed or dropped.");
    winner.balance += purchase.price;
    winner.squad = winner.squad.filter(item => item.playerId !== player.id);
    player.status = "bidding";
    state.phase = "live";
    state.log.push({ type: "reversal", playerId: player.id, participantId: winner.id });
  }
  const upcoming = state => state.players.filter(p => p.status === "upcoming" &&
    (state.round !== 1 || !state.roundFilter || matchesFilter(p, state.roundFilter)));
  function next(state) {
    assert(state.phase === "live", "Start the auction before selecting a player.");
    assert(current(state)?.status !== "bidding", "Close the current bidding first.");
    const player = upcoming(state)[0];
    assert(player, state.round === 1 && state.players.some(p => p.status === "upcoming")
      ? "No upcoming players match. Change or clear the filter to finish round 1."
      : "No upcoming players. Start another round for unsold players.");
    state.currentId = player.id;
    player.status = "bidding";
    player.offeredRound = state.round;
    state.bids = [];
    state.tieBids = [];
  }
  function validateFilter(filter) {
    assert(filter && typeof filter.group === "string" && (filter.group === "all" || Object.hasOwn(MIN, filter.group)), "Choose a valid auction group.");
    assert(filter.positions === null || Array.isArray(filter.positions) && filter.positions.length > 0 &&
      filter.positions.length <= 15 && new Set(filter.positions).size === filter.positions.length &&
      filter.positions.every(pos => {
        if (typeof pos !== "string") return false;
        const group = Object.hasOwn(POSITION_GROUPS, pos) ? POSITION_GROUPS[pos] : Object.hasOwn(MIN, pos) ? pos : null;
        return group && (filter.group === "all" || group === filter.group);
      }), "Select at least one valid position in the chosen group.");
  }
  function matchesFilter(player, filter) {
    return (filter.group === "all" || player.position === filter.group) &&
      (filter.positions === null || filter.positions.includes(player.primaryPosition || player.position));
  }
  function filterRound(state, filter) {
    assert(state.phase === "live", "Start the auction before changing positions.");
    assert(current(state)?.status !== "bidding", "Close the current bidding before changing positions.");
    validateFilter(filter);
    if (state.round === 1) {
      state.roundFilter = clone(filter);
      return;
    }
    state.players.forEach(p => {
      if (p.id === state.currentId) p.offeredRound = state.round;
      else if (p.status === "upcoming" || p.status === "unsold") {
        p.status = p.offeredRound !== state.round && matchesFilter(p, filter) ? "upcoming" : "unsold";
      }
    });
    state.roundFilter = clone(filter);
  }
  function nextRound(state, filter = state.roundFilter || { group: "all", positions: null }) {
    assert(state.phase === "live" && !state.players.some(p => p.status === "upcoming" || p.status === "bidding"), "Finish this round first.");
    validateFilter(filter);
    const selected = state.players.filter(p => p.status === "unsold" && matchesFilter(p, filter));
    assert(selected.length, "No unsold players match. Choose another group or position.");
    selected.forEach(p => { p.status = "upcoming"; });
    state.roundFilter = clone(filter);
    state.round++;
    next(state);
  }
  function restore(input) {
    assert(input && [1, 2].includes(input.version), "Unsupported auction file.");
    const state = clone(input);
    if (state.tieBids === undefined) state.tieBids = [];
    validatePlayers(state.players);
    assert(Array.isArray(state.participants), "Invalid participants.");
    create(state.participants.map(p => p.name), state.budget, state.players, state.version);
    const { min, max } = limits(state);
    assert(["ready", "live", "complete"].includes(state.phase), "Invalid auction phase.");
    assert(Number.isSafeInteger(state.round) && state.round >= 1, "Invalid auction round.");
    const people = new Set(), purchased = new Set();
    state.participants.forEach(p => {
      assert(typeof p.id === "string" && !people.has(p.id), "Invalid participant IDs.");
      people.add(p.id);
      assert(Array.isArray(p.squad) && p.squad.length <= SIZE, "Invalid squad.");
      let spent = 0;
      p.squad.forEach(item => {
        assert(item && state.players.some(player => player.id === item.playerId && player.status === "sold") && !purchased.has(item.playerId), "Invalid or duplicate player ownership.");
        assert(Number.isSafeInteger(item.price) && item.price <= state.budget &&
          (item.method === "draw" ? [0, 1].includes(item.price) : [undefined, "tie-draw"].includes(item.method) && item.price >= 1), "Invalid purchase price or method.");
        purchased.add(item.playerId); spent += item.price;
      });
      assert(Number.isSafeInteger(p.balance) && p.balance === state.budget - spent && p.balance >= SIZE - p.squad.length, "Participant budget does not match purchases.");
      const c = counts(state, p);
      assert(Object.keys(min).every(pos => c[pos] <= max[pos]), "Squad exceeds position limits.");
      assert(Object.keys(min).reduce((sum, pos) => sum + Math.max(0, min[pos] - c[pos]), 0) <= SIZE - p.squad.length, "Squad cannot meet position requirements.");
    });
    assert(state.players.every(p => ["upcoming", "bidding", "sold", "unsold"].includes(p.status) && (p.status !== "sold" || purchased.has(p.id))), "Invalid player status.");
    assert(state.players.every(p => p.offeredRound === undefined || Number.isSafeInteger(p.offeredRound) && p.offeredRound >= 1 && p.offeredRound <= state.round &&
      !(p.status === "upcoming" && p.offeredRound === state.round)), "Invalid round presentation history.");
    if (state.roundFilter !== undefined) {
      validateFilter(state.roundFilter);
      assert(state.phase !== "ready" && (state.round === 1 ||
        state.players.every(p => p.status !== "upcoming" || matchesFilter(p, state.roundFilter))), "Invalid round selection.");
    }
    assert(Array.isArray(state.tieBids), "Invalid tied bid history.");
    assert(Array.isArray(state.bids) && state.bids.length <= state.budget && state.bids.every((id, i) =>
      people.has(id) && (i === 0 || state.bids[i - 1] !== id || state.tieBids.some(e => e?.amount === i && e.participantId !== id))), "Invalid bid history.");
    assert(state.tieBids.length <= state.participants.length * state.bids.length &&
      new Set(state.tieBids.map(e => `${e?.amount}:${e?.participantId}`)).size === state.tieBids.length &&
      state.tieBids.every(e => e && Number.isSafeInteger(e.amount) && e.amount >= 1 && e.amount <= price(state) &&
        people.has(e.participantId) && state.bids[e.amount - 1] !== e.participantId), "Invalid tied bid history.");
    assert(Array.isArray(state.log) && state.log.every(e => e && ["sale", "unsold", "reopen", "reversal", "draw"].includes(e.type) && state.players.some(p => p.id === e.playerId) && (["unsold", "reopen"].includes(e.type) || people.has(e.participantId)) && (e.type !== "sale" || Number.isSafeInteger(e.price) && e.price >= 1 && e.price <= state.budget && [undefined, "tie-draw"].includes(e.method))), "Invalid activity history.");
    const draws = state.log.filter(e => e.type === "draw" || e.method === "tie-draw");
    const finalPicks = state.participants.flatMap(p => p.squad.filter(item => ["draw", "tie-draw"].includes(item.method)).map(item => ({ ...item, participantId: p.id })));
    assert(draws.length === finalPicks.length && new Set(draws.map(e => e.playerId)).size === draws.length, "Invalid random draw history.");
    draws.forEach(e => {
      const free = e.type === "draw";
      assert((free ? [0, 1].includes(e.price) : e.type === "sale" && e.price >= 1) && Array.isArray(e.participantIds) && e.participantIds.length >= (free ? 1 : 2) &&
        new Set(e.participantIds).size === e.participantIds.length && e.participantIds.every(id => people.has(id)) &&
        e.participantIds.includes(e.participantId) &&
        finalPicks.some(item => item.playerId === e.playerId && item.participantId === e.participantId &&
          item.price === e.price && item.method === (free ? "draw" : "tie-draw")), "Assignment does not match its random draw.");
    });
    const active = current(state), bidding = state.players.filter(p => p.status === "bidding");
    assert(state.currentId === null || !!active, "Current player not found.");
    assert(bidding.length <= 1 && (!bidding.length || bidding[0].id === state.currentId), "Invalid open bidding.");
    if (state.phase === "ready") assert(state.currentId === null && !state.bids.length && !state.log.length && state.round === 1 && state.players.every(p => p.status === "upcoming"), "Invalid preview state.");
    else assert(active && (state.phase !== "live" || active.status !== "upcoming"), "Invalid active player.");
    if (state.tieBids.length) {
      // Sold winners have already paid; validate joins against the pre-sale budget and squad.
      const beforeSale = clone(state);
      if (active?.status === "sold") {
        const winner = leader(beforeSale), purchase = winner.squad.find(item => item.playerId === active.id);
        winner.balance += purchase.price;
        winner.squad = winner.squad.filter(item => item.playerId !== active.id);
        current(beforeSale).status = "bidding";
      }
      state.tieBids.forEach(e => {
        const person = beforeSale.participants.find(p => p.id === e.participantId);
        assert(maxBid(beforeSale, person.id) === e.amount && !placementReason(beforeSale, person, current(beforeSale)), "Invalid tied bid eligibility.");
      });
    }
    if (active?.status === "bidding" && state.bids.length) {
      const last = state.bids.pop();
      // Preserve already-recorded bids from older saves without permitting new reserve-only bids.
      const error = reason(state, last, true);
      state.bids.push(last);
      assert(!error, `Invalid leading bid: ${error}`);
    }
    if (active?.status === "sold") {
      const winner = leader(state);
      assert(winner?.squad.some(item => item.playerId === active.id && (item.method === "draw" || item.price === price(state))), "Current sale does not match its bids.");
      if (winner.squad.some(item => item.playerId === active.id && item.method === "draw")) assert(!state.bids.length, "Unsold draw assignment cannot have bids.");
      else if (contenders(state).length > 1) {
        const entry = draws.find(e => e.playerId === active.id && e.method === "tie-draw");
        assert(entry && JSON.stringify(entry.participantIds) === JSON.stringify(contenders(state)), "Current paid draw does not match its tied bids.");
      } else assert(!winner.squad.some(item => item.playerId === active.id && item.method === "tie-draw") &&
        winner.id === state.bids.at(-1), "Current paid sale has no matching bid.");
    }
    if (active?.status === "unsold") assert(!state.bids.length, "Unsold player has bids.");
    const completed = state.participants.every(p => p.squad.length === SIZE);
    assert((state.phase === "complete") === completed, "Auction completion does not match squads.");
    const completionError = completionReason(state);
    assert(!completionError, completionError);
    return state;
  }
  const api = { MIN, MAX, SIZE, POSITION_GROUPS, GROUP_ORDER, limits, create, start, current, price, leader, contenders, maxBid, counts, reason, tieReason, joinTie, freeReason, draw, bid, close, reopen, selectUnsold, removePlayer, removePlayers, undoBid, undoSale, upcoming, next, nextRound, filterRound, matchesFilter, restore, validatePlayers };
  root.Auction = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
