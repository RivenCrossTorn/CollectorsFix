/* Turno — rules engine.
   Pure state machine: no DOM, no network. The host (one browser) owns the full game
   (`G`), applies every move with `act()`, advances timers with `tick()`, and publishes
   `publicView(G)` to everyone plus each player's own hand. Runs in the browser and in Node. */
(function (root) {
"use strict";

const SUITS = ["crime", "travel", "cash", "pharma"];
const COSTLY = ["ATK", "JL", "MUG"];           // cost 25 energy and need a target
const WILDS = ["SH", "XAN", "+4", "CH"];
const ACTIONS = {                               // per suit: how many copies of each action card
  crime: ["ATK", "ATK", "JL", "JL", "+2"],
  cash: ["MUG", "MUG", "+2", "+2", "ATK"],
  travel: ["⇄", "⇄", "FLY", "FLY", "JL"],
  pharma: ["BB", "BB", "E+", "E+", "MUG"]
};
const NAMES = { ATK: "Attack", JL: "Busted", MUG: "Mug", "+2": "Ambush", "⇄": "Flee", FLY: "Fly abroad", BB: "Blood Bag",
  "E+": "Energy Drink", SH: "Riot Shield", XAN: "Xanax", "+4": "Bounty", CH: "Chain" };
const SUIT_NAMES = { crime: "Crime", travel: "Travel", cash: "Cash", pharma: "Pharmacy" };

const CFG = {
  hand: 7, rounds: 5, startCash: 500000, startEnergy: 100, maxEnergy: 150, regen: 10, cost: 25,
  mug: 50000, bail: 100000, bounty: 100000, chainPay: 50000, roundPay: 50000, caught: 50000,
  turnMs: 40000, reactMs: 7000, roundEndMs: 7000, botMin: 1100, botMax: 2100
};

/* ---------- helpers ---------- */
let RNG = Math.random;
const rnd = n => Math.floor(RNG() * n);
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const money = n => "$" + (Math.abs(n) >= 1e6 ? (n / 1e6).toFixed(2).replace(/\.00$/, "") + "M" : Math.round(n / 1e3) + "k");
const cardName = c => NAMES[c.label] || `${SUIT_NAMES[c.color]} ${c.label}`;
const isWild = c => !c.color;

function buildDeck() {
  let id = 0; const d = [];
  for (const s of SUITS) {
    d.push({ id: "c" + id++, color: s, label: "0" });
    for (let n = 1; n <= 9; n++) for (let k = 0; k < 2; k++) d.push({ id: "c" + id++, color: s, label: String(n) });
    for (const a of ACTIONS[s]) d.push({ id: "c" + id++, color: s, label: a });
  }
  for (const w of WILDS) for (let k = 0; k < 4; k++) d.push({ id: "c" + id++, color: null, label: w });
  return shuffle(d); // 4 × (19 + 5) + 16 = 112 cards
}

/* ---------- setup ---------- */
function newGame(players, opts = {}) {
  const G = {
    v: 1, phase: "playing", round: 0, rounds: opts.rounds || CFG.rounds, seq: 0, fx: [], log: [],
    players: players.map((p, i) => ({ pid: p.pid, name: p.name, bot: !!p.bot, seat: i, cash: CFG.startCash, energy: CFG.startEnergy,
      hosp: 0, jail: 0, abroad: 0, bounty: 0, called: false, wins: 0 })),
    hands: {}, deck: [], discard: [], turn: 0, dir: 1, color: null, chain: 0,
    hasDrawn: false, extra: false, jailAsk: false, pending: null, catchable: null, deadline: 0, botAt: 0, roundEnd: null
  };
  startRound(G, Date.now());
  return G;
}

function startRound(G, now) {
  G.round++; G.phase = "playing"; G.deck = buildDeck(); G.discard = []; G.dir = 1; G.chain = 0;
  G.pending = null; G.catchable = null; G.roundEnd = null;
  for (const p of G.players) { G.hands[p.pid] = G.deck.splice(0, CFG.hand); Object.assign(p, { hosp: 0, jail: 0, abroad: 0, called: false, energy: CFG.startEnergy }); }
  let first = G.deck.findIndex(c => !isWild(c) && !NAMES[c.label]);
  const top = G.deck.splice(first, 1)[0];
  G.discard.push(top); G.color = top.color; G.chain = 1;
  G.turn = (G.round - 1) % G.players.length;
  fx(G, { type: "deal" });
  log(G, `Round ${G.round} of ${G.rounds}. ${cardName(top)} starts the pile.`);
  beginTurn(G, now, true);
}

/* ---------- small state ops ---------- */
function fx(G, e) { G.seq++; G.fx.push({ ...e, seq: G.seq }); if (G.fx.length > 12) G.fx.shift(); }
function log(G, text) { G.log.unshift(text); if (G.log.length > 40) G.log.pop(); }
const P = (G, pid) => G.players.find(p => p.pid === pid);
const idx = (G, pid) => G.players.findIndex(p => p.pid === pid);
const cur = G => G.players[G.turn];
const top = G => G.discard[G.discard.length - 1];
const nextIndex = (G, from, steps = 1) => ((from + G.dir * steps) % G.players.length + G.players.length) % G.players.length;
const targetable = p => p.hosp === 0 && p.abroad === 0;
function pay(from, to, amount) { const a = Math.max(0, Math.min(amount, from.cash)); from.cash -= a; if (to) to.cash += a; return a; }

function draw(G, pid, n) {
  const got = [];
  for (let i = 0; i < n; i++) {
    if (!G.deck.length) {
      const t = G.discard.pop(); G.deck = shuffle(G.discard); G.discard = [t];
      if (!G.deck.length) break;
    }
    got.push(G.deck.shift());
  }
  G.hands[pid].push(...got);
  if (got.length) fx(G, { type: "draw", pid, n: got.length });
  return got;
}

function legal(G, pid, card) {
  if (isWild(card)) return true;
  if (card.color !== G.color && card.label !== top(G).label) return false;
  if (COSTLY.includes(card.label)) {
    const me = P(G, pid);
    if (me.energy < CFG.cost) return false;
    if (!G.players.some(p => p.pid !== pid && targetable(p))) return false;
  }
  return true;
}

/* ---------- turns ---------- */
function beginTurn(G, now, fresh) {
  G.hasDrawn = false; G.extra = false; G.jailAsk = false;
  for (let guard = 0; guard < 40; guard++) {
    const p = cur(G);
    p.energy = Math.min(CFG.maxEnergy, p.energy + CFG.regen);
    if (p.hosp > 0) { p.hosp--; log(G, `${p.name} is in Hospital and misses the turn.`); fx(G, { type: "skip", pid: p.pid, why: "hosp" }); G.turn = nextIndex(G, G.turn); continue; }
    if (p.abroad > 0) {
      p.abroad--;
      const h = G.hands[p.pid], dumped = [];
      for (let k = 0; k < 2 && h.length > 1; k++) dumped.push(h.splice(rnd(h.length), 1)[0]);
      G.deck.push(...dumped);
      log(G, `${p.name} lands back in Torn and sells ${dumped.length} card${dumped.length === 1 ? "" : "s"} abroad.`);
      fx(G, { type: "land", pid: p.pid, n: dumped.length });
      G.turn = nextIndex(G, G.turn); continue;
    }
    if (p.jail > 0) {
      if (p.cash >= CFG.bail) { G.jailAsk = true; break; }
      p.jail--; log(G, `${p.name} sits in Jail.`); fx(G, { type: "skip", pid: p.pid, why: "jail" }); G.turn = nextIndex(G, G.turn); continue;
    }
    break;
  }
  G.deadline = now + CFG.turnMs;
  scheduleBot(G, now);
  fx(G, { type: "turn", pid: cur(G).pid });
}

function scheduleBot(G, now) { G.botAt = now + CFG.botMin + rnd(CFG.botMax - CFG.botMin); }

function endTurn(G, now, steps = 1) {
  G.turn = nextIndex(G, G.turn, steps);
  beginTurn(G, now);
}

/* ---------- effects ---------- */
function collectBounty(G, attacker, victim) {
  if (victim.bounty > 0) { attacker.cash += victim.bounty; log(G, `${attacker.name} collects the ${money(victim.bounty)} bounty on ${victim.name}.`); fx(G, { type: "cash", pid: attacker.pid }); victim.bounty = 0; }
}
function hit(G, kind, from, to) {
  // apply an attack-type effect from player `from` to player `to` (after reactions)
  if (kind === "ATK") { to.hosp = 1; log(G, `${from.name} put ${to.name} in Hospital.`); collectBounty(G, from, to); fx(G, { type: "hit", kind, from: from.pid, to: to.pid }); }
  if (kind === "JL") { to.jail = 2; log(G, `${to.name} got Busted by ${from.name}: 2 turns in Jail.`); collectBounty(G, from, to); fx(G, { type: "hit", kind, from: from.pid, to: to.pid }); }
  if (kind === "MUG") {
    const h = G.hands[to.pid]; let stole = null;
    if (h.length > 1) { stole = h.splice(rnd(h.length), 1)[0]; G.hands[from.pid].push(stole); }
    const got = pay(to, from, CFG.mug);
    log(G, `${from.name} mugged ${to.name} for ${money(got)}${stole ? " and a card" : ""}.`);
    collectBounty(G, from, to); fx(G, { type: "mug", from: from.pid, to: to.pid, amount: got });
  }
  if (kind === "+2" || kind === "+4") {
    const n = kind === "+2" ? 2 : 4; draw(G, to.pid, n);
    log(G, `${to.name} draws ${n} and loses the turn.`);
    if (kind === "+4") { const paid = pay(from, null, CFG.bounty); if (paid) { to.bounty += paid; log(G, `${from.name} puts a ${money(paid)} bounty on ${to.name}.`); } }
    fx(G, { type: "hit", kind, from: from.pid, to: to.pid });
  }
}

/* ---------- moves ---------- */
// Every move is { type, ... }. Returns an error string, or null when applied.
function act(G, pid, m, now = Date.now()) {
  if (G.phase !== "playing") return "The round isn't running.";
  const me = P(G, pid); if (!me) return "You're not in this game.";

  if (m.type === "react") {
    const pd = G.pending; if (!pd || pd.to !== pid) return "Nothing to react to.";
    return resolvePending(G, now, m.use);
  }
  if (m.type === "catch") {
    const t = G.catchable && P(G, G.catchable);
    if (!t || t.pid === pid || G.hands[t.pid].length !== 1) return "Too late.";
    draw(G, t.pid, 2); const got = pay(t, me, CFG.caught);
    G.catchable = null;
    log(G, `${me.name} caught ${t.name} without a TURNO! call: +2 cards and ${money(got)}.`);
    fx(G, { type: "caught", from: pid, to: t.pid });
    return null;
  }
  if (m.type === "turno") {
    const n = G.hands[pid].length;
    if (n > 2) return "Call TURNO! when you're down to your last cards.";
    me.called = true; if (G.catchable === pid) G.catchable = null;
    log(G, `${me.name} shouts TURNO!`); fx(G, { type: "turno", pid });
    return null;
  }

  if (cur(G).pid !== pid) return "It's not your turn.";
  if (G.pending) return "Waiting for a reaction.";

  if (G.jailAsk) {
    if (m.type === "bail") { pay(me, null, CFG.bail); me.jail = 0; G.jailAsk = false; log(G, `${me.name} paid ${money(CFG.bail)} bail.`); fx(G, { type: "cash", pid }); G.deadline = now + CFG.turnMs; scheduleBot(G, now); return null; }
    if (m.type === "stay") { me.jail--; G.jailAsk = false; log(G, `${me.name} sits in Jail.`); fx(G, { type: "skip", pid, why: "jail" }); endTurn(G, now); return null; }
    return "Decide on bail first.";
  }

  if (m.type === "draw") {
    if (G.hasDrawn) return "You already drew.";
    draw(G, pid, 1); G.hasDrawn = true;
    if (me.called && G.hands[pid].length > 2) me.called = false;
    G.deadline = Math.max(G.deadline, now + 12000); scheduleBot(G, now);
    return null;
  }
  if (m.type === "pass") {
    if (!G.hasDrawn && !G.extra) return "Draw a card first.";
    endTurn(G, now); return null;
  }
  if (m.type !== "play") return "Unknown move.";

  const hand = G.hands[pid], i = hand.findIndex(c => c.id === m.cardId);
  if (i < 0) return "That card isn't in your hand.";
  const card = hand[i];
  if (!legal(G, pid, card)) return "That card doesn't match.";
  let target = null;
  if (COSTLY.includes(card.label)) {
    target = P(G, m.target);
    if (!target || target.pid === pid || !targetable(target)) return "Pick someone you can reach.";
  }
  if (isWild(card) && !SUITS.includes(m.color)) return "Pick a color.";

  // TURNO! rule: going down to one card without calling makes you catchable
  hand.splice(i, 1);
  G.catchable = null;
  if (hand.length === 1 && !me.called) G.catchable = pid;
  if (hand.length !== 1) me.called = false;

  const prevTop = top(G), prevColor = G.color;
  G.discard.push(card);
  G.color = isWild(card) ? m.color : card.color;
  fx(G, { type: "play", pid, card, color: G.color });
  log(G, `${me.name} played ${cardName(card)}${isWild(card) ? ` → ${SUIT_NAMES[G.color]}` : ""}.`);

  // chain
  const before = G.chain;
  G.chain = card.label === "CH" ? G.chain + 3 : G.color === prevColor ? G.chain + 1 : 1;
  if (Math.floor(G.chain / 5) > Math.floor(before / 5)) { me.cash += CFG.chainPay; log(G, `Chain hits ${G.chain}! ${me.name} collects ${money(CFG.chainPay)}.`); fx(G, { type: "chain", pid, chain: G.chain }); }

  if (!hand.length) return winRound(G, pid, now);

  let steps = 1, stay = false;
  const L = card.label;
  if (COSTLY.includes(L)) {
    me.energy -= CFG.cost;
    const opts = reactOptions(G, target.pid, L);
    if (opts.length) { G.pending = { kind: L, from: pid, to: target.pid, opts, deadline: now + CFG.reactMs }; fx(G, { type: "threat", kind: L, from: pid, to: target.pid }); scheduleBot(G, now); return null; }
    hit(G, L, me, target);
  } else if (L === "+2" || L === "+4") {
    const victim = G.players[nextIndex(G, G.turn)];
    const opts = reactOptions(G, victim.pid, L);
    if (opts.length) { G.pending = { kind: L, from: pid, to: victim.pid, opts, deadline: now + CFG.reactMs }; fx(G, { type: "threat", kind: L, from: pid, to: victim.pid }); scheduleBot(G, now); return null; }
    hit(G, L, me, victim); steps = 2;
  } else if (L === "⇄") {
    G.dir *= -1; if (G.players.length === 2) steps = 2;
  } else if (L === "FLY") {
    me.abroad = 1; log(G, `${me.name} flies abroad. Untouchable until they land.`);
  } else if (L === "BB") {
    me.energy = Math.min(CFG.maxEnergy, me.energy + 25);
  } else if (L === "E+") {
    me.energy = Math.min(CFG.maxEnergy, me.energy + 50); stay = true; G.extra = true; G.hasDrawn = false;
    log(G, `${me.name} gets +50E and plays again.`);
  } else if (L === "XAN") {
    if (prevTop && prevTop.label === "XAN") { draw(G, pid, 3); me.hosp = 1; log(G, `${me.name} overdosed! Draws 3 and goes to Hospital.`); fx(G, { type: "od", pid }); }
    else me.energy = Math.min(CFG.maxEnergy, me.energy + 100);
  }
  if (stay) { G.deadline = now + CFG.turnMs; scheduleBot(G, now); return null; }
  endTurn(G, now, steps);
  return null;
}

function reactOptions(G, pid, kind) {
  const h = G.hands[pid], o = [];
  if (kind === "ATK" && h.some(c => c.label === "BB")) o.push("BB");
  if (h.some(c => c.label === "SH")) o.push("SH");
  return o;
}

function resolvePending(G, now, use) {
  const pd = G.pending; G.pending = null;
  const from = P(G, pd.from), to = P(G, pd.to), h = G.hands[to.pid];
  const spend = label => { const k = h.findIndex(c => c.label === label); if (k >= 0) G.discard.splice(G.discard.length - 1, 0, h.splice(k, 1)[0]); };
  let steps = 1;
  if (use === "BB" && pd.opts.includes("BB")) {
    spend("BB"); log(G, `${to.name} uses a Blood Bag. The attack does nothing.`); fx(G, { type: "react", pid: to.pid, use: "BB" });
  } else if (use === "SH" && pd.opts.includes("SH")) {
    spend("SH"); log(G, `${to.name} raises a Riot Shield! It bounces back to ${from.name}.`); fx(G, { type: "react", pid: to.pid, use: "SH" });
    if (pd.kind === "+2" || pd.kind === "+4") { const n = pd.kind === "+2" ? 2 : 4; draw(G, from.pid, n); log(G, `${from.name} draws ${n}.`); }
    else hit(G, pd.kind, to, from);
  } else {
    hit(G, pd.kind, from, to);
    if (pd.kind === "+2" || pd.kind === "+4") steps = 2;
  }
  if (!G.hands[from.pid].length) return winRound(G, from.pid, now);
  endTurn(G, now, steps);
  return null;
}

function winRound(G, pid, now) {
  const w = P(G, pid); let total = 0;
  for (const p of G.players) if (p !== w) total += pay(p, w, CFG.roundPay);
  w.wins++;
  log(G, `${w.name} empties their hand and takes ${money(total)} from the table!`);
  G.pending = null; G.catchable = null;
  G.phase = G.round >= G.rounds ? "over" : "roundEnd";
  G.roundEnd = { winner: pid, total, at: now, until: now + CFG.roundEndMs };
  fx(G, { type: "win", pid, total });
  return null;
}

/* ---------- timers + bots ---------- */
// Call regularly on the host. Resolves timeouts and plays for bots. Returns true when something changed.
function tick(G, now = Date.now()) {
  if (G.phase === "roundEnd") { if (now >= G.roundEnd.until) { startRound(G, now); return true; } return false; }
  if (G.phase !== "playing") return false;
  if (G.pending) {
    const t = P(G, G.pending.to);
    if (t.bot && now >= G.botAt) { resolvePending(G, now, botReact(G, t)); return true; }
    if (now >= G.pending.deadline) { resolvePending(G, now, "none"); return true; }
    return false;
  }
  // bots catch humans who forgot TURNO!
  if (G.catchable) {
    const t = P(G, G.catchable);
    const catcher = G.players.find(p => p.bot && p.pid !== t.pid);
    if (catcher && now >= G.botAt && RNG() < 0.5) { act(G, catcher.pid, { type: "catch" }, now); return true; }
  }
  const p = cur(G);
  if (p.bot && now >= G.botAt) { botTurn(G, p, now); return true; }
  if (now >= G.deadline) {
    if (G.jailAsk) act(G, p.pid, { type: "stay" }, now);
    else if (!G.hasDrawn && !G.extra) { act(G, p.pid, { type: "draw" }, now); act(G, p.pid, { type: "pass" }, now); }
    else act(G, p.pid, { type: "pass" }, now);
    log(G, `${p.name} ran out of time.`);
    return true;
  }
  return false;
}

function botReact(G, p) { return G.pending.opts.includes("SH") && RNG() < 0.85 ? "SH" : G.pending.opts.includes("BB") ? "BB" : "none"; }

function botTurn(G, p, now) {
  if (G.jailAsk) { act(G, p.pid, { type: p.cash >= 400000 ? "bail" : "stay" }, now); return; }
  const hand = G.hands[p.pid];
  if (hand.length === 2 && !p.called && RNG() < 0.8) act(G, p.pid, { type: "turno" }, now);
  const options = hand.filter(c => legal(G, p.pid, c) && c.label !== "SH" && !(c.label === "BB" && hand.length > 2));
  if (!options.length) {
    if (!G.hasDrawn && !G.extra) { act(G, p.pid, { type: "draw" }, now); return; } // look again next tick
    act(G, p.pid, { type: "pass" }, now); return;
  }
  // prefer attacks on the leader, then actions, then numbers; keep wilds for last
  const score = c => (COSTLY.includes(c.label) ? 5 : 0) + (["+2", "+4"].includes(c.label) ? 4 : 0) + (NAMES[c.label] ? 2 : 0) + (isWild(c) ? -3 : 0) + (c.color === G.color ? 1 : 0) + RNG();
  const card = options.sort((a, b) => score(b) - score(a))[0];
  const m = { type: "play", cardId: card.id };
  if (isWild(card)) { const counts = {}; hand.forEach(c => c.color && (counts[c.color] = (counts[c.color] || 0) + 1)); m.color = SUITS.slice().sort((a, b) => (counts[b] || 0) - (counts[a] || 0))[0]; }
  if (COSTLY.includes(card.label)) m.target = G.players.filter(q => q.pid !== p.pid && targetable(q)).sort((a, b) => (b.cash + b.bounty * 3) - (a.cash + a.bounty * 3))[0].pid;
  const err = act(G, p.pid, m, now);
  if (err) { if (!G.hasDrawn) act(G, p.pid, { type: "draw" }, now); else act(G, p.pid, { type: "pass" }, now); }
}

/* ---------- what each player may see ---------- */
function publicView(G) {
  return {
    v: G.v, phase: G.phase, round: G.round, rounds: G.rounds, seq: G.seq, fx: G.fx, log: G.log.slice(0, 20),
    players: G.players.map(p => ({ ...p, count: G.hands[p.pid].length })),
    turn: G.turn, dir: G.dir, top: top(G), under: G.discard.slice(-3, -1), color: G.color, chain: G.chain, deck: G.deck.length,
    hasDrawn: G.hasDrawn, extra: G.extra, jailAsk: G.jailAsk, deadline: G.deadline,
    pending: G.pending && { kind: G.pending.kind, from: G.pending.from, to: G.pending.to, opts: G.pending.opts, deadline: G.pending.deadline },
    catchable: G.catchable, roundEnd: G.roundEnd
  };
}
function canPlay(view, hand, pid, card) {
  // client-side mirror of legal(), used only to highlight cards
  if (view.phase !== "playing" || view.pending || view.jailAsk) return false;
  if (view.players[view.turn].pid !== pid) return false;
  if (isWild(card)) return true;
  if (card.color !== view.color && card.label !== view.top.label) return false;
  if (COSTLY.includes(card.label)) {
    const me = view.players.find(p => p.pid === pid);
    if (me.energy < CFG.cost) return false;
    if (!view.players.some(p => p.pid !== pid && p.hosp === 0 && p.abroad === 0)) return false;
  }
  return true;
}

const api = { CFG, SUITS, COSTLY, WILDS, NAMES, SUIT_NAMES, newGame, act, tick, publicView, canPlay, cardName, money, isWild,
  setRandom: f => { RNG = f; } };
if (typeof module !== "undefined") module.exports = api; else root.TurnoEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
