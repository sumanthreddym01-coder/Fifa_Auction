const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("./auction-core.js");
require("./players.js");
const players = globalThis.STARTER_PLAYERS;
const clone = value => JSON.parse(JSON.stringify(value));

function addSquad(state, person, positions) {
  positions.forEach((position, index) => {
    const player = state.players.find(p => p.status === "upcoming" && p.position === position);
    const price = index === 0 ? 83 : 1;
    player.status = "sold";
    person.squad.push({ playerId: player.id, price });
    person.balance -= price;
    state.log.push({ type: "sale", playerId: player.id, participantId: person.id, price });
  });
}
function fixture(positions = ["GK"], position = "MID", pool = players) {
  const state = A.create(["Jordan", "Sam", "Alex"], 100, pool, 1);
  addSquad(state, state.participants[0], positions);
  addSquad(state, state.participants[1], ["DEF"]);
  const player = state.players.find(p => p.status === "upcoming" && p.position === position);
  state.currentId = player.id;
  state.phase = "live";
  state.round = 2;
  player.status = "bidding";
  A.close(state);
  return A.restore(state);
}

test("existing saves still load and reserve-limit participants can enter; funded participants cannot", () => {
  const state = fixture();
  assert.deepEqual(A.restore(clone(state)), state);
  assert.equal(A.freeReason(state, "participant-1"), "");
  assert.equal(A.freeReason(state, "participant-2"), "");
  assert.match(A.freeReason(state, "participant-3"), /above your squad reserve/);
});

test("historical paid ties draw exactly once before finding the winner and leave a valid final paid assignment", () => {
  for (const value of [0, 0.999999]) {
    const state = A.create(["Sam", "Jordan"], 19, players);
    A.start(state, () => 0.5);
    A.bid(state, "participant-1"); A.bid(state, "participant-2");
    state.tieBids.push({ amount: 2, participantId: "participant-1" });
    let calls = 0;
    A.close(state, () => ++calls === 1 ? value : value === 0 ? 0.999999 : 0);
    assert.equal(calls, 1);
    const winnerId = value === 0 ? "participant-2" : "participant-1";
    assert.equal(A.leader(state).id, winnerId);
    assert.equal(A.current(state).status, "sold");
    assert.deepEqual(state.participants.map(p => p.balance), winnerId === "participant-1" ? [17, 19] : [19, 17]);
    assert.deepEqual(A.leader(state).squad[0], { playerId: state.currentId, price: 2, method: "tie-draw" });
    assert.deepEqual(A.restore(state), state);
    assert.throws(() => A.undoSale(state), /final/);
  }
});

test("round 1 permits immediate single-person and random draws only after zero bids, without spending other entrants' credits", () => {
  for (const version of [1, 2]) {
    for (const entrants of [["participant-1"], ["participant-1", "participant-2"]]) {
      const state = A.create(["Sam", "Jordan"], 18, players, version);
      A.start(state, () => 0.5);
      const before = clone(state);
      assert.throws(() => A.draw(state, entrants, () => 0), /unsold/);
      assert.throws(() => A.bid(state, "participant-1"), /No spare credits/);
      assert.deepEqual(state, before);
      A.close(state);
      assert.equal(A.freeReason(state, "participant-1"), "");
      assert.throws(() => A.nextRound(state), /Finish this round/);
      A.draw(state, entrants, () => 0);
      assert.equal(state.round, 1);
      assert(state.players.some(p => p.status === "upcoming"));
      assert.deepEqual(state.participants.map(p => p.balance), [17, 18]);
      assert.deepEqual(state.participants[0].squad[0], { playerId: state.currentId, price: 1, method: "draw" });
      assert.deepEqual(A.restore(clone(state)), state);
      assert.throws(() => A.undoSale(state), /final/);
      A.next(state);
      assert.match(A.reason(state, "participant-1"), /No spare credits/);
    }
  }
  const funded = A.create(["Sam", "Jordan"], 100, players);
  A.start(funded, () => 0.5); A.close(funded);
  const before = clone(funded);
  assert.throws(() => A.draw(funded, ["participant-1", "participant-2"]), /above your squad reserve/);
  assert.deepEqual(funded, before);
});

test("draws remain available in later rounds and after reopening a first-round unsold card", () => {
  const later = fixture();
  later.round = 3;
  assert.equal(A.freeReason(later, "participant-1"), "");
  A.draw(later, ["participant-1"], () => 0);
  assert.deepEqual(A.restore(clone(later)), later);
  const first = fixture();
  first.round = 1;
  A.reopen(first);
  A.close(first);
  A.draw(first, ["participant-1"], () => 0);
  assert.deepEqual(A.restore(first), first);
});

test("selecting an earlier unsold card preserves unseen queues and transfers, supports bids or draws, and survives reloads", () => {
  for (const version of [1, 2]) {
    for (const budget of [18, 100]) {
      const state = A.create(["Sam", "Jordan"], budget, players, version);
      A.start(state, () => 0.5);
      const unsoldId = state.currentId;
      A.close(state); A.next(state);
      if (budget === 100) A.bid(state, "participant-2");
      A.close(state);
      A.filterRound(state, { group: "MID", positions: ["CM"] });
      const before = clone(state);
      A.selectUnsold(state, unsoldId);
      assert.equal(state.currentId, unsoldId);
      assert.equal(A.current(state).status, "unsold");
      assert.deepEqual(state.bids, []);
      assert.deepEqual(state.tieBids, []);
      assert.deepEqual(state.participants, before.participants);
      assert.deepEqual(state.log, before.log);
      assert.deepEqual(state.roundFilter, before.roundFilter);
      assert.deepEqual(A.upcoming(state), A.upcoming(before));
      assert.deepEqual(A.restore(state), state);
      if (budget === 18) A.draw(state, ["participant-1", "participant-2"], () => 0);
      else {
        assert.throws(() => A.draw(state, ["participant-1"]), /above your squad reserve/);
        A.reopen(state); A.bid(state, "participant-1"); A.close(state);
      }
      assert.equal(state.participants[0].balance, budget - 1);
      assert.equal(state.participants[0].squad[0].playerId, unsoldId);
      assert.deepEqual(A.restore(state), state);
      A.next(state);
      assert.equal(A.current(state).primaryPosition, "CM");
      assert.notEqual(state.currentId, unsoldId);
    }
  }
});

test("unsold selection cannot interrupt bidding, select sold or unseen cards, or modify ready and completed auctions", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  const ready = clone(state);
  assert.throws(() => A.selectUnsold(state, players[0].id), /live auction/);
  assert.deepEqual(state, ready);
  A.start(state, () => 0.5);
  const unsoldId = state.currentId;
  A.close(state); A.next(state); A.bid(state, "participant-1");
  const bidding = clone(state);
  assert.throws(() => A.selectUnsold(state, unsoldId), /Close the current bidding/);
  assert.deepEqual(state, bidding);
  A.close(state);
  const soldId = state.currentId, closed = clone(state);
  for (const id of [soldId, state.players.find(p => p.status === "upcoming").id, "unknown"]) {
    assert.throws(() => A.selectUnsold(state, id), /already been offered/);
    assert.deepEqual(state, closed);
  }
  const completed = A.create(["Sam", "Jordan"], 100, players);
  for (const person of completed.participants) {
    addSquad(completed, person, ["GK", "GK", ...Array(8).fill("DEF"), ...Array(5).fill("MID"), ...Array(3).fill("FWD")]);
  }
  completed.currentId = completed.players.find(p => p.status === "upcoming").id;
  A.current(completed).status = "unsold";
  completed.phase = "complete";
  const before = A.restore(completed);
  assert.throws(() => A.selectUnsold(completed, completed.currentId), /live auction/);
  assert.deepEqual(completed, before);
});

