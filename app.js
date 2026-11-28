/* Atlas — Bella & Riven Ventures
   Static site: talks to api.torn.com with each person's own key (kept in her browser only)
   and to Supabase for the shared data (money, stock, goals, flights, rent). */
(() => {
"use strict";

const SB_URL = "https://ynxbcangavwfbyogwbpg.supabase.co";
const SB_KEY = "sb_publishable_ykexkIxj6Y4Xn4Em6QwvRQ_WW6e0l1i";
const sb = window.supabase.createClient(SB_URL, SB_KEY);

const $app = document.getElementById("app");
const LS = {
  get(k){ try { return localStorage.getItem(k); } catch { return null; } },
  set(k,v){ try { localStorage.setItem(k,v); } catch {} },
  del(k){ try { localStorage.removeItem(k); } catch {} }
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = n => (n < 0 ? "−$" : "$") + Math.round(Math.abs(n || 0)).toLocaleString("en-US");
const nowTs = () => Math.floor(Date.now() / 1000);
const KIND_LABEL = { bazaar_sale: "Bazaar", im_sale: "Item Market", mug: "Mugged", receive: "Received" };
// Collector's Fix's own accounts. Items moved between them are always Collector's Fix stock, never a supplier's.
const TEAM = { 4572145: "RivenCross", 4546045: "BellaTricks" };
const isTeam = id => id != null && (TEAM[+id] !== undefined || state.profiles.some(p => +p.torn_id === +id));

let session = null;
let state = { suppliers: [], lots: [], shares: [], profiles: [], stock: [], events: [], settings: {} };

/* ---------------- Torn API ---------------- */
const tornKey = () => (LS.get("cf_torn_key") || "").trim();

async function torn(path, params = {}) {
  const key = tornKey();
  if (!key) throw new Error("Add your Torn API key in Settings first.");
  const u = new URL("https://api.torn.com" + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("key", key);
  u.searchParams.set("comment", "Atlas");
  const r = await fetch(u);
  if (!r.ok) throw new Error(`Torn API HTTP ${r.status}`);
  const j = await r.json();
  if (j.error) {
    const what = params.selections || path.replace(/^\/(v2\/)?/, "").replace(/\/$/, "");
    const hint = j.error.code === 16 ? ` — the key is missing the "${what}" permission` : "";
    throw new Error(`Torn API error ${j.error.code} on ${what}: ${j.error.error}${hint}`);
  }
  return j;
}

async function tornItems() {
  const stamp = new Date().toISOString().slice(0, 10);
  try { const c = JSON.parse(LS.get("cf_items") || "null"); if (c && c.stamp === stamp) return c.items; } catch {}
  const j = await torn("/torn/", { selections: "items" });
  const items = {};
  for (const [id, it] of Object.entries(j.items || {})) items[id] = { name: it.name, type: it.type, value: it.market_value };
  LS.set("cf_items", JSON.stringify({ stamp, items }));
  return items;
}

async function logTypes() {
  try { const c = JSON.parse(LS.get("cf_logtypes5") || "null"); if (c) return c; } catch {}
  let list = [];
  try {
    const j = await torn("/v2/torn/logtypes");
    list = Array.isArray(j.logtypes) ? j.logtypes
      : Object.entries(j.logtypes || {}).map(([id, t]) => ({ id: +id, title: typeof t === "string" ? t : t.title }));
  } catch {}
  const pick = re => list.filter(t => re.test(t.title || "")).map(t => +t.id);
  const ids = {
    bazaar: pick(/^bazaar sell$/i), im: pick(/^item market sell$/i),
    receive: pick(/^item receive$/i), mug: pick(/mug/i),
    im_buy: pick(/^item market buy$/i), bazaar_buy: pick(/^bazaar buy$/i),
    abroad_buy: pick(/abroad.*buy|buy.*abroad|travel.*buy/i), shop_buy: pick(/shop buy/i).filter(id => !list.find(t => +t.id === id && /abroad/i.test(t.title))),
    money_send: pick(/^money send$/i), money_receive: pick(/^money receive$/i)
  };
  if (!ids.bazaar.length) ids.bazaar = [1221];
  if (!ids.im.length) ids.im = [1113];
  if (!ids.receive.length) ids.receive = [4103];
  // Known Torn log type ids, used whenever the title lookup is missing or failed.
  const KNOWN = { bazaar: [1226, 1221], im: [1113], receive: [4103], mug: [8156], im_buy: [1112], bazaar_buy: [1225, 1220],
    abroad_buy: [4201], shop_buy: [4200], money_send: [4800], money_receive: [4810] };
  for (const [k, v] of Object.entries(KNOWN)) ids[k] = [...new Set([...(ids[k] || []), ...v])];
  if (list.length) LS.set("cf_logtypes5", JSON.stringify(ids));
  return ids;
}

// v2 /user/inventory answers { inventory: { items: [...], timestamp } }; older shapes kept just in case.
function invItems(j) {
  const v = j?.inventory?.items ?? j?.items ?? j?.inventory;
  return Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : [];
}
function itemsOf(d) {
  let it = Array.isArray(d.items) ? d.items : (d.item != null ? [{ id: d.item, qty: d.quantity ?? d.qty ?? 1 }] : []);
  return it.map(i => ({ id: +(i.id ?? i.item), qty: Number(i.qty ?? i.quantity ?? i.amount ?? 1) }));
}

function parseLog(hash, e, ids, me, names) {
  const d = e.data || {};
  const rows = [];
  let kind = null;
  if (ids.bazaar.includes(e.log)) kind = "bazaar_sale";
  else if (ids.im.includes(e.log)) kind = "im_sale";
  else if (ids.receive.includes(e.log)) kind = "receive";
  else if (ids.mug.includes(e.log) || /mug/i.test(e.title || "")) kind = "mug";
  else for (const k of ["im_buy", "bazaar_buy", "abroad_buy", "shop_buy", "money_send", "money_receive"]) if ((ids[k] || []).includes(e.log)) { kind = k; break; }
  if (!kind) return rows;
  const base = { account_id: me, kind, ts: e.timestamp, raw: e };

  if (kind === "mug") {
    const attacker = d.attacker ?? d.attacker_id ?? d.mugger;
    const defender = d.defender ?? d.defender_id ?? d.target;
    let victim;
    if (attacker != null) victim = +attacker !== me;
    else if (defender != null) victim = +defender === me;
    else victim = /(receive|defend|mugged|victim|lose|lost)/i.test(e.title || "");
    const amt = Number(d.money_mugged ?? d.money_lost ?? d.mugged ?? d.money ?? d.amount ?? d.value ?? 0);
    if (!victim || !amt) return rows;
    rows.push({ ...base, id: `${hash}:0`, qty: 0, gross: amt, net: amt, fee: 0, counterparty_id: attacker != null ? +attacker : null });
    return rows;
  }

  if (kind === "money_send" || kind === "money_receive") {
    const amt = Number(d.money ?? d.amount ?? d.value ?? d.cash ?? 0);
    const other = kind === "money_send" ? (d.receiver ?? d.receiver_id ?? d.target ?? d.user) : (d.sender ?? d.sender_id ?? d.user ?? d.from);
    if (!amt) return rows;
    rows.push({ ...base, id: `${hash}:0`, qty: 0, gross: amt, net: amt, fee: 0, counterparty_id: other != null ? +other : null });
    return rows;
  }

  const items = itemsOf(d);
  const totalQty = items.reduce((s, i) => s + i.qty, 0) || 1;
  if (kind === "receive") {
    const from = d.sender ?? d.sender_id ?? d.user ?? d.from;
    items.forEach((i, n) => rows.push({ ...base, id: `${hash}:${n}`, item_id: i.id, item_name: names[i.id]?.name || `Item #${i.id}`,
      qty: i.qty, gross: 0, fee: 0, net: 0, counterparty_id: from != null ? +from : null }));
    return rows;
  }
  const gross = Number(d.cost_total ?? d.total_cost ?? (d.cost_each != null ? d.cost_each * totalQty : (d.cost ?? d.price ?? 0)));
  const fee = d.fee != null ? Number(d.fee) : (kind === "im_sale" ? Math.round(gross * 0.05) : 0);
  const buyer = d.buyer ?? d.buyer_id ?? (d.seller ? d.seller : null) ?? null; // buyer on sales, seller on purchases
  items.forEach((i, n) => {
    const share = i.qty / totalQty;
    const g = Math.round(gross * share), f = Math.round(fee * share);
    rows.push({ ...base, id: `${hash}:${n}`, item_id: i.id, item_name: names[i.id]?.name || `Item #${i.id}`,
      qty: i.qty, gross: g, fee: f, net: g - f, counterparty_id: buyer != null ? +buyer : null });
  });
  return rows;
}

/* Generic money log (rehab, bounties, missions, crimes, wages, points, stocks…).
   item_name keeps "category::label" so the statement can show both without extra columns. */
function parseCash(e, kind, me, names) {
  const d = e.data || {}, title = e.details?.title || e.title || "Money", cat = e.details?.category || "";
  const num = v => Number(String(v ?? "").replace(/,/g, "")) || 0;
  let amt = 0;
  for (const k of ["cost_total", "total_cost", "cost", "money_gained", "money_lost", "money_mugged", "money", "worth", "pay", "wage", "winnings", "reward", "payout", "value", "bounty_reward"]) {
    if (d[k] != null && num(d[k])) { amt = num(d[k]); break; }
  }
  if (!amt && !/^stock/i.test(title) && d.amount != null) amt = num(d.amount);
  if (/^stock sell/i.test(title) && d.fees) amt -= num(d.fees);
  if (!amt) return null;
  const itemId = d.item ?? (Array.isArray(d.items) && d.items[0] ? (d.items[0].id ?? d.items[0].item) : null);
  const bits = [];
  if (itemId != null && names[itemId]) bits.push(names[itemId].name);
  if (d.crime_action) bits.push(d.crime_action);
  if (d.target) bits.push(`player #${d.target}`);
  if (d.reason) bits.push(String(d.reason).replace(/<[^>]+>/g, "").replace(/^\s*:\s*/, "").trim());
  const other = d.sender ?? d.receiver ?? d.target ?? d.attacker ?? d.user ?? null;
  return { id: `${e.id ?? e.hash ?? title + e.timestamp}:c`, account_id: me, kind, ts: +e.timestamp,
    item_id: null, item_name: `${cat}::${title}${bits.length ? " · " + bits.join(" · ") : ""}`.slice(0, 300),
    qty: 0, gross: Math.abs(amt), fee: 0, net: Math.abs(amt), counterparty_id: other != null && /^\d+$/.test(String(other)) ? +other : null, raw: e };
}

/* ---------------- Sync ---------------- */
async function sync(statusEl, opts = {}) {
  const say = (m, c) => { if (statusEl) { statusEl.textContent = m; statusEl.className = "status" + (c ? " " + c : ""); } };
  say("Connecting to Torn…");
  const [ids, names] = await Promise.all([logTypes(), tornItems()]);
  const warnings = [];
  const basic = await torn("/user/", { selections: "basic" });
  Object.assign(basic, await torn("/user/", { selections: "money" }));
  // Stock market holdings, valued at today's share price. Optional: needs the "stocks" permission (user + torn).
  let stocks = null;
  try {
    const mine = await torn("/user/", { selections: "stocks" }).catch(e => { throw new Error(e.message.replace(/on stocks/, "on stocks (User column)").replace(/"stocks" permission/, '"stocks" permission in the USER column')); });
    const market = await torn("/torn/", { selections: "stocks" }).catch(e => { throw new Error(e.message.replace(/on stocks/, "on stocks (Torn column)").replace(/"stocks" permission/, '"stocks" permission in the TORN column')); });
    const list = Object.values(mine.stocks || {}).map(h => {
      const m = (market.stocks || {})[h.stock_id] || {};
      const shares = Number(h.total_shares) || 0, price = Number(m.current_price) || 0;
      return { id: +h.stock_id, acronym: m.acronym || "", name: m.name || `Stock #${h.stock_id}`, shares, price, value: Math.round(shares * price) };
    }).filter(h => h.shares > 0);
    stocks = { list, value: list.reduce((a, h) => a + h.value, 0) };
  } catch (e) { console.warn("stocks", e); stocks = { error: e.message }; warnings.push("stocks: " + e.message); }
  const me = +basic.player_id;
  const { data: prof } = await sb.from("profiles").select("*").eq("user_id", session.user.id).maybeSingle();
  const trackStart = Number(state.settings.tracking_start) || (nowTs() - 3 * 86400);
  let from = Math.max(trackStart, (prof?.torn_id === me ? prof.last_log_ts : 0) - 120);
  const backfillKey = "cf_backfill_money4_" + me;
  if (!LS.get(backfillKey)) from = trackStart; // first sync since the Money tab: read purchases and transfers from the start
  const to = nowTs();

  // logs, newest first, 100 per page
  // Torn silently returns an empty log when more than 10 log types are asked at once, so ask in groups of 10.
  const all = new Map();
  const typeIds = [...new Set(Object.values(ids).flat())];
  for (let g = 0; g < typeIds.length; g += 10) {
    const typeList = typeIds.slice(g, g + 10).join(",");
    let upper = to;
    for (let page = 0; page < 40; page++) {
      const j = await torn("/user/", { selections: "log", log: typeList, from, to: upper });
      const entries = Object.entries(j.log || {});
      let added = 0, oldest = Infinity;
      for (const [h, e] of entries) { if (!all.has(h)) { all.set(h, e); added++; } oldest = Math.min(oldest, e.timestamp); }
      say(`Reading logs… ${all.size} entries`);
      if (entries.length < 100 || added === 0 || oldest <= from) break;
      upper = oldest;
    }
  }
  const rows = [];
  for (const [h, e] of all) rows.push(...parseLog(h, e, ids, me, names));
  // Every other money movement: Torn's "Money outgoing" (14) and "Money incoming" (17) log categories.
  const known = new Set(Object.values(ids).flat().map(Number));
  let cashCount = 0, cashWarn = "";
  for (const [cat, kind] of [[14, "cash_out"], [17, "cash_in"]]) {
    let upper = to;
    try {
      for (let page = 0; page < 40; page++) {
        const j = await torn("/v2/user/log", { cat, from, to: upper, limit: 100 });
        const list = Array.isArray(j.log) ? j.log : Object.values(j.log || {});
        for (const e of list) {
          const typeId = +(e.details?.id ?? e.log);
          if (known.has(typeId)) continue; // already read above with full detail
          const row = parseCash(e, kind, me, names);
          if (row) { rows.push(row); cashCount++; }
        }
        say(`Reading money logs… ${cashCount}`);
        if (list.length < 100) break;
        const oldest = Math.min(...list.map(e => +e.timestamp));
        if (!(oldest > from) || oldest >= upper) break;
        upper = oldest - 1;
      }
    } catch (e) { cashWarn = "other money logs: " + e.message; }
  }
  const cnt = k => rows.filter(r => k.includes(r.kind)).length;
  const readNote = `read ${cnt(["bazaar_sale", "im_sale"])} sales, ${cnt(["im_buy", "bazaar_buy", "abroad_buy", "shop_buy"])} purchases, ${cnt(["money_send", "money_receive"])} money transfers, ${cnt(["cash_in", "cash_out"])} other money moves, ${cnt(["receive"])} items received`;
  if (cashWarn) warnings.push(cashWarn);
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await sb.from("events").upsert(rows.slice(i, i + 200), { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error("Saving events: " + error.message + (/kind_check/.test(error.message) ? " — run the newest SQL for the Money tab in Supabase" : ""));
  }

  LS.set(backfillKey, "1");
  // stock snapshot: bazaar + item market + inventory for the items we care about
  say("Counting stock…");
  const stock = new Map();
  const add = (id, name, field, q, price) => {
    id = +id; if (!id) return;
    const s = stock.get(id) || { account_id: me, item_id: id, item_name: name || names[id]?.name || `Item #${id}`, bazaar_qty: 0, im_qty: 0, inv_qty: 0 };
    s[field] += Number(q) || 0; if (price != null) s.bazaar_price = Number(price) || 0; stock.set(id, s);
  };
  try {
    const bz = await torn("/user/", { selections: "bazaar" });
    for (const b of (bz.bazaar || [])) add(b.ID ?? b.id, b.name, "bazaar_qty", b.quantity ?? b.amount, b.price);
  } catch (e) { console.warn("bazaar", e); }
  try {
    const im = await torn("/v2/user/itemmarket");
    for (const l of (im.itemmarket || [])) add(l.item?.id ?? l.item_id ?? l.id, l.item?.name, "im_qty", l.amount ?? l.quantity ?? 1);
  } catch (e) { console.warn("itemmarket", e); }
  const lotKinds = ["bazaar_sale", "im_sale", "receive"];
  const relevant = new Set([...state.events, ...rows].filter(r => lotKinds.includes(r.kind) && +r.ts >= trackStart).map(r => r.item_id).concat([...stock.keys()]).filter(Boolean));
  const cats = new Set([...relevant].map(id => names[id]?.type).filter(Boolean));
  for (const cat of cats) {
    try {
      const inv = await torn("/v2/user/inventory", { cat });
      for (const it of invItems(inv)) if (relevant.has(+it.id)) add(it.id, it.name, "inv_qty", it.amount ?? it.quantity);
    } catch (e) { console.warn("inventory", cat, e); }
  }
  await sb.from("stock").delete().eq("account_id", me);
  if (stock.size) {
    const rowsS = [...stock.values()].map(s => ({ ...s, updated_at: new Date().toISOString() }));
    let { error } = await sb.from("stock").insert(rowsS);
    if (error && /bazaar_price/.test(error.message)) { // database not updated yet: save without prices
      warnings.push("bazaar prices not saved (database is missing the bazaar_price column)");
      ({ error } = await sb.from("stock").insert(rowsS.map(({ bazaar_price, ...r }) => r)));
    }
    if (error) throw new Error("Saving stock: " + error.message);
  }

  // Holdings for the Inventory, Stock and Museum pages: display case every sync, the full inventory
  // (equipped gear left out) every 10 minutes or when asked, since it takes one request per item category.
  say("Reading inventory…");
  const hold = [], placesDone = [];
  try {
    const d = await torn("/user/", { selections: "display" });
    const disp = new Map();
    for (const it of (d.display || [])) {
      const id = +(it.ID ?? it.id ?? it.item_id); if (!id) continue;
      const cur = disp.get(id) || { account_id: me, place: "display", item_id: id, item_name: it.name || names[id]?.name, item_type: it.type || names[id]?.type || "", qty: 0 };
      cur.qty += Number(it.quantity ?? it.amount ?? 1); disp.set(id, cur);
    }
    hold.push(...disp.values()); placesDone.push("display");
  } catch (e) { warnings.push("display case: " + e.message); }
  const invKey = "atlas_inv_ts_" + me;
  if (opts.inventory || nowTs() - (+LS.get(invKey) || 0) > 600) {
    const inv = new Map(), failed = []; let ok = false, blocked = "";
    const cats = [...new Set(Object.values(names).map(n => n.type).filter(Boolean))].sort();
    for (const cat of cats) {
      try {
        const j = await torn("/v2/user/inventory", { cat });
        ok = true;
        for (const it of invItems(j)) {
          if (it.equipped === true || it.equipped === 1 || (typeof it.equipped === "string" && it.equipped !== "0" && it.equipped !== "")) continue; // worn gear
          if (it.faction_owned === true) continue; // borrowed from the faction armory
          const id = +it.id; if (!id) continue;
          const cur = inv.get(id) || { account_id: me, place: "inv", item_id: id, item_name: it.name || names[id]?.name, item_type: cat, qty: 0 };
          cur.qty += Number(it.amount ?? it.quantity ?? 1); inv.set(id, cur);
        }
      } catch (e) { if (/ 16 /.test(e.message)) { blocked = e.message; break; } failed.push(`${cat}: ${e.message}`); }
    }
    if (!ok && !blocked) { // no category worked: try once without one
      try { const j = await torn("/v2/user/inventory"); ok = true;
        for (const it of invItems(j)) { if (it.equipped === true || it.faction_owned === true) continue; const id = +it.id; if (!id) continue;
          const cur = inv.get(id) || { account_id: me, place: "inv", item_id: id, item_name: it.name || names[id]?.name, item_type: names[id]?.type || "Other", qty: 0 };
          cur.qty += Number(it.amount ?? 1); inv.set(id, cur); }
      } catch (e) { failed.push("all: " + e.message); }
    }
    if (blocked) warnings.push("inventory: " + blocked);
    else if (!ok) warnings.push("inventory: Torn refused every category · " + (failed[0] || (cats.length ? "" : "item list is empty")));
    LS.set("atlas_inv_status_" + me, JSON.stringify({ ts: nowTs(), ok, count: inv.size, cats: cats.length, error: blocked || (!ok ? failed[0] || "no categories" : ""), refused: failed.slice(0, 3) }));
    if (!blocked && ok) { hold.push(...inv.values()); placesDone.push("inv"); if (inv.size) LS.set(invKey, String(nowTs())); }
  }
  if (placesDone.length) {
    const { error: dErr } = await sb.from("holdings").delete().eq("account_id", me).in("place", placesDone);
    if (dErr && /holdings/.test(dErr.message)) warnings.push("inventory not saved (run the Atlas SQL in Supabase)");
    else for (let i = 0; i < hold.length; i += 400) {
      const { error } = await sb.from("holdings").insert(hold.slice(i, i + 400).map(h => ({ ...h, qty: Math.max(0, h.qty), updated_at: new Date().toISOString() })));
      if (error) { warnings.push("inventory: " + error.message); break; }
    }
  }
  let travel = null;
  try {
    const t = await torn("/user/", { selections: "travel" });
    if (t.travel) travel = { destination: t.travel.destination, method: t.travel.method, departed: +t.travel.departed || 0, arrival: +t.travel.timestamp || 0, time_left: +t.travel.time_left || 0, read: nowTs() };
  } catch (e) { warnings.push("travel: " + e.message); }

  const newest = Math.max(prof?.last_log_ts || 0, ...[...all.values()].map(e => e.timestamp), from);
  const profRow = { user_id: session.user.id, email: session.user.email, torn_id: me, torn_name: basic.name,
    money: Number(basic.money_onhand) || 0, last_log_ts: newest, synced_ts: nowTs() };
  if (stocks && !stocks.error) Object.assign(profRow, { stocks_value: stocks.value, stocks: stocks.list, stocks_ts: nowTs() });
  if (travel) profRow.travel = travel;
  let { error: pErr } = await sb.from("profiles").upsert(profRow);
  if (pErr && /travel/.test(pErr.message)) { delete profRow.travel; warnings.push("travel not saved (run the Atlas SQL in Supabase)"); ({ error: pErr } = await sb.from("profiles").upsert(profRow)); }
  if (pErr && /stocks/.test(pErr.message)) { // database not updated yet: save without stocks
    warnings.push("stocks not saved (database is missing the stocks columns)");
    const { stocks_value, stocks: _s, stocks_ts, ...rest } = profRow; ({ error: pErr } = await sb.from("profiles").upsert(rest));
  }
  if (pErr) throw new Error("Saving profile: " + pErr.message);

  await loadAll();
  if (state.suppliers.length) { if (await closeLots()) await loadAll(); }
  const msg = `Synced ${basic.name} · ${readNote} · ${new Date().toLocaleTimeString("en-GB")}`;
  say(msg + (warnings.length ? ` · ⚠ ${warnings.join(" · ")}` : ""), warnings.length ? "err" : "okc");
  return { msg, warnings };
}

/* ---------------- Lots ---------------- */
/* Every shipment a registered supplier sends is its own lot.
   Sales of that item made after the shipment arrived are matched to the open shipments in arrival order
   (first in, first out). When all of a shipment's units are sold, the lot closes and his share becomes a pending payout.
   A later shipment of the same item is always a new lot, so units never carry over. Sales not matched to any
   shipment are Collector's Fix stock. */
function computeBatches() {
  const trackStart = Number(state.settings.tracking_start) || 0;
  const supByTorn = new Map(state.suppliers.map(s => [+s.torn_id, s]));
  const ov = state.overrides || [];
  const byBatch = new Map();
  for (const o of [...ov].sort((x, y) => x.created_ts - y.created_ts)) {
    if (!o.event_id) continue;
    const c = byBatch.get(o.event_id) || {};
    if (o.kind === "exclude") c.removed = true;
    else if (o.kind === "include") c.removed = false;
    else if (o.kind === "supplier_qty") c.qty = +o.qty;
    else if (o.kind === "withdraw") c.kept = +o.qty;
    byBatch.set(o.event_id, c);
  }
  const closedById = new Map(state.lots.filter(l => l.batch_id).map(l => [l.batch_id, l]));
  const items = new Map();
  for (const e of state.events) {
    if (!e.item_id || +e.ts < trackStart) continue;
    if (e.kind === "receive") {
      if (isTeam(e.counterparty_id)) continue;
      const sup = supByTorn.get(+e.counterparty_id); if (!sup) continue;
      const c = byBatch.get(e.id) || {};
      const g = items.get(e.item_id) || { batches: [], sales: [] }; items.set(e.item_id, g);
      const qty = c.qty != null ? c.qty : e.qty, kept = Math.min(qty, c.kept || 0);
      g.batches.push({ id: e.id, item_id: e.item_id, item_name: e.item_name, ts: +e.ts, sup, logged: e.qty, qty, kept, toSell: qty - kept,
        removed: !!c.removed, edited: c.qty != null, sold: 0, revenue: 0, lastSale: 0, closed: closedById.get(e.id) || null });
    } else if (e.kind === "bazaar_sale" || e.kind === "im_sale") {
      const g = items.get(e.item_id) || { batches: [], sales: [] }; items.set(e.item_id, g);
      g.sales.push(e);
    }
  }
  const oldestSync = state.profiles.length ? Math.min(...state.profiles.map(p => Number(p.synced_ts) || 0)) : 0;
  const all = [];
  for (const g of items.values()) {
    const live = g.batches.filter(b => !b.removed).sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : 1));
    for (const sale of [...g.sales].sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : 1))) {
      let units = sale.qty; const each = Number(sale.net) / (sale.qty || 1);
      for (const b of live) {
        if (units <= 0) break;
        if (b.ts > +sale.ts || b.sold >= b.toSell) continue;
        const take = Math.min(units, b.toSell - b.sold);
        b.sold += take; b.revenue += take * each; b.lastSale = Math.max(b.lastSale, +sale.ts); units -= take;
      }
    }
    for (const b of g.batches) {
      b.revenue = Math.round(b.revenue);
      b.done = b.toSell > 0 && b.sold >= b.toSell;
      b.canClose = b.done && !b.closed && !b.removed && oldestSync >= b.lastSale;
      all.push(b);
    }
  }
  return all.sort((x, y) => y.ts - x.ts);
}

/* Lots closed under the earlier "whole item" rule were already paid. When a shipment lot covers the same item
   and supplier, and that old lot closed after the shipment arrived, the shipment was settled by that old payout. */
function oldSettlement(b) {
  const sharesByLot = new Map(); for (const sh of state.shares) (sharesByLot.get(sh.lot_id) || sharesByLot.set(sh.lot_id, []).get(sh.lot_id)).push(sh);
  for (const l of state.lots) {
    if (l.batch_id || l.item_id !== b.item_id || +l.closed_ts < b.ts) continue;
    const sh = (sharesByLot.get(l.id) || []).find(x => x.status === "paid" && (x.supplier_id === b.sup.id || x.supplier_name === b.sup.name));
    if (sh) return sh;
  }
  return null;
}

// Mark shipment payouts that duplicate an already-paid old payout as paid.
async function settleDuplicates() {
  if (!state.lots.some(l => !l.batch_id)) return 0;
  const batchByLot = new Map(state.lots.filter(l => l.batch_id).map(l => [l.id, l]));
  const fixes = [];
  for (const sh of state.shares.filter(x => x.status === "pending" && batchByLot.has(x.lot_id))) {
    const l = batchByLot.get(sh.lot_id);
    const old = oldSettlement({ item_id: l.item_id, ts: +l.opened_ts, sup: { id: sh.supplier_id, name: sh.supplier_name } });
    if (old) fixes.push({ id: sh.id, paid_at: old.paid_at, paid_by: (old.paid_by || "") + " (paid before the new lot rule)" });
  }
  for (const f of fixes) await sb.from("lot_shares").update({ status: "paid", paid_at: f.paid_at, paid_by: f.paid_by }).eq("id", f.id);
  return fixes.length;
}

async function closeLots() {
  let n = 0;
  for (const b of computeBatches().filter(x => x.canClose)) {
    const rate = Number(b.sup.rate);
    const payout = Math.round(b.revenue * (1 - rate / 100));
    const { data, error } = await sb.from("lots").insert({ item_id: b.item_id, item_name: b.item_name, batch_id: b.id, opened_ts: b.ts, closed_ts: b.lastSale,
      sold_qty: b.sold, revenue: b.revenue, own_qty: 0, cf_keeps: b.revenue - payout }).select().maybeSingle();
    if (error || !data) continue; // already closed by the other person
    const old = oldSettlement(b);
    await sb.from("lot_shares").insert({ lot_id: data.id, supplier_id: b.sup.id, supplier_name: b.sup.name, qty: b.sold, rate, gross_share: b.revenue, payout,
      ...(old ? { status: "paid", paid_at: old.paid_at, paid_by: (old.paid_by || "") + " (paid before the new lot rule)" } : {}) });
    n++;
  }
  return n;
}

/* ---------------- Data ---------------- */
// Supabase hands back at most 1000 rows per request, so read the events in pages.
async function loadEvents() {
  const out = [];
  for (let from = 0; from < 50000; from += 1000) {
    const r = await sb.from("events").select("id,account_id,kind,ts,item_id,item_name,qty,gross,fee,net,counterparty_id")
      .order("ts", { ascending: false }).order("id").range(from, from + 999);
    if (r.error) return r;
    out.push(...r.data);
    if (r.data.length < 1000) break;
  }
  return { data: out, error: null };
}
async function loadAll() {
  const [sup, lots, shares, profiles, stock, events, settings, manual, rentLog, overrides, holdings, goals, flights] = await Promise.all([
    sb.from("suppliers").select("*").order("name"),
    sb.from("lots").select("*").order("closed_ts", { ascending: false }).limit(500),
    sb.from("lot_shares").select("*").order("id", { ascending: false }).limit(1000),
    sb.from("profiles").select("*"),
    sb.from("stock").select("*"),
    loadEvents(),
    sb.from("settings").select("*"),
    sb.from("money_entries").select("*").order("ts", { ascending: false }).limit(5000),
    sb.from("rent_log").select("*").order("paid_at", { ascending: false }).limit(500),
    sb.from("lot_overrides").select("*").order("created_ts").limit(5000),
    sb.from("holdings").select("*").limit(10000),
    sb.from("goals").select("*").order("due", { ascending: true, nullsFirst: false }).limit(500),
    sb.from("flight_plans").select("*").order("depart_at").limit(500)
  ]);
  const err = [sup, lots, shares, profiles, stock, events, settings].find(r => r.error);
  if (err) throw new Error(err.error.message + " — did you run setup.sql in Supabase?");
  state.manual = manual.error ? null : manual.data;          // null = table not created yet
  state.rentLog = rentLog.error ? [] : rentLog.data;
  state.overrides = overrides.error ? null : overrides.data;
  state.holdings = holdings.error ? null : holdings.data;
  state.goals = goals.error ? null : goals.data;
  state.flights = flights.error ? null : flights.data;
  state.suppliers = sup.data; state.lots = lots.data; state.shares = shares.data; state.profiles = profiles.data;
  state.stock = stock.data; state.events = events.data;
  state.settings = Object.fromEntries(settings.data.map(r => [r.key, r.value]));
  _byName = null;
  loadedAt = Math.max(nowTs(), ...state.profiles.map(p => Number(p.synced_ts) || 0));
}

async function saveSetting(key, value) {
  const { error } = await sb.from("settings").upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) throw error;
  state.settings[key] = value;
}

