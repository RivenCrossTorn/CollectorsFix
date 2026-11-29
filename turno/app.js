/* Turno — interface, animations and online rooms. */
(() => {
"use strict";
const E = window.TurnoEngine;
const SB_URL = "https://ynxbcangavwfbyogwbpg.supabase.co";
const SB_KEY = "sb_publishable_ykexkIxj6Y4Xn4Em6QwvRQ_WW6e0l1i";

/* ---------------- small helpers ---------------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const LS = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  del: k => { try { localStorage.removeItem(k); } catch {} }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const EASE = "cubic-bezier(.2,.8,.2,1)";
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const money = E.money;

const SUIT = {
  crime: { hex: "#ff3355", ic: "i-mask", name: "Crime" }, travel: { hex: "#3d8bff", ic: "i-plane", name: "Travel" },
  cash: { hex: "#a6f03c", ic: "i-bag", name: "Cash" }, pharma: { hex: "#ffa41c", ic: "i-medkit", name: "Pharmacy" }
};
const ACT_IC = { ATK: "i-dagger", JL: "i-cuffs", MUG: "i-bag", "⇄": "i-swap", FLY: "i-plane", BB: "i-blood", "E+": "i-bolt", SH: "i-shield", XAN: "i-pill", CH: "i-chain" };
const RULE = {
  ATK: ["25E", "Put any player in Hospital. They skip their next turn and can't be targeted while there."],
  JL: ["25E", "Jail a player for 2 turns. On their turn they can pay $100k bail to walk out."],
  MUG: ["25E", "Steal one random card and $50k from any player."],
  "+2": ["Action", "The next player draws 2 and loses their turn."],
  "⇄": ["Action", "Play order reverses."],
  FLY: ["Action", "Skip your next turn, untouchable. When you land, 2 random cards are sold abroad (leave your hand)."],
  BB: ["Reaction", "When someone Attacks you, use it to cancel the attack. Played normally: +25E."],
  "E+": ["Action", "Gain 50 energy and play another card."],
  SH: ["Reaction", "When you're attacked, mugged, busted or ambushed: bounce it back at whoever played it."],
  XAN: ["Wild", "Pick the color and gain 100E. Played on top of another Xanax: overdose, draw 3 and go to Hospital."],
  "+4": ["Wild", "Pick the color. The next player draws 4, loses the turn, and you put a $100k bounty on them."],
  CH: ["Wild", "Pick the color and add 3 to the chain."]
};
const TINTS = [["#3a3220", "#f3c14e"], ["#3a2230", "#f0a6c8"], ["#1f2e3a", "#9cd6f5"], ["#2a2440", "#c4b5fd"], ["#21331f", "#b6e89a"], ["#3a2620", "#ffb48a"]];
const BOT_NAMES = ["Duke", "Leslie", "Fernando", "Scarface", "Bunny", "Mr. Mugsy", "Ms. Bail", "Big Al"];
const TIPS = ["Shuffling the deck…", "Bribing the dealer…", "Counting the bounties…", "Checking who's in Hospital…", "Hiding the Xanax…"];

const oMark = h => `<svg width="${(h * .53).toFixed(1)}" height="${h}" viewBox="10 4 80 152" aria-hidden="true"><use href="#o-mark"/></svg>`;
function cardHTML(c, w = 104, down = false) {
  const k = (w / 104).toFixed(3), wild = !c.color, col = wild ? "#f3f4f7" : SUIT[c.color].hex;
  const name = E.NAMES[c.label], text = !name || c.label === "+2" || c.label === "+4";
  const suitIc = wild ? "" : `<span class="ic ${SUIT[c.color].ic}"></span>`;
  return `<div class="card${wild ? " wild" : ""}${down ? " down" : ""}" style="--w:${w}px;--k:${k};--c:${col}">
    <div class="face front">
      <div class="corner tl">${esc(c.label)}${suitIc}</div><div class="corner br">${esc(c.label)}${suitIc}</div>
      <div class="mid">${text ? `<span class="num${c.label.length > 1 ? " two" : ""}">${esc(c.label)}</span>` : `<span class="ic big-ic ${ACT_IC[c.label]}"></span>`}</div>
      ${name ? `<div class="cname">${esc(name)}</div>` : ""}${E.COSTLY.includes(c.label) ? `<div class="cost">25E</div>` : ""}
    </div>
    <div class="face back">${oMark(Math.round(w * .3))}</div>
  </div>`;
}
const backHTML = w => `<div class="card down" style="--w:${w}px;--k:${(w / 104).toFixed(3)}"><div class="face front"></div><div class="face back">${w > 40 ? oMark(Math.round(w * .3)) : ""}</div></div>`;
const hash = s => [...String(s)].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) | 0, 7);

/* ---------------- sound (tiny, synthesized) ---------------- */
const Sound = {
  on: LS.get("turno_sound") !== "0", ctx: null,
  play(kind) {
    if (!this.on) return;
    try {
      this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
      const ctx = this.ctx, t = ctx.currentTime, g = ctx.createGain(); g.connect(ctx.destination);
      const tone = (f, d, type = "sine", vol = .08, at = 0) => { const o = ctx.createOscillator(), gg = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at);
        gg.gain.setValueAtTime(vol, t + at); gg.gain.exponentialRampToValueAtTime(.0001, t + at + d); o.connect(gg); gg.connect(ctx.destination); o.start(t + at); o.stop(t + at + d); };
      if (kind === "card") { const b = ctx.createBuffer(1, ctx.sampleRate * .06, ctx.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
        const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(); f.type = "highpass"; f.frequency.value = 1800; s.buffer = b; s.connect(f); f.connect(g); g.gain.value = .35; s.start(); }
      if (kind === "turn") { tone(660, .25, "sine", .05); tone(990, .35, "sine", .04, .09); }
      if (kind === "hit") { tone(120, .3, "triangle", .14); tone(80, .35, "sine", .1, .02); }
      if (kind === "cash") { tone(1320, .12, "square", .025); tone(1760, .2, "square", .02, .06); }
      if (kind === "win") { [523, 659, 784, 1047].forEach((f, i) => tone(f, .4, "triangle", .05, i * .09)); }
      if (kind === "chat") tone(880, .12, "sine", .03);
    } catch {}
  }
};

/* ---------------- app state ---------------- */
const app = {
  screen: null, net: null, view: null, hand: [], me: null, lastSeq: 0, picking: null, handEls: new Map(), selfFlown: new Set(),
  hideTop: null, chat: [], unread: 0, sideTab: "news", lobby: null, wasMyTurn: false, roundShown: null, timerIv: null
};

/* ---------------- screens ---------------- */
function setScreen(html) {
  const host = $("#screen"), old = host.querySelector(".screen:not(.out)");
  if (old) { old.classList.add("out"); setTimeout(() => old.remove(), 460); }
  host.insertAdjacentHTML("beforeend", html);
  return host.lastElementChild;
}
function topRight(html) { $("#topRight").innerHTML = html || ""; }

/* ---- menu ---- */
function showMenu(msg = "") {
  app.screen = "menu"; app.handEls.clear(); clearOverlay(); topRight(soundBtn());
  const name = LS.get("turno_name") || "", code = new URLSearchParams(location.search).get("room") || "";
  const floats = [[{ color: "crime", label: "ATK" }, "left:9%;top:22%;--r:-14deg", 0], [{ color: "travel", label: "7" }, "left:15%;top:62%;--r:9deg", -2],
    [{ label: "XAN" }, "right:11%;top:20%;--r:12deg", -4], [{ color: "cash", label: "MUG" }, "right:16%;top:60%;--r:-8deg", -1], [{ color: "pharma", label: "3" }, "left:4%;top:42%;--r:6deg;opacity:.55", -3]];
  let seats = +(LS.get("turno_seats") || 4);
  const el = setScreen(`<div class="screen">
    <div class="floaters" aria-hidden="true">${floats.map(([c, pos, d]) => `<div class="floater" style="${pos};animation-delay:${d}s">${cardHTML(c, 96)}</div>`).join("")}</div>
    <div class="menu">
      <div class="bigmark rise"><span>TURN</span>${oMark(122)}</div>
      <div class="rise d1 muted" style="font-size:13px;letter-spacing:.42em;text-transform:uppercase;margin-top:10px">The card game of Torn City</div>
      <div class="menu-grid">
        <form class="panel menu-card rise d2" id="createForm">
          <h2>Create a room</h2>
          <label><span class="label">Your name</span><input class="field" name="name" maxlength="20" required value="${esc(name)}" placeholder="RivenCross" autocomplete="nickname"></label>
          <div style="display:flex;flex-direction:column;gap:8px"><span class="label">Players</span>
            <div class="seg" role="group" aria-label="Players">${[4, 5, 6].map(n => `<button type="button" data-seats="${n}" aria-pressed="${n === seats}">${n} players</button>`).join("")}</div></div>
          <button class="btn primary" type="submit">Create room</button>
        </form>
        <form class="panel menu-card rise d3" id="joinForm">
          <h2>Join a room</h2>
          <label><span class="label">Your name</span><input class="field" name="name" maxlength="20" required value="${esc(name)}" placeholder="BellaTricks" autocomplete="nickname"></label>
          <label><span class="label">Room code</span><input class="field mono" name="code" maxlength="8" required value="${esc(code)}" placeholder="TRN-0000" style="letter-spacing:.12em;text-transform:uppercase"></label>
          <button class="btn" type="submit">Join room</button>
        </form>
      </div>
      <div class="rise d4" style="margin-top:18px;display:flex;align-items:center;gap:14px">
        <button class="btn" type="button" id="practice">Practice against bots</button>
        <span class="muted" style="font-size:13px">4 to 6 players · richest after 5 rounds runs the city</span>
      </div>
      <div class="err rise d5" id="menuErr" style="margin-top:12px">${esc(msg)}</div>
    </div></div>`);
  el.querySelectorAll("[data-seats]").forEach(b => b.onclick = () => { seats = +b.dataset.seats; LS.set("turno_seats", seats); el.querySelectorAll("[data-seats]").forEach(x => x.setAttribute("aria-pressed", x === b)); });
  const err = m => { el.querySelector("#menuErr").textContent = m; };
  const getName = f => { const n = f.name.value.trim().slice(0, 20); LS.set("turno_name", n); return n; };
  el.querySelector("#createForm").onsubmit = async ev => { ev.preventDefault(); const n = getName(ev.target); if (!n) return; await goOnline(net => net.create(n, seats), "Creating your room", err); };
  el.querySelector("#joinForm").onsubmit = async ev => { ev.preventDefault(); const n = getName(ev.target); const c = normCode(ev.target.code.value); if (!n || !c) return err("Type the room code."); await goOnline(net => net.join(c, n), "Joining " + c, err); };
  el.querySelector("#practice").onclick = async () => {
    const n = (el.querySelector("#createForm").name.value.trim() || "You").slice(0, 20); LS.set("turno_name", n);
    const net = new LocalNet(n, seats); app.net = net; app.me = net.me; app.chat = []; app.lastSeq = 0;
    await showLoading("Setting up the table", 2600);
    net.start();
  };
}
const normCode = v => { const d = String(v).toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/^TRN/, ""); return d ? "TRN-" + d.slice(0, 4) : ""; };
const soundBtn = () => `<button class="btn sm icon" id="soundBtn" type="button" aria-label="${Sound.on ? "Mute sounds" : "Turn sounds on"}" title="${Sound.on ? "Sound on" : "Sound off"}">${Sound.on ? "♪" : "–"}</button>`;
document.addEventListener("click", e => { if (e.target.closest("#soundBtn")) { Sound.on = !Sound.on; LS.set("turno_sound", Sound.on ? "1" : "0"); e.target.closest("#soundBtn").outerHTML = soundBtn(); } });

async function goOnline(fn, title, err) {
  const net = new OnlineNet(); app.net = net; app.chat = []; app.lastSeq = 0;
  const loading = showLoading(title, 2200);
  try { await fn(net); app.me = net.me; await loading; net.ready(); }
  catch (e) { console.error(e); await loading; app.net = null; showMenu(e.message || String(e)); }
}

/* ---- loading ---- */
function showLoading(title, ms) {
  app.screen = "loading"; app.loadingNow = true;
  const el = setScreen(`<div class="screen"><div class="loading">
    <div style="perspective:800px;display:flex;flex-direction:column;align-items:center;gap:18px">
      <div class="o3d"><svg width="120" height="190" viewBox="0 0 100 160" role="img" aria-label="Loading">
        <rect class="arc" x="20" y="20" width="60" height="120" rx="30" fill="none" stroke="#ff3355" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="16 100" stroke-dashoffset="-4.5" style="filter:drop-shadow(0 0 5px #ff3355)"/>
        <rect class="arc a2" x="20" y="20" width="60" height="120" rx="30" fill="none" stroke="#3d8bff" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="16 100" stroke-dashoffset="-29.5" style="filter:drop-shadow(0 0 5px #3d8bff)"/>
        <rect class="arc a3" x="20" y="20" width="60" height="120" rx="30" fill="none" stroke="#a6f03c" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="16 100" stroke-dashoffset="-54.5" style="filter:drop-shadow(0 0 5px #a6f03c)"/>
        <rect class="arc a4" x="20" y="20" width="60" height="120" rx="30" fill="none" stroke="#ffa41c" stroke-width="12" stroke-linecap="round" pathLength="100" stroke-dasharray="13 100" stroke-dashoffset="-79.5" style="filter:drop-shadow(0 0 5px #ffa41c)"/>
        <polygon class="arrowhead" points="44,14 38,38 20,19" fill="#ffa41c" stroke="#ffa41c" stroke-width="3" stroke-linejoin="round" style="filter:drop-shadow(0 0 5px #ffa41c)"/>
      </svg></div>
      <div class="oshadow"></div>
    </div>
    <div style="display:flex;flex-direction:column;align-items:center;gap:14px;width:320px">
      <div class="bebas" style="font-size:28px">${esc(title)}</div>
      <div style="width:100%;height:3px;border-radius:2px;background:rgba(255,255,255,.08);overflow:hidden"><div class="loadbar" style="--dur:${ms}ms"></div></div>
      <div id="tip" class="muted" style="font-size:13px;height:20px"></div>
    </div></div></div>`);
  let i = Math.floor(Math.random() * TIPS.length);
  const tip = () => { const t = el.querySelector("#tip"); if (t) t.innerHTML = `<span class="tip">${TIPS[i++ % TIPS.length]}</span>`; };
  tip(); const iv = setInterval(tip, 900);
  return sleep(ms).then(() => { clearInterval(iv); app.loadingNow = false; });
}

/* ---- lobby ---- */
function showLobby() {
  const L = app.lobby; if (!L) return;
  const net = app.net, isHost = net.isHost;
  if (app.screen !== "lobby") {
    app.screen = "lobby";
    topRight(`${soundBtn()}<button class="btn sm" id="leaveBtn" type="button">Leave</button>`);
    setScreen(`<div class="screen"><div class="lobby">
      <div style="display:flex;flex-direction:column;gap:18px;min-height:0">
        <div class="rise" style="display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap">
          <div><div class="label">Room</div><div class="bebas" style="font-size:52px;margin-top:4px">Waiting for players</div></div>
          <div style="display:flex;align-items:center;gap:10px"><span class="codebox" id="codeBox"></span><button class="btn" id="copyLink" type="button">Copy invite link</button></div>
        </div>
        <div class="muted rise d1" id="lobbyNote"></div>
        <div class="seats rise d2" id="seats"></div>
        <div class="rise d3" style="display:flex;gap:12px;align-items:center;margin-top:auto" id="lobbyActions"></div>
      </div>
      <div class="panel rise d2 chat" style="padding:18px;min-height:0">
        <div class="label" style="margin-bottom:10px">Room chat</div>
        <div class="chat-msgs" id="lobbyChat"></div>
        <form id="lobbyChatForm"><input class="field" name="t" maxlength="200" placeholder="Say something…" autocomplete="off"><button class="btn sm" type="submit">Send</button></form>
      </div>
    </div></div>`);
    $("#lobbyChatForm").onsubmit = ev => { ev.preventDefault(); const t = ev.target.t.value.trim(); if (t) { net.chat(t); ev.target.t.value = ""; } };
    $("#copyLink").onclick = async () => { const url = location.origin + location.pathname + "?room=" + L.code;
      try { await navigator.clipboard.writeText(url); toast("Invite link copied.", { ms: 2200 }); } catch { toast(url, { ms: 6000 }); } };
    renderChat();
  }
  $("#codeBox").textContent = L.code;
  const max = L.max, ps = L.players;
  $("#lobbyNote").textContent = `${ps.length} of ${max} seats taken · the game needs at least 4 players${isHost ? " (you can fill seats with bots)" : ""}.`;
  $("#seats").innerHTML = Array.from({ length: max }, (_, i) => {
    const p = ps[i];
    if (!p) return `<div class="panel seat empty"><span style="font-size:26px">+</span><span style="font-size:13px">Open seat</span></div>`;
    const t = TINTS[i % TINTS.length];
    return `<div class="panel seat"><div style="display:flex;align-items:center;justify-content:space-between">
      <span class="avatar" style="background:${t[0]};color:${t[1]}">${esc(p.name[0] || "?")}</span>
      ${p.pid === L.host ? `<span class="tag gold">Host</span>` : p.is_bot ? `<span class="tag">Bot</span>` : p.pid === app.me ? `<span class="tag">You</span>` : ""}</div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><b style="font-size:17px">${esc(p.name)}</b>
      ${isHost && p.pid !== app.me ? `<button class="btn sm" data-kick="${esc(p.pid)}" type="button">Remove</button>` : ""}</div></div>`;
  }).join("");
  $("#seats").querySelectorAll("[data-kick]").forEach(b => b.onclick = () => net.removePlayer(b.dataset.kick));
  $("#lobbyActions").innerHTML = isHost
    ? `<button class="btn" id="addBot" type="button" ${ps.length >= max ? "disabled" : ""}>Add a bot</button>
       <button class="btn primary" id="startGame" type="button" ${ps.length < 4 ? "disabled" : ""}>Start game</button>
       <span class="muted" style="font-size:13px">${ps.length < 4 ? `${4 - ps.length} more to start` : "Ready when you are"}</span>`
    : `<span class="muted">Waiting for the host to start the game…</span>`;
  if (isHost) { $("#addBot").onclick = () => net.addBot(); $("#startGame").onclick = () => net.start(); }
}

/* ---------------- table ---------------- */
function buildTable() {
  app.screen = "table"; app.handEls.clear(); app.lastSeq = app.view ? app.view.seq : 0; app.wasMyTurn = false;
  topRight(`<span class="chip">Room <b class="mono" id="roomChip"></b></span><span class="chip">Round <b class="mono" id="roundChip"></b></span>${soundBtn()}<button class="btn sm" id="leaveBtn" type="button">Leave</button>`);
  setScreen(`<div class="screen table">
    <div class="opps" id="opps"></div>
    <div class="middle">
      <div class="panel side" id="chainPanel"></div>
      <div class="piles">
        <button class="drawpile" id="drawPile" type="button" aria-label="Draw a card">${backHTML(124)}${backHTML(124)}${backHTML(124)}</button>
        <div class="dir"><span class="arrow" id="dirArrow">↻</span><span id="dirTxt">clockwise</span><span class="colordot" id="colorDot"></span><span id="colorTxt"></span></div>
        <div class="discard" id="discard"></div>
      </div>
      <div class="panel side chat" style="height:300px">
        <div class="tabs" role="tablist"><button type="button" role="tab" data-tab="news">Street news</button><button type="button" role="tab" data-tab="chat">Chat<i class="dot" id="unreadDot" hidden></i></button></div>
        <div class="log" id="newsList"></div>
        <div class="chat-msgs" id="chatList" hidden></div>
        <form id="chatForm" hidden><input class="field" name="t" maxlength="200" placeholder="Talk trash…" autocomplete="off"><button class="btn sm" type="submit">Send</button></form>
      </div>
    </div>
    <div class="bottom">
      <div class="panel me" id="mePanel"></div>
      <div class="handwrap"><div id="hand"></div></div>
      <div class="actions" id="actions"></div>
    </div>
    <div class="yourturn" id="yourTurn">Your turn</div>
  </div>`);
  const piles = $("#drawPile").querySelectorAll(".card");
  piles[0].style.transform = "translate(6px,6px) rotateY(180deg)"; piles[0].style.opacity = ".45";
  piles[1].style.transform = "translate(3px,3px) rotateY(180deg)"; piles[1].style.opacity = ".7";
  $("#drawPile").onclick = () => send({ type: "draw" });
  document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { app.sideTab = b.dataset.tab; if (app.sideTab === "chat") app.unread = 0; renderSide(); });
  $("#chatForm").onsubmit = ev => { ev.preventDefault(); const t = ev.target.t.value.trim(); if (t) { app.net.chat(t); ev.target.t.value = ""; } };
  clearInterval(app.timerIv); app.timerIv = setInterval(updateTimers, 250);
  renderSide();
}