test("targeting queued and out-of-filter unsold cards in later rounds keeps other cards and the applied filter intact", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5);
  finishUnsoldRound(state);
  A.nextRound(state, { group: "FWD", positions: ["ST"] });
  A.close(state);
  const queued = A.upcoming(state).at(-1), before = clone(state);
  A.selectUnsold(state, queued.id);
  assert.equal(A.current(state).status, "bidding");
  assert.deepEqual(A.upcoming(state), A.upcoming(before).filter(p => p.id !== queued.id));
  assert.throws(() => A.draw(state, ["participant-1"]), /unsold/);
  A.close(state);
  const defender = state.players.find(p => p.position === "DEF" && p.status === "unsold");
  A.selectUnsold(state, defender.id);
  assert.equal(A.freeReason(state, "participant-1"), "");
  assert.deepEqual(state.roundFilter, { group: "FWD", positions: ["ST"] });
  assert.deepEqual(A.restore(state), state);
  A.draw(state, ["participant-1"], () => 0);
  A.next(state);
  assert.equal(A.current(state).primaryPosition, "ST");
});

test("live deletion removes only unassigned cards and their history without changing active bids, balances or ownership", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, () => 0.5);
  const old = state.currentId;
  A.close(state); A.reopen(state); A.close(state); A.next(state);
  A.bid(state, "participant-1");
  const before = clone(state);
  A.removePlayer(state, old);
  assert(!state.players.some(p => p.id === old));
  assert(!state.log.some(e => e.playerId === old));
  assert.equal(state.currentId, before.currentId);
  assert.deepEqual(state.bids, before.bids);
  assert.deepEqual(state.participants, before.participants);
  const upcomingId = A.upcoming(state).at(-1).id;
  A.removePlayer(state, upcomingId);
  assert(!state.players.some(p => p.id === upcomingId));
  assert.deepEqual(state.bids, before.bids);
  assert.deepEqual(A.restore(state), state);
  const bidding = clone(state);
  for (const id of [state.currentId, "unknown"]) {
    assert.throws(() => A.removePlayer(state, id), /Only upcoming or unsold/);
    assert.deepEqual(state, bidding);
  }
  A.close(state);
  const sold = clone(state);
  assert.throws(() => A.removePlayer(state, state.currentId), /Sold players/);
  assert.deepEqual(state, sold);
});

test("deleting the current unsold card safely advances, persists and cannot delete final draw assignments", () => {
  for (const version of [1, 2]) {
    const state = A.create(["Sam", "Jordan"], 18, players, version);
    A.start(state, () => 0.5); A.close(state);
    const removed = state.currentId, next = A.upcoming(state)[0].id;
    A.removePlayer(state, removed);
    assert.equal(state.currentId, next);
    assert.equal(A.current(state).status, "bidding");
    assert.deepEqual(state.bids, []);
    assert.deepEqual(A.restore(state), state);
    A.close(state); A.draw(state, ["participant-1"], () => 0);
    const assigned = clone(state);
    assert.throws(() => A.removePlayer(state, state.currentId), /Sold players/);
    assert.deepEqual(state, assigned);
    A.removePlayer(state, A.upcoming(state).at(-1).id);
    assert.deepEqual(A.restore(state), state);
    assert.equal(state.participants[0].squad[0].playerId, next);
  }
});

test("deletion keeps round filters intact and allows selecting another unsold card when the filtered queue is empty", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, () => 0.5);
  A.close(state); A.next(state); A.close(state);
  A.filterRound(state, { group: "MID", positions: ["CM"] });
  const filter = clone(state.roundFilter), current = state.currentId;
  A.removePlayer(state, current);
  assert.deepEqual(state.roundFilter, filter);
  assert.equal(A.current(state).primaryPosition, "CM");
  assert.deepEqual(A.restore(state), state);
  A.close(state);
  A.filterRound(state, { group: "FWD", positions: ["ST"] });
  while (A.upcoming(state).length) { A.next(state); A.close(state); }
  A.removePlayer(state, state.currentId);
  assert.equal(A.current(state).status, "unsold");
  assert.equal(A.upcoming(state).length, 0);
  assert.deepEqual(A.restore(state), state);
});

test("live deletion rejects required keepers and usable inventory loss atomically, even with surplus raw cards", () => {
  for (const position of ["GK", "DEF"]) {
    const state = A.create(["Sam", "Jordan"], 100, tightPool(), 1);
    A.start(state, () => 0.5);
    const target = state.players.find(p => p.status === "upcoming" && p.position === position);
    const before = clone(state);
    assert.throws(() => A.removePlayer(state, target.id), /Not enough GK|cannot fill all squads/);
    assert.deepEqual(state, before);
  }
  const flexible = A.create(["Sam", "Jordan"], 100, tightPool({ GK: 5, MID: 32 }));
  A.start(flexible, () => 0.5); A.close(flexible);
  const before = clone(flexible);
  assert.throws(() => A.removePlayer(flexible, flexible.currentId), /cannot fill all squads/);
  assert.deepEqual(flexible, before);
});

test("deletion cannot invalidate the active leading bid even when the remaining pool is otherwise sufficient", () => {
  const state = A.create(["Sam", "Jordan"], 200, tightPool({ GK: 4, DEF: 17, MID: 10, FWD: 8 }), 1);
  addSquad(state, state.participants[0], ["GK", "GK", ...Array(8).fill("DEF")]);
  const defender = state.players.find(p => p.status === "upcoming" && p.position === "DEF");
  state.currentId = defender.id;
  state.phase = "live";
  defender.status = "bidding";
  A.bid(state, "participant-1");
  const before = A.restore(state);
  const target = state.players.find(p => p.status === "upcoming" && p.position === "DEF");
  assert.throws(() => A.removePlayer(state, target.id), /Invalid leading bid.*complete all squads/);
  assert.deepEqual(state, before);
  A.undoBid(state);
  A.removePlayer(state, target.id);
  assert.deepEqual(A.restore(state), state);
});

test("completed auctions still allow deleting surplus unsold and upcoming cards without touching final squads", () => {
  const state = A.create(["Sam", "Jordan"], 100, players, 1);
  for (const person of state.participants) {
    addSquad(state, person, ["GK", "GK", ...Array(8).fill("DEF"), ...Array(5).fill("MID"), ...Array(3).fill("FWD")]);
  }
  state.phase = "complete";
  state.currentId = state.participants[1].squad.at(-1).playerId;
  state.bids = ["participant-2"];
  const extras = state.players.filter(p => p.status === "upcoming").slice(0, 2);
  extras[0].status = "unsold";
  const before = A.restore(state);
  for (const player of extras) A.removePlayer(state, player.id);
  assert.equal(state.phase, "complete");
  assert.equal(state.currentId, before.currentId);
  assert.deepEqual(state.participants, before.participants);
  assert.deepEqual(A.restore(state), state);
});

test("bulk deletion removes unsold and upcoming players atomically while preserving active bids, balances and filters", () => {
  for (const version of [1, 2]) {
    const state = A.create(["Sam", "Jordan"], 100, players, version);
    A.start(state, () => 0.5); A.close(state);
    const unsoldId = state.currentId;
    A.filterRound(state, { group: "MID", positions: ["CM"] });
    A.next(state); A.bid(state, "participant-1");
    const ids = [unsoldId, ...A.upcoming(state).slice(-2).map(p => p.id)], before = clone(state);
    A.removePlayers(state, ids);
    assert.equal(state.players.length, before.players.length - ids.length);
    assert(ids.every(id => !state.players.some(p => p.id === id) && !state.log.some(e => e.playerId === id)));
    assert.equal(state.currentId, before.currentId);
    assert.deepEqual(state.bids, before.bids);
    assert.deepEqual(state.participants, before.participants);
    assert.deepEqual(state.roundFilter, before.roundFilter);
    assert.deepEqual(A.restore(state), state);
  }
});