/* =====================================================================
   ATLAS — Bella & Riven Ventures
   ===================================================================== */

/* ---------------- Small helpers ---------------- */
const short = n => { n = Number(n) || 0; const a = Math.abs(n), s = n < 0 ? "−$" : "$";
  return a >= 1e9 ? s + (a / 1e9).toFixed(2) + "B" : a >= 1e6 ? s + (a / 1e6).toFixed(1) + "M" : a >= 1e3 ? s + Math.round(a / 1e3) + "k" : s + Math.round(a); };
const num = n => Math.round(Number(n) || 0).toLocaleString("en-US");
function dayRange(day) {
  const [y, m, d] = day.split("-").map(Number);
  const start = LS.get("cf_tz") === "local" ? new Date(y, m - 1, d).getTime() : Date.UTC(y, m - 1, d);
  return { from: start / 1000, to: start / 1000 + 86399 };
}
function todayStr() {
  const d = new Date();
  if (LS.get("cf_tz") !== "local") return d.toISOString().slice(0, 10);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
const tzOpt = () => (LS.get("cf_tz") === "local" ? {} : { timeZone: "UTC" });
const fmtTime = ts => new Date(ts * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...tzOpt() });
const fmtDay = ts => new Date(ts * 1000).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", ...tzOpt() });
const localClock = d => d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const toLocalInput = d => { const p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function ago(ts) {
  const m = Math.floor((Date.now() / 1000 - ts) / 60);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min ago` : `${Math.floor(h / 24)} d ago`;
}
function dur(sec) {
  sec = Math.max(0, Math.round(sec)); const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  return d ? `${d} d ${h} h` : h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}
const acctName = id => state.profiles.find(p => +p.torn_id === +id)?.torn_name || TEAM[+id] || `#${id}`;
const byEmail = e => state.profiles.find(p => p.email && p.email === e)?.torn_name || e || "";
const meProfile = () => state.profiles.find(p => p.user_id === session?.user?.id);

/* Item catalogue (names, types, market values), cached for a day by tornItems(). */
function itemsCache() { try { return JSON.parse(LS.get("cf_items") || "null")?.items || {}; } catch { return {}; } }
let _byName = null;
// Ids we already know, so icons show even before this browser has downloaded Torn's item list.
const KNOWN_IDS = { "Sheep Plushie": 186, "Teddy Bear Plushie": 187, "Kitten Plushie": 215, "Jaguar Plushie": 258, "Wolverine Plushie": 261,
  "Nessie Plushie": 266, "Red Fox Plushie": 268, "Monkey Plushie": 269, "Chamois Plushie": 273, "Panda Plushie": 274, "Lion Plushie": 281,
  "Camel Plushie": 384, "Stingray Plushie": 618, "Dahlia": 260, "Crocus": 263, "Orchid": 264, "Heather": 267, "Ceibo Flower": 271,
  "Edelweiss": 272, "Peony": 276, "Cherry Blossom": 277, "African Violet": 282, "Tribulus Omanense": 385, "Banana Orchid": 617,
  "Cannabis": 196, "Ecstasy": 197, "Ketamine": 198, "LSD": 199, "Opium": 200, "PCP": 201, "Shrooms": 203, "Speed": 204, "Vicodin": 205, "Xanax": 206 };
function itemIdByName(name) {
  if (!name) return null;
  if (!_byName || !_byName.size) { _byName = new Map(Object.entries(KNOWN_IDS).map(([n, id]) => [n.toLowerCase(), id]));
    for (const h of state.holdings || []) if (h.item_name) _byName.set(String(h.item_name).toLowerCase(), +h.item_id);
    for (const [id, it] of Object.entries(itemsCache())) _byName.set(String(it.name).toLowerCase(), +id); }
  const k = name.toLowerCase();
  if (_byName.has(k)) return _byName.get(k);
  const held = (state.holdings || []).find(h => String(h.item_name || "").toLowerCase() === k);
  if (held) return +held.item_id;
  const words = k.replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  for (const [n, id] of _byName) if (words.every(w => n.includes(w))) return id;
  return null;
}
const itemValue = id => Number(itemsCache()[id]?.value) || 0;

/* Torn's own item art, with a neutral mark if it can't load. */
function thumb(id, dir, size = "") {
  const arrow = dir === "in" ? "↑" : dir === "out" ? "↓" : "";
  const img = id ? `<img src="https://www.torn.com/images/items/${+id}/large.png" alt="" loading="lazy" onerror="this.parentNode.classList.add('noimg')">` : "";
  return `<span class="thumb ${size} ${id ? "" : "noimg"}">${img}<span class="fb ${dir || ""}">${arrow || "◆"}</span>${id && arrow ? `<span class="dir ${dir}">${arrow}</span>` : ""}</span>`;
}

/* ---------------- Statement rows (shared by Overview and Finances) ---------------- */
const TAGS = ["Sale", "Purchase", "Trade", "Rent", "Transfer", "Gift", "Loan", "Investment", "Loss", "Other"];
const METHODS = ["Trade", "Sent money", "In person", "Bazaar", "Item Market", "Shop", "Other"];
function statementRows() {
  const supByTorn = new Map(state.suppliers.map(s => [+s.torn_id, s]));
  const who = id => id == null ? "?" : isTeam(id) ? acctName(id) : supByTorn.get(+id)?.name || `player #${id}`;
  const out = [];
  for (const e of state.events) {
    const base = { ts: +e.ts, account: acctName(e.account_id), amount: Number(e.net), item_id: e.item_id || null };
    const q = e.qty ? `${e.qty}× ` : "";
    switch (e.kind) {
      case "bazaar_sale": out.push({ ...base, dir: "in", what: `Sold ${q}${e.item_name}`, tag: "Sale", method: "Bazaar" }); break;
      case "im_sale": out.push({ ...base, dir: "in", what: `Sold ${q}${e.item_name}`, tag: "Sale", method: "Item Market", note: e.fee ? `after ${money(e.fee)} fee` : "" }); break;
      case "im_buy": out.push({ ...base, dir: "out", what: `Bought ${q}${e.item_name}`, tag: "Purchase", method: "Item Market", amount: Number(e.gross) }); break;
      case "bazaar_buy": out.push({ ...base, dir: "out", what: `Bought ${q}${e.item_name}`, tag: "Purchase", method: "Bazaar", note: e.counterparty_id ? `from ${who(e.counterparty_id)}` : "", amount: Number(e.gross) }); break;
      case "abroad_buy": out.push({ ...base, dir: "out", what: `Bought ${q}${e.item_name}`, tag: "Purchase", method: "Shop abroad", amount: Number(e.gross) }); break;
      case "shop_buy": out.push({ ...base, dir: "out", what: `Bought ${q}${e.item_name}`, tag: "Purchase", method: "City shop", amount: Number(e.gross) }); break;
      case "mug": out.push({ ...base, item_id: null, dir: "out", what: `Mugged by ${who(e.counterparty_id)}`, tag: "Loss", method: "Mugging" }); break;
      case "money_send": {
        const internal = isTeam(e.counterparty_id), sup = supByTorn.get(+e.counterparty_id);
        out.push({ ...base, item_id: null, dir: "out", internal, what: internal ? `Moved to ${who(e.counterparty_id)}` : `Sent to ${who(e.counterparty_id)}`, tag: internal ? "Internal" : sup ? "Supplier" : "Transfer", method: "Sent money" }); break;
      }
      case "money_receive": {
        const internal = isTeam(e.counterparty_id);
        out.push({ ...base, item_id: null, dir: "in", internal, what: internal ? `Moved from ${who(e.counterparty_id)}` : `Received from ${who(e.counterparty_id)}`, tag: internal ? "Internal" : "Transfer", method: "Sent money" }); break;
      }
      case "cash_in": case "cash_out": {
        const [cat, label] = String(e.item_name || "").includes("::") ? e.item_name.split("::") : ["", e.item_name || "Money"];
        const stocks = /^stock (buy|sell)/i.test(label);
        out.push({ ...base, item_id: null, dir: e.kind === "cash_in" ? "in" : "out", internal: stocks,
          what: stocks ? (e.kind === "cash_out" ? `Moved into stocks · ${label.replace(/^stock buy\s*·?\s*/i, "")}` : `Taken out of stocks · ${label.replace(/^stock sell\s*·?\s*/i, "")}`).replace(/ · $/, "") : label,
          tag: stocks ? "Stocks" : (cat || "Other"), method: cat || "Torn" }); break;
      }
    }
  }
  for (const r of state.rentLog || []) out.push({ ts: Math.floor(new Date(r.paid_at).getTime() / 1000), dir: "out", what: "Rent", tag: "Rent", method: "Rent", amount: Number(r.amount), account: byEmail(r.paid_by), note: "marked on the Rent page" });
  for (const m of state.manual || []) out.push({ ts: +m.ts, dir: m.direction, what: m.description, tag: m.tag, method: m.method, amount: Number(m.amount), account: m.account || "", manual: m.id });
  return out.sort((a, b) => b.ts - a.ts);
}
function stmtLine(r, opts = {}) {
  return `<div class="sline ${r.dir}${r.internal ? " internal" : ""}">
    ${thumb(r.item_id, r.dir)}
    <div class="swhat"><b>${esc(r.what)}</b><span class="meta">${esc(r.method)}${r.account ? " · " + esc(r.account) : ""} · ${fmtTime(r.ts)}${r.note ? " · " + esc(r.note) : ""}</span></div>
    ${opts.tags === false ? "" : `<span class="tag">${esc(r.tag)}</span>`}
    <span class="samt">${r.dir === "in" ? "+" : "−"}${money(r.amount)}</span>
    ${opts.del && r.manual ? `<button class="ghost xs" data-del="${r.manual}" type="button" aria-label="Delete entry">✕</button>` : opts.del ? `<span></span>` : ""}
  </div>`;
}
function wealth() {
  const wallets = state.profiles.reduce((a, p) => a + Number(p.money || 0), 0);
  const stocks = state.profiles.reduce((a, p) => a + Number(p.stocks_value || 0), 0);
  return { wallets, stocks, total: wallets + stocks };
}
function todayFlows() {
  const { from, to } = dayRange(todayStr());
  const rows = statementRows().filter(r => r.ts >= from && r.ts <= to && !r.internal);
  const inn = rows.filter(r => r.dir === "in"), out = rows.filter(r => r.dir === "out");
  return { rows, in: inn.reduce((a, r) => a + r.amount, 0), out: out.reduce((a, r) => a + r.amount, 0),
    sales: inn.filter(r => r.tag === "Sale").length, buys: out.filter(r => r.tag === "Purchase").length, mugs: out.filter(r => r.method === "Mugging").length };
}

/* ---------------- Travel ---------------- */
// One-way flight time in minutes with a private airstrip.
const ROUTES = [["Mexico", 18], ["Cayman Islands", 25], ["Canada", 29], ["Hawaii", 94], ["United Kingdom", 111], ["Argentina", 117],
  ["Switzerland", 123], ["Japan", 158], ["China", 169], ["UAE", 190], ["South Africa", 208]];
const routeMin = dest => (ROUTES.find(([n]) => n.toLowerCase() === String(dest).toLowerCase() || String(dest).toLowerCase().includes(n.toLowerCase().split(" ")[0])) || [0, 0])[1];
function travelState(p) {
  const t = p.travel; if (!t) return { kind: "unknown", label: "No travel data yet", sub: "Sync with the travel permission" };
  const now = nowTs(), left = Math.max(0, (t.arrival || 0) - now);
  if (t.destination === "Torn" && left > 0) return { kind: "flying", label: "Flying home to Torn", sub: `lands ${localClock(new Date(t.arrival * 1000))}`, left, t };
  if (t.destination === "Torn") return { kind: "home", label: "In Torn City", sub: t.departed ? `last trip landed ${ago(t.arrival)}` : "" };
  if (left > 0) return { kind: "flying", label: `Flying to ${t.destination}`, sub: `lands ${localClock(new Date(t.arrival * 1000))}`, left, t };
  return { kind: "abroad", label: `In ${t.destination}`, sub: `landed ${ago(t.arrival)}` };
}

/* ---------------- Museum sets ---------------- */
const MUSEUM = [
  { key: "plushie", name: "Plushie Set", points: 10, items: [
    ["Kitten Plushie", 1, "Torn · Bits 'n' Bobs"], ["Sheep Plushie", 1, "Torn · Bits 'n' Bobs"], ["Teddy Bear Plushie", 1, "Torn · Bits 'n' Bobs"],
    ["Monkey Plushie", 1, "Argentina"], ["Wolverine Plushie", 1, "Canada"], ["Stingray Plushie", 1, "Cayman Islands"], ["Panda Plushie", 1, "China"],
    ["Jaguar Plushie", 1, "Mexico"], ["Lion Plushie", 1, "South Africa"], ["Chamois Plushie", 1, "Switzerland"], ["Camel Plushie", 1, "UAE"],
    ["Nessie Plushie", 1, "United Kingdom"], ["Red Fox Plushie", 1, "United Kingdom"]] },
  { key: "flower", name: "Exotic Flower Set", points: 10, items: [
    ["Ceibo Flower", 1, "Argentina"], ["Crocus", 1, "Canada"], ["Banana Orchid", 1, "Cayman Islands"], ["Peony", 1, "China"], ["Orchid", 1, "Hawaii"],
    ["Cherry Blossom", 1, "Japan"], ["Dahlia", 1, "Mexico"], ["African Violet", 1, "South Africa"], ["Edelweiss", 1, "Switzerland"],
    ["Tribulus Omanense", 1, "UAE"], ["Heather", 1, "United Kingdom"]] },
  { key: "arrow", name: "Arrowhead Set", points: 25, items: [
    ["Chalcedony Point", 1, "Argentina"], ["Quartz Point", 1, "Canada"], ["Basalt Point", 1, "Hawaii"], ["Obsidian Point", 1, "Mexico"],
    ["Quartzite Point", 1, "South Africa"], ["Chert Point", 1, "United Kingdom"]] },
  { key: "coin", name: "Medieval Coin Set", points: 100, items: [["Leopard Coin", 1], ["Florin Coin", 1], ["Gold Noble Coin", 1]] },
  { key: "script", name: "Companion Scripts", points: 1000, items: [["Companion Script : Abdullah", 1], ["Companion Script : Ali", 1], ["Companion Script : Ubay", 1]] },
  { key: "senet", name: "Senet Game Set", points: 2000, items: [["Senet Board", 1], ["White Senet Pawn", 5], ["Black Senet Pawn", 5]] }
];
const ARTIFACTS = [
  ["Meteorite Fragment", 15, "Bought in Argentina"], ["Patagonian Fossil", 20, "Bought in Argentina"],
  ["Vairocana Buddha", 100, "Needs South Asian Archaeology · city finds, Disposal crime, Window of Opportunity OC"],
  ["Ganesha Sculpture", 250, "Needs South Asian Archaeology · city finds, Disposal crime, Window of Opportunity OC"],
  ["Shabti Sculpture", 500, "Needs Egyptian Archaeology · city finds, Disposal crime, Window of Opportunity OC"],
  ["Egyptian Amulet", 10000, "Needs Egyptian Archaeology · extremely rare city find"]
];
function ownedByName(name) {
  const id = itemIdByName(name), k = name.toLowerCase();
  return (state.holdings || []).filter(h => (id && +h.item_id === id) || String(h.item_name || "").toLowerCase() === k).reduce((a, h) => a + h.qty, 0);
}

/* ---------------- Live updates ---------------- */
// Each open browser syncs its own account every 2 minutes; when the other account syncs, this page reloads its data.
let loadedAt = 0, liveChannel = null, livePoll = null, autoTimer = null, tickTimer = null, syncing = false, pendingRender = false, lastSyncNote = null;
function busyTyping() { const a = document.activeElement; return !!(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.closest("main")); }
function softRender() { if (busyTyping()) { pendingRender = true; liveFoot(); return; } pendingRender = false; render(); }
document.addEventListener("focusout", () => setTimeout(() => { if (pendingRender && !busyTyping()) softRender(); }, 60));
let fullQueued = false;
async function runSync(full) {
  _byName = null;
  if (syncing && full) { fullQueued = true; return; } // a click during an auto-sync runs a full one right after
  if (syncing || !tornKey() || !session) return;
  syncing = true; liveFoot();
  try { lastSyncNote = await sync(null, { inventory: !!full }); }
  catch (e) { lastSyncNote = { msg: e.message, warnings: [e.message], failed: true }; }
  syncing = false; softRender();
  if (fullQueued) { fullQueued = false; runSync(true); }
}
function liveFoot() {
  const el = document.getElementById("liveFoot"); if (!el) return;
  const last = [...state.profiles].sort((a, b) => (Number(b.synced_ts) || 0) - (Number(a.synced_ts) || 0))[0];
  const warn = lastSyncNote?.warnings?.length;
  el.innerHTML = `
    <button class="live ${syncing ? "busy" : ""} ${pendingRender ? "stale" : ""}" type="button" id="liveBtn" title="${tornKey() ? "Sync my account now" : "Add your Torn key in Settings"}">
      <i></i><span>${syncing ? "Syncing…" : pendingRender ? "New data · tap to show" : last?.synced_ts ? `Live · ${ago(+last.synced_ts)}` : "Not synced yet"}</span></button>
    ${warn ? `<a class="warn" href="#settings" title="${esc(lastSyncNote.warnings.join("\n"))}">⚠ ${warn} sync note${warn === 1 ? "" : "s"}</a>` : ""}
    ${state.profiles.map(p => { const t = travelState(p);
      return `<div class="acct"><span class="av">${esc((p.torn_name || "?")[0])}</span><div>${esc(p.torn_name || p.email)}<small>${t.kind === "flying" ? `✈ ${esc(t.label.replace("Flying ", ""))} · ${dur(t.left)}` : esc(t.label)}</small></div></div>`; }).join("")}`;
  document.getElementById("liveBtn").onclick = () => { if (pendingRender) { pendingRender = false; render(); } else runSync(true); };
}
function startLive() {
  if (liveChannel || !session) return;
  const others = async () => {
    const { data } = await sb.from("profiles").select("user_id,synced_ts");
    if ((data || []).some(p => p.user_id !== session.user.id && +p.synced_ts > loadedAt + 2)) { await loadAll(); softRender(); }
  };
  try {
    liveChannel = sb.channel("atlas-profiles")
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, payload => {
        if (payload.new && payload.new.user_id !== session.user.id && +payload.new.synced_ts > loadedAt + 2 && !syncing) others();
      }).subscribe();
  } catch (e) { console.warn("realtime", e); }
  livePoll = setInterval(() => { if (!document.hidden && !syncing) others(); }, 45000);
  autoTimer = setInterval(() => { if (!document.hidden) runSync(false); }, 120000);
  tickTimer = setInterval(() => { liveFoot(); document.querySelectorAll("[data-count]").forEach(n => { n.textContent = dur(+n.dataset.count - nowTs()); }); }, 30000);
  const mine = meProfile();
  if (tornKey() && (!mine || nowTs() - (+mine.synced_ts || 0) > 120)) setTimeout(() => runSync(false), 800);
}
function stopLive() {
  if (liveChannel) { sb.removeChannel(liveChannel); liveChannel = null; }
  [livePoll, autoTimer, tickTimer].forEach(clearInterval); livePoll = autoTimer = tickTimer = null;
}

/* ---------------- Contour background + palettes ---------------- */
const PALETTES = { brass: "Ink & Brass", forest: "Forest Survey", glacier: "Glacier", parchment: "Daylight Map" };
function applyPalette(p) {
  if (!PALETTES[p]) p = "brass";
  document.documentElement.dataset.palette = p;
  try { localStorage.setItem("atlas_palette", p); } catch {}
  topo.colours();
}
const topo = (() => {
  const c = document.getElementById("topo"); if (!c) return { colours() {} };
  const x = c.getContext("2d"), dpr = Math.min(devicePixelRatio || 1, 1.5), still = matchMedia("(prefers-reduced-motion: reduce)");
  let rgb = "201,162,74", light = false, w = 0, h = 0, last = 0;
  const size = () => { w = c.width = Math.round(innerWidth * dpr); h = c.height = Math.round(innerHeight * dpr); };
  function draw(time) {
    const t = time / 1000; x.clearRect(0, 0, w, h);
    const s = 20 * dpr, cols = Math.ceil(w / s) + 1, rows = Math.ceil(h / s) + 1;
    const f = (i, j) => Math.sin(i * .11 + t * .07) * Math.cos(j * .09 - t * .05) + Math.sin((i + j) * .05 + t * .04) * .8 + Math.cos(i * .031 - j * .047 - t * .03) * .9;
    const g = []; for (let j = 0; j < rows; j++) { const r = []; for (let i = 0; i < cols; i++) r.push(f(i, j)); g.push(r); }
    x.lineWidth = dpr;
    for (let lv = -2.4; lv <= 2.4; lv += .3) {
      const major = Math.abs(lv % 1.2) < .01;
      x.strokeStyle = `rgba(${rgb},${light ? (major ? .16 : .08) : (major ? .12 : .055)})`;
      x.beginPath();
      for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
        const a = g[j][i], b = g[j][i + 1], cc = g[j + 1][i + 1], d = g[j + 1][i], pts = [];
        const e = (p, q, P, Q) => { if ((p - lv) * (q - lv) < 0) { const k = (lv - p) / (q - p); pts.push([P[0] + (Q[0] - P[0]) * k, P[1] + (Q[1] - P[1]) * k]); } };
        const A = [i * s, j * s], B = [(i + 1) * s, j * s], C = [(i + 1) * s, (j + 1) * s], D = [i * s, (j + 1) * s];
        e(a, b, A, B); e(b, cc, B, C); e(cc, d, C, D); e(d, a, D, A);
        if (pts.length >= 2) { x.moveTo(pts[0][0], pts[0][1]); x.lineTo(pts[1][0], pts[1][1]); }
        if (pts.length === 4) { x.moveTo(pts[2][0], pts[2][1]); x.lineTo(pts[3][0], pts[3][1]); }
      }
      x.stroke();
    }
  }
  function loop(now) { if (!still.matches && !document.hidden && now - last > 42) { draw(now); last = now; } requestAnimationFrame(loop); }
  size(); requestAnimationFrame(loop);
  let rt; addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { size(); draw(performance.now()); }, 150); });
  return { colours() { rgb = getComputedStyle(document.documentElement).getPropertyValue("--contour").trim() || rgb; light = document.documentElement.dataset.palette === "parchment"; draw(performance.now()); } };
})();
let _pal = null; try { _pal = localStorage.getItem("atlas_palette"); } catch {}
applyPalette(_pal || "brass");

