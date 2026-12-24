/* 롤토체스 운영 연습 엔진. 수치는 모두 data/patch.json 에서 읽는다. */
(function (root) {
'use strict';

function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function prepare(D) {
  const E = { D, byId: {}, byCost: { 1: [], 2: [], 3: [], 4: [], 5: [] }, comp: {}, sched: [], idxOf: {} };
  for (const c of D.champions) { E.byId[c.id] = c; if (E.byCost[c.cost]) E.byCost[c.cost].push(c.id); }
  for (const c of D.comps) {
    E.comp[c.id] = Object.assign({}, c, { core: c.core.filter(id => E.byId[id]) });
    E.comp[c.id].coreSet = new Set(E.comp[c.id].core);
  }
  for (const s of D.rounds.stages) D.rounds.pattern.forEach((t, i) => {
    const label = s + '-' + (i + 1);
    E.idxOf[label] = E.sched.length;
    E.sched.push({ stage: s, label, type: t });
  });
  E.traits = D.traits || {};
  E.locked = new Set(Object.keys(D.unlocks || {})); // 해금 전엔 상점에 안 나오는 챔피언
  E.comps = {}; E.recipe = {}; E.itemById = {};
  const IT = D.items || { components: [], recipes: [] };
  for (const c of IT.components) { E.comps[c.id] = c; E.itemById[c.id] = Object.assign({ comp: true }, c); }
  for (const r of IT.recipes) { E.recipe[r.from.slice().sort().join('+')] = r.id; E.itemById[r.id] = r; }
  E.compIds = IT.components.map(c => c.id);
  const conv = st => Object.assign({}, st, {
    levels: st.levels.map(([l, v]) => [E.idxOf[l], v]),
    rollDowns: st.rollDowns.map(([l, f]) => [E.idxOf[l], f]),
    slowRoll: st.slowRoll ? Object.assign({}, st.slowRoll, { from: E.idxOf[st.slowRoll.from] }) : null
  });
  E.conv = conv;
  E.styles = {}; for (const k in D.styles) E.styles[k] = conv(D.styles[k]);
  /* 학습으로 찾은 운영 방식: 내 쪽(미리 돌려 보기 포함)만 쓴다. 상대는 보통 메타 운영을 그대로 한다 */
  E.enc = {}; for (const x of (D.encounters && D.encounters.list) || []) E.enc[x.id] = x;
  E.aug = {}; E.augRounds = new Set();
  if (D.augments) { const pn = new Set(D.augments.prismaticNames || []); for (const a of D.augments.list) { if (pn.has(a.name)) a.tier = 'prismatic'; /* 확인된 프리즘 목록이 우선 */ E.aug[a.id] = a; } for (const l of D.augments.rounds) E.augRounds.add(E.idxOf[l]); }
  E.learned = {}; for (const k in (D.learned || {})) if (D.learned[k] && D.learned[k].levels) E.learned[k] = conv(D.learned[k]);
  E.idx24 = E.idxOf["2-4"] != null ? E.idxOf["2-4"] : -1;
  return E;
}

/* ---------- 유닛 ---------- */
const copiesOf = s => s === 1 ? 1 : s === 2 ? 3 : 9;
function copies(p, cid) { let n = 0; for (const u of p.units) if (u.c === cid) n += copiesOf(u.s); return n; }
function sellValue(E, u) {
  const c = E.byId[u.c].cost;
  if (u.s === 1) return c;
  return c === 1 ? copiesOf(u.s) : copiesOf(u.s) * c - 1;
}
function combine(p, cid) {
  for (let s = 1; s <= 2; s++) {
    const same = p.units.filter(u => u.c === cid && u.s === s);
    if (same.length >= 3) {
      const three = same.slice(0, 3);
      const keep = three.find(u => u.pos && u.pos[0] === 'b') || three.find(u => u.pos) || {};
      p.units = p.units.filter(u => three.indexOf(u) < 0);
      const nu = { c: cid, s: s + 1 }; if (keep.pos) nu.pos = keep.pos;
      const its = [].concat(...three.map(u => u.it || []));
      if (its.length) { nu.it = its.slice(0, 3); if (its.length > 3) (p.items = p.items || []).push(...its.slice(3)); }
      p.units.push(nu);
    }
  }
}
function unitPower(E, u) {
  const c = E.byId[u.c].cost, B = E.D.balance;
  return B.costPower[c] * B.starMult[c][u.s - 1];
}
function capacity(E, p) { return p.level + E.D.economy.benchSize; }
function wouldCombine(p, cid) { return p.units.filter(u => u.c === cid && u.s === 1).length >= 2; }

/* 보드: 레벨만큼 가장 센 유닛을 자동으로 올린다 */
function board(E, p) {
  const comp = E.comp[p.comp], core = comp ? comp.coreSet : null, bias = E.D.balance.coreBias;
  const ch = p.manual ? null : chaseOf(E, p);
  const arr = p.units.map((u, i) => ({ u, i, pw: unitPower(E, u) * (core && core.has(u.c) ? bias : ch && (ch.c.has(u.c) || (E.byId[u.c].traits || []).some(t => ch.tr.has(t))) ? bias : 1) }));
  arr.sort((a, b) => b.pw - a.pw);
  const picked = [], seen = new Set();
  for (const a of arr) {
    if (picked.length >= p.level) break;
    if (p.manual) { if (a.u.pos && a.u.pos[0] === 'b') picked.push(a); continue; }
    if (seen.has(a.u.c)) continue; seen.add(a.u.c); picked.push(a);
  }
  return picked;
}
/* 보드 위 특성 단계: { 특성이름: { n: 서로 다른 챔피언 수, tier: 켜진 단계 수, breaks } } */
function traitsOf(E, units) {
  const seen = new Set(), out = {};
  for (const u of units) {
    if (seen.has(u.c)) continue; seen.add(u.c);
    for (const t of (E.byId[u.c].traits || [])) {
      const o = out[t] || (out[t] = { n: 0, tier: 0, breaks: (E.traits[t] || {}).breaks || [1] });
      o.n++;
    }
  }
  for (const t in out) { const o = out[t]; o.tier = o.breaks.filter(b => o.n >= b).length; }
  return out;
}
function spotFactor(E, u, p) {
  if (!p.manual || !u.pos || u.pos[0] !== 'b') return 1;
  const r = Math.floor(+u.pos.slice(1) / 7), role = E.byId[u.c].role, B = E.D.balance.badSpot || {};
  if (role === 'back' && r === 0) return B.backInFront || 1;
  if (role === 'front' && r === 3) return B.frontInBack || 1;
  return 1;
}
/* ---------- 아이템 ---------- */
function itemBonus(E, u) {
  if (!u.it || !u.it.length) return 0;
  const B = E.D.balance.item || {}, role = E.byId[u.c].role;
  let b = 0;
  for (const id of u.it) {
    const x = E.itemById[id]; if (!x) continue;
    if (x.comp) b += B.component || 0;
    else { const k = (E.D.itemCalib && E.D.itemCalib[id]) || 1; // 실제 통계로 맞춘 아이템별 힘
      b += k * (x.role === 'utility' ? (B.utility || 0) : (x.role === 'carry') === (role === 'back') ? (B.match || 0) : (B.other || 0)); }
  }
  return b;
}
/* 재료 아이템을 유닛에 올린다. 재료끼리 만나면 완성 아이템이 된다 */
function canEquip(E, u, id) {
  const it = u.it || [], x = E.itemById[id]; if (!x) return false;
  if (x.comp && it.length && E.itemById[it[it.length - 1]] && E.itemById[it[it.length - 1]].comp) return true;
  return it.length < 3;
}
function equip(E, p, itemIdx, unit) {
  const id = (p.items || [])[itemIdx]; if (!id || !unit || !canEquip(E, unit, id)) return null;
  const it = unit.it || (unit.it = []), x = E.itemById[id];
  p.items.splice(itemIdx, 1);
  const last = it[it.length - 1];
  if (x.comp && last && E.itemById[last] && E.itemById[last].comp) {
    const made = E.recipe[[last, id].sort().join('+')];
    if (made) { it[it.length - 1] = made; return made; }
  }
  it.push(id); return id;
}
/* 아이템 칸에서 재료 두 개를 겹치면 완성 아이템으로 */
function combineBench(E, p, i, j) {
  const a = (p.items || [])[i], b = (p.items || [])[j];
  if (i === j || !a || !b || !E.itemById[a].comp || !E.itemById[b].comp) return null;
  const made = E.recipe[[a, b].sort().join('+')]; if (!made) return null;
  const k = Math.min(i, j); p.items.splice(Math.max(i, j), 1); p.items[k] = made; return made;
}
function setStart(E, g, p, start) { // 시작 유닛·아이템을 직접 정할 때
  if (start.units && start.units.length) {
    for (const u of p.units) g.pool[u.c] += u.s === 1 ? 1 : u.s === 2 ? 3 : 9;
    p.units = [];
    for (const cid of start.units) if (g.pool[cid] > 0 && !E.locked.has(cid)) { g.pool[cid]--; p.units.push({ c: cid, s: 1 }); combine(p, cid); }
  }
  if (start.items && start.items.length) p.items = start.items.slice();
}
function grantItems(E, p, n, R) {
  if (!E.compIds.length) return;
  p.items = p.items || [];
  for (let i = 0; i < n; i++) p.items.push(E.compIds[Math.floor(R() * E.compIds.length)]);
}
/* 컴퓨터(및 미리 돌려 보기 속 나)는 가진 아이템을 주력 유닛에 알아서 올린다 */
function autoEquip(E, p) {
  if (!p.items || !p.items.length) return;
  const b = board(E, p).map(a => a.u); if (!b.length) return;
  const by = role => b.filter(u => E.byId[u.c].role === role).sort((x, y) => unitPower(E, y) - unitPower(E, x));
  const ch = chaseOf(E, p), r = ch && ch.items;
  const need = r ? b.filter(u => (r.c ? r.c.indexOf(u.c) >= 0 && u.s >= r.s : (E.byId[u.c].traits || []).some(t => r.tr.indexOf(t) >= 0))) : [];
  const order = [].concat(need.slice(0, 1), by('back').slice(0, 1), by('front').slice(0, 1), by('back').slice(1, 2), b);
  for (let k = p.items.length - 1; k >= 0; k--) {
    const id = p.items[k];
    const t = order.find(u => canEquip(E, u, id) && (!E.itemById[id].comp || (u.it || []).length < 3 || E.itemById[u.it[u.it.length - 1]].comp));
    if (t) equip(E, p, k, t);
  }
}
/* 주력: 보드 위 원거리 유닛 중 (아이템 포함) 가장 센 유닛 */
function carryOf(E, units) {
  let best = null, bp = -1;
  for (const u of units) { if (E.byId[u.c].role !== 'back') continue; const pw = unitPower(E, u) * (1 + itemBonus(E, u)); if (pw > bp) { bp = pw; best = u; } }
  return best;
}
function inCorner(pos) { if (!pos || pos[0] !== 'b') return false; const k = +pos.slice(1), r = Math.floor(k / 7), c = k % 7; return r >= 2 && (c === 0 || c === 6); }
function strength(E, p) {
  const b = board(E, p), units = b.map(a => a.u), tr = traitsOf(E, units), step = E.D.balance.traitStep || 0;
  const carry = carryOf(E, units), cb = E.D.balance.cornerCarry || 1;
  let sum = 0;
  for (const u of units) {
    let m = 1;
    for (const t of (E.byId[u.c].traits || [])) if (tr[t] && tr[t].tier) m += step * tr[t].tier;
    const corner = u === carry && (!p.manual || inCorner(u.pos)) ? cb : 1;
    sum += unitPower(E, u) * m * spotFactor(E, u, p) * (1 + itemBonus(E, u)) * corner;
  }
  let comp = E.comp[p.comp];
  const on = new Set(units.map(u => u.c)), fracOf = c => { let n = 0; for (const id of c.core) if (on.has(id)) n++; return Math.min(1, n / Math.max(1, Math.min(c.core.length, p.level))); };
  /* 상황 추천기 전용(p.calFit): '가려는 덱' 이름이 아니라 실제 보드에 가장 많이 올라간 덱 핵심으로 시너지·덱 보정값을 계산한다.
     보정값은 그 덱 핵심을 올린 만큼만 받고, 나머지는 덱 평균 보정값. (연습기에서는 p.calFit 을 쓰지 않아 영향 없음) */
  let mean = 0, fr = comp && comp.core.length ? fracOf(comp) : 0;
  if (p.calFit && E.D.calib) {
    for (const id in E.comp) { const f = fracOf(E.comp[id]); if (f > fr + 1e-9) { fr = f; comp = E.comp[id]; } }
    const vals = Object.values(E.D.calib); mean = vals.reduce((x, y) => x + y, 0) / (vals.length || 1);
  }
  const syn = 1 + (comp && comp.core.length ? E.D.balance.synergyMax * fr : 0);
  let cal = comp && E.D.calib ? (E.D.calib[comp.id] || 1) : 1;
  if (p.calFit && E.D.calib) cal = mean + (cal - mean) * fr;
  return sum * syn * cal * (1 + (p.augCombat || 0) / 100);
}

/* ---------- 상점 ---------- */
function canSee(E, p, cid) { return !E.locked.has(cid) || !!(p && p.unl && p.unl[cid]); }
function pickChamp(E, g, cost, R, p) {
  const list = E.byCost[cost].filter(id => canSee(E, p, id)); let tot = 0;
  if (!list.length) return null;
  for (const id of list) tot += g.pool[id];
  if (tot <= 0) return null;
  let x = R() * tot;
  for (const id of list) { x -= g.pool[id]; if (x < 0) return id; }
  return list[list.length - 1];
}
function rollShop(E, g, p, R) {
  const odds = E.D.shopOdds[p.level] || E.D.shopOdds[Object.keys(E.D.shopOdds).pop()];
  p.shop = [];
  for (let i = 0; i < E.D.economy.shopSlots; i++) {
    let cid = null;
    for (let t = 0; t < 6 && !cid; t++) {
      let x = R() * 100, cost = 1;
      for (let k = 0; k < 5; k++) { x -= odds[k]; if (x < 0) { cost = k + 1; break; } }
      cid = pickChamp(E, g, cost, R, p);
    }
    p.shop.push(cid);
  }
  /* 방금 해금한 챔피언은 다음 상점 맨 오른쪽에 나온다 */
  if (p.unlShow) { if (g.pool[p.unlShow] > 0) p.shop[p.shop.length - 1] = p.unlShow; p.unlShow = null; }
}
/* ---------- 해금 챔피언 (data/patch.json unlocks). 전투 때 보드 상태로 조건을 확인 ---------- */
function unlockMet(E, g, p, cid, b, tr) {
  const x = E.D.unlocks[cid], r = x.rule, U = p.unc || (p.unc = {});
  if (x.lv && p.level < x.lv) return false;
  if (r.excl && p.unl && p.unl[r.excl]) return false;
  const has = (u, list) => (E.byId[u.c].traits || []).some(t => list.indexOf(t) >= 0), its = u => (u.it || []).length;
  const starsOf = list => { const m = {}; for (const u of b) if (has(u, list)) m[u.c] = Math.max(m[u.c] || 0, u.s); return Object.values(m).reduce((a, v) => a + v, 0); };
  switch (r.t) {
    case 'star': return b.some(u => r.c.indexOf(u.c) >= 0 && u.s >= r.s && its(u) >= r.items);
    case 'traitItems': return b.some(u => has(u, r.tr) && its(u) >= r.items);
    case 'unique': return new Set(b.filter(u => has(u, r.tr)).map(u => u.c)).size >= r.n;
    case 'stars': return starsOf(r.tr) >= r.n;
    case 'activeCount': return r.tr.filter(t => tr[t] && tr[t].tier > 0).length >= r.n;
    case 'rerollsBefore': return (p.rollsEarly || 0) >= r.n;
    case 'itemOnBack': return b.some(u => E.byId[u.c].role === 'back' && (u.it || []).some(id => id === r.item || (E.itemById[id] && (E.itemById[id].from || []).indexOf(r.item) >= 0)));
    case 'gold': return p.gold >= r.n;
    case 'frontRows': { if (!p.manual) return !!(E.comp[p.comp] && E.comp[p.comp].coreSet.has(cid)); // 컴퓨터(자리 없음)는 이 챔피언을 노리는 덱이면 자리를 맞춘 것으로 본다
      const pl = b.filter(u => u.pos && u.pos[0] === 'b'); return pl.length >= 3 && pl.filter(u => Math.floor(+u.pos.slice(1) / 7) <= 1).length <= r.max; }
    case 'costsAll': return !!(tr[r.tr] && tr[r.tr].tier > 0) && [1, 2, 3, 4, 5].every(c => b.some(u => E.byId[u.c].cost === c));
    case 'combatsWith': { const on = r.c ? b.some(u => r.c.indexOf(u.c) >= 0) : r.tr.some(t => tr[t] && tr[t].tier > 0); if (on) U[cid] = (U[cid] || 0) + 1; return (U[cid] || 0) >= r.n; }
    case 'interestWith': case 'dmgWith': return (U[cid] || 0) >= r.n;
  }
  return false;
}
function checkUnlocks(E, g, p) {
  if (!E.locked.size || p.hp <= 0) return;
  const b = board(E, p).map(a => a.u), tr = traitsOf(E, b);
  for (const cid of E.locked) {
    if (p.unl && p.unl[cid]) continue;
    if (unlockMet(E, g, p, cid, b, tr)) { (p.unl = p.unl || {})[cid] = true; p.unlShow = cid; (p.unlNew = p.unlNew || []).push(cid); }
  }
}
function buy(E, g, p, i) {
  const cid = p.shop[i]; if (!cid) return false;
  const cost = E.byId[cid].cost;
  if (p.gold < cost || g.pool[cid] <= 0) return false;
  if (p.units.length >= capacity(E, p) && !wouldCombine(p, cid)) return false;
  p.gold -= cost; g.pool[cid]--; p.shop[i] = null; p.boughtRound = true;
  p.units.push({ c: cid, s: 1 }); combine(p, cid);
  return true;
}
function sell(E, g, p, idx) {
  const u = p.units[idx]; if (!u) return false;
  p.gold += sellValue(E, u); g.pool[u.c] += copiesOf(u.s);
  if (u.it && u.it.length) (p.items = p.items || []).push(...u.it);
  p.units.splice(idx, 1); return true;
}
function countRoll(E, g, p) { if (g.r < (E.idx24 == null ? (E.idx24 = E.sched.findIndex(x => x.label === '2-4')) : E.idx24)) p.rollsEarly = (p.rollsEarly || 0) + 1; }
function reroll(E, g, p, R) {
  if (p.freeRolls > 0) { p.freeRolls--; rollShop(E, g, p, R); p.rolls = (p.rolls || 0) + 1; countRoll(E, g, p); return true; }
  if (p.gold < E.D.economy.rerollCost) return false;
  p.gold -= E.D.economy.rerollCost; rollShop(E, g, p, R); p.rolls = (p.rolls || 0) + 1; countRoll(E, g, p);
  if (p.rollRefund && R() < p.rollRefund) p.freeRolls = (p.freeRolls || 0) + 1; // 새로고침마다 일정 확률로 무료 새로고침
  return true;
}
function addXp(E, p, xp) {
  p.xp += xp;
  while (p.level < E.D.economy.maxLevel && E.D.xpToLevel[p.level] && p.xp >= E.D.xpToLevel[p.level]) {
    p.xp -= E.D.xpToLevel[p.level]; p.level++;
  }
  if (p.rollsAtLevel && p.level >= p.rollsAtLevel.level) { p.freeRolls = (p.freeRolls || 0) + p.rollsAtLevel.n; p.rollsAtLevel = null; } // 예: 8레벨 되면 무료 새로고침
  if (p.level >= E.D.economy.maxLevel) p.xp = 0;
}
function buyXp(E, p) {
  if (p.gold < E.D.economy.xpCost || p.level >= E.D.economy.maxLevel) return false;
  p.gold -= E.D.economy.xpCost; addXp(E, p, E.D.economy.xpPerBuy + (p.xpBonus || 0)); return true;
}
function goldToNextLevel(E, p) {
  if (p.level >= E.D.economy.maxLevel) return Infinity;
  const need = E.D.xpToLevel[p.level] - p.xp;
  return Math.ceil(need / (E.D.economy.xpPerBuy + (p.xpBonus || 0))) * E.D.economy.xpCost;
}

/* ---------- 컴퓨터 운영 방식 ---------- */
function bestComp(E, p) {
  let best = p.comp, bs = 0;
  for (const id in E.comp) {
    const c = E.comp[id]; let s = 0;
    for (const cid of c.core) s += Math.min(copies(p, cid), 9) * E.byId[cid].cost;
    s = s / c.core.length + (c.tier === 'S' ? 0.1 : 0);
    if (s > bs) { bs = s; best = id; }
  }
  return best;
}
function wantsCore(E, p, cid) {
  const comp = E.comp[p.comp]; if (comp && comp.coreSet.has(cid) && copies(p, cid) < 9) return true;
  const ch = chaseOf(E, p); return !!ch && copies(p, cid) < 3 && (ch.c.has(cid) || (E.byId[cid].traits || []).some(t => ch.tr.has(t)));
}
/* 덱 핵심 유닛이 아직 잠겨 있으면 해금 조건에 필요한 챔피언·특성을 같이 모은다 (컴퓨터·코치용) */
const CHASE = new WeakMap(); // 복사(clone)에 안 섞이게 따로 보관
function chaseOf(E, p) {
  const comp = E.comp[p.comp]; if (!comp || !E.locked.size) return null;
  const key = (p.unl ? Object.keys(p.unl).length : 0) + p.comp, hit = CHASE.get(p); if (hit && hit.k === key) return hit.v;
  const out = { c: new Set(), tr: new Set(), items: null, rolls: 0 };
  for (const cid of comp.core) {
    const x = E.D.unlocks[cid]; if (!x || (p.unl && p.unl[cid])) continue; const r = x.rule;
    (r.c ? [].concat(r.c) : []).forEach(c => out.c.add(c)); (r.tr ? [].concat(r.tr) : []).forEach(t => out.tr.add(t));
    if (r.t === 'traitItems' || r.t === 'star') out.items = r;
    if (r.t === 'rerollsBefore') out.rolls = r.n;
  }
  const v = out.c.size || out.tr.size || out.rolls ? out : null;
  CHASE.set(p, { k: key, v }); return v;
}
function makeRoom(E, g, p) {
  if (p.units.length < capacity(E, p)) return true;
  const comp = E.comp[p.comp];
  let worst = -1, wp = Infinity;
  p.units.forEach((u, i) => {
    if (comp && comp.coreSet.has(u.c)) return;
    const pw = unitPower(E, u); if (pw < wp) { wp = pw; worst = i; }
  });
  if (worst < 0) return false;
  sell(E, g, p, worst); return true;
}
function buyCore(E, g, p) {
  for (let i = 0; i < p.shop.length; i++) {
    const cid = p.shop[i];
    if (cid && wantsCore(E, p, cid) && p.gold >= E.byId[cid].cost) {
      if (p.units.length >= capacity(E, p) && !wouldCombine(p, cid)) makeRoom(E, g, p);
      buy(E, g, p, i);
    }
  }
}
function buyFiller(E, g, p, stage) {
  const floor = p.gold >= 50 ? 50 : Math.floor(p.gold / 10) * 10;
  for (let i = 0; i < p.shop.length; i++) {
    const cid = p.shop[i]; if (!cid) continue;
    const cost = E.byId[cid].cost, have = copies(p, cid);
    const pair = have >= 1 && have < 3 && stage <= 4;
    const fill = p.units.length < p.level && cost <= Math.max(2, p.level - 3);
    if (!(pair || fill) || p.units.length >= capacity(E, p) - 1) continue;
    if (stage <= 2 || p.gold - cost >= floor) buy(E, g, p, i);
  }
}
/* 보드 맨 아래 유닛보다 센 유닛이면 산다 (덱과 상관없이 전력 보강) */
function buyUpgrades(E, g, p, floor) {
  for (let i = 0; i < p.shop.length; i++) {
    const cid = p.shop[i]; if (!cid) continue;
    const cost = E.byId[cid].cost;
    if (p.gold - cost < floor || cost < 3) continue;
    const b = board(E, p);
    if (b.some(a => a.u.c === cid)) { if (copies(p, cid) < 3) { if (makeRoom(E, g, p)) buy(E, g, p, i); } continue; }
    const weakest = b.length >= p.level ? unitPower(E, b[b.length - 1].u) : 0;
    if (unitPower(E, { c: cid, s: 1 }) > weakest * 1.05 && makeRoom(E, g, p)) buy(E, g, p, i);
  }
}
function rerollTargetsDone(E, g, p, maxCost) {
  const comp = E.comp[p.comp]; if (!comp) return true;
  for (const cid of comp.core) {
    if (E.byId[cid].cost > maxCost) continue;
    if (copies(p, cid) < 9 && g.pool[cid] > 0) return false;
  }
  return true;
}
function desiredLevel(st, ri) { let lv = 1; for (const [i, v] of st.levels) if (ri >= i) lv = v; return lv; }

function botTurn(E, g, p, R) {
  const sk = E.comp[p.comp].style;
  const st = (p.policy) || (p.user && E.learned[sk]) || E.styles[sk] || E.styles.fast8;
  const ri = g.r, stage = E.sched[ri].stage;
  buyCore(E, g, p); buyFiller(E, g, p, stage);
  const ch = chaseOf(E, p);
  if (ch && ch.rolls) { let k = 0; while ((p.rollsEarly || 0) < ch.rolls && g.r < E.idx24 && p.gold >= E.D.economy.rerollCost && k++ < 6) { reroll(E, g, p, R); buyCore(E, g, p); } }
  if (stage >= 3) buyUpgrades(E, g, p, p.gold >= 50 ? 50 : Math.floor(p.gold / 10) * 10);
  const want = desiredLevel(st, ri);
  while (p.level < want && p.gold >= E.D.economy.xpCost) buyXp(E, p);
  let floor = null;
  for (const [i, f] of st.rollDowns) if (i === ri) floor = f;
  if (p.hp <= st.panicHp) floor = 0;
  const rollLoop = lim => { let k = 0; while (p.gold >= lim + E.D.economy.rerollCost && k++ < 60) { reroll(E, g, p, R); buyCore(E, g, p); buyUpgrades(E, g, p, lim); } };
  if (floor !== null) rollLoop(floor);
  const sr = st.slowRoll;
  if (sr && ri >= sr.from && p.level === sr.level && !rerollTargetsDone(E, g, p, sr.maxCost)) rollLoop(sr.above);
  else if (!sr && p.level >= 8 && stage >= 4) rollLoop(50);
  while (p.units.length > capacity(E, p)) if (!makeRoom(E, g, p)) break;
  autoEquip(E, p);
}

/* 이번 턴에 고를 수 있는 큰 선택지 */
const PLANS = [
  { key: 'save', label: '아끼기 (핵심 유닛만 사기)', run(E, g, p, R) { buyCore(E, g, p); } },
  { key: 'level', label: '레벨업 1번', ok: (E, p) => p.gold >= goldToNextLevel(E, p),
    run(E, g, p, R) { const lv = p.level; while (p.level === lv && buyXp(E, p)); buyCore(E, g, p); } },
  { key: 'roll50', label: '50골드 남기고 리롤', ok: (E, p) => p.gold >= 52 + E.D.economy.rerollCost,
    run(E, g, p, R) { buyCore(E, g, p); let k = 0; while (p.gold >= 52 && k++ < 60) { reroll(E, g, p, R); buyCore(E, g, p); } } },
  { key: 'roll20', label: '20골드까지 리롤', ok: (E, p) => p.gold >= 24,
    run(E, g, p, R) { buyCore(E, g, p); let k = 0; while (p.gold >= 22 && k++ < 60) { reroll(E, g, p, R); buyCore(E, g, p); } } },
  { key: 'all', label: '전부 리롤', ok: (E, p) => p.gold >= 6,
    run(E, g, p, R) { buyCore(E, g, p); let k = 0; while (p.gold >= 2 && k++ < 80) { reroll(E, g, p, R); buyCore(E, g, p); } } },
  { key: 'levelAll', label: '레벨업 후 전부 리롤', ok: (E, p) => p.gold >= goldToNextLevel(E, p) + 6,
    run(E, g, p, R) { const lv = p.level; while (p.level === lv && buyXp(E, p)); buyCore(E, g, p); let k = 0; while (p.gold >= 2 && k++ < 80) { reroll(E, g, p, R); buyCore(E, g, p); } } },
  { key: 'bot', label: '정석 운영 (덱 방식대로)', run(E, g, p, R) { botTurn(E, g, p, R); } }
];

/* ---------- 라운드 진행 ---------- */
function interestOf(E, p) { const ec = E.D.economy; return Math.min(p.interestMax || ec.interestMax, Math.floor(p.gold / ec.interestPer)); }
function income(E, p) {
  const ec = E.D.economy;
  let g = ec.baseIncome + interestOf(E, p);
  const s = Math.abs(p.streak); let b = 0;
  for (const [n, v] of ec.streakGold) if (s >= n) b = v;
  return g + b + (p.augEcon || 0);
}

/* ---------- 증강 ---------- */
function augTierFor(E, ri, R) {
  const w = (E.D.augments.tierOdds || {})[E.sched[ri].label] || { silver: 40, gold: 45, prismatic: 15 };
  let x = R() * (w.silver + w.gold + w.prismatic);
  if ((x -= w.silver) < 0) return 'silver'; if ((x -= w.gold) < 0) return 'gold'; return 'prismatic';
}
function offerAugs(E, g, p, R) {
  let tier = encAugTier(E, g, p) || augTierFor(E, g.r, R); const taken = new Set(p.augs || []);
  if (p.augDown) { tier = tier === 'prismatic' ? 'gold' : 'silver'; p.augDown = false; } // 선불 대출: 다음 증강 한 등급 낮게
  const pool = E.D.augments.list.filter(a => a.tier === tier && !a.disabled && !taken.has(a.id) && (!a.trait || traitOn(E, p, a.trait)));
  const out = [];
  /* 같은 효과(종류·수치)가 겹치지 않게 고른다 */
  const seen = new Set();
  while (out.length < 3 && pool.length) {
    const a = pool.splice(Math.floor(R() * pool.length), 1)[0], k = a.type + ':' + a.value + ':' + (a.cost || 0);
    if (seen.has(k) && pool.length > 3 - out.length) continue;
    seen.add(k); out.push(a.id);
  }
  return out;
}
function traitOn(E, p, t) { return p.units.some(u => (E.byId[u.c].traits || []).indexOf(t) >= 0); }
/* 컴퓨터가 증강을 고를 때 쓰는 대략적인 가치(골드로 환산) */
function augValue(E, g, p, id) {
  const a = E.aug[id], left = Math.max(1, E.sched.length - g.r), st = E.sched[g.r].stage;
  switch (a.type) {
    case 'gold': return a.value;
    case 'econ': return a.value * left * 0.7 + (a.now || 0);
    case 'xp': return a.value + (a.xpBonus || 0) * 10;
    case 'items': return a.value * 7;
    case 'units': return (a.budget || a.value * (a.cost || st)) * 2 + (a.now || 0);
    case 'combat': return a.value * (1 + st * 0.6);
    case 'reroll': return a.value * 2;
    case 'hp': return a.value * (p.hp < 50 ? 0.8 : 0.3);
    default: return 1;
  }
}
function applyAug(E, g, p, id, R) {
  const a = E.aug[id]; if (!a) return;
  (p.augs = p.augs || []).push(id);
  const cal = E.D.augCalib && E.D.augCalib[id]; if (cal) p.augCombat = (p.augCombat || 0) + cal; // 효과 글로 다 못 담은 힘(실제 통계로 맞춤)
  if (a.now) p.gold += a.now; // 바로 주는 골드가 따로 있는 증강
  if (a.fx) applyFx(E, g, p, a, R);
  if (!(a.fx && a.fx.skipBase)) switch (a.type) {
    case 'gold': p.gold += a.value; break;
    case 'econ': p.augEcon = (p.augEcon || 0) + a.value; break;
    case 'xp': addXp(E, p, a.value); if (a.xpBonus) p.xpBonus = (p.xpBonus || 0) + a.xpBonus; break;
    case 'items': grantItems(E, p, a.value, R); break;
    case 'units': if (a.budget) { /* "N골드어치 유닛, X코스트 1명 보장" */
        const give = c => { const cid = pickChamp(E, g, c, R); if (!cid) return 0; g.pool[cid]--; p.units.push({ c: cid, s: 1 }); combine(p, cid); return c; };
        let left = a.budget - give(a.cost || 3), guard = 0;
        while (left > 0 && guard++ < 20) { const c = 1 + Math.floor(R() * Math.min(left, Math.max(1, (a.cost || 3) - 1))); left -= give(c) || c; }
        break; }
      for (let i = 0; i < a.value; i++) { const cid = pickChamp(E, g, a.cost || Math.min(5, E.sched[g.r].stage), R); if (cid) { g.pool[cid]--; p.units.push({ c: cid, s: 1 }); combine(p, cid); } } break;
    case 'combat': p.augCombat = (p.augCombat || 0) + a.value; break;
    case 'reroll': if (a.atLevel && p.level < a.atLevel) p.rollsAtLevel = { level: a.atLevel, n: a.value }; else p.freeRolls = (p.freeRolls || 0) + a.value; break;
    case 'hp': p.hp += a.value; break;
  }
}
/* 설명 글과 실제 효과를 맞추기 위한 특수 효과 (patch.json augments[].fx) */
function giveCost(E, g, p, cost, n, R) { for (let i = 0; i < n; i++) giveUnit(E, g, p, pickChamp(E, g, Math.max(1, Math.min(5, cost)), R)); }
function applyFx(E, g, p, a, R) {
  const f = a.fx;
  if (f.interestMax) p.interestMax = Math.max(p.interestMax || 0, f.interestMax);
  if (f.invest) p.invest = f.invest;                       // {over:50, per:10, cap:80}
  if (f.rollRefund) p.rollRefund = f.rollRefund;
  if (f.patience) p.patience = true;
  if (f.winGold) p.winGold = f.winGold;                    // {base:1, richer:6}
  if (f.loss) p.lossFx = f.loss;                           // {gold:2, rolls:1}
  if (f.capital) { p.capital = { bank: 0, at: f.capital.at, mult: f.capital.mult }; }
  if (f.slice) p.slice = true;
  if (f.stageGold) p.stageGold = (p.stageGold || 0) + f.stageGold;
  if (f.loan) p.augDown = true;
  if (f.hp) p.hp += f.hp;
  if (f.rolls) p.freeRolls = (p.freeRolls || 0) + f.rolls;
  if (f.items) grantItems(E, p, f.items, R);
  if (f.coin && R() < 0.5) p.gold += f.coin;
  if (f.copies) { const cid = pickChamp(E, g, f.copies.cost, R); for (let i = 0; i < f.copies.n; i++) giveUnit(E, g, p, cid); if (f.copies.every) p.waitChamp = cid; }
  if (f.later) (p.later = p.later || []).push({ r: g.r + f.later.after, cost: f.later.cost, n: f.later.n });
  if (f.destiny) { // 같은 등급 무작위 증강 하나 더
    const taken = new Set(p.augs || []), pool = E.D.augments.list.filter(x => x.tier === f.destiny && !x.disabled && !taken.has(x.id) && !x.trait && !(x.fx && x.fx.destiny));
    if (pool.length) applyAug(E, g, p, pool[Math.floor(R() * pool.length)].id, R);
  }
}
/* 라운드가 시작할 때 도는 증강 효과 (수입 지급 직전의 골드로 이자 계산) */
function augRound(E, g, p, R, interest) {
  const lab = E.sched[g.r].label, st = E.sched[g.r].stage, k = +lab.split('-')[1];
  if (p.capital && p.capital.bank != null) {
    if (lab === p.capital.at) { p.gold += Math.round(p.capital.bank * p.capital.mult); p.capital.bank = null; }
    else p.capital.bank += interest;
  }
  if (p.patience) { if (!p.boughtRound && g.r > 0) p.freeRolls = (p.freeRolls || 0) + 1; }
  if (p.invest) { const x = Math.min(p.invest.cap, p.gold) - p.invest.over; if (x > 0) p.freeRolls = (p.freeRolls || 0) + Math.floor(x / p.invest.per); }
  if (p.slice && (k === 2 || k === 5)) { giveCost(E, g, p, st, 1, R); if (st >= 5) p.slice = false; } // 5코스트를 받으면 끝
  if (p.stageGold && k === 1) p.gold += p.stageGold;
  if (p.waitChamp) giveUnit(E, g, p, p.waitChamp);
  if (p.later) p.later = p.later.filter(x => { if (g.r < x.r) return true; giveCost(E, g, p, x.cost, x.n, R); return false; });
  p.boughtRound = false;
}
function botPickAug(E, g, p, opts, R) {
  let best = opts[0], bv = -1;
  for (const id of opts) { const v = augValue(E, g, p, id); if (v > bv) { bv = v; best = id; } }
  if (best) applyAug(E, g, p, best, R);
}
function takeAug(E, g, idx, R) {
  const a = g.augOffer; if (!a) return null;
  const id = a[idx]; g.augOffer = null; applyAug(E, g, g.players[0], id, R); return id;
}
function alive(g) { return g.players.filter(p => p.hp > 0); }

/* ---------- 조우자(게임 전체에 걸리는 특별 규칙). 효과 글은 data/patch.json encounters 참고 ---------- */
function encAugTier(E, g, p) {
  if (g.enc === 'prismatictour') return 'prismatic';
  if (g.enc === 'crescendo') return ['silver', 'gold', 'prismatic'][Math.min(2, (p.augs || []).length)];
  return null;
}
function giveUnit(E, g, p, cid) { if (!cid || !(g.pool[cid] > 0)) return false; g.pool[cid]--; p.units.push({ c: cid, s: 1 }); combine(p, cid); return true; }
function encStart(E, g, R) {
  for (const p of g.players) {
    if (g.enc === 'prismatictour') for (let i = 0; i < 3; i++) giveUnit(E, g, p, pickChamp(E, g, 1, R));
    if (g.enc === 'superstar') p.starChamp = p.units[0] && p.units[0].c;
    if (g.enc === 'starattraction') { const cid = pickChamp(E, g, 5, R); if (cid) { g.pool[cid]--; p.starHold = cid; } }
  }
}
function encRound(E, g, R) {
  const lab = E.sched[g.r].label, a = E.enc[g.enc] || {};
  for (const p of alive(g)) {
    if (g.enc === 'beatdrop' && !p.encDone && p.hp <= 40) { p.encDone = 1; grantItems(E, p, a.value || 3, R); }
    if (g.enc === 'luckytreasure' && lab === '3-5') grantItems(E, p, a.value || 3, R);
    if (g.enc === 'itemforge' && lab === '3-3') grantItems(E, p, a.value || 4, R);
    if (g.enc === 'starattraction' && lab === '4-6' && p.starHold) { p.units.push({ c: p.starHold, s: 1 }); combine(p, p.starHold); p.starHold = null; grantItems(E, p, 2, R); }
    if (g.enc === 'superstar' && p.starChamp && g.combats > 0 && g.combats % ((E.enc.superstar || {}).value || 3) === 0 && p.lastStar !== g.combats) { p.lastStar = g.combats; giveUnit(E, g, p, p.starChamp); }
    if (g.enc === 'gwensgift' && E.sched[g.r - 1] && E.sched[g.r - 1].type === 'carousel' && (p.gwen || 0) < 2) { p.gwen = (p.gwen || 0) + 1; grantItems(E, p, 1, R); }
  }
}
function newGame(E, opts) {
  const R = makeRng(opts.seed);
  const D = E.D, g = { r: 0, pool: {}, players: [], over: false, log: [], interactive: !!opts.interactive };
  for (const c of D.champions) if (c.cost <= 5) g.pool[c.id] = D.poolSize[c.cost];
  const ids = Object.keys(E.comp), weight = id => opts.pickRate && E.comp[id].games ? E.comp[id].games : ({ S: 3, A: 2, B: 1 })[E.comp[id].tier] || 1; // pickRate: 상황 추천기는 실제 픽률(판 수)대로 상대 덱을 뽑는다
  const used = {};
  const pickComp = () => {
    for (let t = 0; t < 50; t++) {
      let tot = 0; for (const id of ids) tot += weight(id);
      let x = R() * tot, id = ids[0];
      for (const k of ids) { x -= weight(k); if (x < 0) { id = k; break; } }
      if ((used[id] || 0) < 2) { used[id] = (used[id] || 0) + 1; return id; }
    }
    return ids[0];
  };
  for (let i = 0; i < 8; i++) {
    const p = { id: i, user: i === 0, name: i === 0 ? '나' : '상대 ' + i, hp: D.start.hp, gold: D.start.gold,
      level: D.start.level, xp: D.start.xp, units: [], shop: [], streak: 0, place: 0, comp: null, auto: false };
    if (i === 0) { p.comp = opts.userComp && opts.userComp !== 'auto' ? opts.userComp : null; p.auto = !p.comp; }
    else p.comp = pickComp();
    for (const c of D.start.unitCosts) { const cid = pickChamp(E, g, c, R); if (cid) { g.pool[cid]--; p.units.push({ c: cid, s: 1 }); combine(p, cid); } }
    p.items = []; if (D.items) grantItems(E, p, D.items.drops.start || 0, R);
    g.players.push(p);
  }
  if (opts.start) setStart(E, g, g.players[0], opts.start);
  if (!g.players[0].comp) g.players[0].comp = bestComp(E, g.players[0]) || ids[0];
  g.enc = opts.enc && E.enc[opts.enc] ? opts.enc : null; g.combats = 0; g.carousels = 0;
  if (g.enc) encStart(E, g, R);
  g.r = -1;
  beginPlanning(E, g, R, true);
  return g;
}

/* 다음 준비 단계로: 회전초밥은 자동 처리, 수입·경험치 지급, 상점 새로고침, 상대는 즉시 행동 */
function beginPlanning(E, g, R, first) {
  for (;;) {
    g.r++;
    if (g.r >= E.sched.length) { finish(g); return; }
    const rd = E.sched[g.r];
    if (rd.type === 'carousel') {
      const [lo, hi] = E.D.carousel[rd.stage];
      const order = alive(g).sort((a, b) => a.hp - b.hp);
      const opts = [];
      for (let k = 0; k < order.length + 1; k++) { const cid = pickChamp(E, g, lo + Math.floor(R() * (hi - lo + 1)), R); if (cid) { g.pool[cid]--; opts.push(cid); } }
      for (let k = 0; k < order.length; k++) {
        const p = order[k];
        if (p.user && g.interactive) { g.carousel = { opts, after: order.slice(k + 1).map(x => x.id), label: rd.label }; break; }
        carouselBotPick(E, p, opts);
      }
      if (!g.carousel) for (const c of opts) g.pool[c]++;
      continue;
    }
    break;
  }
  for (const p of alive(g)) {
    const interest = interestOf(E, p);
    if (E.D.unlocks && E.D.unlocks.Janna && !(first && g.r === 0) && board(E, p).some(x => x.u.c === 'Xayah')) { const U = p.unc || (p.unc = {}); U.Janna = (U.Janna || 0) + interest; }
    if (!first || g.r > 0) p.gold += income(E, p);
    if (p.augs && p.augs.length) augRound(E, g, p, R, interest);
    addXp(E, p, E.D.economy.passiveXp);
    if (p.locked) p.locked = false; else rollShop(E, g, p, R);
    p.rolls = 0;
  }
  if (g.enc) encRound(E, g, R);
  if (E.D.augments && E.augRounds.has(g.r)) for (const p of alive(g)) {
    const opts = offerAugs(E, g, p, R);
    if (p.user && g.interactive) g.augOffer = opts; else botPickAug(E, g, p, opts, R);
  }
  for (const p of alive(g)) if (!p.user) botTurn(E, g, p, R);
  const u = g.players[0];
  if (u.auto && u.hp > 0) u.comp = bestComp(E, u) || u.comp;
}

function carouselItem(E, cid) { if (!E.compIds.length) return null; let h = 0; for (const ch of cid) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return E.compIds[h % E.compIds.length]; }
function carouselBotPick(E, p, opts) {
  let i = opts.findIndex(c => wantsCore(E, p, c));
  if (i < 0) { let bc = -1; opts.forEach((c, k) => { if (E.byId[c].cost > bc) { bc = E.byId[c].cost; i = k; } }); }
  const cid = opts.splice(i, 1)[0];
  if (cid) { p.units.push({ c: cid, s: 1 }); combine(p, cid); const it = carouselItem(E, cid); if (it) (p.items = p.items || []).push(it); }
}
/* 회전초밥: 체력 낮은 순서로 고르고, 내 차례에 내가 고른다. 남은 유닛은 상점 풀로 돌아간다 */
function takeCarousel(E, g, idx) {
  const c = g.carousel; if (!c) return null;
  const p = g.players[0], cid = c.opts.splice(idx, 1)[0];
  if (cid) { p.units.push({ c: cid, s: 1 }); combine(p, cid); const it = carouselItem(E, cid); if (it) (p.items = p.items || []).push(it); }
  for (const id of c.after) carouselBotPick(E, g.players[id], c.opts);
  for (const x of c.opts) g.pool[x]++;
  g.carousel = null; return cid;
}
function fight(E, g, a, b, R, ghost) {
  const sa = strength(E, a), sb = strength(E, b), B = E.D.balance;
  const pa = 1 / (1 + Math.exp(-(sa - sb) / (B.combatSpread * Math.max(1, (sa + sb) / 2))));
  const aWins = R() < pa;
  const W = aWins ? a : b, L = aWins ? b : a, sw = aWins ? sa : sb, sl = aWins ? sb : sa;
  const n = board(E, W).length;
  const frac = Math.max(0.1, Math.min(1, (sw - sl) / Math.max(1, sw) * B.survivorScale + 0.15));
  const surv = Math.max(1, Math.round(n * frac));
  const dmg = Math.round(E.D.damage.stage[E.sched[g.r].stage] + surv * E.D.damage.perUnit);
  const res = { a: a.id, b: b.id, win: W.id, dmg, sa, sb }, richer = L.hp > W.hp;
  if (!(ghost && L === b)) {
    L.hp -= dmg; L.streak = L.streak < 0 ? L.streak - 1 : -1;
    if (L.lossFx) { L.gold += L.lossFx.gold || 0; L.freeRolls = (L.freeRolls || 0) + (L.lossFx.rolls || 0); }
  }
  if (!(ghost && W === b)) {
    W.streak = W.streak > 0 ? W.streak + 1 : 1; W.gold += E.D.economy.pvpWinGold;
    if (W.winGold) W.gold += richer ? W.winGold.richer : W.winGold.base;
    if (E.D.unlocks && E.D.unlocks['Lee Sin'] && !(ghost && L === b) && board(E, W).some(x => x.u.c === 'Xayah')) { const U = W.unc || (W.unc = {}); U['Lee Sin'] = (U['Lee Sin'] || 0) + dmg; }
  }
  return res;
}

function resolveCombat(E, g, R) {
  const rd = E.sched[g.r], results = [];
  g.combats = (g.combats || 0) + 1;
  const live = alive(g);
  if (E.locked.size) for (const p of live) checkUnlocks(E, g, p);
  if (rd.type === 'pve') {
    for (const p of live) { p.gold += E.D.pveGold[rd.stage] || 3; if (E.D.items) { const n = E.D.items.drops.pve[rd.stage] || 0; p.lastDrop = n; grantItems(E, p, n, R); } if (g.enc === 'scuttle') { grantItems(E, p, 1, R); p.lastDrop = (p.lastDrop || 0) + 1; } }
  } else {
    const order = live.slice();
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    /* 실제 게임처럼 최근에 만난 상대와는 되도록 다시 붙지 않게 짝을 고른다 */
    const recent = p => p.recent || [], pairs = [], left = order.slice();
    while (left.length >= 2) {
      const a = left.shift();
      let k = left.findIndex(b => recent(a).indexOf(b.id) < 0 && recent(b).indexOf(a.id) < 0);
      if (k < 0) k = 0;
      pairs.push([a, left.splice(k, 1)[0]]);
    }
    const keep = Math.min(3, Math.max(0, live.length - 2));
    for (const [a, b] of pairs) {
      results.push(fight(E, g, a, b, R, false));
      a.recent = [b.id].concat(recent(a)).slice(0, keep); b.recent = [a.id].concat(recent(b)).slice(0, keep);
    }
    if (left.length) {
      const lone = left[0], ghost = live.filter(p => p !== lone)[Math.floor(R() * (live.length - 1))];
      results.push(fight(E, g, lone, ghost, R, true));
    }
  }
  if (E.D.unlocks && E.D.unlocks.Pyke) for (const p of live) if (p.hp > 0 && !(p.unl && p.unl.Pyke) && p.level >= (E.D.unlocks.Pyke.lv || 0) && p.gold >= E.D.unlocks.Pyke.rule.n) { (p.unl = p.unl || {}).Pyke = true; p.unlShow = 'Pyke'; (p.unlNew = p.unlNew || []).push('Pyke'); }
  const dead = live.filter(p => p.hp <= 0).sort((a, b) => b.hp - a.hp);
  let place = live.length;
  for (const p of dead.reverse()) {
    p.place = place--;
    for (const u of p.units) g.pool[u.c] += copiesOf(u.s);
    p.units = [];
  }
  const rest = alive(g);
  if (rest.length <= 1) { if (rest[0]) rest[0].place = 1; g.over = true; }
  return results;
}
function finish(g) {
  const rest = alive(g).sort((a, b) => b.hp - a.hp);
  rest.forEach((p, i) => p.place = i + 1);
  g.over = true;
}

/* 내 턴이 끝난 상태에서 끝까지 돌려 보고 내 등수를 돌려준다 */
function playOut(E, g, R) {
  const u = g.players[0];
  g.interactive = false;
  if (g.carousel) takeCarousel(E, g, 0);
  if (g.augOffer) { botPickAug(E, g, u, g.augOffer, R); g.augOffer = null; }
  for (let guard = 0; guard < 80; guard++) {
    resolveCombat(E, g, R);
    u.manual = false;
    if (u.hp <= 0 || g.over) break;
    beginPlanning(E, g, R, false);
    if (g.over) break;
    botTurn(E, g, u, R);
  }
  if (!g.over && u.hp > 0 && !u.place) finish(g);
  return u.place || 1;
}

const clone = o => JSON.parse(JSON.stringify(o));

/* 선택지별 평균 등수 계산. 같은 번호의 시도는 같은 난수로 돌려 비교를 공정하게 한다 */
function evaluate(E, base, option, n, seedBase) {
  let sum = 0, top4 = 0, win = 0;
  for (let i = 0; i < n; i++) {
    const g = clone(base), R = makeRng(seedBase + i * 7919);
    if (option.run) option.run(E, g, g.players[0], R);
    const pl = playOut(E, g, R);
    sum += pl; if (pl <= 4) top4++; if (pl === 1) win++;
  }
  return { avg: sum / n, top4: top4 / n, win: win / n, n };
}
/* ---------- 시작 조건 공부: 정해진 시작(유닛·아이템·증강)에서 덱×운영 조합을 끝까지 돌려 본다 ---------- */
function studyOptions(E) {
  const out = [];
  for (const id of Object.keys(E.comp)) {
    const c = E.comp[id], st = [c.style];
    for (const s of ['fast8', 'fast9']) if (E.styles[s] && st.indexOf(s) < 0) st.push(s);
    for (const s of st) out.push({ comp: id, style: s });
  }
  return out;
}
function studyGame(E, setup, opt, seed) {
  const g = newGame(E, { seed, userComp: opt.comp, interactive: true, enc: setup.enc, start: { units: setup.units, items: setup.items } }), R = makeRng(seed ^ 0x9e3779b9), p = g.players[0];
  if (g.augOffer) { if (setup.aug && E.aug[setup.aug]) g.augOffer = [setup.aug]; takeAugBest(E, g, p, R); }
  p.policy = E.learned[opt.style] || E.styles[opt.style]; p.comp = opt.comp; p.auto = false; p.manual = false;
  botTurn(E, g, p, R);
  return playOut(E, g, R);
}
function takeAugBest(E, g, p, R) { const o = g.augOffer; g.augOffer = null; botPickAug(E, g, p, o, R); }
function study(E, setup, opt, n, seedBase) {
  let sum = 0, sq = 0, top4 = 0;
  for (let i = 0; i < n; i++) { const pl = studyGame(E, setup, opt, seedBase + i * 7919); sum += pl; sq += pl * pl; if (pl <= 4) top4++; }
  const avg = sum / n; return { avg, top4: top4 / n, se: Math.sqrt(Math.max(0, sq / n - avg * avg) / n), n };
}
function plansFor(E, g) {
  const p = g.players[0];
  return PLANS.filter(pl => !pl.ok || pl.ok(E, p));
}

root.TFTSim = { combineBench, study, studyOptions, studyGame, makeRng, prepare, newGame, beginPlanning, resolveCombat, playOut, evaluate, plansFor, PLANS,
  fight, offerAugs, interestOf, checkUnlocks, canSee, buy, sell, reroll, buyXp, traitsOf, applyAug, takeAug, augValue, carryOf, inCorner, equip, canEquip, itemBonus, autoEquip, carouselItem, takeCarousel, spotFactor, rollShop, strength, board, copies, sellValue, bestComp, goldToNextLevel, unitPower, botTurn, clone, alive, income };
})(typeof window !== 'undefined' ? window : globalThis);