function onState(view, hand) {
  if (!view) return;
  app.view = view; app.hand = hand || [];
  if (app.loadingNow) return;
  if (app.screen !== "table") buildTable();
  renderTable();
}

const meP = () => app.view.players.find(p => p.pid === app.me);
const isMyTurn = () => { const v = app.view; return v.phase === "playing" && v.players[v.turn].pid === app.me; };
const playerEl = pid => pid === app.me ? $("#mePanel") : document.querySelector(`.opp[data-pid="${CSS.escape(pid)}"]`);

function renderTable() {
  const v = app.view;
  $("#roomChip") && ($("#roomChip").textContent = app.net.code || "Practice");
  $("#roundChip") && ($("#roundChip").textContent = `${v.round} / ${v.rounds}`);

  // opponents, in turn order starting after me
  const meIdx = v.players.findIndex(p => p.pid === app.me), n = v.players.length;
  const others = Array.from({ length: n - 1 }, (_, i) => v.players[(meIdx + 1 + i) % n]);
  const opps = $("#opps");
  for (const el of [...opps.children]) if (!others.some(p => p.pid === el.dataset.pid)) el.remove();
  others.forEach((p, i) => {
    let el = opps.querySelector(`.opp[data-pid="${CSS.escape(p.pid)}"]`);
    if (!el) { el = document.createElement("div"); el.className = "panel opp rise"; el.dataset.pid = p.pid; el.style.animationDelay = i * .07 + "s"; opps.appendChild(el); el.onclick = () => onOppClick(p.pid); }
    const seat = v.players.indexOf(p), t = TINTS[seat % TINTS.length], turn = v.phase === "playing" && v.turn === seat;
    const tags = [];
    if (p.hosp) tags.push(`<span class="tag bad">In Hospital</span>`);
    if (p.jail) tags.push(`<span class="tag bad">Jail · ${p.jail}</span>`);
    if (p.abroad) tags.push(`<span class="tag blue">Abroad</span>`);
    if (p.bounty) tags.push(`<span class="tag gold">${money(p.bounty)} bounty</span>`);
    if (p.called && p.count <= 2) tags.push(`<span class="tag">TURNO!</span>`);
    if (v.catchable === p.pid) tags.push(`<button class="btn sm primary urge" data-catch="${esc(p.pid)}" type="button">Catch!</button>`);
    el.classList.toggle("turn", turn); el.classList.toggle("away", !!(p.abroad || p.hosp));
    const pick = app.picking, can = pick && !p.hosp && !p.abroad;
    el.classList.toggle("pick", !!can); el.classList.toggle("nopick", !!pick && !can);
    el.setAttribute("role", can ? "button" : "group"); el.tabIndex = can ? 0 : -1;
    const backs = Math.min(p.count, 5);
    el.innerHTML = `<div class="row">
        <span class="avatar" style="width:34px;height:34px;background:${t[0]};color:${t[1]};font-size:14px">${esc(p.name[0])}</span>
        <div style="flex:1;min-width:0"><div style="font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}${p.bot ? ` <span class="muted" style="font-weight:400;font-size:12px">bot</span>` : ""}</div>
          <div style="font-size:12px" class="muted">${p.count} card${p.count === 1 ? "" : "s"} · <span class="mono" style="color:#c9ced6">${money(p.cash)}</span></div></div>
        <div class="minibacks">${Array.from({ length: backs }, (_, k) => `<div style="position:absolute;left:${k * 5}px;transform:rotate(${(k - (backs - 1) / 2) * 7}deg)">${backHTML(22)}</div>`).join("")}</div>
      </div>
      <div class="row"><div class="bar energy"><i style="width:${p.energy / E.CFG.maxEnergy * 100}%"></i></div><span class="mono muted" style="font-size:11px">${p.energy}E</span></div>
      <div class="row" style="flex-wrap:wrap;gap:6px;min-height:22px">${tags.join("") || `<span class="muted" style="font-size:12px">${turn ? "Playing…" : ""}</span>`}</div>
      ${turn ? `<div class="timer"><i data-deadline="${v.deadline}"></i></div>` : ""}`;
    const cb = el.querySelector("[data-catch]"); if (cb) cb.onclick = e => { e.stopPropagation(); send({ type: "catch" }); };
  });

  // chain + pot
  const chainOn = v.chain % 5 || (v.chain ? 5 : 0);
  $("#chainPanel").innerHTML = `<div class="label">Chain</div>
    <div style="display:flex;align-items:baseline;gap:10px;margin-top:6px"><span class="bebas" style="font-size:46px">${v.chain}</span>
    <span class="tag" style="color:${SUIT[v.color].hex}">${SUIT[v.color].name}</span></div>
    <div class="chainsteps">${[1, 2, 3, 4, 5].map(k => `<i class="${k <= chainOn ? "on" : ""}"></i>`).join("")}</div>
    <div class="muted" style="font-size:12px;margin-top:10px">${5 - (v.chain % 5)} more ${SUIT[v.color].name} hit${5 - (v.chain % 5) === 1 ? "" : "s"} pays $50k</div>
    <div style="height:1px;background:var(--line);margin:14px 0"></div>
    <div style="display:flex;justify-content:space-between"><div><div class="label">Deck</div><div class="mono" style="font-size:18px;margin-top:4px">${v.deck}</div></div>
    <div style="text-align:right"><div class="label">Bounties</div><div class="mono" style="font-size:18px;margin-top:4px">${money(v.players.reduce((a, p) => a + p.bounty, 0))}</div></div></div>`;

  // direction + colour
  $("#dirArrow").style.transform = v.dir === 1 ? "none" : "scaleX(-1)";
  $("#dirTxt").textContent = v.dir === 1 ? "clockwise" : "counter";
  $("#colorDot").style.setProperty("--c", SUIT[v.color].hex);
  $("#colorTxt").textContent = SUIT[v.color].name;
  $("#drawPile").disabled = !(isMyTurn() && !v.hasDrawn && !v.extra && !v.pending && !v.jailAsk);

  // effects first (they decide which card is hidden while it flies)
  const fresh = (v.fx || []).filter(f => f.seq > app.lastSeq);
  const firstPaint = !app.handEls.size;
  if (!firstPaint) fresh.forEach(runFx);
  app.lastSeq = v.seq;
  renderDiscard();
  renderMe(); renderHand(firstPaint); renderActions(); renderSide();
  renderPrompts();
  if (isMyTurn() && !app.wasMyTurn && !firstPaint) { const y = $("#yourTurn"); y.classList.remove("go"); void y.offsetWidth; y.classList.add("go"); Sound.play("turn"); }
  app.wasMyTurn = isMyTurn();
  if (v.phase === "roundEnd" || v.phase === "over") showRoundEnd(); else if (app.roundShown) { app.roundShown = null; clearOverlay(); }
}