/* ---------------- Shell ---------------- */
const IC = {
  overview: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  finances: '<path d="M3 9l9-5 9 5"/><path d="M5 9v9M9.5 9v9M14.5 9v9M19 9v9"/><path d="M3 20h18"/>',
  market: '<path d="M3 5h18l-2 9H6z"/><path d="M6 14l-1 4h14"/><circle cx="8" cy="20.5" r="1"/><circle cx="17" cy="20.5" r="1"/>',
  stock: '<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 8v8l8 4 8-4V8"/><path d="M12 12v8"/>',
  inventory: '<rect x="4" y="7" width="16" height="13" rx="2"/><path d="M9 7V5h6v2"/><path d="M4 12h16"/>',
  flights: '<path d="M2.5 13.5l19-7-5 15-4-6z"/><path d="M12.5 15.5l9-9"/>',
  museum: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M8 15l3-3.5 2.5 2.5L16 11l2 4"/><circle cx="9" cy="9" r="1.3"/>',
  rent: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/><path d="M10 20v-6h4v6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>'
};
const VIEWS = { overview: "Overview", finances: "Finances", market: "Item Market", stock: "Stock", inventory: "Inventory", flights: "Flights", museum: "Museum", rent: "Rent", settings: "Settings" };
const ROSE = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <circle cx="24" cy="24" r="21" fill="none" stroke="var(--accent)" stroke-width="1.2" opacity=".55"/>
  <circle cx="24" cy="24" r="15" fill="none" stroke="var(--accent)" stroke-width=".8" opacity=".35"/>
  <path d="M24 4 L27 24 L24 44 L21 24 Z" fill="var(--accent)"/><path d="M4 24 L24 21 L44 24 L24 27 Z" fill="var(--accent2)" opacity=".55"/>
  <path d="M24 4 L27 24 L24 24 Z" fill="var(--accent2)"/><circle cx="24" cy="24" r="2.2" fill="var(--side)" stroke="var(--accent2)" stroke-width="1"/></svg>`;
function currentView() { const h = location.hash.slice(1); return VIEWS[h] ? h : "overview"; }
function shell(sub, inner, actions = "") {
  const view = currentView();
  const goalsDue = (state.goals || []).filter(g => g.kind === "stock" && g.due && new Date(g.due) - Date.now() < 3 * 86400000).length;
  $app.innerHTML = `
    <aside>
      <div class="brand">${ROSE}<div><h1>Atlas</h1><p>Bella &amp; Riven Ventures</p></div></div>
      <nav aria-label="Sections">${Object.entries(VIEWS).map(([k, v]) =>
        `<a href="#${k}" ${k === view ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24">${IC[k]}</svg>${v}${k === "stock" && goalsDue ? `<span class="count">${goalsDue}</span>` : ""}</a>`).join("")}</nav>
      <div class="sidefoot" id="liveFoot"></div>
    </aside>
    <main><div class="inner">
      <div class="pagehead"><div><h2>${VIEWS[view]}</h2>${sub ? `<p>${sub}</p>` : ""}</div>${actions}</div>
      ${inner}
    </div></main>`;
  liveFoot();
  window.scrollTo?.({ top: 0 });
}
function render() {
  const v = currentView();
  ({ overview: viewOverview, finances: viewFinances, market: viewMarket, stock: viewStock, inventory: viewInventory,
     flights: viewFlights, museum: viewMuseum, rent: viewRent, settings: viewSettings })[v]();
}
const needSql = what => `<div class="card note-card"><b>One more step:</b> run the Atlas SQL in Supabase (SQL Editor) to turn on ${what}.</div>`;
const ring = (pct, label, color = "var(--in)") => `<svg class="ring" viewBox="0 0 100 100" role="img" aria-label="${Math.round(pct)}%">
  <circle cx="50" cy="50" r="42" fill="none" stroke="var(--line)" stroke-width="8"/>
  <circle cx="50" cy="50" r="42" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round" stroke-dasharray="263.9" stroke-dashoffset="${263.9 * (1 - Math.min(100, pct) / 100)}" transform="rotate(-90 50 50)"/>
  <text x="50" y="55" text-anchor="middle" fill="var(--text)" font-family="IBM Plex Mono,monospace" font-size="16">${label}</text></svg>`;

/* ---------------- Overview ---------------- */
function rentInfo() {
  const rent = state.settings.rent || { amount: 12000000, every_days: 3, next_due: null };
  const { total } = wealth();
  const owed = state.shares.filter(s => s.status === "pending").reduce((a, s) => a + Number(s.payout), 0);
  const free = total - owed, due = rent.next_due ? new Date(rent.next_due) : null;
  return { rent, free, owed, due, pct: rent.amount ? Math.max(0, free / rent.amount * 100) : 0, enough: free >= rent.amount };
}
function goalProgress(g) {
  const id = g.item_id || itemIdByName(g.item_name);
  const match = h => (id && +h.item_id === +id) || String(h.item_name || "").toLowerCase() === g.item_name.toLowerCase();
  const disp = (state.holdings || []).filter(h => h.place === "display" && match(h)).reduce((a, h) => a + h.qty, 0);
  const inv = (state.holdings || []).filter(h => h.place === "inv" && match(h)).reduce((a, h) => a + h.qty, 0);
  return { id, have: disp, inv, pct: Math.min(100, disp / g.target * 100), left: Math.max(0, g.target - disp) };
}
function viewOverview() {
  const w = wealth(), f = todayFlows(), r = rentInfo();
  const net = f.in - f.out;
  const ps = state.profiles;
  const goals = (state.goals || []).filter(g => g.kind === "stock").slice(0, 3);
  const latest = statementRows().filter(x => !x.internal).slice(0, 6);
  shell(`${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })} · TCT ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })}`, `
    <section class="card hero">
      <div>
        <div class="label">Total money · wallets + stocks</div>
        <div class="big num">${money(w.total)}</div>
        <div class="delta ${net < 0 ? "out" : "in"}">${net < 0 ? "▼" : "▲"} ${money(Math.abs(net))} today</div>
      </div>
      <div class="split">
        <div class="row"><span class="dot" style="background:var(--accent)"></span><span class="who">Stocks</span><span class="num">${short(w.stocks)}</span></div>
        <div class="row"><span class="dot" style="background:var(--in)"></span><span class="who">Wallets</span><span class="num">${short(w.wallets)}</span></div>
        <div class="bar2" aria-hidden="true"><b style="width:${w.total ? w.stocks / w.total * 100 : 0}%;background:var(--accent)"></b><b style="width:${w.total ? w.wallets / w.total * 100 : 0}%;background:var(--in)"></b></div>
        <div class="who">${ps.map(p => `${esc(p.torn_name || "?")} ${short(Number(p.money || 0) + Number(p.stocks_value || 0))}`).join(" · ") || "Sync to read wallets and stocks"}</div>
      </div>
    </section>
    <div class="grid3">
      <a class="card stat" href="#finances"><div class="label">Money in today</div><span class="num in">+${money(f.in)}</span><small>${f.sales} sale${f.sales === 1 ? "" : "s"}</small></a>
      <a class="card stat" href="#finances"><div class="label">Money out today</div><span class="num out">−${money(f.out)}</span><small>${f.buys} purchase${f.buys === 1 ? "" : "s"}${f.mugs ? ` · ${f.mugs} mugging${f.mugs === 1 ? "" : "s"}` : ""}</small></a>
      <a class="card stat" href="#finances"><div class="label">Net today</div><span class="num ${net < 0 ? "out" : ""}">${money(net)}</span><small>in − out</small></a>
    </div>
    <div class="two">
      <div class="stack">
        <a class="card rentmini" href="#rent">
          <h3>Next rent</h3>
          <div class="ringwrap">${ring(r.pct, r.pct >= 100 ? "100%" : Math.floor(r.pct) + "%", r.enough ? "var(--in)" : "var(--accent)")}
            <div><div class="num big2">${money(r.rent.amount)}</div><p>${r.due ? (r.due > Date.now() ? `Due in ${dur((r.due - Date.now()) / 1000)}` : "Overdue") : "Set the due date"} · ${r.enough ? "covered" : short(r.rent.amount - r.free) + " to go"}</p></div></div>
        </a>
        <section class="card">
          <div class="head"><h3>Stock goals</h3><a class="more" href="#stock">All goals →</a></div>
          ${goals.length ? `<div class="glist">${goals.map(g => { const p = goalProgress(g);
            return `<div class="gmini">${thumb(p.id)}<div><b>${esc(g.item_name)}</b><div class="bar"><i style="width:${p.pct}%"></i></div><span class="meta">${p.have} / ${g.target}${g.due ? ` · by ${new Date(g.due).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}</span></div></div>`; }).join("")}</div>`
            : `<p class="muted">No goals yet. Set one on the Stock page, like 20 Xanax by 20 Dec.</p>`}
        </section>
        <a class="card" href="#flights">
          <div class="head"><h3>Who's where</h3><span class="more">Flights →</span></div>
          <div class="glist">${ps.map(p => { const t = travelState(p);
            return `<div class="gmini"><span class="av big">${esc((p.torn_name || "?")[0])}</span><div><b>${esc(p.torn_name)}</b><span class="meta">${esc(t.label)}${t.kind === "flying" ? ` · <span data-count="${t.t.arrival}">${dur(t.left)}</span> left` : t.sub ? " · " + esc(t.sub) : ""}</span></div></div>`; }).join("") || `<p class="muted">Sync to see travel.</p>`}</div>
        </a>
      </div>
      <section class="card">
        <div class="head"><h3>Latest activity</h3><a class="more" href="#finances">Full statement →</a></div>
        <div class="slist">${latest.length ? latest.map(x => stmtLine(x, { tags: false })).join("") : `<p class="muted">Nothing yet. Activity appears here after the first sync.</p>`}</div>
      </section>
    </div>`);
}

