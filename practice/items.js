/* 아이템 아이콘: 게임 그림을 쓰지 않고 재료마다 칼·활·지팡이 같은 모양을 직접 그린다.
   완성 아이템은 두 재료 그림을 겹치고 금색 테두리를 둘러, 무엇으로 만들었는지 바로 보이게 한다. */
(function (root) {
'use strict';
const COL = { bf: ['#e0594d', '#7a1f18'], bow: ['#f0bd3a', '#7a5410'], rod: ['#a06ae6', '#3e1f6e'], tear: ['#4aa3f0', '#123d6b'],
  vest: ['#a3abb5', '#3b4048'], cloak: ['#4cc2a8', '#155247'], belt: ['#d9824a', '#5e2d12'], gloves: ['#6cc24a', '#22521a'] };
/* 24x24 칸 안의 흰 그림 */
const G = {
  bf: '<path d="M18.5 3.5 L21 3 L20.5 5.5 L9.5 16.5 L7.5 14.5Z" fill="#fff"/><path d="M5.5 12.5 L11.5 18.5 L10 20 L4 14Z" fill="#ffe08a"/><path d="M7.2 17.2 L4 20.4" stroke="#ffe08a" stroke-width="2.6" stroke-linecap="round"/>',
  bow: '<path d="M6 3 Q20 12 6 21" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><path d="M6 3 L6 21" stroke="#fff" stroke-width="1" opacity=".85"/><path d="M4 12 H19 M16 9.5 L19.5 12 L16 14.5" fill="none" stroke="#ffe08a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  rod: '<path d="M7 20.5 L15 8.5" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="16.5" cy="6.5" r="3.6" fill="#ffe08a"/><circle cx="15.6" cy="5.6" r="1.2" fill="#fff"/>',
  tear: '<path d="M12 2.5 Q19 11 19 15 A7 7 0 0 1 5 15 Q5 11 12 2.5Z" fill="#fff"/><path d="M9 15.5 Q9.5 18.5 12.5 18.8" stroke="#4aa3f0" stroke-width="1.6" fill="none" stroke-linecap="round"/>',
  vest: '<path d="M8 3 L12 6 L16 3 L20 6 L18.5 11 L18.5 21 H5.5 V11 L4 6Z" fill="#fff"/><path d="M12 6 V21 M8 12 H16 M8 16 H16" stroke="#3b4048" stroke-width="1.2" opacity=".6"/>',
  cloak: '<path d="M8 3.5 H16 L20 21 Q12 18 4 21Z" fill="#fff"/><circle cx="12" cy="5" r="1.8" fill="#ffe08a"/><path d="M9.5 8 L7.5 19 M14.5 8 L16.5 19" stroke="#155247" stroke-width="1.1" opacity=".5"/>',
  belt: '<rect x="2.5" y="9" width="19" height="6" rx="1.5" fill="#fff"/><rect x="9" y="7.5" width="6.5" height="9" rx="1.2" fill="none" stroke="#ffe08a" stroke-width="2"/><path d="M12.2 12 H17" stroke="#ffe08a" stroke-width="1.6"/>',
  gloves: '<path d="M7 21 V11 Q7 8.5 9 8.5 V5 Q9 3.6 10.3 3.6 Q11.6 3.6 11.6 5 V4.2 Q11.6 2.8 12.9 2.8 Q14.2 2.8 14.2 4.2 V5 Q14.2 3.8 15.5 3.8 Q16.8 3.8 16.8 5.2 V11 L18.6 9.4 Q19.8 8.6 20.4 9.8 L17 16 V21Z" fill="#fff"/>'
};
const cache = {};
function compSvg(id) {
  const [a, b] = COL[id] || ['#888', '#333'];
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="g${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect x="1" y="1" width="38" height="38" rx="8" fill="url(#g${id})" stroke="#0008" stroke-width="2"/><g transform="translate(6 6) scale(1.17)">${G[id] || ''}</g></svg>`;
}
function fullSvg(id, a, b) {
  const [a1, a2] = COL[a] || ['#888', '#333'], [b1] = COL[b] || ['#888', '#333'];
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><defs><linearGradient id="f${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a1}"/><stop offset=".5" stop-color="${a2}"/><stop offset=".5" stop-color="${b1}"/><stop offset="1" stop-color="${(COL[b] || [])[1] || '#333'}"/></linearGradient></defs>
    <rect x="1.5" y="1.5" width="37" height="37" rx="8" fill="url(#f${id})" stroke="#f4c65e" stroke-width="3"/>
    <g transform="translate(3 3) scale(1)">${G[a] || ''}</g><g transform="translate(17 17) scale(.85)">${G[b] || ''}</g></svg>`;
}
function itemSvg(E, id) {
  if (cache[id]) return cache[id];
  const x = E.itemById[id]; if (!x) return '';
  return (cache[id] = x.comp ? compSvg(id) : fullSvg(id, x.from[0], x.from[1]));
}
root.ItemArt = { itemSvg, COL };
})(typeof window !== 'undefined' ? window : globalThis);
