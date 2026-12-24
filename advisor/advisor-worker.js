/* 상황 추천 계산을 화면과 따로 돌린다. 같은 상황이면 만든 '세계'를 다시 쓴다 */
importScripts('engine.js', 'advisor.js');
let E = null, dataKey = '', setupKey = '', cache = new Map();
onmessage = function (e) {
  const { id, data, setup, opts, seeds, seedBase } = e.data;
  const k = JSON.stringify(data.meta) + JSON.stringify(data.calib || {});
  if (!E || k !== dataKey) { E = TFTSim.prepare(data); dataKey = k; cache = new Map(); }
  const sk = JSON.stringify(setup); if (sk !== setupKey) { setupKey = sk; cache = new Map(); }
  const worlds = seeds.map(sd => { if (!cache.has(sd)) cache.set(sd, TFTAdvisor.buildWorld(E, setup, sd)); return { seed: sd, g: cache.get(sd) }; });
  const ok = worlds.filter(w => w.g).length;
  opts.forEach((o, i) => postMessage({ id, i, r: TFTAdvisor.score(E, worlds, o, seedBase), ok }));
  postMessage({ id, finished: true });
};