function renderDiscard() {
  const v = app.view, d = $("#discard");
  const cards = [...(v.under || []), v.top].filter(Boolean);
  d.innerHTML = cards.map((c, i) => { const r = (hash(c.id) % 14) - 7, last = i === cards.length - 1;
    return `<div style="position:absolute;inset:0;transform:rotate(${last ? r * .5 : r}deg);${last && app.hideTop === c.id ? "visibility:hidden" : ""}" ${last ? 'id="topCard"' : ""}>${cardHTML(c, 124)}</div>`; }).join("");
}

function renderMe() {
  const v = app.view, me = meP(); if (!me) return;
  const seat = v.players.indexOf(me), t = TINTS[seat % TINTS.length], el = $("#mePanel");
  el.classList.toggle("turn", isMyTurn());
  const tags = [];
  if (me.hosp) tags.push(`<span class="tag bad">In Hospital</span>`);
  if (me.jail) tags.push(`<span class="tag bad">Jail · ${me.jail}</span>`);
  if (me.abroad) tags.push(`<span class="tag blue">Abroad</span>`);
  if (me.bounty) tags.push(`<span class="tag gold">${money(me.bounty)} on your head</span>`);
  if (me.called && app.hand.length <= 2) tags.push(`<span class="tag">TURNO! called</span>`);
  el.innerHTML = `<div style="display:flex;align-items:center;gap:10px">
      <span class="avatar" style="width:36px;height:36px;background:${t[0]};color:${t[1]}">${esc(me.name[0])}</span>
      <div style="flex:1;min-width:0"><div style="font-weight:600;font-size:14px">${esc(me.name)}</div><div class="muted" style="font-size:12px">${isMyTurn() ? "Your turn" : "Waiting"}</div></div>
      <span class="mono" style="font-size:16px" id="myCash">${money(me.cash)}</span></div>
    <div style="display:flex;align-items:center;gap:10px"><div class="bar energy"><i style="width:${me.energy / E.CFG.maxEnergy * 100}%"></i></div><span class="mono muted" style="font-size:11px">${me.energy} / ${E.CFG.maxEnergy}E</span></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;min-height:22px">${tags.join("") || `<span class="muted" style="font-size:12px">${hintText()}</span>`}</div>
    ${isMyTurn() ? `<div class="timer"><i data-deadline="${v.deadline}"></i></div>` : ""}`;
}
function hintText() {
  const v = app.view;
  if (!isMyTurn()) return v.pending ? "Someone is deciding how to react…" : `${esc(v.players[v.turn].name)} is playing.`;
  if (v.jailAsk) return "You're in Jail.";
  if (v.extra) return "Energy Drink: play another card or end the turn.";
  if (v.hasDrawn) return "Play the card you drew, or end the turn.";
  return app.hand.some(c => E.canPlay(v, app.hand, app.me, c)) ? "Raised cards can be played." : "Nothing matches. Draw a card.";
}