/* ---------------- Finances ---------------- */
let finFilter = { period: "7", dir: "all", internal: false };
function viewFinances() {
  const w = wealth();
  const since = finFilter.period === "today" ? dayRange(todayStr()).from : finFilter.period === "all" ? 0 : nowTs() - (+finFilter.period) * 86400;
  let rows = statementRows().filter(r => r.ts >= since);
  if (!finFilter.internal) rows = rows.filter(r => !r.internal);
  const isMug = r => r.method === "Mugging";
  const totIn = rows.filter(r => r.dir === "in").reduce((a, r) => a + r.amount, 0);
  const totOut = rows.filter(r => r.dir === "out" && !isMug(r)).reduce((a, r) => a + r.amount, 0);
  const mugs = rows.filter(isMug), totMug = mugs.reduce((a, r) => a + r.amount, 0);
  const byTag = new Map(); for (const r of rows.filter(r => r.dir === "out" && !isMug(r))) byTag.set(r.tag, (byTag.get(r.tag) || 0) + r.amount);
  if (finFilter.dir !== "all") rows = rows.filter(r => r.dir === finFilter.dir);
  const days = new Map(); for (const r of rows) { const k = fmtDay(r.ts); (days.get(k) || days.set(k, []).get(k)).push(r); }
  const me = meProfile();
  const opt = (list, sel) => list.map(v => `<option ${v === sel ? "selected" : ""}>${esc(v)}</option>`).join("");
  const accts = state.profiles;
  shell("The bank of Bella & Riven: every coin in and out, plus what sits in stocks.", `
    <section class="card accounts">
      ${accts.map(p => `<div class="acc">
        <div class="acc-h"><span class="av big">${esc((p.torn_name || "?")[0])}</span><div><b>${esc(p.torn_name)}</b><span class="meta">synced ${p.synced_ts ? ago(+p.synced_ts) : "never"}</span></div></div>
        <div class="acc-n"><span class="label">Wallet</span><span class="num">${money(p.money)}</span></div>
        <div class="acc-n"><span class="label">Stocks</span><span class="num" title="${esc((p.stocks || []).map(h => `${h.acronym || h.name}: ${num(h.shares)} shares · ${money(h.value)}`).join("\n"))}">${money(p.stocks_value)}</span></div>
      </div>`).join("")}
      <div class="acc total"><div class="label">Together</div><div class="num big2">${money(w.total)}</div><span class="meta">${short(w.wallets)} wallets · ${short(w.stocks)} stocks</span></div>
    </section>

    <div class="toolbar">
      <div class="seg" role="group" aria-label="Period">${[["today", "Today"], ["7", "7 days"], ["30", "30 days"], ["all", "All"]].map(([v, l]) => `<button type="button" data-period="${v}" aria-pressed="${finFilter.period === v}">${l}</button>`).join("")}</div>
      <div class="seg" role="group" aria-label="Direction">${[["all", "All"], ["in", "In"], ["out", "Out"]].map(([v, l]) => `<button type="button" data-dir="${v}" aria-pressed="${finFilter.dir === v}">${l}</button>`).join("")}</div>
      <label class="check"><input id="fInt" type="checkbox" ${finFilter.internal ? "checked" : ""}> show moves between accounts and stocks</label>
    </div>
    <div class="grid4">
      <div class="card stat"><div class="label">Money in</div><span class="num in">+${money(totIn)}</span></div>
      <div class="card stat"><div class="label">Money out</div><span class="num out">−${money(totOut)}</span><small>${[...byTag].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, v]) => `${esc(t)} ${short(v)}`).join(" · ") || "nothing spent"}</small></div>
      <div class="card stat"><div class="label">Muggings</div><span class="num out">−${money(totMug)}</span><small>${mugs.length} time${mugs.length === 1 ? "" : "s"}</small></div>
      <div class="card stat"><div class="label">Balance</div><span class="num ${totIn - totOut - totMug < 0 ? "out" : "in"}">${money(totIn - totOut - totMug)}</span><small>in − out − muggings</small></div>
    </div>

    <details class="card addentry" ${state.manual === null ? "" : ""}>
      <summary>Add an entry · trades and anything the logs miss</summary>
      ${state.manual === null ? `<p class="status err">Run the Money SQL in Supabase to enable manual entries.</p>` : ""}
      <form id="manualForm" class="formgrid">
        <div class="seg" role="radiogroup" aria-label="Direction"><label class="segbtn"><input type="radio" name="mdir" value="in" checked><span>↑ Money in</span></label><label class="segbtn"><input type="radio" name="mdir" value="out"><span>↓ Money out</span></label></div>
        <label>Amount<input id="mAmt" type="number" min="1" step="1" required placeholder="2500000"></label>
        <label class="grow">What happened<input id="mDesc" required maxlength="200" placeholder="Traded 10 Xanax with Lord for cash"></label>
        <label>Tag<select id="mTag">${opt(TAGS, "Trade")}</select></label>
        <label>Method<select id="mMethod">${opt(METHODS, "Trade")}</select></label>
        <label>Account<select id="mAcct">${opt(["Both", ...accts.map(p => p.torn_name).filter(Boolean)], me?.torn_name || "Both")}</select></label>
        <label>When<input id="mWhen" type="datetime-local" value="${toLocalInput(new Date())}"></label>
        <button class="primary" type="submit" ${state.manual === null ? "disabled" : ""}>Add entry</button>
        <span class="status" id="mStatus"></span>
      </form>
    </details>

    <section class="card statement">${days.size ? [...days].map(([day, list]) => {
      const dIn = list.filter(r => r.dir === "in").reduce((a, r) => a + r.amount, 0), dOut = list.filter(r => r.dir === "out").reduce((a, r) => a + r.amount, 0);
      return `<div class="sday"><span>${day}</span><span><span class="in">+${short(dIn)}</span> · <span class="out">−${short(dOut)}</span></span></div>${list.map(r => stmtLine(r, { del: true })).join("")}`;
    }).join("") : `<p class="muted pad">Nothing in this period.</p>`}</section>`);
  $app.querySelectorAll("[data-period]").forEach(b => b.onclick = () => { finFilter.period = b.dataset.period; render(); });
  $app.querySelectorAll("[data-dir]").forEach(b => b.onclick = () => { finFilter.dir = b.dataset.dir; render(); });
  document.getElementById("fInt").onchange = e => { finFilter.internal = e.target.checked; render(); };
  document.getElementById("manualForm").onsubmit = async ev => {
    ev.preventDefault();
    const st = document.getElementById("mStatus"), when = document.getElementById("mWhen").value;
    const row = { ts: when ? Math.floor(new Date(when).getTime() / 1000) : nowTs(), direction: document.querySelector('input[name="mdir"]:checked').value,
      amount: Math.round(+document.getElementById("mAmt").value), description: document.getElementById("mDesc").value.trim(),
      tag: document.getElementById("mTag").value, method: document.getElementById("mMethod").value, account: document.getElementById("mAcct").value, created_by: session.user.email };
    const { error } = await sb.from("money_entries").insert(row);
    if (error) { st.textContent = error.message; st.className = "status err"; return; }
    await loadAll(); render();
  };
  $app.querySelectorAll("[data-del]").forEach(b => b.onclick = async () => {
    if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Delete?"; b.classList.add("danger"); return; }
    await sb.from("money_entries").delete().eq("id", +b.dataset.del); await loadAll(); render();
  });
}