test("bulk deletion rejects combined inventory loss even when each individual deletion would be legal", () => {
  const state = A.create(["Sam", "Jordan"], 100, tightPool({ GK: 5, MID: 40 }));
  A.start(state, () => 0.5);
  const ids = state.players.filter(p => p.position === "GK").slice(0, 2).map(p => p.id);
  for (const id of ids) {
    const individual = clone(state);
    A.removePlayer(individual, id);
    assert.deepEqual(A.restore(individual), individual);
  }
  const before = clone(state);
  assert.throws(() => A.removePlayers(state, ids), /Not enough GK/);
  assert.deepEqual(state, before);
});

test("bulk deletion rejects empty, duplicate, unknown and protected selections without partial changes", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, () => 0.5); A.bid(state, "participant-1"); A.close(state);
  const soldId = state.currentId;
  A.next(state);
  const upcomingId = A.upcoming(state)[0].id, before = clone(state);
  for (const ids of [null, [], [upcomingId, upcomingId], [upcomingId, "unknown"], [upcomingId, soldId], [upcomingId, state.currentId]]) {
    assert.throws(() => A.removePlayers(state, ids));
    assert.deepEqual(state, before);
  }
  A.close(state);
  const selected = [state.currentId, ...A.upcoming(state).slice(0, 2).map(p => p.id)];
  const nextId = A.upcoming(state)[2].id;
  A.removePlayers(state, selected);
  assert.equal(state.currentId, nextId);
  assert.equal(A.current(state).status, "bidding");
  assert(selected.every(id => !state.players.some(p => p.id === id)));
  assert.deepEqual(A.restore(state), state);
});

test("reopening an accidental unsold mark keeps the same player and permits normal bidding", () => {
  const state = fixture(), playerId = state.currentId;
  const participants = clone(state.participants);
  A.reopen(state);
  assert.equal(state.currentId, playerId);
  assert.equal(A.current(state).status, "bidding");
  assert.deepEqual(state.participants, participants);
  assert.deepEqual(state.log.at(-1), { type: "reopen", playerId });
  assert.deepEqual(A.restore(clone(state)), state);
  assert.throws(() => A.draw(state, ["participant-1"]), /unsold/);
  assert.match(A.reason(state, "participant-1"), /No spare credits/);
  A.bid(state, "participant-3");
  A.close(state);
  assert.equal(A.current(state).status, "sold");
  assert.equal(state.participants[2].balance, 99);
  assert.deepEqual(A.restore(clone(state)), state);
});

test("reopening cannot undo assignments or return to an earlier player", () => {
  const drawn = fixture();
  A.draw(drawn, ["participant-1"], () => 0);
  const paid = fixture();
  A.reopen(paid);
  A.bid(paid, "participant-3");
  A.close(paid);
  const moved = fixture();
  A.next(moved);
  const ready = A.create(["Sam", "Jordan"], 100, players, 1);
  for (const state of [drawn, paid, moved, ready]) {
    const before = clone(state);
    assert.throws(() => A.reopen(state), /current unassigned unsold/);
    assert.deepEqual(state, before);
  }
});

test("an unsold player can be reopened repeatedly before a final 1-credit draw", () => {
  const state = fixture();
  for (let i = 0; i < 2; i++) {
    A.reopen(state);
    A.close(state);
  }
  const winner = A.draw(state, ["participant-1", "participant-2"], () => 0);
  assert.equal(winner.balance, 16);
  assert.deepEqual(A.restore(clone(state)), state);
});

test("random selection charges only the selected winner 1 credit, including either end of the range", () => {
  for (const [random, expected] of [[0, "participant-1"], [0.999999, "participant-2"]]) {
    const state = fixture(), entrants = ["participant-1", "participant-2"];
    const balances = state.participants.map(p => p.balance);
    const winner = A.draw(state, entrants, () => random);
    assert.equal(winner.id, expected);
    assert.deepEqual(state.participants.map((p, i) => p.balance), balances.map((balance, i) => balance - (state.participants[i].id === expected ? 1 : 0)));
    assert.deepEqual(winner.squad.at(-1), { playerId: state.currentId, price: 1, method: "draw" });
    assert.equal(state.log.at(-1).price, 1);
    assert.deepEqual(state.log.at(-1).participantIds, entrants);
    entrants.pop();
    assert.equal(state.log.at(-1).participantIds.length, 2);
    assert.equal(A.leader(state).id, expected);
    assert.deepEqual(A.restore(clone(state)), state);
  }
});

test("one interested participant pays 1 credit for the player; it cannot be rerolled, reversed or bid on", () => {
  const state = fixture();
  A.draw(state, ["participant-2"], () => 0.75);
  assert.equal(state.participants[1].balance, 16);
  const assigned = clone(state);
  assert.throws(() => A.draw(state, ["participant-1"]), /unsold/);
  assert.throws(() => A.undoSale(state), /final/);
  assert.throws(() => A.undoBid(state), /No open bid/);
  assert.throws(() => A.bid(state, "participant-1"), /not open/);
  assert.deepEqual(state, assigned);
  const restored = A.restore(clone(state));
  assert.throws(() => A.undoSale(restored), /final/);
  A.next(restored);
  assert.equal(restored.participants[1].squad.at(-1).playerId, assigned.currentId);
  assert.deepEqual(A.restore(clone(restored)), restored);
});

test("empty, duplicate, unknown, funded and invalid-random selections fail without changing state", () => {
  for (const entrants of [[], ["participant-1", "participant-1"], ["unknown"], ["participant-1", "participant-3"]]) {
    const state = fixture(), before = clone(state);
    assert.throws(() => A.draw(state, entrants));
    assert.deepEqual(state, before);
  }
  for (const random of [-1, 1, NaN, Infinity]) {
    const state = fixture(), before = clone(state);
    assert.throws(() => A.draw(state, ["participant-1"], () => random), /random/);
    assert.deepEqual(state, before);
  }
});

test("unsold picks require closed unsold bidding, never an open or already-paid player", () => {
  const state = fixture();
  A.current(state).status = "bidding";
  state.log.pop();
  assert.throws(() => A.draw(state, ["participant-1"]), /unsold/);
  A.bid(state, "participant-3");
  A.close(state);
  assert.throws(() => A.draw(state, ["participant-2"]), /unsold/);
  A.undoSale(state);
  assert.equal(A.current(state).status, "bidding");
  assert.equal(state.participants[2].balance, 100);
});

test("Sam and Jordan at their reserves cannot bid and may draw only after others pass", () => {
  for (const random of [0, 0.999999]) {
    const state = fixture();
    A.current(state).status = "bidding";
    state.log.pop();
    const before = clone(state);
    for (const id of ["participant-1", "participant-2"]) {
      assert.match(A.reason(state, id), /No spare credits/);
      assert.throws(() => A.bid(state, id), /No spare credits/);
      assert.throws(() => A.draw(state, [id]), /unsold/);
    }
    assert.deepEqual(state, before);
    assert.equal(A.reason(state, "participant-3"), "");
    A.close(state);
    const balances = state.participants.map(p => p.balance);
    const winner = A.draw(state, ["participant-1", "participant-2"], () => random);
    assert.equal(winner.id, random === 0 ? "participant-1" : "participant-2");
    assert.deepEqual(state.participants.map(p => p.balance), balances.map((balance, i) => balance - (state.participants[i].id === winner.id ? 1 : 0)));
    assert.deepEqual(A.restore(clone(state)), state);
    A.next(state);
    assert.match(A.reason(state, winner.id), /No spare credits/);
  }
});