/* hand: one element per card id, laid out in a 3D fan */
function renderHand(firstPaint) {
  const v = app.view, wrap = $("#hand"); if (!wrap) return;
  const ids = new Set(app.hand.map(c => c.id));
  for (const [id, el] of app.handEls) if (!ids.has(id)) {
    app.handEls.delete(id);
    if (app.selfFlown.has(id)) { el.remove(); continue; }
    el.style.transition = "transform .45s " + EASE + ", opacity .45s"; el.style.opacity = "0"; el.style.transform += " translateY(-60px) scale(.8)";
    setTimeout(() => el.remove(), 460);
  }
  const n = app.hand.length, mid = (n - 1) / 2, spread = Math.min(72, 720 / Math.max(n, 1)), tilt = Math.min(5, 34 / Math.max(n, 1));
  let newCount = 0;
  app.hand.forEach((c, i) => {
    let el = app.handEls.get(c.id);
    const off = i - mid, final = `translate(${off * spread}px, ${Math.abs(off) ** 1.5 * 3.2}px) rotate(${off * tilt}deg)`;
    const ok = E.canPlay(v, app.hand, app.me, c) && !app.picking;
    if (!el) {
      el = document.createElement("button"); el.type = "button"; el.className = "hc"; el.innerHTML = cardHTML(c, 104);
      el.dataset.id = c.id; el.onclick = () => onCardClick(c.id);
      el.onmousemove = e => { if (!el.classList.contains("ok") || still) return; const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        el.firstElementChild.style.transform = `translateY(-34px) rotateX(${12 - y * 14}deg) rotateY(${x * 16}deg) scale(1.1)`; };
      el.onmouseleave = () => { el.firstElementChild.style.transform = ""; };
      wrap.appendChild(el); app.handEls.set(c.id, el);
      el.style.transform = final; el.style.zIndex = i;
      dealIn(el, firstPaint ? i * 85 : newCount++ * 110);
    } else { el.style.transform = final; el.style.zIndex = i; wrap.appendChild(el); }
    el.classList.toggle("ok", ok); el.classList.toggle("no", isMyTurn() && !ok); el.classList.toggle("waiting", !isMyTurn());
    el.setAttribute("aria-label", `${c.color ? SUIT[c.color].name : "Wild"} ${E.NAMES[c.label] || c.label}${ok ? "" : " (can't play now)"}`);
  });
}
function dealIn(el, delay) {
  if (still) return;
  const pile = $("#drawPile"); if (!pile) return;
  const pr = pile.getBoundingClientRect(), er = el.getBoundingClientRect();
  const dx = pr.left + pr.width / 2 - (er.left + er.width / 2), dy = pr.top + pr.height / 2 - (er.top + er.height / 2);
  const final = el.style.transform;
  el.animate([{ transform: `translate(${dx}px, ${dy}px) ${final.replace(/rotate\([^)]*\)/, "rotate(0deg)")} scale(.85)`, opacity: 0 }, { opacity: 1, offset: .15 }, { transform: final }],
    { duration: 720, delay, easing: EASE, fill: "backwards" });
  el.firstElementChild.animate([{ transform: "rotateY(180deg)" }, { transform: "rotateY(180deg)", offset: .35 }, { transform: "rotateY(0deg)" }], { duration: 720, delay, easing: EASE, fill: "backwards" });
  setTimeout(() => Sound.play("card"), delay);
}

