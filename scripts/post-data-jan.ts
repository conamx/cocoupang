/** 1월 초 정보글용 집계 (설 선물세트·겨울 가전·신학기·가격대·인기순위·반짝 최저가·반등·인상) — 읽기만 함 */
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/db/client';

const ACC = `거치대|파우치|케이스|필름|스탠드|키보드|마우스|충전|어댑터|쿨러|받침|보호|커버|스티커|터치펜|펜슬`;
const LABELS: Record<string, SQL> = {
  seollal: sql.raw(`CASE WHEN name !~* '선물\\s?세트' THEN NULL
    WHEN name ~* '한우|소고기|갈비|정육|등심' THEN '한우·고기' WHEN name ~* '사과|배 |과일|한라봉|샤인|천혜향|감귤' THEN '과일'
    WHEN name ~* '스팸|햄|참치|캔|리챔' THEN '햄·참치' WHEN name ~* '홍삼|정관장|건강|비타민|유산균' THEN '건강식품'
    WHEN name ~* '샴푸|치약|바디|생활|비누|세제|타올|수건' THEN '생활용품' WHEN name ~* '견과|곶감|한과|떡|약과' THEN '견과·전통'
    WHEN name ~* '양말' THEN '양말' ELSE '기타' END`),
  winter: sql.raw(`CASE WHEN name ~* '전기요|전기장판|전기매트|전기담요' THEN '전기요·장판' WHEN name ~* '온수매트|카본매트|온열매트' THEN '온수·온열매트'
    WHEN name ~* '히터|난로|온풍기' AND name !~* '차량|발난로' THEN '히터·난로' WHEN name ~* '가습기' AND name !~* '필터|살균제' THEN '가습기'
    WHEN name ~* '핫팩|손난로' THEN '핫팩·손난로' END`),
  school: sql.raw(`CASE WHEN name ~* '노트북' AND name !~* '${ACC}|가방' THEN '노트북' WHEN name ~* '태블릿|갤럭시탭|아이패드' AND name !~* '${ACC}' THEN '태블릿'
    WHEN name ~* '책가방|초등.*가방|학생.*백팩|신학기.*백팩' THEN '책가방' WHEN name ~* '필통|샤프|볼펜|형광펜|노트 |스프링노트' THEN '필기구·노트' END`),
  price: sql.raw(`CASE WHEN current_price < 10000 THEN '1만 원 미만' WHEN current_price < 30000 THEN '1~3만 원' WHEN current_price < 100000 THEN '3~10만 원'
    WHEN current_price < 300000 THEN '10~30만 원' ELSE '30만 원 이상' END`),
  rank: sql.raw(`CASE WHEN rank IS NULL THEN '순위 밖' WHEN rank <= 50 THEN '1~50위' WHEN rank <= 200 THEN '51~200위' ELSE '201위 이하' END`),
};

