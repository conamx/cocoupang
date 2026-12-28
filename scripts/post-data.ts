/** 정보글(데이터 분석 글)용 집계 — 읽기만 함. 상품 가격은 사이트에 공개된 정보라 로그에 찍어도 됨 (주문 정보는 없음). */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';

export async function postData() {
  const q = async <T,>(s: ReturnType<typeof sql>) => (await db().execute(s)) as unknown as T[];
  // 최근 45일 가격 변화 (바뀐 것을 확인한 시각 기준)
  const ch = sql`
    SELECT h.product_id, h.price, h.observed_at,
      lag(h.price) OVER (PARTITION BY h.product_id ORDER BY h.observed_at) AS prev
    FROM price_history h WHERE h.observed_at > now() - interval '45 days'`;
  const weekday = await q(sql`
    SELECT extract(isodow FROM observed_at AT TIME ZONE 'Asia/Seoul')::int AS dow,
      count(*) FILTER (WHERE price < prev)::int AS down, count(*) FILTER (WHERE price > prev)::int AS up,
      round(avg((prev - price) * 100.0 / prev) FILTER (WHERE price < prev), 1)::float AS avg_down_pct
    FROM (${ch}) c WHERE prev IS NOT NULL AND price <> prev GROUP BY 1 ORDER BY 1`);
  const dayOfMonth = await q(sql`
    SELECT CASE WHEN d <= 10 THEN '1~10일' WHEN d <= 20 THEN '11~20일' ELSE '21일~말일' END AS part,
      count(*) FILTER (WHERE price < prev)::int AS down, count(*) FILTER (WHERE price > prev)::int AS up
    FROM (SELECT *, extract(day FROM observed_at AT TIME ZONE 'Asia/Seoul')::int AS d FROM (${ch}) c0) c
    WHERE prev IS NOT NULL AND price <> prev GROUP BY 1 ORDER BY 1`);
  // 기록이 30일 이상인 상품: 한 번도 안 바뀐 비율, 30일 평균 변경 횟수 (로켓 여부별)
  const changes = await q(sql`
    WITH s AS (
      SELECT p.id, p.is_rocket, p.category_label, p.lowest_price, p.highest_price,
        count(*) FILTER (WHERE h.price <> h.prev) AS n, extract(epoch FROM now() - min(h.observed_at)) / 86400 AS days
      FROM products p JOIN (SELECT product_id, price, observed_at, lag(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS prev FROM price_history) h ON h.product_id = p.id GROUP BY p.id HAVING min(h.observed_at) < now() - interval '30 days')
    SELECT is_rocket, count(*)::int AS products,
      round(100.0 * count(*) FILTER (WHERE n = 0) / count(*), 1)::float AS never_pct,
      round(avg(n * 30.0 / days)::numeric, 2)::float AS per30,
      round(avg((highest_price - lowest_price) * 100.0 / highest_price) FILTER (WHERE n > 0), 1)::float AS gap_pct
    FROM s GROUP BY is_rocket`);
  const byCategory = await q(sql`
    WITH s AS (
      SELECT p.category_label AS cat, count(*) FILTER (WHERE h.price <> h.prev) AS n, extract(epoch FROM now() - min(h.observed_at)) / 86400 AS days,
        (p.highest_price - p.lowest_price) * 100.0 / p.highest_price AS gap
      FROM products p JOIN (SELECT product_id, price, observed_at, lag(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS prev FROM price_history) h ON h.product_id = p.id GROUP BY p.id HAVING min(h.observed_at) < now() - interval '30 days')
    SELECT cat, count(*)::int AS products, round(avg(n * 30.0 / days)::numeric, 2)::float AS per30,
      round(100.0 * count(*) FILTER (WHERE n = 0) / count(*), 1)::float AS never_pct, round(avg(gap)::numeric, 1)::float AS gap_pct
    FROM s GROUP BY cat HAVING count(*) >= 100 ORDER BY per30 DESC`);
  // 새 최저가를 찍은 뒤 다시 오르기까지 걸린 날 (중간값)
  const rebound = await q(sql`
    WITH c AS (SELECT *, lead(observed_at) OVER (PARTITION BY product_id ORDER BY observed_at) AS next_at,
                 lead(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS next_price FROM (${ch}) c0)
    SELECT count(*)::int AS drops,
      round(100.0 * count(*) FILTER (WHERE next_price > price) / count(*), 1)::float AS rose_again_pct,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM next_at - observed_at) / 86400) FILTER (WHERE next_price > price) AS median_days_until_up
    FROM c WHERE prev IS NOT NULL AND price < prev`);
  // 지금 역대 최저가이면서 평균보다 15% 넘게 싼 상품 (인기순 30개)
  const nowLow = await q(sql`
    SELECT p.id, p.name, p.category_label AS cat, p.current_price AS now, p.highest_price AS high,
      round(avg(h.price))::int AS avg, round((1 - p.current_price / avg(h.price)) * 100)::int AS below_avg_pct
    FROM products p JOIN price_history h ON h.product_id = p.id
    WHERE p.current_price <= p.lowest_price AND p.highest_price > p.lowest_price AND p.updated_at > now() - interval '2 days'
    GROUP BY p.id HAVING p.current_price < avg(h.price) * 0.85 AND p.current_price > avg(h.price) * 0.4 AND count(h.id) >= 3
    ORDER BY p.rank ASC NULLS LAST LIMIT 30`);
  const [same] = await q(sql`SELECT count(*) FILTER (WHERE price = prev)::int AS same_rows, count(*) FILTER (WHERE price <> prev)::int AS change_rows FROM (${ch}) c`);
  const [total] = await q(sql`SELECT count(*)::int AS products, (SELECT count(*)::int FROM price_history) AS history_rows,
    (SELECT min(observed_at) FROM price_history) AS since FROM products`);
  return { total, same, weekday, dayOfMonth, changes, byCategory, rebound, nowLow };
}