function onCardClick(id) {
  const v = app.view, c = app.hand.find(x => x.id === id); if (!c) return;
  const el = app.handEls.get(id);
  if (!E.canPlay(v, app.hand, app.me, c)) { if (el && !still) el.firstElementChild.animate([{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "translateX(0)" }], { duration: 300 });
    if (isMyTurn() && E.COSTLY.includes(c.label) && meP().energy < 25) toast("Not enough energy: you need 25E.", { ms: 2200 }); return; }
  if (E.isWild(c)) return pickColor(color => playCard(c, { color }));
  if (E.COSTLY.includes(c.label)) return startPicking(c);
  playCard(c, {});
}
function startPicking(c) {
  app.picking = { card: c };
  renderTable();
  toast(`Who gets the ${E.NAMES[c.label]}? Pick a player.`, { key: "pick", ms: 0, actions: [["Cancel", () => stopPicking()]] });
}
function stopPicking() { app.picking = null; dropToast("pick"); renderTable(); }
function onOppClick(pid) {
  if (!app.picking) return;
  const p = app.view.players.find(x => x.pid === pid); if (!p || p.hosp || p.abroad) return;
  const c = app.picking.card; app.picking = null; dropToast("pick");
  playCard(c, { target: pid });
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && app.picking) stopPicking(); if ((e.key === "Enter" || e.key === " ") && e.target.classList?.contains("opp")) onOppClick(e.target.dataset.pid); });

async function playCard(c, extra) {
  const el = app.handEls.get(c.id);
  if (el) { flyCard(el.firstElementChild.getBoundingClientRect(), c, false); app.selfFlown.add(c.id); }
  app.hand = app.hand.filter(x => x.id !== c.id);
  renderHand(false);
  Sound.play("card");
  const err = await send({ type: "play", cardId: c.id, ...extra });
  if (err) app.selfFlown.delete(c.id);
}

async function send(m) {
  if (!app.net) return "offline";
  const err = await app.net.send(m);
  if (err) toast(err, { ms: 2600, bad: true });
  return err;
}

/* fly a card from a rectangle to the discard pile, flipping from its back when it was hidden */
function flyCard(fromRect, card, fromBack) {
  const target = $("#discard"); if (!target) return;
  const tr = target.getBoundingClientRect();
  app.hideTop = card.id;
  const layer = $("#fly"); layer.insertAdjacentHTML("beforeend", cardHTML(card, 124)); const el = layer.lastElementChild;
  const sx = fromRect.width / 124, x0 = fromRect.left + fromRect.width / 2 - 62, y0 = fromRect.top + fromRect.height / 2 - 93;
  const x1 = tr.left, y1 = tr.top, r = (hash(card.id) % 14) * .5 - 3.5, dur = still ? 1 : 620;
  el.animate([
    { transform: `translate(${x0}px,${y0}px) scale(${sx}) rotateY(${fromBack ? 180 : 0}deg) rotateZ(0deg)` },
    { transform: `translate(${(x0 + x1) / 2}px,${Math.min(y0, y1) - 70}px) scale(1.12) rotateX(25deg) rotateY(${fromBack ? 90 : 0}deg) rotateZ(${r * 3}deg)`, offset: .5 },
    { transform: `translate(${x1}px,${y1}px) scale(1) rotateY(0deg) rotateZ(${r}deg)` }
  ], { duration: dur, easing: EASE, fill: "forwards" }).onfinish = () => {
    el.remove(); if (app.hideTop === card.id) { app.hideTop = null; const t = $("#topCard"); if (t) { t.style.visibility = ""; if (!still) t.animate([{ transform: t.style.transform + " scale(1.06)" }, { transform: t.style.transform }], { duration: 260, easing: EASE }); } }
  };
}
function flyBacks(fromEl, toEl, n) {
  if (!fromEl || !toEl || still) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect(), layer = $("#fly");
  for (let i = 0; i < Math.min(n, 4); i++) {
    layer.insertAdjacentHTML("beforeend", backHTML(44)); const el = layer.lastElementChild;
    const x0 = a.left + a.width / 2 - 22, y0 = a.top + a.height / 2 - 33, x1 = b.left + b.width / 2 - 22, y1 = b.top + b.height / 2 - 33;
    el.animate([{ transform: `translate(${x0}px,${y0}px) rotate(0deg)`, opacity: 1 }, { transform: `translate(${x1}px,${y1}px) rotate(${(i - 1) * 12}deg) scale(.6)`, opacity: .2 }],
      { duration: 560, delay: i * 90, easing: EASE, fill: "both" }).onfinish = () => el.remove();
  }
}
function floatText(el, text, color = "#f3f4f7") {
  if (!el) return; const r = el.getBoundingClientRect();
  const d = document.createElement("div"); d.className = "float-txt"; d.textContent = text; d.style.color = color;
  d.style.left = r.left + r.width / 2 + "px"; d.style.top = r.top + 10 + "px"; document.body.appendChild(d); setTimeout(() => d.remove(), 1700);
}
function shake(el) { if (!el || still) return; el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }

function runFx(f) {
  const v = app.view, name = pid => (v.players.find(p => p.pid === pid) || {}).name || "?";
  if (f.type === "play") {
    if (f.pid === app.me && app.selfFlown.has(f.card.id)) { app.selfFlown.delete(f.card.id); return; }
    const src = playerEl(f.pid);
    if (src) { const r = src.getBoundingClientRect(); flyCard({ left: r.left + r.width / 2 - 30, top: r.top + 10, width: 60, height: 90 }, f.card, f.pid !== app.me); setTimeout(() => Sound.play("card"), 300); }
  }
  if (f.type === "draw" && f.pid !== app.me) flyBacks($("#drawPile"), playerEl(f.pid), f.n);
  if (f.type === "hit") {
    const to = playerEl(f.to); shake(to); Sound.play("hit");
    floatText(to, { ATK: "HOSPITAL", JL: "BUSTED", "+2": "+2 CARDS", "+4": "+4 · BOUNTY" }[f.kind], "#ff8a9b");
    if (f.to === app.me) toast({ ATK: `${name(f.from)} put you in Hospital.`, JL: `${name(f.from)} got you Busted.`, "+2": `${name(f.from)} ambushed you: +2 cards.`, "+4": `${name(f.from)} hit you with a Bounty: +4 cards.` }[f.kind], { bad: true, ms: 3200 });
  }
  if (f.type === "mug") { const to = playerEl(f.to); shake(to); floatText(to, "−" + money(f.amount), "#ff8a9b"); floatText(playerEl(f.from), "+" + money(f.amount), "#c7f59a"); Sound.play("hit");
    if (f.to === app.me) toast(`${name(f.from)} mugged you for ${money(f.amount)}.`, { bad: true, ms: 3200 }); }
  if (f.type === "react") { floatText(playerEl(f.pid), f.use === "SH" ? "SHIELD!" : "BLOOD BAG", "#9cc3ff"); }
  if (f.type === "threat" && f.to !== app.me) floatText(playerEl(f.to), "TARGETED", "#ffd28a");
  if (f.type === "chain") { floatText($("#chainPanel"), `CHAIN ${f.chain}!`, "#f3f4f7"); Sound.play("cash"); }
  if (f.type === "cash") Sound.play("cash");
  if (f.type === "turno") floatText(playerEl(f.pid), "TURNO!", "#f3f4f7");
  if (f.type === "caught") { const to = playerEl(f.to); shake(to); floatText(to, "CAUGHT!", "#ff8a9b"); if (f.to === app.me) toast(`${name(f.from)} caught you without a TURNO! call.`, { bad: true, ms: 3200 }); }
  if (f.type === "od") { const to = playerEl(f.pid); shake(to); floatText(to, "OVERDOSE", "#ff8a9b"); }
  if (f.type === "land") floatText(playerEl(f.pid), "LANDED", "#9cc3ff");
  if (f.type === "skip") floatText(playerEl(f.pid), f.why === "hosp" ? "IN HOSPITAL" : "IN JAIL", "#8a919d");
  if (f.type === "win") Sound.play("win");
}

