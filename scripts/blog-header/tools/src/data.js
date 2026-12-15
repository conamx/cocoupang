// 시세 가져오기: Yahoo Finance 차트 API(키 불필요). 실패하면 예외를 던져서, 이전 이미지를 그대로 남겨 둡니다.
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";

async function fetchQuote(sym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`;
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${sym}: HTTP ${r.status}`);
  const j = await r.json(), m = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
  const price = m && m.regularMarketPrice, prev = m && (m.chartPreviousClose ?? m.previousClose);
  if (!Number.isFinite(price) || !Number.isFinite(prev) || prev === 0) throw new Error(`${sym}: 값을 읽지 못했어요`);
  return { price, prev, pct: (price / prev - 1) * 100, time: m.regularMarketTime ? m.regularMarketTime * 1000 : Date.now() };
}

async function fetchAll(symbols) {
  const out = [];
  for (const [sym, name, dec] of symbols) { const q = await fetchQuote(sym); out.push({ sym, name, dec, ...q }); }
  return out;
}

// --mock: 서버 없이 모양만 확인할 때 쓰는 가짜 값
function mockAll(symbols) {
  const base = { "^KS11": [5223.94, 5241.6], "^KQ11": [707.27, 711.4], "KRW=X": [1478.2, 1471.9], "BTC-USD": [45758, 47610], "^IXIC": [23410.5, 23320.1], "^GSPC": [6890.2, 6872.4] };
  return symbols.map(([sym, name, dec]) => { const [p, v] = base[sym] || [100, 99]; return { sym, name, dec, price: p, prev: v, pct: (p / v - 1) * 100, time: Date.now() }; });
}
module.exports = { fetchAll, mockAll };
