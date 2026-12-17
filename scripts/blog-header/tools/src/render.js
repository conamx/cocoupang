// 사용: node src/render.js [--mock] [--only=ticker] [blog1 blog2 ...]
const fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const { fetchAll, mockAll } = require("./data"), T = require("./templates");
const ROOT = path.resolve(__dirname, ".."), FONTS = path.join(ROOT, "fonts"), CONF = path.join(ROOT, "..", "config");
const args = process.argv.slice(2), mock = args.includes("--mock"), only = (args.find(a => a.startsWith("--only=")) || "").slice(7);
const ids = args.filter(a => !a.startsWith("--")); if (!ids.length) ids.push(...fs.readdirSync(CONF).filter(f => /^blog\d+\.json$/.test(f)).map(f => f.replace(".json", "")));
const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16);

async function shot(browser, html, w, h, scale, file) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale }), pg = await ctx.newPage();
  const tmp = path.join(ROOT, "dist", `_tmp_${process.pid}.html`); fs.writeFileSync(tmp, html);
  await pg.goto("file://" + tmp); await pg.evaluate(() => document.fonts.ready); await pg.waitForTimeout(120);
  await pg.screenshot({ path: file, omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } }); await ctx.close(); fs.unlinkSync(tmp);
}

(async () => {
  fs.mkdirSync(path.join(ROOT, "dist"), { recursive: true });
  const browser = await chromium.launch(); let bad = 0;
  for (const id of ids) {
    const c = JSON.parse(fs.readFileSync(path.join(CONF, id + ".json"), "utf8")), out = path.join(ROOT, "dist", id); fs.mkdirSync(out, { recursive: true });
    try {
      if (!only || only === "ticker") { // 시세 위젯: 값을 못 가져오면 예외 → 이전 이미지를 건드리지 않음
        const rows = mock ? mockAll(c.ticker.symbols) : await fetchAll(c.ticker.symbols), t = T.ticker(c, rows, kst(), FONTS);
        await shot(browser, t.html, 170, t.h, 2, path.join(out, "ticker.tmp.png")); fs.renameSync(path.join(out, "ticker.tmp.png"), path.join(out, "ticker.png"));
        fs.writeFileSync(path.join(out, "ticker.json"), JSON.stringify({ updated: new Date().toISOString(), height: t.h, rows }, null, 1));
      }
      if (!only) {
        const ttl = c.clean ? T.titleClean(c, FONTS) : T.title(c, FONTS), th = c.titleHeight || 425;
        await shot(browser, ttl, 966, th, 1, path.join(out, "title.png"));
        await shot(browser, ttl, 966, th, 2, path.join(out, "title@2x.png"));
        if (c.linkCard) await shot(browser, T.menuCard(c, c.linkCard, 1, FONTS), 170, 84, 2, path.join(out, "link.png"));
        for (let i = 0; i < c.menus.length; i++) await shot(browser, T.menuCard(c, c.menus[i], i, FONTS), 170, 84, 2, path.join(out, `menu${i + 1}.png`));
        const t = JSON.parse(fs.readFileSync(path.join(out, "ticker.json"), "utf8")).height;
        const img = (f, w, h, alt) => `<img src="${c.publicBase}/${f}" width="${w}" height="${h}" alt="${alt}" border="0">`;
        const lines = [`<!-- ${c.id} 위젯 직접등록용 코드: 위젯 하나에 한 줄씩 붙여넣으세요 -->`,
          ...c.menus.map((m, i) => `<!-- 위젯 ${i + 1}: ${m.title} -->\n<a href="${m.url}" target="_blank">${img(`menu${i + 1}.png`, 170, 84, m.title)}</a>`),
          `<!-- 위젯 ${c.menus.length + 1}: 시세판(자동 갱신) -->\n<a href="${c.ticker.link || c.menus[0].url}" target="_blank">${img("ticker.png", 170, t, "실시간 시세")}</a>`,
          ...(c.linkCard ? [`<!-- 위젯 ${c.menus.length + 2}: 내 사이트 링크 -->\n<a href="${c.linkCard.url}" target="_blank">${img("link.png", 170, 84, c.linkCard.title)}</a>`] : [])];
        fs.writeFileSync(path.join(out, "widgets.html"), lines.join("\n\n") + "\n");
      }
      console.log(`${id}: 완료${mock ? " (가짜 값)" : ""} → dist/${id}`);
    } catch (e) { bad++; console.error(`${id}: 실패 — ${e.message} (이전 이미지는 그대로 둡니다)`); }
  }
  await browser.close(); process.exit(bad ? 1 : 0);
})();