export async function postDataJan() {
  const q = async <T,>(s: SQL) => (await db().execute(s)) as unknown as T[];
  const ch = sql`SELECT product_id, price, observed_at, lag(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS prev FROM price_history`;
  const out: Record<string, unknown> = {};
  for (const [k, lab] of Object.entries(LABELS)) {
    const P = sql`SELECT id, name, rank, current_price, lowest_price, highest_price, ${lab} AS g FROM products`;
    out[k] = await q(sql`
      WITH p AS (${P}), s AS (
        SELECT p.g, p.id, p.current_price, p.lowest_price, p.highest_price, count(*) FILTER (WHERE h.price <> h.prev) AS n,
          extract(epoch FROM now() - min(h.observed_at)) / 86400 AS days
        FROM p JOIN (${ch}) h ON h.product_id = p.id WHERE p.g IS NOT NULL GROUP BY 1, 2, 3, 4, 5 HAVING min(h.observed_at) < now() - interval '14 days'),
      d AS (SELECT p.g, (h.prev - h.price) * 100.0 / h.prev AS pct FROM p JOIN (${ch}) h ON h.product_id = p.id
        WHERE p.g IS NOT NULL AND h.prev IS NOT NULL AND h.price <> h.prev AND h.observed_at > now() - interval '60 days')
      SELECT s.g, count(*)::int AS products, percentile_cont(0.5) WITHIN GROUP (ORDER BY current_price)::int AS median,
        round(avg(n * 30.0 / days)::numeric, 2)::float AS per30, round(100.0 * count(*) FILTER (WHERE n = 0) / count(*), 1)::float AS never_pct,
        round(avg((highest_price - lowest_price) * 100.0 / highest_price) FILTER (WHERE n > 0), 1)::float AS gap_pct,
        count(*) FILTER (WHERE current_price <= lowest_price AND highest_price > lowest_price)::int AS at_low,
        (SELECT round(avg(pct) FILTER (WHERE pct > 0), 1)::float FROM d WHERE d.g = s.g) AS avg_down,
        (SELECT round(100.0 * count(*) FILTER (WHERE pct >= 20) / nullif(count(*) FILTER (WHERE pct > 0), 0), 1)::float FROM d WHERE d.g = s.g) AS d20_pct,
        (SELECT round(count(*) FILTER (WHERE pct > 0)::numeric / nullif(count(*) FILTER (WHERE pct < 0), 0), 2)::float FROM d WHERE d.g = s.g) AS down_up
      FROM s GROUP BY s.g ORDER BY 2 DESC`);
    if (k === 'seollal' || k === 'winter' || k === 'school') {
      out[`${k}Items`] = await q(sql`
        WITH p AS (${P}), a AS (
          SELECT p.g, p.id, left(p.name, 44) AS name, p.rank, p.current_price AS now, p.lowest_price AS low, p.highest_price AS high,
            round(avg(h.price))::int AS avg, count(*) FILTER (WHERE h.price <> h.prev)::int AS n
          FROM p JOIN (${ch}) h ON h.product_id = p.id WHERE p.g IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6, 7)
        SELECT g, (SELECT json_agg(x) FROM (SELECT id, name, now, avg, round((1 - now / avg::numeric) * 100)::int AS pct FROM a a2
                   WHERE a2.g = a.g AND now <= low AND high > low AND now < avg * 0.92 ORDER BY rank NULLS LAST LIMIT 6) x) AS lows,
                  (SELECT json_agg(x) FROM (SELECT id, name, n, low, high FROM a a2 WHERE a2.g = a.g AND rank IS NOT NULL ORDER BY n DESC LIMIT 4) x) AS busy
        FROM a GROUP BY g`);
    }
  }
  // 역대 최저가가 얼마나 오래 유지됐나 (최저가에 닿은 구간마다, 다음 가격 변경까지)
  out.flash = await q(sql`
    WITH c AS (SELECT * FROM (${ch}) c0 WHERE prev IS NULL OR price <> prev),
    e AS (SELECT c.product_id, c.price, c.prev, c.observed_at, lead(c.observed_at) OVER (PARTITION BY c.product_id ORDER BY c.observed_at) AS next_at,
            min(c.price) OVER (PARTITION BY c.product_id) AS m, count(*) OVER (PARTITION BY c.product_id) AS k FROM c)
    SELECT CASE WHEN next_at IS NULL THEN '지금도 최저가' WHEN next_at - observed_at < interval '1 day' THEN '하루 미만'
      WHEN next_at - observed_at < interval '3 days' THEN '1~3일' WHEN next_at - observed_at < interval '7 days' THEN '3~7일' ELSE '7일 이상' END AS b,
      count(*)::int AS n FROM e WHERE price = m AND k > 1 AND prev IS NOT NULL GROUP BY 1`);
  // 내린 뒤 다시 오르기까지 (하락 폭별)
  out.rebound = await q(sql`
    WITH c AS (SELECT * FROM (${ch}) c0 WHERE prev IS NOT NULL AND price <> prev),
    e AS (SELECT price, prev, observed_at, lead(price) OVER w AS np, lead(observed_at) OVER w AS nat FROM c WINDOW w AS (PARTITION BY product_id ORDER BY observed_at))
    SELECT CASE WHEN (prev - price) * 100.0 / prev < 5 THEN 'a 5% 미만' WHEN (prev - price) * 100.0 / prev < 10 THEN 'b 5~10%'
      WHEN (prev - price) * 100.0 / prev < 20 THEN 'c 10~20%' ELSE 'd 20% 이상' END AS size, count(*)::int AS n,
      round(100.0 * count(*) FILTER (WHERE np > price AND nat - observed_at < interval '1 day') / count(*), 1)::float AS up_1d,
      round(100.0 * count(*) FILTER (WHERE np > price AND nat - observed_at < interval '3 days') / count(*), 1)::float AS up_3d,
      round(100.0 * count(*) FILTER (WHERE np > price AND nat - observed_at < interval '7 days') / count(*), 1)::float AS up_7d,
      round(100.0 * count(*) FILTER (WHERE np IS NULL) / count(*), 1)::float AS still,
      round(100.0 * count(*) FILTER (WHERE np >= prev) / count(*), 1)::float AS back_full
    FROM e WHERE price < prev GROUP BY 1 ORDER BY 1`);
  // 오를 때 폭 (내릴 때와 비교) + 크게 오른 뒤 7일 안에 다시 내린 비율
  out.ups = await q(sql`
    WITH c AS (SELECT * FROM (${ch}) c0 WHERE prev IS NOT NULL AND price <> prev),
    e AS (SELECT price, prev, observed_at, lead(price) OVER w AS np, lead(observed_at) OVER w AS nat FROM c WINDOW w AS (PARTITION BY product_id ORDER BY observed_at))
    SELECT CASE WHEN price > prev THEN 'up' ELSE 'down' END AS dir, count(*)::int AS n,
      round(avg(abs(price - prev) * 100.0 / prev), 1)::float AS avg_pct,
      round(percentile_cont(0.5) WITHIN GROUP (ORDER BY abs(price - prev) * 100.0 / prev)::numeric, 1)::float AS median_pct,
      round(100.0 * count(*) FILTER (WHERE abs(price - prev) * 100.0 / prev < 5) / count(*), 1)::float AS lt5,
      round(100.0 * count(*) FILTER (WHERE abs(price - prev) * 100.0 / prev >= 20) / count(*), 1)::float AS ge20,
      round(100.0 * count(*) FILTER (WHERE abs(price - prev) * 100.0 / prev >= 50) / count(*), 1)::float AS ge50,
      round(100.0 * count(*) FILTER (WHERE price > prev AND (price - prev) * 100.0 / prev >= 20 AND np < price AND nat - observed_at < interval '7 days')
        / nullif(count(*) FILTER (WHERE price > prev AND (price - prev) * 100.0 / prev >= 20), 0), 1)::float AS big_up_back_7d
    FROM e GROUP BY 1`);
  return out;
}