function renderActions() {
  const v = app.view, me = meP(), el = $("#actions"); if (!el || !me) return;
  const mine = isMyTurn();
  if (mine && v.jailAsk) {
    el.innerHTML = `<div class="panel" style="padding:12px 14px;font-size:13px">You're in Jail. Pay ${money(E.CFG.bail)} bail to play, or sit this turn out.</div>
      <button class="btn primary" id="bailBtn" type="button">Pay bail</button><button class="btn" id="stayBtn" type="button">Sit it out</button>`;
    $("#bailBtn").onclick = () => send({ type: "bail" }); $("#stayBtn").onclick = () => send({ type: "stay" }); return;
  }
  const canDraw = mine && !v.hasDrawn && !v.extra && !v.pending, canPass = mine && (v.hasDrawn || v.extra) && !v.pending;
  const canCall = v.phase === "playing" && app.hand.length <= 2 && app.hand.length > 0 && !me.called;
  el.innerHTML = `${canPass ? `<button class="btn" id="passBtn" type="button">End turn</button>` : `<button class="btn" id="drawBtn" type="button" ${canDraw ? "" : "disabled"}>Draw a card</button>`}
    <button class="btn primary turno-btn ${canCall && app.hand.length === 2 && mine ? "urge" : ""}" id="turnoBtn" type="button" ${canCall ? "" : "disabled"}>TURNO!</button>`;
  $("#drawBtn") && ($("#drawBtn").onclick = () => send({ type: "draw" }));
  $("#passBtn") && ($("#passBtn").onclick = () => send({ type: "pass" }));
  $("#turnoBtn").onclick = () => send({ type: "turno" });
}

function renderPrompts() {
  const v = app.view, pd = v.pending;
  if (pd && pd.to === app.me) {
    if (!document.querySelector('[data-key="react"]')) {
      const from = v.players.find(p => p.pid === pd.from).name;
      const what = { ATK: "attacking you", JL: "trying to get you Busted", MUG: "mugging you", "+2": "ambushing you (+2)", "+4": "putting a Bounty on you (+4)" }[pd.kind];
      const acts = pd.opts.map(o => [o === "SH" ? "Riot Shield" : "Blood Bag", () => { dropToast("react"); send({ type: "react", use: o }); }, true]);
      acts.push(["Take it", () => { dropToast("react"); send({ type: "react", use: "none" }); }]);
      toast(`${from} is ${what}!`, { key: "react", ms: 0, bad: true, actions: acts, sub: "React before the timer runs out.", deadline: pd.deadline });
    }
  } else dropToast("react");
  if (pd && pd.from === app.me && pd.to !== app.me) { if (!document.querySelector('[data-key="wait"]')) toast(`Waiting for ${v.players.find(p => p.pid === pd.to).name} to react…`, { key: "wait", ms: 0 }); }
  else dropToast("wait");
}

function renderSide() {
  const v = app.view; if (!$("#newsList")) return;
  document.querySelectorAll("[data-tab]").forEach(b => b.setAttribute("aria-selected", b.dataset.tab === app.sideTab));
  $("#newsList").hidden = app.sideTab !== "news"; $("#chatList").hidden = app.sideTab !== "chat"; $("#chatForm").hidden = app.sideTab !== "chat";
  $("#unreadDot").hidden = !app.unread || app.sideTab === "chat";
  if (v) {
    const list = $("#newsList"), lines = (v.log || []).slice(0, 14), key = lines.join("\n");
    if (list.dataset.h !== key) {
      const k = list.dataset.first != null ? lines.indexOf(list.dataset.first) : 0, fresh = k < 0 ? lines.length : k;
      list.innerHTML = lines.map((l, i) => `<div class="${i < fresh ? "new" : ""}" style="animation-delay:${i * .05}s">${esc(l)}</div>`).join("");
      list.dataset.h = key; list.dataset.first = lines[0] || "";
    }
  }
  renderChat();
}
function renderChat() {
  const html = app.chat.map((m, i) => (i === app.chat.length - 1 ? x => x.replace('class="msg', 'class="msg new') : x => x)(m.sys ? `<div class="msg sys">${esc(m.text)}</div>` : `<div class="msg"><b style="color:${m.color || "#f3f4f7"}">${esc(m.name)}</b>${esc(m.text)}</div>`)).join("") || `<div class="msg sys">No messages yet.</div>`;
  for (const id of ["#chatList", "#lobbyChat"]) { const el = $(id); if (el && el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; el.scrollTop = el.scrollHeight; } }
}
function pushChat(m) {
  if (m.pid) { const seat = app.view ? app.view.players.findIndex(p => p.pid === m.pid) : (app.lobby?.players || []).findIndex(p => p.pid === m.pid); m.color = TINTS[(seat < 0 ? 0 : seat) % TINTS.length][1]; }
  app.chat.push(m); if (app.chat.length > 80) app.chat.shift();
  if (app.screen === "table" && app.sideTab !== "chat" && m.pid !== app.me) { app.unread++; Sound.play("chat"); }
  renderSide(); renderChat();
}

function updateTimers() {
  const now = Date.now();
  document.querySelectorAll("[data-deadline]").forEach(i => { const left = +i.dataset.deadline - now; i.style.width = Math.max(0, Math.min(100, left / E.CFG.turnMs * 100)) + "%"; });
  document.querySelectorAll("[data-tdeadline]").forEach(i => { const left = +i.dataset.tdeadline - now; i.style.width = Math.max(0, Math.min(100, left / E.CFG.reactMs * 100)) + "%"; });
  const rc = $("#roundCount"); if (rc && app.view?.roundEnd) rc.textContent = Math.max(0, Math.ceil((app.view.roundEnd.until - now) / 1000));
}

/* ---------------- overlays + toasts ---------------- */
function clearOverlay() { $("#overlay").innerHTML = ""; }
function modal(html, onClose) {
  $("#overlay").innerHTML = `<div class="scrim">${html}</div>`;
  const s = $("#overlay .scrim");
  s.addEventListener("click", e => { if (e.target === s && onClose) { clearOverlay(); onClose(); } });
  return s;
}
function pickColor(cb) {
  const s = modal(`<div class="modal" role="dialog" aria-label="Pick a color" style="width:560px"><h2>Pick the color</h2>
    <div class="suitpick">${E.SUITS.map(k => `<button type="button" data-suit="${k}" style="--c:${SUIT[k].hex}"><span class="ic ${SUIT[k].ic}"></span>${SUIT[k].name}</button>`).join("")}</div>
    <button class="btn" type="button" id="cancelPick">Cancel</button></div>`, () => {});
  s.querySelectorAll("[data-suit]").forEach(b => b.onclick = () => { clearOverlay(); cb(b.dataset.suit); });
  s.querySelector("#cancelPick").onclick = clearOverlay;
}
function showRules() {
  const cards = [["crime", "ATK"], ["crime", "JL"], ["cash", "MUG"], ["cash", "+2"], ["travel", "⇄"], ["travel", "FLY"], ["pharma", "BB"], ["pharma", "E+"], [null, "SH"], [null, "XAN"], [null, "+4"], [null, "CH"]];
  const rules = [["The goal", "Match the top card by color or by symbol. Empty your hand to win the round and take $50k from everyone. After 5 rounds, the richest player runs the city."],
    ["Your turn", "Play one matching card, or draw one. After drawing you can play a matching card or end your turn."],
    ["Energy", "Everyone starts a round with 100E (max 150) and gets 10E back each turn. Attack, Busted and Mug cost 25E."],
    ["Cash", "Everyone starts with $500k. Mugs, bounties, bail, chains and round wins move money around."],
    ["Hospital, Jail, Abroad", "Players in any of them skip turns. Nobody in Hospital or abroad can be targeted. Jail lets you pay bail."],
    ["The chain", "Each card played in the same color as the last one grows the chain. Every 5th hit pays whoever lands it $50k. A new color resets it to 1."],
    ["TURNO!", "When you're about to go down to one card, hit TURNO! first. If you forget, anyone can catch you: you draw 2 and pay them $50k."]];
  const s = modal(`<div class="modal" role="dialog" aria-label="How to play" style="width:min(1120px,100%)">
    <div style="display:flex;align-items:center;justify-content:space-between"><h2>How to play Turno</h2><button class="btn sm" type="button" id="closeRules">Close</button></div>
    <div class="rulegrid">
      <div class="rulelist">${rules.map(([t, x]) => `<div><b>${t}</b><p>${x}</p></div>`).join("")}
        <div><b>Suits</b><p>${E.SUITS.map(k => `<span style="color:${SUIT[k].hex}">${SUIT[k].name}</span>`).join(" · ")} · numbers 0–9 in each, plus wild cards.</p></div></div>
      <div class="rulecards">${cards.map(([color, label]) => `<div style="display:flex;gap:14px;align-items:center">${cardHTML({ color, label }, 64)}
        <div><div style="display:flex;align-items:center;gap:8px"><b style="font-size:14px">${E.NAMES[label]}</b><span class="tag ${RULE[label][0] === "25E" ? "gold" : ""}">${RULE[label][0]}</span></div>
        <div style="font-size:12.5px;line-height:1.5;color:#9aa1ad;margin-top:3px">${RULE[label][1]}</div></div></div>`).join("")}</div>
    </div></div>`, () => {});
  s.querySelector("#closeRules").onclick = clearOverlay;
}
$("#rulesBtn").onclick = showRules;
document.addEventListener("keydown", e => { if (e.key === "Escape" && $("#overlay").innerHTML && !app.roundShown) clearOverlay(); });