test("two participants with five credits and five slots can draw only after funded bidders pass", () => {
  for (const bid of [false, true]) {
    for (const random of [0, 0.999999]) {
      const state = A.create(["Sam", "Jordan", "Alex"], 100, players);
      for (const person of state.participants.slice(0, 2)) addSquad(state, person, Array(13).fill("MID"));
      const player = state.players.find(p => p.status === "upcoming" && p.position === "FWD");
      state.phase = "live"; state.currentId = player.id; player.status = "bidding";
      for (const id of ["participant-1", "participant-2"]) {
        assert.equal(state.participants.find(p => p.id === id).balance, 5);
        assert.match(A.reason(state, id), /No spare credits/);
        assert.throws(() => A.draw(state, [id]), /unsold/);
      }
      if (bid) A.bid(state, "participant-3");
      A.close(state);
      if (bid) {
        const sold = clone(state);
        assert.throws(() => A.draw(state, ["participant-1", "participant-2"]), /unsold/);
        assert.deepEqual(state, sold);
      } else {
        assert.match(A.freeReason(state, "participant-3"), /above your squad reserve/);
        const winner = A.draw(state, ["participant-1", "participant-2"], () => random);
        assert.equal(winner.id, random === 0 ? "participant-1" : "participant-2");
        assert.equal(winner.balance, 4);
        assert.equal(A.SIZE - winner.squad.length, 4);
        assert.equal(state.participants.find(p => p.id !== winner.id && p.id !== "participant-3").balance, 5);
      }
      assert.deepEqual(A.restore(state), state);
    }
  }
});

test("spare credits allow paid bidding but do not allow matching another bid", () => {
  const state = A.create(["Sam", "Jordan"], 19, players, 1);
  A.start(state, () => 0.5);
  assert.equal(A.reason(state, "participant-1"), "");
  A.bid(state, "participant-1");
  assert.equal(A.reason(state, "participant-2"), "");
  assert.throws(() => A.joinTie(state, "participant-2"), /Matching bids are not allowed/);
  A.bid(state, "participant-2");
  A.close(state);
  assert.equal(state.participants[1].balance, 17);
  assert.deepEqual(A.restore(clone(state)), state);
  A.next(state);
  assert.match(A.reason(state, "participant-2"), /No spare credits/);
});

test("older saves keep recorded reserve-only bids but cannot place them again", () => {
  const state = fixture();
  A.current(state).status = "bidding";
  state.log.pop();
  state.bids.push("participant-1");
  const restored = A.restore(clone(state));
  assert.deepEqual(restored, state);
  A.undoBid(restored);
  assert.throws(() => A.bid(restored, "participant-1"), /No spare credits/);
});

test("unsold picks enforce full squads, positional caps and room for required positions", () => {
  const cases = [
    [Array(2).fill("GK"), "GK", /Maximum 2 GK/],
    [Array(3).fill("FWD"), "FWD", /Maximum 3 FWD/],
    [["GK", ...Array(8).fill("DEF"), ...Array(5).fill("MID"), ...Array(3).fill("FWD")], "MID", /required positions/],
    [[...Array(2).fill("GK"), ...Array(8).fill("DEF"), ...Array(5).fill("MID"), ...Array(3).fill("FWD")], "MID", /Squad is full/]
  ];
  for (const [positions, position, reason] of cases) {
    const state = fixture(positions, position);
    assert.match(A.freeReason(state, "participant-1"), reason);
    assert.throws(() => A.draw(state, ["participant-1"]), reason);
  }
});

test("an unsold pick cannot consume players reserved for other participants' minimums", () => {
  const defenders = new Set(players.filter(p => p.position === "DEF").slice(0, 15).map(p => p.id));
  const pool = players.filter(p => p.position !== "DEF" || defenders.has(p.id));
  const state = fixture(Array(5).fill("DEF"), "DEF", pool);
  assert.match(A.freeReason(state, "participant-1"), /Reserved DEF/);
  assert.throws(() => A.draw(state, ["participant-1"]), /Reserved DEF/);
});

test("a 1-credit unsold pick spends the final reserved credit and can complete the auction", () => {
  const positions = ["GK", ...Array(8).fill("DEF"), ...Array(5).fill("MID"), ...Array(3).fill("FWD")];
  const state = A.create(["Jordan", "Sam", "Alex"], 100, players, 1);
  addSquad(state, state.participants[0], positions);
  const full = ["GK", ...positions];
  addSquad(state, state.participants[1], full);
  addSquad(state, state.participants[2], full);
  const player = state.players.find(p => p.status === "upcoming" && p.position === "GK");
  state.currentId = player.id;
  state.phase = "live";
  state.round = 2;
  player.status = "bidding";
  A.close(state);
  A.restore(clone(state));
  A.draw(state, ["participant-1"], () => 0);
  assert.equal(state.phase, "complete");
  assert.equal(state.participants[0].balance, 0);
  assert.deepEqual(A.restore(clone(state)), state);
});

test("save validation rejects invalid charges, removed unsold picks and inconsistent draw records", () => {
  const state = fixture();
  A.draw(state, ["participant-1", "participant-2"], () => 0);
  const mutations = [
    copy => { delete copy.participants[0].squad.at(-1).method; },
    copy => { copy.log.pop(); },
    copy => { copy.log.at(-1).participantIds = ["participant-2"]; },
    copy => { copy.log.at(-1).participantIds = ["participant-1", "participant-1"]; },
    copy => { copy.log.at(-1).price = 0; },
    copy => { copy.participants[0].balance++; },
    copy => { copy.participants[0].squad.at(-1).price = 2; copy.log.at(-1).price = 2; copy.participants[0].balance--; },
    copy => { copy.log.push(clone(copy.log.at(-1))); },
    copy => { copy.participants[0].squad.pop(); A.current(copy).status = "unsold"; }
  ];
  for (const mutate of mutations) {
    const copy = clone(state);
    mutate(copy);
    assert.throws(() => A.restore(copy));
  }
});

test("older free draw saves retain their original price without a retroactive charge", () => {
  const state = fixture();
  const winner = A.draw(state, ["participant-1"], () => 0);
  winner.squad.at(-1).price = 0;
  state.log.at(-1).price = 0;
  winner.balance++;
  state.round = 1;
  assert.deepEqual(A.restore(clone(state)), state);
  A.next(state);
  assert.deepEqual(A.restore(clone(state)), state);
});

test("reserve-only participants can complete their squads through 1-credit unsold draws", () => {
  const state = A.create(["Sam", "Jordan"], 18, players, 1);
  A.start(state, () => 0.5);
  let turns = 0;
  while (state.phase !== "complete" && turns++ < 300) {
    assert(state.participants.every(p => A.reason(state, p.id)));
    A.close(state);
    const entrants = state.participants.filter(p => !A.freeReason(state, p.id)).map(p => p.id);
    if (entrants.length) A.draw(state, entrants, () => 0);
    A.restore(clone(state));
    if (state.phase === "complete") break;
    if (state.players.some(p => p.status === "upcoming")) A.next(state);
    else A.nextRound(state);
  }
  assert.equal(state.phase, "complete");
  assert(state.participants.every(p => p.squad.length === 18 && p.balance === 0 && p.squad.every(item => item.price === 1 && item.method === "draw")));
});

test("paid bidding still completes all five squads with valid budgets and positions", () => {
  const state = A.create(["Alex", "Jordan", "Sam", "Taylor", "Morgan"], 100, players, 1);
  A.start(state, () => 0.5);
  let turns = 0;
  while (state.phase !== "complete" && turns++ < 300) {
    const person = state.participants.filter(p => !A.reason(state, p.id)).sort((a, b) => a.squad.length - b.squad.length)[0];
    if (person) A.bid(state, person.id);
    A.close(state);
    A.restore(clone(state));
    if (state.phase === "complete") break;
    if (state.players.some(p => p.status === "upcoming")) A.next(state);
    else A.nextRound(state);
  }
  assert.equal(state.phase, "complete");
  assert.equal(state.players.filter(p => p.status === "sold").length, 90);
  assert(state.participants.every(p => p.squad.length === 18 && p.balance === 82));
});

