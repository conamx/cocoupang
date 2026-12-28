/** 카테고리별 심층 분석 글용 집계 — 읽기만 함 (상품 가격은 사이트에 공개된 정보) */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';

export async function postDataCat() {
  const q = async <T,>(s: ReturnType<typeof sql>) => (await db().execute(s)) as unknown as T[];
  const ch = sql`
    SELECT p.category_label AS cat, h.product_id, h.price, h.observed_at,
      lag(h.price) OVER (PARTITION BY h.product_id ORDER BY h.observed_at) AS prev
    FROM price_history h JOIN products p ON p.id = h.product_id WHERE h.observed_at > now() - interval '45 days'`;
  // 하락 폭 분포 + 요일별 내림/오름
  const drops = await q(sql`
    SELECT cat, count(*) FILTER (WHERE price < prev)::int AS down, count(*) FILTER (WHERE price > prev)::int AS up,
      round(avg((prev - price) * 100.0 / prev) FILTER (WHERE price < prev), 1)::float AS avg_down_pct,
      count(*) FILTER (WHERE price < prev AND (prev - price) * 100.0 / prev < 5)::int AS d_lt5,
      count(*) FILTER (WHERE price < prev AND (prev - price) * 100.0 / prev >= 5 AND (prev - price) * 100.0 / prev < 10)::int AS d_5_10,
      count(*) FILTER (WHERE price < prev AND (prev - price) * 100.0 / prev >= 10 AND (prev - price) * 100.0 / prev < 20)::int AS d_10_20,
      count(*) FILTER (WHERE price < prev AND (prev - price) * 100.0 / prev >= 20)::int AS d_20
    FROM (${ch}) c WHERE prev IS NOT NULL AND price <> prev
    GROUP BY cat`);
  const dow = await q(sql`
    SELECT cat, json_object_agg(dow, ratio ORDER BY dow) AS ratio FROM (
      SELECT cat, extract(isodow FROM observed_at AT TIME ZONE 'Asia/Seoul')::int AS dow,
        round(count(*) FILTER (WHERE price < prev)::numeric / nullif(count(*) FILTER (WHERE price > prev), 0), 2)::float AS ratio
      FROM (${ch}) c WHERE prev IS NOT NULL AND price <> prev GROUP BY 1, 2) t GROUP BY cat`);
  // 지금 역대 최저가 + 평균보다 10% 넘게 싼 인기 상품 (카테고리별 8개)
  const lows = await q(sql`
    SELECT cat, json_agg(json_build_object('id', id, 'name', left(name, 40), 'now', now, 'avg', avg, 'pct', pct) ORDER BY rank NULLS LAST) AS items FROM (
      SELECT p.category_label AS cat, p.id, p.name, p.rank, p.current_price AS now, round(avg(h.price))::int AS avg,
        round((1 - p.current_price / avg(h.price)) * 100)::int AS pct,
        row_number() OVER (PARTITION BY p.category_label ORDER BY p.rank NULLS LAST) AS rn
      FROM products p JOIN price_history h ON h.product_id = p.id
      WHERE p.current_price <= p.lowest_price AND p.highest_price > p.lowest_price AND p.updated_at > now() - interval '2 days'
      GROUP BY p.id HAVING p.current_price < avg(h.price) * 0.9 AND p.current_price > avg(h.price) * 0.4 AND count(h.id) >= 3
    ) t WHERE rn <= 8 GROUP BY cat`);
  // 인기 상품 중 가격이 가장 자주 바뀐 것 (카테고리별 5개)
  const busy = await q(sql`
    SELECT cat, json_agg(json_build_object('id', id, 'name', left(name, 40), 'n', n, 'low', low, 'high', high) ORDER BY n DESC) AS items FROM (
      SELECT cat, id, name, n, low, high, row_number() OVER (PARTITION BY cat ORDER BY n DESC, rank NULLS LAST) AS rn FROM (
        SELECT p.category_label AS cat, p.id, p.name, p.rank, p.lowest_price AS low, p.highest_price AS high,
          count(*) FILTER (WHERE c.price <> c.prev)::int AS n
        FROM products p JOIN (${ch}) c ON c.product_id = p.id
        WHERE p.rank IS NOT NULL AND p.rank <= 300 AND p.updated_at > now() - interval '3 days'
        GROUP BY p.id) a) b
    WHERE rn <= 5 GROUP BY cat`);
  const sizes = await q(sql`
    SELECT category_label AS cat, count(*)::int AS products, percentile_cont(0.5) WITHIN GROUP (ORDER BY current_price)::int AS median_price,
      count(*) FILTER (WHERE is_rocket)::int AS rocket
    FROM products GROUP BY 1 HAVING count(*) >= 300 ORDER BY 2 DESC`);
  return { sizes, drops, dow, lows, busy };
}