function showRoundEnd() {
  const v = app.view, re = v.roundEnd; if (!re || app.roundShown === re.at) return;
  app.roundShown = re.at;
  const w = v.players.find(p => p.pid === re.winner), over = v.phase === "over";
  const ranked = [...v.players].sort((a, b) => b.cash - a.cash);
  const s = modal(`<div class="modal" role="dialog" aria-label="${over ? "Game over" : "Round over"}" style="width:520px">
    <div><div class="label">${over ? "Game over" : `Round ${v.round} of ${v.rounds}`}</div>
    <h2 style="margin-top:6px">${over ? `${esc(ranked[0].name)} runs the city` : `${esc(w.name)} wins the round`}</h2>
    <div class="muted" style="margin-top:6px">${esc(w.name)} emptied their hand and took ${money(re.total)} from the table.</div></div>
    <div class="ranking">${ranked.map((p, i) => `<div class="rank${i === 0 ? " first" : ""}" style="animation-delay:${i * .08}s"><span class="bebas" style="font-size:22px;width:22px">${i + 1}</span>
      <b style="flex:1">${esc(p.name)}</b><span class="muted" style="font-size:12px">${p.wins} round${p.wins === 1 ? "" : "s"}</span><span class="mono">${money(p.cash)}</span></div>`).join("")}</div>
    ${over ? `<button class="btn primary" type="button" id="backMenu">Back to the menu</button>` : `<div class="muted" style="font-size:13px">Next round in <span class="mono" id="roundCount">7</span>s</div>`}</div>`);
  if (over) s.querySelector("#backMenu").onclick = () => leave();
}

function toast(text, o = {}) {
  const host = $("#toasts");
  if (o.key) dropToast(o.key);
  const el = document.createElement("div"); el.className = "toast" + (o.bad ? " bad" : ""); if (o.key) el.dataset.key = o.key;
  el.innerHTML = `<span class="dot"></span><div style="flex:1"><div style="font-weight:600;font-size:14px">${esc(text)}</div>${o.sub ? `<div class="muted" style="font-size:12.5px">${esc(o.sub)}</div>` : ""}
    ${o.deadline ? `<div class="bar" style="margin-top:8px"><i data-tdeadline="${o.deadline}" style="background:#ff8a9b"></i></div>` : ""}</div>`;
  (o.actions || []).forEach(([label, fn, primary]) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn sm" + (primary ? " primary" : ""); b.textContent = label; b.onclick = fn; el.appendChild(b); });
  host.appendChild(el);
  if (o.ms !== 0) setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 360); }, o.ms || 2600);
  return el;
}
function dropToast(key) { document.querySelectorAll(`.toast[data-key="${key}"]`).forEach(el => { el.classList.add("out"); el.removeAttribute("data-key"); setTimeout(() => el.remove(), 360); }); }