function tightPool(totals = { GK: 4, DEF: 16, MID: 10, FWD: 8 }) {
  return Object.entries(totals).flatMap(([position, total]) => Array.from({ length: total }, (_, i) => ({
    id: `${position}-${i}`, name: `${position} player ${i}`, position, rating: 50,
    stats: { PAC: 50, SHO: 50, PAS: 50, DRI: 50, DEF: 50, PHY: 50 }
  })));
}

function tightEndgame(budget, unsold = false) {
  const state = A.create(["Sam", "Jordan"], budget, tightPool(), 1);
  addSquad(state, state.participants[0], ["GK", "GK", ...Array(8).fill("DEF")]);
  const player = state.players.find(p => p.status === "upcoming" && p.position === "DEF");
  state.phase = "live";
  state.round = 2;
  state.currentId = player.id;
  player.status = "bidding";
  if (unsold) A.close(state);
  return A.restore(state);
}

test("bids and draws cannot strand flexible slots even when every group minimum remains available", () => {
  for (const draw of [false, true]) {
    const state = tightEndgame(draw ? 100 : 200, draw);
    const before = clone(state);
    const blocked = draw ? A.freeReason(state, "participant-1") : A.reason(state, "participant-1");
    assert.match(blocked, /complete all squads/);
    assert.throws(() => draw ? A.draw(state, ["participant-1"]) : A.bid(state, "participant-1"), /complete all squads/);
    assert.deepEqual(state, before);
    assert.deepEqual(A.restore(state), state);
    const valid = clone(state);
    if (draw) A.reopen(valid);
    assert.equal(A.reason(valid, "participant-2"), "");
    A.bid(valid, "participant-2");
    A.close(valid);
    assert.deepEqual(A.restore(valid), valid);
  }
});

test("imports reject stranded flexible slots in a leading bid or an already recorded sale", () => {
  const state = tightEndgame(200);
  state.bids.push("participant-1");
  assert.throws(() => A.restore(state), /complete all squads/);
  A.close(state);
  assert.throws(() => A.restore(state), /complete all squads/);
});

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function exhaustiveCompletion(available, squads) {
  const positions = Object.keys(A.MIN);
  for (const owned of squads) {
    const slots = A.SIZE - positions.reduce((sum, pos) => sum + owned[pos], 0);
    const needed = positions.reduce((sum, pos) => sum + Math.max(0, A.MIN[pos] - owned[pos]), 0);
    if (needed > slots || positions.some(pos => owned[pos] > A.MAX[pos])) return false;
  }
  const owned = squads.find(c => positions.reduce((sum, pos) => sum + c[pos], 0) < A.SIZE);
  if (!owned) return true;
  for (const pos of positions) {
    if (!available[pos] || owned[pos] >= A.MAX[pos]) continue;
    available[pos]--; owned[pos]++;
    const possible = exhaustiveCompletion(available, squads);
    available[pos]++; owned[pos]--;
    if (possible) return true;
  }
  return false;
}

test("completion guard matches exhaustive allocation in 100 mixed endgames without blocking valid strategies", () => {
  for (let seed = 1; seed <= 50; seed++) {
    const random = seededRandom(seed);
    const plans = Array.from({ length: 2 }, () => {
      const plan = ["GK", "GK", ...Array(5).fill("DEF"), ...Array(5).fill("MID"), "FWD", "FWD"];
      while (plan.length < A.SIZE) {
        const options = plan.filter(pos => pos === "FWD").length < 3 ? ["DEF", "MID", "FWD"] : ["DEF", "MID"];
        plan.push(options[Math.floor(random() * options.length)]);
      }
      return plan;
    });
    const totals = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    plans.flat().forEach(pos => totals[pos]++);
    for (let i = 0; i < seed % 5; i++) totals[Object.keys(totals)[Math.floor(random() * 4)]]++;
    const partials = plans.map(plan => {
      const partial = plan.slice();
      for (let i = 0; i < 2; i++) partial.splice(Math.floor(random() * partial.length), 1);
      return partial;
    });
    for (const budget of [18, 100]) {
      const state = A.create(["Sam", "Jordan"], budget, tightPool(totals), 1);
      partials.forEach((partial, i) => partial.forEach(pos => {
        const player = state.players.find(p => p.status === "upcoming" && p.position === pos);
        player.status = "sold";
        const person = state.participants[i];
        person.squad.push({ playerId: player.id, price: 1 });
        person.balance--;
        state.log.push({ type: "sale", playerId: player.id, participantId: person.id, price: 1 });
      }));
      for (const candidate of state.players.filter(p => p.status !== "sold")) {
        const proposal = clone(state);
        proposal.phase = "live"; proposal.round = 2; proposal.currentId = candidate.id;
        A.current(proposal).status = "bidding";
        if (budget === 18) A.close(proposal);
        const before = clone(proposal);
        proposal.participants.forEach((person, i) => {
          const available = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
          proposal.players.forEach(p => { if (p.status !== "sold" && p.id !== candidate.id) available[p.position]++; });
          const squads = proposal.participants.map(p => A.counts(proposal, p));
          squads[i][candidate.position]++;
          const possible = exhaustiveCompletion(available, squads);
          const blocked = budget === 18 ? A.freeReason(proposal, person.id) : A.reason(proposal, person.id);
          assert.equal(blocked === "", possible, `seed ${seed}, budget ${budget}, ${person.id}, ${candidate.position}: ${blocked}`);
        });
        assert.deepEqual(proposal, before);
      }
    }
  }
});

function assertTransitionValues(before, state, operation, roster) {
  const owned = new Set(), playerMap = new Map(state.players.map(p => [p.id, p]));
  assert.equal(playerMap.size, state.players.length);
  const minimums = state.version === 2 ? { GK: 2, DEF: 0, MID: 0, FWD: 0 } : { GK: 2, DEF: 5, MID: 5, FWD: 2 };
  for (const player of state.players) {
    const { status, offeredRound, ...metadata } = player;
    assert.deepEqual(metadata, roster.get(player.id), `${operation}: card details changed`);
    assert(["upcoming", "bidding", "sold", "unsold"].includes(status));
    if (offeredRound !== undefined) assert(Number.isInteger(offeredRound) && offeredRound >= 1 && offeredRound <= state.round);
  }
  for (const person of state.participants) {
    const groups = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    let spent = 0;
    for (const purchase of person.squad) {
      assert(!owned.has(purchase.playerId), `${operation}: duplicate ownership`);
      owned.add(purchase.playerId);
      assert.equal(playerMap.get(purchase.playerId)?.status, "sold");
      groups[playerMap.get(purchase.playerId).position]++;
      spent += purchase.price;
    }
    assert.equal(person.balance, state.budget - spent, `${operation}: incorrect balance`);
    const slots = 18 - person.squad.length;
    assert(slots >= 0 && person.balance >= slots);
    assert(groups.GK <= 2);
    if (state.version === 1) assert(groups.FWD <= 3);
    assert(Object.entries(minimums).reduce((sum, [group, minimum]) => sum + Math.max(0, minimum - groups[group]), 0) <= slots);
  }
  assert.equal(state.players.filter(p => p.status === "sold").length, owned.size);
  assert.equal(state.phase === "complete", state.participants.every(p => p.squad.length === 18));
  const bidding = state.players.filter(p => p.status === "bidding");
  assert(bidding.length <= 1);
  if (bidding.length) assert.equal(bidding[0].id, state.currentId);
  const current = playerMap.get(state.currentId);
  const oldCurrent = before.players.find(p => p.id === before.currentId);
  let buyerId = null, refundId = null, amount = 0;
  if (operation === "draw" || operation === "close" && current.status === "sold") {
    buyerId = state.participants.find(p => p.squad.some(item => item.playerId === state.currentId)).id;
    amount = operation === "draw" ? 1 : before.bids.length;
    if (operation === "close") assert.equal(buyerId, before.bids.at(-1));
    else {
      const oldBuyer = before.participants.find(p => p.id === buyerId);
      assert.equal(oldBuyer.balance, 18 - oldBuyer.squad.length);
    }
  } else if (operation === "undoSale") {
    const previousOwner = before.participants.find(p => p.squad.some(item => item.playerId === before.currentId));
    refundId = previousOwner.id;
    amount = previousOwner.squad.find(item => item.playerId === before.currentId).price;
    assert.equal(current.status, "bidding");
  }
  assert.equal(state.participants.length, before.participants.length);
  before.participants.forEach((person, index) => {
    const expected = structuredClone(person);
    if (person.id === buyerId) {
      expected.balance -= amount;
      expected.squad.push({ playerId: state.currentId, price: amount, ...(operation === "draw" ? { method: "draw" } : {}) });
    } else if (person.id === refundId) {
      expected.balance += amount;
      expected.squad = expected.squad.filter(item => item.playerId !== before.currentId);
    }
    assert.deepEqual(state.participants[index], expected, `${operation}: unexpected participant change`);
  });
  if (operation === "bid") {
    assert.equal(state.bids.length, before.bids.length + 1);
    assert.deepEqual(state.bids.slice(0, -1), before.bids);
  } else if (operation === "undoBid") assert.deepEqual(state.bids, before.bids.slice(0, -1));
  else if (["next", "nextRound", "selectUnsold"].includes(operation)) {
    assert.deepEqual(state.bids, []);
    assert.deepEqual(state.tieBids, []);
  }
  if (operation === "close" && !before.bids.length) assert.equal(current.status, "unsold");
  if (operation === "reopen") assert.equal(current.id, oldCurrent.id);
}

