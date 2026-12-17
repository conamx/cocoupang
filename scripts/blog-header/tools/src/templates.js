// HTML/CSS 템플릿. 크기: 타이틀 966x425, 메뉴 카드 170x84, 시세 위젯 170x가변
const PAL = {
  navy: { page: "#eef2fb", ink: "#0f1f4d", sub: "#62708c", acc: "#1e3a8a", acc2: "#3b5bdb", panel: "#ffffff", chip: "#eef1f8", dark1: "#2b3fa8", dark2: "#1b2f6b", darkText: "#ffffff", glow: "rgba(59,91,219,.18)", up: "#e03131", down: "#1c64f2", line: "#e3e8f3", hi: "#3b5bdb" },
  beige: { page: "#f3ecde", ink: "#2b211c", sub: "#8a7d6c", acc: "#a3302a", acc2: "#c2410c", panel: "#fffaf0", chip: "#efe6d4", dark1: "#3a2d26", dark2: "#2b211c", darkText: "#ffffff", glow: "rgba(163,48,42,.14)", up: "#d92d20", down: "#1c64f2", line: "#e6dccb", hi: "#a3302a" }
};
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const hl = (s, P) => esc(s).replace(/\{([^}]*)\}/g, `<span style="color:${P.hi}">$1</span>`);

const base = (P, fontsDir, css, body, w, h) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Pretendard;font-weight:500;src:url("file://${fontsDir}/Pretendard-Medium.woff2")}
@font-face{font-family:Pretendard;font-weight:700;src:url("file://${fontsDir}/Pretendard-Bold.woff2")}
@font-face{font-family:Pretendard;font-weight:800;src:url("file://${fontsDir}/Pretendard-ExtraBold.woff2")}
*{box-sizing:border-box;margin:0;padding:0}html,body{width:${w}px;height:${h}px;overflow:hidden}
body{font-family:Pretendard,"Noto Sans KR",sans-serif;color:${P.ink};background:${P.page};-webkit-font-smoothing:antialiased}
${css}</style></head><body>${body}</body></html>`;

function title(c, fonts) {
  const P = PAL[c.palette], b = c.baseRate, bn = c.banner;
  const css = `
body{background:radial-gradient(900px 500px at 85% 0%,${P.glow},transparent 60%),${P.page};padding:10px 8px}
.wrap{display:flex;gap:14px;height:405px}
.left{flex:0 0 580px;background:${P.panel};border-radius:26px;padding:30px 34px;display:flex;flex-direction:column;box-shadow:0 8px 28px rgba(30,40,90,.08)}
.eyebrow{align-self:flex-start;font-size:13px;font-weight:700;color:${P.acc};background:${P.chip};padding:7px 14px;border-radius:99px}
h1{margin-top:auto;font-size:41px;line-height:1.28;font-weight:800;letter-spacing:-1.2px}
.desc{margin-top:20px;font-size:15px;color:${P.sub};font-weight:500}
.chips{margin-top:16px;display:flex;gap:9px}.chips span{font-size:13px;font-weight:700;color:${P.ink};background:${P.chip};padding:9px 15px;border-radius:12px}
.right{flex:1;display:flex;flex-direction:column;gap:14px}
.rate{flex:1;background:${P.panel};border-radius:26px;padding:24px 26px;box-shadow:0 8px 28px rgba(30,40,90,.08);position:relative}
.rate .l{font-size:13px;font-weight:700;color:${P.sub}}.rate .v{margin-top:42px;font-size:15px;font-weight:700}
.rate .big{font-size:36px;font-weight:800;color:${P.acc2};letter-spacing:-1px;margin-top:6px}.rate .n{font-size:12px;color:${P.sub};margin-top:8px}
.rate svg{position:absolute;right:22px;bottom:26px;width:130px;height:60px}
.band{flex:0 0 138px;background:linear-gradient(135deg,${P.dark1},${P.dark2});border-radius:26px;padding:24px 26px;color:${P.darkText};position:relative;overflow:hidden}
.band:after{content:"";position:absolute;right:-40px;bottom:-60px;width:170px;height:170px;border-radius:50%;background:rgba(255,255,255,.09)}
.band .e{font-size:11px;font-weight:700;letter-spacing:1.2px;opacity:.7}.band .t{margin-top:14px;font-size:19px;font-weight:800;letter-spacing:-.4px}.band .s{margin-top:8px;font-size:12.5px;opacity:.78}`;
  const body = `<div class="wrap"><div class="left"><div class="eyebrow">● ${esc(c.eyebrow)}</div>