/* ---------------- leaving ---------------- */
async function leave() {
  clearInterval(app.timerIv); clearOverlay(); document.querySelectorAll(".toast").forEach(t => t.remove());
  const net = app.net; app.net = null; app.view = null; app.lobby = null; app.picking = null;
  if (net) try { await net.leave(); } catch {}
  history.replaceState(null, "", location.pathname);
  showMenu();
}
document.addEventListener("click", e => {
  if (e.target.closest("#leaveBtn")) {
    const b = e.target.closest("#leaveBtn");
    if (app.screen === "table" && app.view?.phase !== "over" && b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Leave the game?"; b.classList.add("danger"); setTimeout(() => { if (b.isConnected) { b.dataset.confirm = ""; b.textContent = "Leave"; b.classList.remove("danger"); } }, 3000); return; }
    leave();
  }
});
$("#home").onclick = () => { if (app.screen === "menu") return; if (app.screen === "table" || app.screen === "lobby") $("#leaveBtn")?.click(); };

/* =====================================================================
   Practice: everything runs in this browser, against bots
   ===================================================================== */
const TAUNTS = {
  hit: ["Nothing personal.", "Enjoy the hospital food.", "That's what you get.", "Should've kept a Blood Bag."],
  hurt: ["Oh, it's on now.", "Remember this.", "Rude.", "I'll be back."],
  win: ["Too easy.", "Pay up.", "The city is mine.", "GG"],
  turno: ["TURNO!", "One left, watch me.", "Almost there…"]
};
class LocalNet {
  constructor(name, seats) {
    this.me = "me"; this.code = null; this.isHost = true;
    const bots = [...BOT_NAMES].sort(() => Math.random() - .5).slice(0, seats - 1);
    this.players = [{ pid: "me", name }, ...bots.map((b, i) => ({ pid: "bot" + i, name: b, bot: true }))];
  }
  start() {
    this.G = E.newGame(this.players);
    this.iv = setInterval(() => { if (E.tick(this.G)) this.pub(); }, 200);
    pushChat({ sys: true, text: "Practice table. The bots talk a lot." });
    this.pub();
  }
  pub() {
    const v = E.publicView(this.G);
    if (this.seq != null) for (const f of v.fx) if (f.seq > this.seq) this.banter(f);
    this.seq = v.seq;
    onState(v, this.G.hands.me.slice());
  }
  banter(f) {
    if (Math.random() > .35) return;
    const bot = pid => this.players.find(p => p.pid === pid && p.bot);
    let who = null, pool = null;
    if ((f.type === "hit" || f.type === "mug") && bot(f.from)) { who = bot(f.from); pool = TAUNTS.hit; }
    else if ((f.type === "hit" || f.type === "mug") && bot(f.to)) { who = bot(f.to); pool = TAUNTS.hurt; }
    else if (f.type === "win" && bot(f.pid)) { who = bot(f.pid); pool = TAUNTS.win; }
    else if (f.type === "turno" && bot(f.pid)) { who = bot(f.pid); pool = TAUNTS.turno; }
    if (who) setTimeout(() => pushChat({ pid: who.pid, name: who.name, text: pool[Math.floor(Math.random() * pool.length)] }), 700 + Math.random() * 1200);
  }
  async send(m) { const err = E.act(this.G, this.me, m); this.pub(); return err; }
  chat(text) {
    pushChat({ pid: "me", name: this.players[0].name, text });
    if (Math.random() < .5) { const b = this.players[1 + Math.floor(Math.random() * (this.players.length - 1))];
      setTimeout(() => pushChat({ pid: b.pid, name: b.name, text: ["lol", "Talk is cheap.", "Play your card.", "Says the one with 8 cards.", "Sure, sure."][Math.floor(Math.random() * 5)] }), 900 + Math.random() * 1400); }
  }
  ready() {}
  async leave() { clearInterval(this.iv); }
}

/* =====================================================================
   Online: rooms on Supabase. The host's browser runs the engine; everyone
   else sends moves (a row in turno_moves) and reads the public state
   (turno_rooms.state) and only their own hand (turno_hands, by RLS).
   ===================================================================== */
let SB = null;
function sb() {
  if (!SB) {
    if (!window.supabase) throw new Error("Couldn't load the online service. Check your connection.");
    SB = window.supabase.createClient(SB_URL, SB_KEY, { auth: { storageKey: "turno-auth", persistSession: true, autoRefreshToken: true } });
  }
  return SB;
}
class OnlineNet {
  async auth() {
    const c = sb();
    let { data: { session } } = await c.auth.getSession();
    if (!session) {
      const { data, error } = await c.auth.signInAnonymously();
      if (error) throw new Error(/anonymous/i.test(error.message) ? "Online rooms need anonymous sign-ins turned on in Supabase (Authentication → Sign In / Providers)." : error.message);
      session = data.session;
    }
    this.me = session.user.id;
  }
  async create(name, max) {
    await this.auth(); const c = sb();
    let code, error;
    for (let i = 0; i < 5; i++) {
      code = "TRN-" + String(1000 + Math.floor(Math.random() * 9000));
      ({ error } = await c.from("turno_rooms").insert({ code, host: this.me, max_players: max, status: "lobby" }));
      if (!error) break;
      if (!/duplicate|unique/i.test(error.message)) break;
    }
    if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? "Run the Turno SQL in Supabase first." : error.message);
    const { error: e2 } = await c.from("turno_players").insert({ room: code, pid: this.me, name, seat: 0 });
    if (e2) throw new Error(e2.message);
    await this.enter(code);
  }
  async join(code, name) {
    await this.auth(); const c = sb();
    const { data: room, error } = await c.from("turno_rooms").select("*").eq("code", code).maybeSingle();
    if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? "Run the Turno SQL in Supabase first." : error.message);
    if (!room) throw new Error(`There's no room ${code}.`);
    const { data: ps } = await c.from("turno_players").select("*").eq("room", code);
    if (!(ps || []).some(p => p.pid === this.me)) {
      if (room.status !== "lobby") throw new Error("That game has already started.");
      if ((ps || []).length >= room.max_players) throw new Error("That room is full.");
      const seat = Math.max(-1, ...(ps || []).map(p => p.seat)) + 1;
      const { error: e2 } = await c.from("turno_players").insert({ room: code, pid: this.me, name, seat });
      if (e2) throw new Error(e2.message);
    }
    await this.enter(code);
  }
  async enter(code) {
    const c = sb(); this.code = code; LS.set("turno_room", code);
    const [{ data: room }, { data: msgs }] = await Promise.all([
      c.from("turno_rooms").select("*").eq("code", code).single(),
      c.from("turno_chat").select("*").eq("room", code).order("id", { ascending: false }).limit(50)
    ]);
    this.room = room; this.isHost = room.host === this.me; this.view = room.state;
    await this.loadPlayers(true);
    (msgs || []).reverse().forEach(m => app.chat.push({ pid: m.pid, name: m.name, text: m.text }));
    if (this.isHost && room.status !== "lobby") {
      const { data: h } = await c.from("turno_hands").select("cards").eq("room", code).eq("pid", "__host").maybeSingle();
      if (h && h.cards) this.G = h.cards;
    }
    if (!this.isHost && room.state) {
      const { data: h } = await c.from("turno_hands").select("cards").eq("room", code).eq("pid", this.me).maybeSingle();
      this.hand = h ? h.cards : [];
    }
    let ch = c.channel("turno-" + code)
      .on("postgres_changes", { event: "*", schema: "public", table: "turno_players", filter: `room=eq.${code}` }, () => this.loadPlayers())
      .on("postgres_changes", { event: "*", schema: "public", table: "turno_rooms", filter: `code=eq.${code}` }, p => this.onRoom(p.new))
      .on("postgres_changes", { event: "*", schema: "public", table: "turno_hands", filter: `room=eq.${code}` }, p => { if (p.new && p.new.pid === this.me && !this.isHost) { this.hand = p.new.cards; this.emit(); } })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "turno_chat", filter: `room=eq.${code}` }, p => pushChat({ pid: p.new.pid, name: p.new.name, text: p.new.text }));
    if (this.isHost) ch = ch.on("postgres_changes", { event: "INSERT", schema: "public", table: "turno_moves", filter: `room=eq.${code}` }, p => this.hostMove(p.new));
    this.ch = ch.subscribe();
  }
  ready() {
    // called once the loading animation is done
    if (this.G) { this.loop(); this.emit(); }
    else if (this.room.state && this.room.status !== "lobby") this.emit();
    else { app.lobby = this.lobbyInfo(); showLobby(); }
  }
  lobbyInfo() { return { code: this.code, max: this.room.max_players, host: this.room.host, players: this.players || [] }; }
  async loadPlayers(quiet) {
    const { data } = await sb().from("turno_players").select("*").eq("room", this.code).order("seat");
    const gone = this.players && !(data || []).some(p => p.pid === this.me);
    this.players = data || [];
    if (gone && this.room.status === "lobby") { toast("You were removed from the room.", { bad: true }); return leave(); }
    if (!quiet && app.screen === "lobby") { app.lobby = this.lobbyInfo(); showLobby(); }
  }
  async onRoom(row) {
    if (!row || !row.code) { toast("The room was closed.", { bad: true }); return leave(); }
    const was = this.room?.status; this.room = row;
    if (this.isHost) return;
    if (row.state && row.status !== "lobby") {
      this.view = row.state;
      if (was === "lobby" && app.screen === "lobby") { await showLoading("Dealing the cards", 1800); }
      if (!this.hand) { const { data: h } = await sb().from("turno_hands").select("cards").eq("room", this.code).eq("pid", this.me).maybeSingle(); this.hand = h ? h.cards : []; }
      this.emit();
    }
  }
  emit() {
    if (this.isHost && this.G) return onState(E.publicView(this.G), this.G.hands[this.me].slice());
    if (this.view) onState(this.view, this.hand || []);
  }
  async addBot() {
    const used = new Set((this.players || []).map(p => p.name));
    const name = BOT_NAMES.find(n => !used.has(n)) || "Bot " + Math.floor(Math.random() * 99);
    const seat = Math.max(-1, ...(this.players || []).map(p => p.seat)) + 1;
    const { error } = await sb().from("turno_players").insert({ room: this.code, pid: "bot-" + Math.random().toString(36).slice(2, 8), name, is_bot: true, seat });
    if (error) toast(error.message, { bad: true });
  }
  async removePlayer(pid) { await sb().from("turno_players").delete().eq("room", this.code).eq("pid", pid); }
  async start() {
    if (!this.isHost) return;
    const ps = [...this.players].sort((a, b) => a.seat - b.seat);
    if (ps.length < 4) return toast("You need at least 4 players.", { bad: true });
    this.G = E.newGame(ps.map(p => ({ pid: p.pid, name: p.name, bot: p.is_bot })));
    await showLoading("Dealing the cards", 1800);
    await this.save();
    this.loop(); this.emit();
  }
  loop() { clearInterval(this.iv); this.iv = setInterval(() => { if (this.G && E.tick(this.G)) this.changed(); }, 250); }
  changed() { this.emit(); this.save(); }
  async save() {
    if (this.saving) { this.dirty = true; return; }
    this.saving = true; this.dirty = false;
    const G = this.G, c = sb(), view = E.publicView(G);
    const rows = G.players.filter(p => !p.bot).map(p => ({ room: this.code, pid: p.pid, cards: G.hands[p.pid], updated_at: new Date().toISOString() }));
    rows.push({ room: this.code, pid: "__host", cards: G, updated_at: new Date().toISOString() });
    try {
      const [r1, r2] = await Promise.all([
        c.from("turno_rooms").update({ state: view, status: G.phase === "over" ? "over" : "playing", updated_at: new Date().toISOString() }).eq("code", this.code),
        c.from("turno_hands").upsert(rows)
      ]);
      if (r1.error || r2.error) console.warn(r1.error || r2.error);
    } finally { this.saving = false; if (this.dirty) this.save(); }
  }
  hostMove(row) { if (!this.G || !row) return; const err = E.act(this.G, row.pid, row.move); if (!err) this.changed(); }
  async send(m) {
    if (this.isHost) { const err = E.act(this.G, this.me, m); if (!err) this.changed(); else this.emit(); return err; }
    const { error } = await sb().from("turno_moves").insert({ room: this.code, pid: this.me, move: m });
    return error ? error.message : null;
  }
  async chat(text) {
    const me = (this.players || []).find(p => p.pid === this.me);
    const { error } = await sb().from("turno_chat").insert({ room: this.code, pid: this.me, name: me ? me.name : "?", text: text.slice(0, 200) });
    if (error) toast(error.message, { bad: true });
  }
  async leave() {
    clearInterval(this.iv); LS.del("turno_room");
    if (this.ch) sb().removeChannel(this.ch);
    if (this.room && this.room.status === "lobby") {
      if (this.isHost) await sb().from("turno_rooms").delete().eq("code", this.code);
      else await sb().from("turno_players").delete().eq("room", this.code).eq("pid", this.me);
    }
  }
}

/* ---------------- boot ---------------- */
async function boot() {
  const saved = LS.get("turno_room");
  if (saved && window.supabase) {
    // come back to a room after a refresh
    try {
      const net = new OnlineNet(); app.net = net; await net.auth();
      const { data } = await sb().from("turno_players").select("pid").eq("room", saved).eq("pid", net.me).maybeSingle();
      if (data) { const loading = showLoading("Back to " + saved, 1500); await net.enter(saved); app.me = net.me; await loading; net.ready(); return; }
    } catch (e) { console.warn(e); }
    LS.del("turno_room"); app.net = null;
  }
  showMenu();
}
boot();
})();