function simulateAuction(pool, people, budget, seed, version = 1, poolActions = false) {
  const random = seededRandom(seed);
  let state = A.create(Array.from({ length: people }, (_, i) => `Manager ${i + 1}`), budget, pool, version);
  const roster = new Map(pool.map(({ status, offeredRound, ...player }) => [player.id, player]));
  const mutations = new Set(["start", "bid", "undoBid", "close", "undoSale", "reopen", "draw", "removePlayers", "selectUnsold", "filterRound", "next", "nextRound"]);
  let transitions = 0;
  const api = poolActions ? new Proxy(A, { get(target, name) {
    if (!mutations.has(name)) return target[name];
    return (...args) => {
      const before = clone(args[0]);
      let result;
      try { result = target[name](...args); }
      catch (error) { assert.deepEqual(args[0], before, `${name}: failed action changed values`); throw error; }
      assertTransitionValues(before, args[0], name, roster);
      transitions++;
      return result;
    };
  } }) : A;
  api.start(state, random);
  let turns = 0, sales = 0, draws = 0, corrections = 0;
  let deletions = 0, rejectedDeletes = 0, filters = 0, reoffers = 0;
  while (state.phase !== "complete" && turns++ < pool.length * 8) {
    const pass = state.round < 3 && random() < 0.2;
    const bidLimit = 1 + Math.floor(random() * 25);
    for (let i = 0; !pass && i < bidLimit; i++) {
      const bidders = state.participants.filter(p => !A.reason(state, p.id));
      if (!bidders.length) break;
      api.bid(state, bidders[Math.floor(random() * bidders.length)].id);
      if (random() < 0.08) { api.undoBid(state); corrections++; }
    }
    api.close(state);
    if (A.current(state).status === "sold") {
      sales++;
      if (random() < 0.1) { api.undoSale(state); api.close(state); corrections++; }
    } else {
      if (random() < 0.08) { api.reopen(state); api.close(state); corrections++; }
      const entrants = state.participants.filter(p => !A.freeReason(state, p.id)).map(p => p.id);
      if (entrants.length && (!pass || state.round >= 3)) {
        api.draw(state, entrants, random);
        draws++;
      }
    }
    if (poolActions && state.phase !== "complete") {
      if (turns % 3 === 0) {
        const candidates = state.players.filter(p => ["upcoming", "unsold"].includes(p.status));
        const ids = [];
        for (let i = 0, total = Math.min(candidates.length, 1 + Math.floor(random() * 4)); i < total; i++) {
          ids.push(candidates.splice(Math.floor(random() * candidates.length), 1)[0].id);
        }
        if (ids.length) {
          const before = clone(state);
          try { api.removePlayers(state, ids); deletions += ids.length; }
          catch (error) {
            assert.match(error.message, /Not enough|cannot fill|complete all squads|at least|no unassigned card/i);
            assert.deepEqual(state, before);
            rejectedDeletes++;
          }
        }
      }
      if (A.current(state).status !== "bidding" && random() < 0.2) {
        const unsold = state.players.filter(p => p.status === "unsold");
        if (unsold.length) {
          api.selectUnsold(state, unsold[Math.floor(random() * unsold.length)].id);
          api.reopen(state);
          reoffers++;
        }
      }
      if (A.current(state).status !== "bidding" && random() < 0.35) {
        const card = state.players[Math.floor(random() * state.players.length)];
        const group = random() < 0.2 ? "all" : card.position;
        api.filterRound(state, { group, positions: random() < 0.5 ? null : [card.primaryPosition || card.position] });
        filters++;
      }
    }
    state = A.restore(state);
    if (state.phase === "complete") break;
    if (A.current(state).status === "bidding") continue;
    if (!A.upcoming(state).length && state.players.some(p => p.status === "upcoming")) {
      api.filterRound(state, { group: "all", positions: null });
    }
    if (A.upcoming(state).length) api.next(state);
    else api.nextRound(state, { group: "all", positions: null });
  }
  assert.equal(state.phase, "complete", `Deadlock: ${people} people, ${budget} credits, seed ${seed}, round ${state.round}`);
  const owned = state.participants.flatMap(p => p.squad.map(item => item.playerId));
  assert.equal(new Set(owned).size, people * A.SIZE);
  assert.equal(state.players.filter(p => p.status === "sold").length, owned.length);
  state.participants.forEach(p => {
    assert.equal(p.squad.length, A.SIZE);
    assert.equal(p.balance + p.squad.reduce((sum, item) => sum + item.price, 0), budget);
    assert(p.balance >= 0);
    const c = A.counts(state, p), { min, max } = A.limits(state);
    Object.keys(min).forEach(pos => assert(c[pos] >= min[pos] && c[pos] <= max[pos]));
  });
  return { sales, draws, corrections, deletions, rejectedDeletes, filters, reoffers, transitions };
}

test("48 seeded complete auctions cover reserve-only, aggressive bidding, tight pools, passes, corrections and reloads", () => {
  const totals = { sales: 0, draws: 0, corrections: 0 };
  const scenarios = [[players, 2], [players, 5], [players, 9], [tightPool(), 2]];
  for (const [pool, people] of scenarios) {
    for (const budget of [18, 19, 35, 100]) {
      for (const seed of [1, 17, 937]) {
        const result = simulateAuction(pool, people, budget, seed);
        Object.keys(totals).forEach(key => { totals[key] += result[key]; });
      }
    }
  }
  assert(totals.sales > 0 && totals.draws > 0 && totals.corrections > 0);
});

test("18 mixed-operation trial auctions verify every value change through bulk deletion, filters, reoffers and reloads", t => {
  const totals = { deletions: 0, rejectedDeletes: 0, filters: 0, reoffers: 0, transitions: 0 };
  for (const version of [1, 2]) {
    for (const people of [2, 5, version === 1 ? 9 : 10]) {
      for (const budget of [18, 19, 100]) {
        const result = simulateAuction(players, people, budget, people * 313 + budget + version, version, true);
        for (const key of Object.keys(totals)) totals[key] += result[key];
      }
    }
  }
  for (const [operation, count] of Object.entries(totals)) assert(count > 0, `Trial did not exercise ${operation}.`);
  t.diagnostic(`${totals.transitions} state transitions independently checked for credits, ownership, squads, player details and action-specific changes.`);
});