/* ---------------- Item Market ---------------- */
function viewMarket() {
  const listed = state.stock.filter(s => s.im_qty > 0);
  const accts = [...new Set(listed.map(s => s.account_id))];
  const sold = state.events.filter(e => e.kind === "im_sale").slice(0, 60);
  const { from } = dayRange(todayStr());
  const soldToday = sold.filter(e => e.ts >= from).reduce((a, e) => a + e.qty, 0);
  shell("What's listed on the Item Market and what sold. Money from these sales is on Finances.", `
    <div class="grid3">
      <div class="card stat"><div class="label">Listings</div><span class="num">${listed.length}</span><small>different items</small></div>
      <div class="card stat"><div class="label">Units listed</div><span class="num">${num(listed.reduce((a, s) => a + s.im_qty, 0))}</span></div>
      <div class="card stat"><div class="label">Sold today</div><span class="num in">${num(soldToday)}</span><small>units</small></div>
    </div>
    ${accts.length ? accts.map(a => `<section class="card"><h3>${esc(acctName(a))}'s listings</h3>
      <div class="tiles">${listed.filter(s => s.account_id === a).sort((x, y) => x.item_name.localeCompare(y.item_name)).map(s =>
        `<div class="tile">${thumb(s.item_id, "", "lg")}<b>${esc(s.item_name)}</b><span class="qty">× ${num(s.im_qty)}</span></div>`).join("")}</div></section>`).join("")
      : `<section class="card"><p class="muted">Nothing listed on the Item Market right now.</p></section>`}
    <section class="card"><h3>Recently sold</h3>
      <div class="slist">${sold.length ? sold.map(e => `<div class="sline in">${thumb(e.item_id, "in")}<div class="swhat"><b>${e.qty}× ${esc(e.item_name)}</b><span class="meta">${esc(acctName(e.account_id))} · ${fmtDay(e.ts)} ${fmtTime(e.ts)}</span></div><span class="meta">${ago(e.ts)}</span></div>`).join("")
        : `<p class="muted">No Item Market sales yet.</p>`}</div></section>`);
}

