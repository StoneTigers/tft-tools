/* 상황별 추천: 내가 고른 게임 상황(라운드·레벨·골드·체력·유닛·아이템·증강·상대)을 그대로 이어서
   덱×운영 방식마다 끝까지 여러 번 돌려 보고 평균 등수·4등 안 확률을 낸다. 계산 규칙은 engine.js(TFTSim) 그대로. */
(function (root) {
'use strict';
const S = root.TFTSim;
const copiesOf = s => s === 1 ? 1 : s === 2 ? 3 : 9;

/* 고를 수 있는 라운드: 공동 선택(회전초밥) 라운드는 빼고 준비 단계가 있는 라운드만 */
function rounds(E) { return E.sched.map((r, i) => ({ i, label: r.label, type: r.type })).filter(r => r.type !== 'carousel'); }

/* 증강의 '계속 남는 효과'만 건다. 받자마자 주는 골드·아이템·유닛·체력은 사용자가 입력한 지금 상태에 이미 들어 있다고 본다 */
function applyLasting(E, p, id) {
  const a = E.aug[id]; if (!a) return;
  (p.augs = p.augs || []).push(id);
  const cal = E.D.augCalib && E.D.augCalib[id]; if (cal) p.augCombat = (p.augCombat || 0) + cal;
  const f = a.fx || {};
  if (f.interestMax) p.interestMax = Math.max(p.interestMax || 0, f.interestMax);
  if (f.invest) p.invest = f.invest;
  if (f.rollRefund) p.rollRefund = f.rollRefund;
  if (f.patience) p.patience = true;
  if (f.winGold) p.winGold = f.winGold;
  if (f.loss) p.lossFx = f.loss;
  if (f.capital) p.capital = { bank: 0, at: f.capital.at, mult: f.capital.mult };
  if (f.slice) p.slice = true;
  if (f.stageGold) p.stageGold = (p.stageGold || 0) + f.stageGold;
  if (f.skipBase) return;
  if (a.type === 'econ') p.augEcon = (p.augEcon || 0) + a.value;
  if (a.type === 'xp' && a.xpBonus) p.xpBonus = (p.xpBonus || 0) + a.xpBonus;
  if (a.type === 'combat') p.augCombat = (p.augCombat || 0) + a.value;
  if (a.type === 'reroll' && a.atLevel && p.level < a.atLevel) p.rollsAtLevel = { level: a.atLevel, n: a.value };
}

/* 한 '세계' 만들기: 같은 씨앗으로 처음부터 그 라운드까지 컴퓨터 8명을 돌린 뒤, 0번 자리를 내 상황으로 바꾼다 */
function buildWorld(E, st, seed) {
  const g = S.newGame(E, { seed, userComp: 'auto', enc: st.enc || null, pickRate: true }); // 상대 덱은 픽률(op.gg 판 수) 비율로
  const R = S.makeRng(seed ^ 0x2545f491), u = g.players[0];
  (st.opps || []).forEach((o, k) => { const p = g.players[k + 1]; if (p && o && o.comp && E.comp[o.comp]) p.comp = o.comp; });
  const target = st.r;
  /* 상황을 만드는 동안엔 아무도 탈락시키지 않고, 받은 피해는 raw(실제였다면 남았을 체력)에 따로 적는다.
     그래야 늦은 라운드도 로비가 끝나 버리지 않고, 남은 사람 수를 입력에 맞출 수 있다 */
  for (const p of g.players) p.raw = p.hp;
  for (let guard = 0; g.r < target && guard < 80 && !g.over; guard++) {
    S.botTurn(E, g, u, R);
    const before = g.players.map(p => p.hp);
    for (const p of g.players) p.hp += 1000;
    S.resolveCombat(E, g, R);
    g.players.forEach((p, k) => { p.raw -= before[k] + 1000 - p.hp; p.hp = Math.max(1, p.raw); });
    if (g.over) break;
    S.beginPlanning(E, g, R, false);
  }
  if (g.over || g.r !== target) return null;
  g.augOffer = null; g.carousel = null; g.interactive = false;
  /* 0번 자리 유닛을 풀에 돌려놓고 내 유닛을 꺼낸다 */
  for (const x of u.units) g.pool[x.c] += copiesOf(x.s);
  const me = { id: 0, user: true, name: '나', hp: st.hp, gold: st.gold, level: st.level, xp: st.xp || 0, units: [], shop: [], streak: st.streak || 0,
    place: 0, comp: null, auto: false, items: (st.items || []).slice(), augs: [], recent: [], unl: {} };
  for (const x of st.units || []) {
    if (!E.byId[x.c]) continue;
    const n = copiesOf(x.s || 1); g.pool[x.c] = Math.max(0, (g.pool[x.c] || 0) - n);
    const v = { c: x.c, s: x.s || 1 }; if (x.it && x.it.length) v.it = x.it.slice(0, 3);
    me.units.push(v);
    if (E.locked.has(x.c)) me.unl[x.c] = true; // 이미 가진 해금 챔피언은 해금된 것으로
  }
  for (const id of st.unl || []) if (E.locked.has(id)) me.unl[id] = true;
  for (const id of st.augs || []) applyLasting(E, me, id);
  if (st.shop && st.shop.some(Boolean)) me.shop = st.shop.slice(0, E.D.economy.shopSlots).map(c => c && E.byId[c] && g.pool[c] > 0 ? c : null);
  else S.rollShop(E, g, me, R);
  g.players[0] = me;
  /* 상대: 체력을 넣은 자리는 그 체력으로(0 = 탈락), 안 넣은 자리는 시뮬레이션대로(남았을 체력이 0 이하면 탈락) */
  const opps = st.opps || [], fixed = new Set(), out = new Set();
  g.players.forEach((p, k) => {
    if (p === me) return;
    const o = opps[k - 1], v = o && o.hp !== '' && o.hp != null ? +o.hp : null;
    if (v != null) { fixed.add(p); if (v <= 0) out.add(p); else p.hp = Math.min(100, v); }
    else if (p.raw <= 0) out.add(p);
  });
  /* 남은 사람 수(나 포함)를 넣었으면 체력을 안 넣은 사람 중에서 맞춘다 */
  if (st.alive) {
    const free = g.players.filter(p => p !== me && !fixed.has(p)).sort((a, b) => a.raw - b.raw);
    let alive = 8 - out.size;
    for (const p of free) { if (alive <= st.alive) break; if (!out.has(p)) { out.add(p); alive--; } }
    for (const p of free.slice().reverse()) { if (alive >= st.alive) break; if (out.has(p)) { out.delete(p); p.hp = 10; alive++; } }
  }
  const outList = [...out].sort((a, b) => a.raw - b.raw);
  outList.forEach((p, i) => { for (const x of p.units) g.pool[x.c] += copiesOf(x.s); p.units = []; p.hp = 0; p.place = 8 - i; });
  if (S.alive(g).length <= 1) me.place = 1;
  return g;
}
/* 덱×운영 선택지 */
/* '덱 고정 없이': 목표 덱 없이(핵심 유닛을 따로 사지 않고) 레벨·리롤 계획대로 가며 그때그때 센 유닛으로 바꾸는 운영.
   엔진은 덱 이름이 꼭 있어야 해서, 핵심이 빈 가짜 덱 'free' 를 넣은 복사본 E 로 돌린다 */
const FREE = 'free', FREE_E = new WeakMap();
function withFree(E) {
  let x = FREE_E.get(E); if (x) return x;
  x = Object.assign({}, E, { comp: Object.assign({}, E.comp, { [FREE]: { id: FREE, name: '덱 고정 없이', core: [], coreSet: new Set(), style: 'fast8', tier: 'B' } }) });
  FREE_E.set(E, x); return x;
}
function options(E) {
  const out = [];
  for (const s of ['reroll1', 'reroll3', 'fast8', 'fast9']) if (E.styles[s]) out.push({ comp: FREE, style: s });
  for (const id of Object.keys(E.comp)) {
    const c = E.comp[id], st = [c.style];
    for (const s of ['fast8', 'fast9']) if (E.styles[s] && st.indexOf(s) < 0) st.push(s);
    for (const s of st) out.push({ comp: id, style: s });
  }
  return out;
}
/* 지금 턴에 할 행동(아끼기·레벨업·리롤…)까지 정해서 돌릴 수도 있다 */
function runOption(E0, world, opt, seed) {
  const E = opt.comp === FREE ? withFree(E0) : E0;
  const g = S.clone(world), p = g.players[0], R = S.makeRng(seed);
  if (S.alive(g).length <= 1) return { place: 1, level: p.level, built: false, last: [] }; // 나만 남았으면 1등
  p.comp = opt.comp; p.policy = E.learned[opt.style] || E.styles[opt.style]; p.auto = false; p.manual = false; p.calFit = true;
  /* 리롤 운영인데 이미 그 리롤 레벨을 지났으면, 지금 레벨에서 리롤하도록 맞춘다 (안 그러면 이름만 리롤이고 리롤을 한 번도 안 함) */
  const sr = p.policy.slowRoll;
  if (opt.comp !== FREE && sr && p.level > sr.level) p.policy = Object.assign({}, p.policy, { slowRoll: Object.assign({}, sr, { level: p.level, from: Math.min(sr.from, g.r) }) });
  const plan = opt.plan && S.PLANS.find(x => x.key === opt.plan);
  if (plan) { if (plan.ok && !plan.ok(E, p)) return null; plan.run(E, g, p, R); }
  else S.botTurn(E, g, p, R);
  /* 끝까지 돌리면서, 탈락하기 직전(또는 게임 끝) 보드에 목표 덱 핵심이 얼마나 올라갔는지 본다 = 정말 그 덱을 완성했는지 */
  const comp = E.comp[opt.comp], need = comp.core.length ? Math.min(comp.core.length, 3) : Infinity;
  let built = false, guard = 0, last = [];
  const check = () => { last = S.board(E, p).map(a => a.u.c); const on = new Set(last); let n = 0; for (const c of comp.core) if (on.has(c)) n++; built = n >= need; };
  for (; guard < 80; guard++) {
    check();
    S.resolveCombat(E, g, R);
    if (p.hp <= 0 || g.over) break;
    S.beginPlanning(E, g, R, false);
    if (g.over) break;
    S.botTurn(E, g, p, R);
  }
  if (!p.place) p.place = 1 + S.alive(g).filter(q => q !== p && q.hp > p.hp).length; // 마지막 라운드까지 살아남으면 체력 순
  return { place: p.place, level: p.level, built, last };
}
/* 여러 세계에서 한 선택지를 돌린 합계. worlds = [{ seed, g }], 같은 세계는 어떤 선택지든 같은 난수로 돌려 비교를 공정하게 한다 */
function score(E, worlds, opt, seedBase) {
  let n = 0, sum = 0, sq = 0, top4 = 0, win = 0, lv = 0, built = 0; const fb = {};
  for (const w of worlds) {
    if (!w || !w.g) continue;
    const r = runOption(E, w.g, opt, (seedBase ^ (w.seed * 2654435761)) >>> 0); if (!r) continue;
    n++; sum += r.place; sq += r.place * r.place; if (r.place <= 4) top4++; if (r.place === 1) win++; lv += r.level; if (r.built) built++; for (const c of r.last) fb[c] = (fb[c] || 0) + 1;
  }
  return { n, sum, sq, top4, win, lv, built, fb };
}
/* 지금 보드·대기석과 덱 핵심 유닛 비교 */
function fit(E, st, compId) {
  const c = E.comp[compId], have = {};
  for (const x of st.units || []) have[x.c] = (have[x.c] || 0) + copiesOf(x.s || 1);
  return c.core.map(cid => ({ c: cid, have: have[cid] || 0, locked: E.locked.has(cid) && !have[cid] }));
}
root.TFTAdvisor = { FREE, withFree, rounds, buildWorld, options, runOption, score, fit, applyLasting };
})(typeof window !== 'undefined' ? window : globalThis);