function finishUnsoldRound(state) {
  while (true) {
    A.close(state);
    if (!state.players.some(p => p.status === "upcoming")) return;
    A.next(state);
  }
}

function flexibleUnsold() {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, seededRandom(7));
  finishUnsoldRound(state);
  return state;
}

test("new auctions complete FWD then MID then DEF then GK, without changing legacy ordering", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, seededRandom(7));
  assert.equal(state.version, 2);
  assert.equal(A.current(state).position, "FWD");
  const groups = state.players.map(p => A.GROUP_ORDER.indexOf(p.position));
  assert(groups.every((group, i) => i === 0 || group >= groups[i - 1]));
  assert.deepEqual(A.restore(state), state);
  const legacy = A.create(["Sam", "Jordan"], 100, players, 1);
  A.start(legacy, seededRandom(7));
  assert.deepEqual(legacy.players.slice(0, 4).map(p => p.position), ["GK", "DEF", "MID", "FWD"]);
  assert.deepEqual(A.restore(legacy), legacy);
});

test("flexible squads can complete with all 16 outfield players from any one group", () => {
  for (const pos of ["MID", "FWD", "DEF"]) {
    const pool = tightPool({ GK: 4, DEF: 0, MID: 0, FWD: 0, [pos]: 32 });
    assert.throws(() => A.create(["Sam", "Jordan"], 100, pool, 1), /Not enough/);
    for (const budget of [18, 100]) simulateAuction(pool, 2, budget, 41, 2);
  }
});

test("flexible bids and draws remove forward caps but preserve two goalkeeper slots and the GK cap", () => {
  for (const [positions, position, blocked] of [
    [Array(3).fill("FWD"), "FWD", false],
    [Array(16).fill("MID"), "FWD", /required positions/],
    [["GK", "GK"], "GK", /Maximum 2 GK/]
  ]) {
    for (const draw of [false, true]) {
      const state = A.create(["Sam", "Jordan"], draw ? 100 : 200, players);
      addSquad(state, state.participants[0], positions);
      const player = state.players.find(p => p.status === "upcoming" && p.position === position);
      state.phase = "live"; state.round = 2; state.currentId = player.id; player.status = "bidding";
      if (draw) A.close(state);
      const reason = draw ? A.freeReason(state, "participant-1") : A.reason(state, "participant-1");
      if (blocked) assert.match(reason, blocked);
      else {
        assert.equal(reason, "");
        if (draw) A.draw(state, ["participant-1"]);
        else { A.bid(state, "participant-1"); A.close(state); }
        assert.equal(A.counts(state, state.participants[0]).FWD, 4);
      }
      assert.deepEqual(A.restore(state), state);
    }
  }
});

test("first-round filters cannot change open bidding or start an early unsold round", () => {
  const state = A.create(["Sam", "Jordan"], 18, players);
  A.start(state, seededRandom(7));
  for (const close of [false, true]) {
    if (close) A.close(state);
    const before = clone(state);
    if (!close) assert.throws(() => A.filterRound(state, { group: "MID", positions: ["CM"] }), /Close the current bidding/);
    assert.throws(() => A.nextRound(state, { group: "MID", positions: ["CM"] }), /Finish this round/);
    assert.deepEqual(state, before);
  }
  const before = clone(state);
  assert.throws(() => A.filterRound(state, { group: "MID", positions: [] }), /Select at least one/);
  assert.deepEqual(state, before);
  A.filterRound(state, { group: "MID", positions: ["CM"] });
  assert.deepEqual(state.players, before.players);
  assert.equal(state.round, 1);
  A.next(state);
  assert.equal(A.current(state).primaryPosition, "CM");
  assert.deepEqual(A.restore(state), state);
});

test("ST-only first passes preserve unseen players and round boundaries while allowing immediate eligible draws", () => {
  for (const version of [1, 2]) {
    let state = A.create(["Sam", "Jordan"], 18, players, version);
    A.start(state, seededRandom(7));
    const seen = [state.currentId];
    A.close(state);
    A.filterRound(state, { group: "FWD", positions: ["ST"] });
    while (A.upcoming(state).length) {
      A.next(state);
      assert.equal(A.current(state).primaryPosition, "ST");
      seen.push(state.currentId);
      A.close(state);
      const before = clone(state);
      assert.equal(A.freeReason(state, "participant-1"), "");
      assert.deepEqual(state, before);
      state = A.restore(state);
    }
    assert.equal(state.players.filter(p => p.primaryPosition === "ST" && p.status === "unsold").length, 20);
    assert.equal(state.players.filter(p => p.status === "upcoming").length, players.length - seen.length);
    assert(state.players.filter(p => !seen.includes(p.id)).every(p => p.status === "upcoming" && p.offeredRound === undefined));
    const exhausted = clone(state);
    assert.throws(() => A.next(state), /Change or clear the filter/);
    assert.throws(() => A.nextRound(state, { group: "FWD", positions: ["ST"] }), /Finish this round/);
    assert.deepEqual(state, exhausted);
    state = A.restore(state);
    assert.equal(A.upcoming(state).length, 0);
    A.filterRound(state, { group: "MID", positions: ["CM"] });
    A.next(state); seen.push(state.currentId); A.close(state);
    assert.equal(A.current(state).primaryPosition, "CM");
    A.filterRound(state, { group: "FWD", positions: ["ST"] });
    assert.equal(A.upcoming(state).length, 0);
    A.filterRound(state, { group: "all", positions: null });
    while (A.upcoming(state).length) {
      A.next(state); seen.push(state.currentId); A.close(state);
    }
    assert.equal(state.round, 1);
    assert.equal(new Set(seen).size, players.length);
    assert.equal(seen.length, players.length);
    assert(state.players.every(p => p.status === "unsold" && p.offeredRound === 1));
    state = A.restore(state);
    A.nextRound(state, { group: "FWD", positions: ["ST"] });
    assert.equal(state.round, 2);
    assert.equal(A.current(state).primaryPosition, "ST");
    A.close(state);
    A.draw(state, ["participant-1"], () => 0);
    assert.equal(state.participants[0].balance, 17);
    assert.deepEqual(A.restore(state), state);
  }
});

test("first-round filters do not alter transfers, balances or the ability to reverse the current sale", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  A.start(state, seededRandom(7)); A.bid(state, "participant-1"); A.close(state);
  const before = clone(state);
  A.filterRound(state, { group: "MID", positions: ["CM"] });
  assert.deepEqual(state.players, before.players);
  assert.deepEqual(state.participants, before.participants);
  assert.deepEqual(state.log, before.log);
  assert.deepEqual(state.bids, before.bids);
  assert.equal(state.currentId, before.currentId);
  assert.deepEqual(A.restore(state), state);
  A.undoSale(state);
  assert.equal(state.participants[0].balance, 100);
  assert.equal(A.current(state).status, "bidding");
  assert.deepEqual(A.restore(state), state);
});

test("selected unsold groups and specific primary positions leave every excluded card available", () => {
  const state = flexibleUnsold();
  const selected = { group: "DEF", positions: ["CB", "LB"] };
  A.nextRound(state, selected);
  assert.equal(state.round, 2);
  const ids = [];
  while (true) {
    const player = A.current(state);
    ids.push(player.id);
    assert(selected.positions.includes(player.primaryPosition));
    A.close(state);
    assert.deepEqual(A.restore(state), state);
    if (!state.players.some(p => p.status === "upcoming")) break;
    A.next(state);
  }
  assert.equal(new Set(ids).size, 40);
  assert(state.players.filter(p => !ids.includes(p.id)).every(p => p.status === "unsold"));
  A.nextRound(state, { group: "MID", positions: ["CM"] });
  assert.equal(state.round, 3);
  assert.equal(A.current(state).primaryPosition, "CM");
  assert.deepEqual(A.restore(state), state);
});