/* ---------------- Stock (display case + goals) ---------------- */
function viewStock() {
  if (state.holdings === null || state.goals === null) return shell("", needSql("the Stock page"));
  const disp = state.holdings.filter(h => h.place === "display");
  const accts = [...new Set(disp.map(h => h.account_id))];
  const goals = state.goals.filter(g => g.kind === "stock");
  const names = Object.values(itemsCache()).map(i => i.name).sort();
  shell("What's on display, and the stock you want to have ready.", `
    <section class="card">
      <div class="head"><h3>Goals</h3></div>
      ${goals.length ? `<div class="goals">${goals.map(g => { const p = goalProgress(g), v = itemValue(p.id);
        const days = g.due ? Math.ceil((new Date(g.due) - Date.now()) / 86400000) : null;
        return `<div class="goal ${p.left === 0 ? "done" : days != null && days < 0 ? "late" : ""}">
          ${thumb(p.id, "", "lg")}
          <div class="gbody"><div class="gtop"><b>${esc(g.item_name)}</b><span class="num">${p.have} / ${g.target}</span></div>
            <div class="bar"><i style="width:${p.pct}%"></i></div>
            <span class="meta">${p.left === 0 ? "Goal reached 🎉" : `${p.left} to go`}${g.due ? ` · ${days < 0 ? "was due" : "by"} ${new Date(g.due).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}${days >= 0 ? ` (${days} d)` : ""}` : ""}${p.inv ? ` · ${p.inv} more in inventories` : ""}${p.left && v ? ` · ~${short(p.left * v)} to finish` : ""}${g.note ? ` · ${esc(g.note)}` : ""}</span></div>
          <button class="ghost xs" type="button" data-delgoal="${g.id}" aria-label="Delete goal">✕</button></div>`; }).join("")}</div>`
        : `<p class="muted">No goals yet. Add one below.</p>`}
      <form id="goalForm" class="formgrid" autocomplete="off">
        <label class="grow">Item<input id="gItem" list="itemNames" required placeholder="Xanax"></label>
        <label>Target<input id="gTarget" type="number" min="1" required placeholder="20"></label>
        <label>By (optional)<input id="gDue" type="date"></label>
        <label class="grow">Note<input id="gNote" maxlength="120" placeholder="for the shop opening"></label>
        <button class="primary" type="submit">Add goal</button><span class="status" id="gStatus"></span>
        <datalist id="itemNames">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      </form>
      <p class="note">Progress counts what's in the display case. Units in your inventories are shown as a hint.</p>
    </section>
    ${accts.length ? accts.map(a => { const list = disp.filter(h => h.account_id === a).sort((x, y) => (x.item_type || "").localeCompare(y.item_type || "") || x.item_name.localeCompare(y.item_name));
      return `<section class="card"><div class="head"><h3>${esc(acctName(a))}'s display</h3><span class="meta">${num(list.reduce((s, h) => s + h.qty, 0))} items · ${list.length} kinds</span></div>
      <div class="tiles">${list.map(h => `<div class="tile">${thumb(h.item_id, "", "lg")}<b>${esc(h.item_name)}</b><span class="qty">× ${num(h.qty)}</span></div>`).join("")}</div></section>`; }).join("")
      : `<section class="card"><p class="muted">No display case data yet. Sync with the <b>display</b> permission on your key.</p></section>`}`);
  document.getElementById("goalForm").onsubmit = async ev => {
    ev.preventDefault();
    const st = document.getElementById("gStatus"), name = document.getElementById("gItem").value.trim();
    const id = itemIdByName(name);
    const row = { kind: "stock", item_id: id, item_name: id ? itemsCache()[id].name : name, target: +document.getElementById("gTarget").value,
      due: document.getElementById("gDue").value || null, note: document.getElementById("gNote").value.trim() || null, created_by: session.user.email };
    const { error } = await sb.from("goals").insert(row);
    if (error) { st.textContent = error.message; st.className = "status err"; return; }
    await loadAll(); render();
  };
  $app.querySelectorAll("[data-delgoal]").forEach(b => b.onclick = async () => {
    if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Delete?"; b.classList.add("danger"); return; }
    await sb.from("goals").delete().eq("id", +b.dataset.delgoal); await loadAll(); render();
  });
}

