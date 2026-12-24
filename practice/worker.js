/* 선택지별로 끝까지 여러 번 돌려 보는 계산을 화면과 따로 처리한다 */
importScripts('engine.js');
let E = null, dataKey = '';
onmessage = function (e) {
  const { id, data, base, mine, n, seed } = e.data;
  const k = JSON.stringify(data.meta) + JSON.stringify(data.calib || {});
  if (!E || k !== dataKey) { E = TFTSim.prepare(data); dataKey = k; }
  if (e.data.study) {
    const opts = TFTSim.studyOptions(E); let done = 0;
    for (const o of opts) postMessage({ id, row: Object.assign({}, o, TFTSim.study(E, e.data.study, o, n, seed)), done: ++done, total: opts.length });
    postMessage({ id, finished: true }); return;
  }
  if (e.data.augs) {
    const total = e.data.augs.length; let done = 0;
    e.data.augs.forEach((aid, i) => {
      const r = TFTSim.evaluate(E, base, { run: (E2, g, p, R) => { TFTSim.takeAug(E2, g, i, R); p.manual = false; TFTSim.botTurn(E2, g, p, R); } }, n, seed);
      postMessage({ id, row: Object.assign({ key: aid, label: (E.aug[aid] || {}).name || aid }, r), done: ++done, total });
    });
    postMessage({ id, finished: true }); return;
  }
  const plans = TFTSim.plansFor(E, base);
  const total = plans.length + (mine ? 1 : 0);
  let done = 0;
  for (const pl of plans) {
    const r = TFTSim.evaluate(E, base, pl, n, seed);
    postMessage({ id, row: Object.assign({ key: pl.key, label: pl.label }, r), done: ++done, total });
  }
  if (mine) {
    const r = TFTSim.evaluate(E, mine, { run: null }, n, seed);
    postMessage({ id, row: Object.assign({ key: 'mine', label: '내가 한 선택' }, r), done: ++done, total });
  }
  postMessage({ id, finished: true });
};