test("filters switch only between closed cards and never reoffer a card in the same round", () => {
  const state = flexibleUnsold();
  A.nextRound(state, { group: "DEF", positions: ["CB", "LB"] });
  const first = state.currentId, before = clone(state);
  assert.throws(() => A.filterRound(state, { group: "MID", positions: ["CM"] }), /Close the current bidding/);
  assert.deepEqual(state, before);
  A.close(state);
  const people = clone(state.participants), log = clone(state.log);
  A.filterRound(state, { group: "MID", positions: ["CM"] });
  assert.equal(state.currentId, first);
  assert.deepEqual(state.participants, people);
  assert.deepEqual(state.log, log);
  assert(state.players.filter(p => p.status === "upcoming").every(p => p.primaryPosition === "CM"));
  A.next(state);
  const second = state.currentId;
  A.close(state);
  A.filterRound(state, { group: "DEF", positions: ["CB"] });
  assert.equal(state.players.find(p => p.id === first).status, "unsold");
  assert.equal(state.players.find(p => p.id === second).status, "unsold");
  assert(state.players.filter(p => p.status === "upcoming").every(p => p.id !== first && p.primaryPosition === "CB"));
  assert.deepEqual(A.restore(state), state);
});

test("empty, invalid and unavailable unsold selections fail atomically; legacy group-only cards remain selectable", () => {
  const state = flexibleUnsold();
  for (const filter of [
    { group: "NO", positions: null }, { group: "DEF", positions: [] },
    { group: "DEF", positions: ["CM"] }, { group: "all", positions: ["CB", "CB"] },
    { group: "MID", positions: ["NO"] }, { group: "MID", positions: "CM" },
    { group: ["MID"], positions: null }, { group: "MID", positions: [["CM"]] }
  ]) {
    const before = clone(state);
    assert.throws(() => A.nextRound(state, filter));
    assert.deepEqual(state, before);
  }
  const legacyPool = tightPool();
  const legacy = A.create(["Sam", "Jordan"], 18, legacyPool);
  A.start(legacy, seededRandom(7)); finishUnsoldRound(legacy);
  const before = clone(legacy);
  assert.throws(() => A.nextRound(legacy, { group: "MID", positions: ["CAM"] }), /No unsold players match/);
  assert.deepEqual(legacy, before);
  A.nextRound(legacy, { group: "MID", positions: ["MID"] });
  assert.equal(A.current(legacy).position, "MID");
  assert.deepEqual(A.restore(legacy), legacy);
});

test("filtered reserve-only draws complete two all-midfield squads without repeating unrelated outfield groups", () => {
  let state = flexibleUnsold();
  A.nextRound(state, { group: "MID", positions: ["CM", "CDM"] });
  while (state.participants.some(p => p.squad.length < 16)) {
    assert.equal(A.current(state).position, "MID");
    A.close(state);
    const entrants = state.participants.filter(p => !A.freeReason(state, p.id)).map(p => p.id);
    assert(entrants.length);
    A.draw(state, entrants, () => 0);
    state = A.restore(state);
    if (state.participants.some(p => p.squad.length < 16)) A.next(state);
  }
  A.filterRound(state, { group: "GK", positions: null });
  A.next(state);
  while (state.phase !== "complete") {
    assert.equal(A.current(state).position, "GK");
    A.close(state);
    A.draw(state, state.participants.filter(p => !A.freeReason(state, p.id)).map(p => p.id), () => 0);
    state = A.restore(state);
    if (state.phase !== "complete") A.next(state);
  }
  assert(state.participants.every(p => p.balance === 0 && A.counts(state, p).MID === 16 && A.counts(state, p).GK === 2));
  assert(state.players.filter(p => ["DEF", "FWD"].includes(p.position)).every(p => p.status === "unsold"));
});

test("filtered saves validate queue membership, round history and selection without weakening legacy quotas", () => {
  const state = flexibleUnsold();
  A.nextRound(state, { group: "MID", positions: ["CM"] });
  for (const mutate of [
    copy => { copy.version = 3; },
    copy => { copy.roundFilter.positions = []; },
    copy => { copy.roundFilter.group = "FWD"; },
    copy => { copy.players.find(p => p.status === "upcoming").offeredRound = copy.round; },
    copy => { A.current(copy).offeredRound = copy.round + 1; },
    copy => { copy.players.find(p => p.primaryPosition === "CB").status = "upcoming"; }
  ]) {
    const invalid = clone(state); mutate(invalid);
    assert.throws(() => A.restore(invalid));
  }
  assert.deepEqual(A.restore(state), state);
});

test("18 seeded flexible auctions complete across 2, 5 and 10 participants with reserve and funded budgets", () => {
  for (const people of [2, 5, 10]) {
    for (const budget of [18, 19, 100]) {
      for (const seed of [1, 17]) simulateAuction(players, people, budget, seed, 2);
    }
  }
});

test("specific positions must match their fixed auction group while legacy players remain compatible", () => {
  const state = A.create(["Sam", "Jordan"], 100, players);
  const leftMidfielder = state.players.find(p => p.primaryPosition === "LM");
  assert.equal(leftMidfielder.position, "FWD");
  for (const mutate of [
    copy => { copy.players.find(p => p.primaryPosition === "LM").position = "MID"; },
    copy => { copy.players[0].primaryPosition = "NOT-A-POSITION"; },
    copy => { copy.players[0].alternatePositions = ["CB", "CB"]; },
    copy => { copy.players[0].alternatePositions = ["NOT-A-POSITION"]; }
  ]) {
    const copy = clone(state);
    mutate(copy);
    assert.throws(() => A.restore(copy), /position/i);
  }
  const legacy = clone(state);
  legacy.players.forEach(p => { delete p.primaryPosition; delete p.alternatePositions; });
  assert.deepEqual(A.restore(legacy), legacy);
});

test("the sourced default covers every official primary position with unique rated players and offline photo fallbacks", () => {
  const fs = require("node:fs"), path = require("node:path");
  require("./player-photos.js");
  const info = JSON.parse(fs.readFileSync(path.join(__dirname, "assets", "ratings-sources.json"), "utf8"));
  A.validatePlayers(players);
  assert.equal(new Set(players.map(p => p.eaPlayerId)).size, players.length);
  for (const position of info.positions) {
    const selected = players.filter(p => p.primaryPosition === position.primaryPosition);
    assert.equal(selected.length, position.selected);
    assert(selected.length >= 5 * 2);
    assert(selected.every(p => p.position === A.POSITION_GROUPS[position.primaryPosition]));
  }
  const normalize = name => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[øØ]/g, "o").replace(/[łŁ]/g, "l").toLowerCase().replace(/[^a-z0-9]/g, "");
  const missing = new Set(info.unavailablePortraits.map(p => p.eaPlayerId));
  for (const player of players) {
    assert.equal(player.ratingSource, info.edition);
    assert.match(player.sourceUrl, /^https:\/\/www\.ea\.com\/games\/ea-sports-fc\/ratings\/player-ratings\//);
    const photo = globalThis.PLAYER_PHOTOS[normalize(player.name)];
    if (!photo) { assert(missing.has(player.eaPlayerId), `Undocumented missing portrait: ${player.name}`); continue; }
    assert(!/^https?:/.test(photo));
    const file = path.resolve(__dirname, photo);
    assert(file.startsWith(__dirname + path.sep));
    const bytes = fs.readFileSync(file);
    assert(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), `Invalid local PNG: ${player.name}`);
  }
});