/* ---------------- Inventory ---------------- */
let invTab = null, invSearch = "";
function viewInventory() {
  if (state.holdings === null) return shell("", needSql("the Inventory page"));
  const ps = [...state.profiles].sort((a, b) => String(a.torn_name).localeCompare(String(b.torn_name)));
  if (!invTab || !ps.some(p => +p.torn_id === invTab)) invTab = +(meProfile()?.torn_id || ps[0]?.torn_id || 0);
  const all = state.holdings.filter(h => h.place === "inv" && +h.account_id === invTab);
  const q = invSearch.toLowerCase();
  const list = all.filter(h => !q || String(h.item_name).toLowerCase().includes(q) || String(h.item_type).toLowerCase().includes(q));
  const groups = new Map(); for (const h of list) { const k = h.item_type || "Other"; (groups.get(k) || groups.set(k, []).get(k)).push(h); }
  const updated = all.length ? Math.max(...all.map(h => new Date(h.updated_at).getTime())) : 0;
  let st = null; try { st = JSON.parse(LS.get("atlas_inv_status_" + invTab) || "null"); } catch {}
  const mineTab = +meProfile()?.torn_id === invTab;
  const diag = (mineTab && lastSyncNote?.warnings?.length ? `<p class="meta out">Sync notes: ${esc(lastSyncNote.warnings.join(" | "))}</p>` : "") + (mineTab && st ? `<p class="meta">Last read on this device ${ago(st.ts)}: ${st.ok ? `${st.count} kinds of items from ${st.cats} categories` : `<span class="out">failed · ${esc(st.error)}</span>`}${st.ok && st.refused?.length ? ` · refused: ${esc(st.refused.join(" | "))}` : ""}</p>` : "");
  shell("Each account's inventory, readable from anywhere. Worn gear is left out.", `
    <div class="toolbar">
      <div class="seg tabs" role="tablist">${ps.map(p => `<button type="button" role="tab" data-inv="${p.torn_id}" aria-selected="${+p.torn_id === invTab}" aria-pressed="${+p.torn_id === invTab}">${esc(p.torn_name)}</button>`).join("")}</div>
      <input id="invQ" type="search" placeholder="Search items" value="${esc(invSearch)}" aria-label="Search items">
      <span class="meta">${updated ? `updated ${ago(updated / 1000)}` : "not read yet"} · refreshes every 10 min</span>
    </div>${diag}
    ${groups.size ? [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([type, items]) => `<section class="card">
      <div class="head"><h3>${esc(type)}</h3><span class="meta">${num(items.reduce((a, h) => a + h.qty, 0))}</span></div>
      <div class="tiles">${items.sort((a, b) => a.item_name.localeCompare(b.item_name)).map(h => `<div class="tile">${thumb(h.item_id, "", "lg")}<b>${esc(h.item_name)}</b><span class="qty">× ${num(h.qty)}</span></div>`).join("")}</div></section>`).join("")
      : `<section class="card"><p class="muted">${all.length ? "No items match that search." : `Nothing here yet. ${+meProfile()?.torn_id === invTab ? "Sync (tap the Live button) to read your inventory." : "It fills in after this account syncs."}`}</p></section>`}`);
  $app.querySelectorAll("[data-inv]").forEach(b => b.onclick = () => { invTab = +b.dataset.inv; render(); });
  const qi = document.getElementById("invQ");
  qi.oninput = () => { invSearch = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { const pos = qi.selectionStart; render(); const n = document.getElementById("invQ"); n.focus(); n.setSelectionRange(pos, pos); }, 200); };
}

/* ---------------- Flights ---------------- */
function viewFlights() {
  const ps = state.profiles;
  const plans = (state.flights || []).filter(f => new Date(f.depart_at) > Date.now() - 12 * 3600000);
  const now = new Date();
  shell("Where everyone is, and the trips you've planned. Times use your clock; flights assume the airstrip.", `
    <div class="grid2c">${ps.map(p => { const t = travelState(p);
      const pct = t.kind === "flying" ? Math.min(100, (nowTs() - t.t.departed) / Math.max(1, t.t.arrival - t.t.departed) * 100) : 0;
      return `<section class="card flight ${t.kind}">
        <div class="head"><div class="acc-h"><span class="av big">${esc((p.torn_name || "?")[0])}</span><div><b>${esc(p.torn_name)}</b><span class="meta">${esc(t.sub || "")}</span></div></div><span class="pill ${t.kind}">${t.kind === "flying" ? "In the air" : t.kind === "abroad" ? "Abroad" : t.kind === "home" ? "Home" : "—"}</span></div>
        <div class="fbig">${esc(t.label)}</div>
        ${t.kind === "flying" ? `<div class="route"><span>${esc(t.t.destination === "Torn" ? "Abroad" : "Torn")}</span><div class="track"><i style="width:${pct}%"></i><em style="left:${pct}%">✈</em></div><span>${esc(t.t.destination)}</span></div>
          <p class="meta"><span data-count="${t.t.arrival}">${dur(t.left)}</span> left · lands ${localClock(new Date(t.t.arrival * 1000))}</p>` : ""}
        <p class="meta">read ${p.travel?.read ? ago(p.travel.read) : "never"}</p>
      </section>`; }).join("") || `<section class="card"><p class="muted">Sync to see travel.</p></section>`}</div>

    <section class="card">
      <div class="head"><h3>Planned trips</h3></div>
      ${state.flights === null ? `<p class="status err">Run the Atlas SQL in Supabase to plan trips.</p>` : plans.length ? `<div class="plans">${plans.map(f => { const dep = new Date(f.depart_at), m = routeMin(f.destination);
        const land = new Date(dep.getTime() + m * 60000), back = new Date(dep.getTime() + 2 * m * 60000);
        return `<div class="plan ${dep < now ? "past" : ""}"><div class="when"><b>${dep.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</b><span>${localClock(dep)}</span></div>
          <div><b>${esc(f.who)} → ${esc(f.destination)}</b><span class="meta">${m ? `lands ${localClock(land)} · back ${localClock(back)}` : ""}${f.note ? ` · ${esc(f.note)}` : ""}</span></div>
          <button class="ghost xs" type="button" data-delplan="${f.id}" aria-label="Delete trip">✕</button></div>`; }).join("")}</div>` : `<p class="muted">No trips planned.</p>`}
      ${state.flights === null ? "" : `<form id="planForm" class="formgrid">
        <label>Who<select id="pWho">${[...ps.map(p => p.torn_name), "Both"].map(n => `<option>${esc(n)}</option>`).join("")}</select></label>
        <label>To<select id="pDest">${ROUTES.map(([n, m]) => `<option value="${n}">${n} · ${dur(m * 60)}</option>`).join("")}</select></label>
        <label>Leaves<input id="pDep" type="datetime-local" required value="${toLocalInput(new Date(Date.now() + 3600000))}"></label>
        <label class="grow">Note<input id="pNote" maxlength="120" placeholder="18 Tribulus for the museum"></label>
        <button class="primary" type="submit">Add trip</button><span class="status" id="pStatus"></span></form>`}
    </section>

    <section class="card"><div class="head"><h3>Flight times · airstrip</h3><span class="meta">if you leave now</span></div>
      <div class="tablewrap"><table><thead><tr><th>Destination</th><th>One way</th><th>Lands</th><th>Back home</th></tr></thead><tbody>
      ${ROUTES.map(([n, m]) => `<tr><td>${n}</td><td class="num">${dur(m * 60)}</td><td class="num">${localClock(new Date(Date.now() + m * 60000))}</td><td class="num">${localClock(new Date(Date.now() + 2 * m * 60000))}</td></tr>`).join("")}
      </tbody></table></div></section>`);
  const pf = document.getElementById("planForm");
  if (pf) pf.onsubmit = async ev => {
    ev.preventDefault();
    const st = document.getElementById("pStatus");
    const { error } = await sb.from("flight_plans").insert({ who: document.getElementById("pWho").value, destination: document.getElementById("pDest").value,
      depart_at: new Date(document.getElementById("pDep").value).toISOString(), note: document.getElementById("pNote").value.trim() || null, created_by: session.user.email });
    if (error) { st.textContent = error.message; st.className = "status err"; return; }
    await loadAll(); render();
  };
  $app.querySelectorAll("[data-delplan]").forEach(b => b.onclick = async () => { await sb.from("flight_plans").delete().eq("id", +b.dataset.delplan); await loadAll(); render(); });
}

/* ---------------- Museum ---------------- */
function viewMuseum() {
  if (state.holdings === null || state.goals === null) return shell("", needSql("the Museum page"));
  const goals = new Map(state.goals.filter(g => g.kind === "museum").map(g => [g.item_name, g]));
  let totalPts = 0;
  const sets = MUSEUM.map(set => {
    const items = set.items.map(([name, need, where]) => { const have = ownedByName(name); return { name, need, where, have, id: itemIdByName(name), sets: Math.floor(have / need) }; });
    const complete = Math.min(...items.map(i => i.sets));
    totalPts += complete * set.points;
    return { ...set, items, complete, goal: goals.get(set.key) };
  });
  shell("What you're saving for museum sets. Counts both inventories and display cases.", `
    <div class="grid3">
      <div class="card stat"><div class="label">Complete sets now</div><span class="num">${sets.reduce((a, s) => a + s.complete, 0)}</span></div>
      <div class="card stat"><div class="label">Points ready</div><span class="num in">${num(totalPts)}</span><small>from complete sets</small></div>
      <div class="card stat"><div class="label">Closest set</div><span class="num">${(() => { const c = sets.filter(s => s.complete === 0).map(s => [s.name, s.items.filter(i => i.have < i.need).length]).sort((a, b) => a[1] - b[1])[0]; return c ? esc(c[0].replace(" Set", "")) : "—"; })()}</span><small>${(() => { const c = sets.filter(s => s.complete === 0).map(s => s.items.filter(i => i.have < i.need).length).sort((a, b) => a - b)[0]; return c != null ? `${c} item${c === 1 ? "" : "s"} missing` : "every set has at least one"; })()}</small></div>
    </div>
    ${sets.map(s => { const target = s.goal?.target || 0, pct = target ? Math.min(100, s.complete / target * 100) : 0;
      const nextMissing = s.items.filter(i => i.have < (s.complete + 1) * i.need);
      return `<section class="card mset" data-set="${s.key}">
        <div class="head"><div><h3>${esc(s.name)}</h3><span class="meta">${num(s.points)} points per set · ${s.complete} complete${s.complete ? ` = ${num(s.complete * s.points)} pts` : ""}</span></div>
          <form class="goalinline" data-goalset="${s.key}"><label>Goal<input type="number" min="1" value="${target || ""}" placeholder="sets" aria-label="Goal: number of sets"></label><button class="ghost xs" type="submit">Save</button></form></div>
        ${target ? `<div class="bar"><i style="width:${pct}%"></i></div><p class="meta">${s.complete} / ${target} sets${s.complete >= target ? " · goal reached 🎉" : ""}</p>` : ""}
        <div class="checklist">${s.items.map(i => { const ok = i.have >= (s.complete + 1) * i.need;
          return `<div class="ck ${i.have >= i.need ? "have" : "miss"}">${thumb(i.id)}<div><b>${esc(i.name.replace("Companion Script : ", "Script · "))}</b><span class="meta">${i.where ? esc(i.where) : `needs ${i.need}`}</span></div><span class="cnt ${ok ? "ok" : ""}">${num(i.have)}${i.need > 1 ? `/${i.need}` : ""}</span></div>`; }).join("")}</div>
        <p class="meta">${nextMissing.length ? `For set #${s.complete + 1}: ${nextMissing.map(i => esc(i.name.replace("Companion Script : ", ""))).join(", ")}` : "Everything for the next set is here"}</p>
      </section>`; }).join("")}
    <section class="card"><h3>Single artifacts</h3>
      <div class="checklist">${ARTIFACTS.map(([name, pts, how]) => { const have = ownedByName(name);
        return `<div class="ck ${have ? "have" : "miss"}">${thumb(itemIdByName(name))}<div><b>${esc(name)}</b><span class="meta">${num(pts)} pts · ${esc(how)}</span></div><span class="cnt ${have ? "ok" : ""}">${num(have)}</span></div>`; }).join("")}</div>
      <p class="note">Education-unlocked artifacts only start to appear after the matching History course is finished.</p>
    </section>`);
  $app.querySelectorAll("[data-goalset]").forEach(f => f.onsubmit = async ev => {
    ev.preventDefault();
    const key = f.dataset.goalset, v = Math.round(+f.querySelector("input").value || 0);
    await sb.from("goals").delete().eq("kind", "museum").eq("item_name", key);
    if (v > 0) await sb.from("goals").insert({ kind: "museum", item_name: key, target: v, created_by: session.user.email });
    await loadAll(); render();
  });
}