<h1>${esc(c.headline[0])}<br>${hl(c.headline[1], P)}</h1><div class="desc">${esc(c.desc)}</div>
<div class="chips">${c.chips.map(x => `<span>${esc(x)}</span>`).join("")}</div></div>
<div class="right"><div class="rate"><div class="l">● ${esc(b.label)}</div><div class="v">${esc(b.note)}</div><div class="big">${esc(b.value)}</div>
<svg viewBox="0 0 130 60"><path d="M2 52 C30 52 40 50 60 38 S100 14 126 10" fill="none" stroke="${P.acc2}" stroke-width="4" stroke-linecap="round"/><circle cx="126" cy="10" r="6" fill="#fff" stroke="${P.acc2}" stroke-width="3"/></svg></div>
<div class="band"><div class="e">${esc(bn.eyebrow)}</div><div class="t">${esc(bn.title)}</div><div class="s">${esc(bn.sub)}</div></div></div></div>`;
  return base(P, fonts, css, body, 966, 425);
}

function menuCard(c, m, i, fonts) {
  const P = PAL[c.palette], first = i === 0;
  const css = `body{background:transparent}.card{width:170px;height:84px;border-radius:12px;padding:12px 14px;position:relative;
background:${first ? `linear-gradient(135deg,${P.dark1},${P.dark2})` : P.panel};border:1px solid ${first ? "transparent" : P.line};color:${first ? P.darkText : P.ink}}
.tag{font-size:9.5px;font-weight:800;letter-spacing:.9px;color:${first ? "rgba(255,255,255,.75)" : P.acc}}
.t{margin-top:10px;font-size:15px;font-weight:800;letter-spacing:-.4px;white-space:nowrap}.s{margin-top:5px;font-size:11px;font-weight:500;color:${first ? "rgba(255,255,255,.75)" : P.sub};white-space:nowrap}
.dot{position:absolute;right:12px;top:12px;width:18px;height:18px;border-radius:6px;background:${first ? "rgba(255,255,255,.2)" : P.chip}}.dot:after{content:"";position:absolute;left:5px;top:5px;width:8px;height:8px;border-radius:50%;background:${first ? "#fff" : P.acc}}`;
  return base(P, fonts, css, `<div class="card"><div class="tag">${esc(m.tag)}</div><div class="dot"></div><div class="t">${esc(m.title)}</div><div class="s">${esc(m.sub)}</div></div>`, 170, 84);
}

const f = (v, d) => Number(v).toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
function ticker(c, rows, stamp, fonts) {
  const P = PAL[c.palette], H = 40 + rows.length * 30 + 6;
  const css = `body{background:transparent}.box{width:170px;height:${H}px;border-radius:12px;background:${P.panel};border:1px solid ${P.line};padding:12px 12px 10px}
.h{display:flex;justify-content:space-between;align-items:baseline;font-size:10px;font-weight:800;letter-spacing:.6px;color:${P.acc};margin-bottom:6px}.h span{font-weight:500;color:${P.sub};letter-spacing:0}
.r{height:30px;border-top:1px solid ${P.line};display:flex;flex-direction:column;justify-content:center}.r:first-of-type{border-top:0}
.a{display:flex;justify-content:space-between;font-size:11px;font-weight:700}.a b{font-weight:800;font-size:12.5px}.p{font-size:10.5px;font-weight:700;text-align:right}`;
  const body = `<div class="box"><div class="h">${esc(c.ticker.title)} <span>${esc(stamp)}</span></div>${rows.map(q => {
    const up = q.pct >= 0, col = up ? P.up : P.down;
    return `<div class="r"><div class="a"><span>${esc(q.name)}</span><b>${f(q.price, q.dec)}</b></div><div class="p" style="color:${col}">${up ? "▲" : "▼"} ${f(Math.abs(q.pct), 2)}%</div></div>`;
  }).join("")}</div>`;
  return { html: base(P, fonts, css, body, 170, H), h: H };
}

// 12/17: 블로그 스킨(남회색·노랑)에 맞춘 타이틀 — 날짜·숫자 없이 문구만이라 다시 그릴 일이 없음
function titleClean(c, fonts) {
  const t = c.clean, W = 966, H = c.titleHeight || 425, P = PAL[c.palette];
  const css = `body{background:${t.bg};color:${t.ink || "#fff"};padding:0 60px;display:flex;align-items:center;position:relative}
.e{display:flex;align-items:center;gap:10px;font-size:13px;font-weight:800;letter-spacing:2.4px;color:${t.accent}}.e:before{content:"";width:28px;height:3px;border-radius:2px;background:${t.accent}}
h1{margin-top:16px;font-size:54px;font-weight:800;letter-spacing:-1.6px;line-height:1.1}
.d{margin-top:16px;font-size:21px;font-weight:700;opacity:.92;letter-spacing:-.4px}
.s{margin-top:8px;font-size:15px;font-weight:500;opacity:.62}
.chips{margin-top:26px;display:flex;gap:8px}.chips span{font-size:13px;font-weight:700;color:${t.accent};border:1.5px solid ${t.accent}80;padding:7px 14px;border-radius:99px}
svg{position:absolute;right:56px;top:50%;transform:translateY(-50%)}`;
  const bars = [34, 52, 44, 70, 58, 86, 74, 104], bw = 18, gap = 14, bh = 130;
  const pts = bars.map((v, i) => [i * (bw + gap) + bw / 2, bh - v]);
  const svg = `<svg width="${bars.length * (bw + gap)}" height="${bh + 10}" viewBox="0 -10 ${bars.length * (bw + gap)} ${bh + 10}">
${bars.map((v, i) => `<rect x="${i * (bw + gap)}" y="${bh - v}" width="${bw}" height="${v}" rx="4" fill="${t.bar || "#fff"}" opacity="${t.barOpacity || .10}"/>`).join("")}
<polyline points="${pts.map(p => p.join(",")).join(" ")}" fill="none" stroke="${t.accent}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
<circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="7" fill="${t.bg}" stroke="${t.accent}" stroke-width="3.5"/></svg>`;
  const body = `<div><div class="e">${esc(t.eyebrow)}</div><h1>${esc(c.name)}</h1><div class="d">${esc(t.tagline)}</div><div class="s">${esc(t.sub)}</div>
<div class="chips">${t.topics.map(x => `<span>${esc(x)}</span>`).join("")}</div></div>${svg}`;
  return base(P, fonts, css, body, W, H);
}
module.exports = { title, titleClean, menuCard, ticker };