/* ---------------- Rent ---------------- */
function viewRent() {
  const r = rentInfo(), rent = r.rent, w = wealth();
  const log = [...(state.rentLog || [])].sort((a, b) => new Date(b.paid_at) - new Date(a.paid_at));
  const lastRent = log[0] || null;
  const left = r.due ? (r.due - Date.now()) / 1000 : null;
  const weekAgo = nowTs() - 7 * 86400;
  const wk = statementRows().filter(x => x.ts >= weekAgo && !x.internal);
  const daily = (wk.filter(x => x.dir === "in").reduce((a, x) => a + x.amount, 0) - wk.filter(x => x.dir === "out").reduce((a, x) => a + x.amount, 0)) / 7;
  const gap = Math.max(0, rent.amount - r.free);
  shell(`${money(rent.amount)} every ${rent.every_days} day${rent.every_days === 1 ? "" : "s"}`, `
    <section class="card renthero">
      ${ring(r.pct, r.pct >= 100 ? "100%" : Math.floor(r.pct) + "%", r.enough ? "var(--in)" : "var(--accent)")}
      <div class="rh">
        <span class="pill ${r.enough ? "home" : "flying"}">${r.enough ? "Covered" : "Not covered yet"}</span>
        <div class="big2 num">${r.due ? (left > 0 ? dur(left) : "Overdue") : "—"}</div>
        <p class="meta">${r.due ? `due ${r.due.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "Set the next due date below"}</p>
        <p class="meta">${gap === 0 ? `You have it, with ${short(r.free - rent.amount)} to spare.` : daily > 0 ? `${short(gap)} to go · about ${Math.max(1, Math.ceil(gap / daily))} day(s) at the last 7 days' pace` : `${short(gap)} to go`}</p>
      </div>
      <div class="rbtns">
        <button class="primary" id="paidRent" type="button" ${r.due ? "" : "disabled"}>Mark rent paid</button>
        ${lastRent ? `<button class="ghost" id="undoRent" type="button">Undo last payment</button>` : ""}
        <span class="status" id="rentStatus"></span>
      </div>
    </section>
    <div class="grid3">
      <div class="card stat"><div class="label">Wallets + stocks</div><span class="num">${money(w.total)}</span><small>${short(w.wallets)} wallets · ${short(w.stocks)} stocks</small></div>
      <div class="card stat"><div class="label">Free for rent</div><span class="num ${r.enough ? "in" : "out"}">${money(r.free)}</span>${r.owed ? `<small>after ${short(r.owed)} owed to suppliers</small>` : ""}</div>
      <div class="card stat"><div class="label">Last paid</div><span class="num">${lastRent ? new Date(lastRent.paid_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "—"}</span><small>${lastRent ? esc(byEmail(lastRent.paid_by)) : "no payments yet"}</small></div>
    </div>
    <div class="two">
      <form class="card formgrid" id="rentForm"><h3 class="full">Rent settings</h3>
        <label>Amount<input id="rAmt" type="number" min="0" step="100000" value="${rent.amount}"></label>
        <label>Every (days)<input id="rEvery" type="number" min="1" value="${rent.every_days}"></label>
        <label class="grow">Next due (your clock)<input id="rDue" type="datetime-local" value="${r.due ? toLocalInput(r.due) : ""}"></label>
        <button class="primary" type="submit">Save</button></form>
      <section class="card"><h3>History</h3>
        <div class="slist">${log.length ? log.slice(0, 12).map(x => `<div class="sline out">${thumb(null, "out")}<div class="swhat"><b>Rent</b><span class="meta">${new Date(x.paid_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · ${esc(byEmail(x.paid_by))}</span></div><span class="samt">−${money(x.amount)}</span></div>`).join("") : `<p class="muted">No payments marked yet.</p>`}</div>
      </section>
    </div>`);
  document.getElementById("rentForm").onsubmit = async ev => {
    ev.preventDefault();
    const v = document.getElementById("rDue").value;
    await saveSetting("rent", { amount: +document.getElementById("rAmt").value, every_days: +document.getElementById("rEvery").value, next_due: v ? new Date(v).toISOString() : null });
    render();
  };
  const undo = document.getElementById("undoRent");
  if (undo) undo.onclick = async () => {
    if (undo.dataset.confirm !== "1") { undo.dataset.confirm = "1"; undo.textContent = "Click again to undo"; undo.classList.add("danger"); return; }
    undo.disabled = true;
    await sb.from("rent_log").delete().eq("id", lastRent.id);
    if (r.due) await saveSetting("rent", { ...rent, next_due: new Date(r.due.getTime() - rent.every_days * 86400000).toISOString() });
    await loadAll(); render();
  };
  document.getElementById("paidRent").onclick = async ev => {
    const btn = ev.currentTarget;
    if (btn.dataset.confirm !== "1") { btn.dataset.confirm = "1"; btn.textContent = "Confirm: rent paid"; return; }
    btn.disabled = true;
    await sb.from("rent_log").insert({ amount: rent.amount, paid_by: session.user.email });
    await saveSetting("rent", { ...rent, next_due: new Date(r.due.getTime() + rent.every_days * 86400000).toISOString() });
    await loadAll(); render();
  };
}

/* ---------------- Settings ---------------- */
function viewSettings() {
  const ts = Number(state.settings.tracking_start) || 0;
  const pal = document.documentElement.dataset.palette;
  shell("", `
    <div class="two">
      <form class="card formgrid" id="keyForm"><h3 class="full">Your Torn API key</h3>
        <p class="note full">Use a <b>Custom</b> key. <b>User:</b> basic, log, money, inventory, bazaar, itemmarket, stocks, display, travel. <b>Torn:</b> items, logtypes, stocks. It stays in this browser and is only sent to api.torn.com.</p>
        <label class="grow">Key<input id="tkey" type="password" autocomplete="off" value="${esc(tornKey())}" placeholder="paste your key"></label>
        <button class="primary" type="submit">Save key</button><button class="ghost" id="forgetKey" type="button">Remove</button>
        <div class="full row"><button class="ghost" id="syncNow" type="button" ${tornKey() ? "" : "disabled"}>Sync now (with inventory)</button><span class="status" id="syncStatus">${lastSyncNote ? esc(lastSyncNote.msg) : ""}</span></div>
        ${lastSyncNote?.warnings?.length ? `<ul class="warnlist full">${lastSyncNote.warnings.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      </form>
      <section class="card"><h3>Look</h3>
        <div class="palettes">${Object.entries(PALETTES).map(([k, v]) => `<button type="button" data-pal="${k}" aria-pressed="${pal === k}"><span class="sw sw-${k}"></span>${v}</button>`).join("")}</div>
        <p class="note">Saved on this device only, so each of you can pick your own.</p>
        <label>Day starts at<select id="tz"><option value="tct">Midnight TCT (Torn time)</option><option value="local" ${LS.get("cf_tz") === "local" ? "selected" : ""}>Midnight on my clock</option></select></label>
      </section>
      <section class="card"><h3>Accounts</h3>
        ${state.profiles.map(p => `<div class="acc-h line"><span class="av big">${esc((p.torn_name || "?")[0])}</span><div><b>${esc(p.torn_name || "?")} [${p.torn_id || "?"}]</b><span class="meta">${esc(p.email || "")} · synced ${p.synced_ts ? ago(+p.synced_ts) : "never"}</span></div></div>`).join("") || `<p class="muted">Nobody has synced yet.</p>`}
        <p class="note">With Atlas open, each browser syncs its own account every 2 minutes and picks up the other account's syncs on its own.</p>
      </section>
      <form class="card formgrid" id="trackForm"><h3 class="full">Tracking start</h3>
        <p class="note full">Logs before this moment are ignored.</p>
        <label class="grow">Start (your clock)<input id="tstart" type="datetime-local" value="${ts ? toLocalInput(new Date(ts * 1000)) : ""}"></label>
        <button class="primary" type="submit">Save</button></form>
      <form class="card formgrid" id="pwForm"><h3 class="full">Password</h3>
        <label>New password<input id="pw1" type="password" minlength="8" autocomplete="new-password" required></label>
        <label>Repeat<input id="pw2" type="password" minlength="8" autocomplete="new-password" required></label>
        <button class="primary" type="submit">Update</button><button class="ghost" id="logout" type="button">Sign out</button>
        <span class="status full" id="pwStatus"></span></form>
    </div>`);
  document.getElementById("keyForm").onsubmit = ev => { ev.preventDefault(); LS.set("cf_torn_key", document.getElementById("tkey").value.trim()); _byName = null; render(); runSync(true); };
  document.getElementById("forgetKey").onclick = () => { LS.del("cf_torn_key"); render(); };
  document.getElementById("syncNow").onclick = () => runSync(true);
  $app.querySelectorAll("[data-pal]").forEach(b => b.onclick = () => { applyPalette(b.dataset.pal); render(); });
  document.getElementById("tz").onchange = e => { LS.set("cf_tz", e.target.value); render(); };
  document.getElementById("trackForm").onsubmit = async ev => { ev.preventDefault(); const v = document.getElementById("tstart").value; await saveSetting("tracking_start", v ? Math.floor(new Date(v).getTime() / 1000) : null); render(); };
  document.getElementById("pwForm").onsubmit = async ev => {
    ev.preventDefault();
    const st = document.getElementById("pwStatus"), a = document.getElementById("pw1").value, b = document.getElementById("pw2").value;
    if (a !== b) { st.textContent = "The two passwords don't match."; st.className = "status err full"; return; }
    const { error } = await sb.auth.updateUser({ password: a });
    st.textContent = error ? error.message : "Password updated."; st.className = "status full " + (error ? "err" : "okc");
  };
  document.getElementById("logout").onclick = () => sb.auth.signOut();
}

/* ---------------- Auth ---------------- */
function authCard(inner) {
  $app.innerHTML = `<div class="authwrap"><div class="card auth">
    <div class="brand big">${ROSE}<div><h1>Atlas</h1><p>Bella &amp; Riven Ventures</p></div></div>${inner}</div></div>`;
}
function viewLogin(msg = "") {
  authCard(`<form id="loginForm" class="authform">
      <label>Email<input id="em" type="email" autocomplete="username" required></label>
      <label>Password<input id="pw" type="password" autocomplete="current-password" required></label>
      <button class="primary" type="submit">Sign in</button>
      <button class="ghost" id="forgot" type="button">Forgot password</button>
      <span class="status" id="loginStatus">${esc(msg)}</span></form>`);
  const st = document.getElementById("loginStatus");
  document.getElementById("loginForm").onsubmit = async ev => {
    ev.preventDefault(); st.textContent = "Signing in…"; st.className = "status";
    const { error } = await sb.auth.signInWithPassword({ email: document.getElementById("em").value, password: document.getElementById("pw").value });
    if (error) { st.textContent = "Wrong email or password."; st.className = "status err"; }
  };
  document.getElementById("forgot").onclick = async () => {
    const email = document.getElementById("em").value;
    if (!email) { st.textContent = "Type your email first."; st.className = "status err"; return; }
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    st.textContent = error ? error.message : "Check your inbox for a reset link."; st.className = "status " + (error ? "err" : "okc");
  };
}
function viewNewPassword() {
  authCard(`<form id="npForm" class="authform">
      <label>New password<input id="np" type="password" minlength="8" autocomplete="new-password" required></label>
      <button class="primary" type="submit">Save password</button>
      <span class="status" id="npStatus"></span></form>`);
  document.getElementById("npForm").onsubmit = async ev => {
    ev.preventDefault();
    const { error } = await sb.auth.updateUser({ password: document.getElementById("np").value });
    const st = document.getElementById("npStatus");
    if (error) { st.textContent = error.message; st.className = "status err"; return; }
    start();
  };
}

let recovering = false, startedFor = null;
async function start() {
  if (!session) stopLive();
  recovering = false;
  startedFor = session?.user?.id || null;
  if (!session) return viewLogin();
  try { await loadAll(); if (state.suppliers.length && await settleDuplicates()) await loadAll(); render(); startLive(); }
  catch (e) { authCard(`<p class="status err">${esc(e.message)}</p>`); }
}

// Supabase advises not to call its API inside this callback directly, so defer with setTimeout.
sb.auth.onAuthStateChange((event, s) => {
  session = s;
  if (event === "PASSWORD_RECOVERY") { recovering = true; setTimeout(viewNewPassword, 0); return; }
  if (recovering && event !== "SIGNED_OUT") return;
  const uid = s?.user?.id || null;
  if (event === "SIGNED_OUT" || event === "INITIAL_SESSION" || (event === "SIGNED_IN" && uid !== startedFor)) setTimeout(start, 0);
});
window.addEventListener("hashchange", () => { if (session && !recovering && loadedAt) render(); });
})();
