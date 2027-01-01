/** 12월 결산 글용 집계 (많이 내린·오른 상품, 크리스마스 전후) — 읽기만 함. 날짜는 모두 한국 시간 하루 끝 기준 */
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/db/client';

const GIFT = sql.raw(`CASE WHEN p.name ~* '크리스마스|산타|오너먼트|루돌프' AND p.name !~* '산타마리아|산타페|루이스크리스마스' THEN '크리스마스 용품'
  WHEN p.name ~* '레고|로봇|피규어|인형|보드게임|블럭|블록|장난감|미니카|변신' AND p.category_label ~ '완구|유아' THEN '장난감'
  WHEN p.name ~* '머플러|목도리|장갑' AND p.name !~* '고무장갑|니트릴|위생|라텍스|면장갑|작업' THEN '머플러·장갑'
  WHEN p.name ~* '에어팟|버즈|이어폰|헤드폰|닌텐도|스마트워치|갤럭시워치|애플워치' AND p.name !~* '케이스|필름|거치대|스트랩|충전|파우치|커버|모니터|마이크|가방|보호' THEN '이어폰·게임기·워치' END`);

const IDS = (
  '7548941393 8609231010 8599839412 9767873727 5171607790 8194744735 9167969097 8642166587 8284677581 6403395461 7544337548 9396012186 9742388618 5694524538 9790768874 6639183562 6148250241 8522354611 91609822 172859262 7427249606 9253247450 4792356812 7144203890 7708749458 7623790443 5346340118 877132 8422585526 9778564811 9791933962 9477901407 8355923249 6590738131 8436908531 9838767263 8234055586 9775380754 8423815731'
).split(' ');

export async function postDataDec() {
  const q = async <T,>(s: SQL) => (await db().execute(s)) as unknown as T[];
  // 그날이 끝날 때의 가격 = 다음 날 0시(한국) 전 마지막 기록
  const at = (day: string) => sql`(SELECT h.price FROM price_history h WHERE h.product_id = p.id
    AND h.observed_at < ${`${day}T24:00:00+09:00`}::timestamptz ORDER BY h.observed_at DESC LIMIT 1)`;
  // 12월에 옵션이 바뀐 상품은 다른 구성끼리 비교하게 되니 뺌. 12/29 이후 다시 확인한 상품만
  const ok = sql`p.updated_at > '2026-12-29T00:00:00+09:00'
    AND NOT EXISTS (SELECT 1 FROM option_changes o WHERE o.product_id = p.id AND o.changed_at > '2026-11-30T00:00:00+09:00')`;
  const month = sql`SELECT p.id, p.name, p.category_label AS cat, p.rank, p.option, p.lowest_price AS low, p.highest_price AS high,
    ${at('2026-11-30')} AS a, ${at('2026-12-31')} AS b,
    (SELECT round(avg(h.price))::int FROM price_history h WHERE h.product_id = p.id AND h.observed_at < '2026-12-01T00:00:00+09:00') AS avg_nov FROM products p WHERE ${ok}`;
  const summary = (g: SQL) => q(sql`SELECT ${g} AS g, count(*)::int AS n, count(*) FILTER (WHERE b < a)::int AS down, count(*) FILTER (WHERE b > a)::int AS up,
    count(*) FILTER (WHERE b = a)::int AS same, round(avg((b - a) * 100.0 / a), 2)::float AS avg_pct,
    round(avg((a - b) * 100.0 / a) FILTER (WHERE b < a), 1)::float AS avg_down, round(avg((b - a) * 100.0 / a) FILTER (WHERE b > a), 1)::float AS avg_up,
    count(*) FILTER (WHERE b <= a * 0.8)::int AS d20, count(*) FILTER (WHERE b >= a * 1.2)::int AS u20
    FROM (${month}) m WHERE a IS NOT NULL AND b BETWEEN a * 0.4 AND a * 2.5 GROUP BY 1 ORDER BY 2 DESC`);
  // 11월 평균과도 비슷한 시작 가격만 (11월 말 잠깐 오르내린 값이 기준이 되지 않게)
  const top = (dir: SQL, n: number) => q(sql`SELECT id, left(name, 60) AS name, option, cat, rank, a, b, avg_nov, low, high, round((b - a) * 100.0 / a, 1)::float AS pct
    FROM (${month}) m WHERE b BETWEEN a * 0.5 AND a * 1.8 AND a BETWEEN avg_nov * 0.9 AND avg_nov * 1.1 AND rank IS NOT NULL AND rank <= 200 ORDER BY ${dir} LIMIT ${n}`);
  const ch = sql`SELECT product_id, price, observed_at, lag(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS prev FROM price_history`;
  const gift = sql`SELECT p.id, p.name, p.rank, ${GIFT} AS g, ${at('2026-12-10')} AS d10, ${at('2026-12-20')} AS d20, ${at('2026-12-24')} AS d24,
    ${at('2026-12-26')} AS d26, ${at('2026-12-31')} AS d31 FROM products p WHERE ${ok}`;
  const idx = (c: string) => sql`round(avg(${sql.raw(c)} * 100.0 / d10), 2)::float AS ${sql.raw(c)}`;
  const sane = sql`d10 IS NOT NULL AND least(d20, d24, d26, d31) >= d10 * 0.4 AND greatest(d20, d24, d26, d31) <= d10 * 2.5`;
  return {
    all: await summary(sql`'전체'::text`),
    cats: await summary(sql`cat`),
    down: await top(sql`b * 1.0 / a ASC`, 45),
    up: await top(sql`b * 1.0 / a DESC`, 45),
    // 글 후보 상품의 12월 가격 변경 과정 (한 번에 튄 값인지 확인용)
    paths: await q(sql`SELECT c.product_id AS id, string_agg(to_char(observed_at AT TIME ZONE 'Asia/Seoul', 'MM-DD') || ' ' || price, ', ' ORDER BY observed_at) AS path
      FROM (${ch}) c WHERE (prev IS NULL OR price <> prev) AND product_id IN (${sql.join(IDS.map((x) => sql`${x}`), sql`, `)}) GROUP BY 1`),
    daily: await q(sql`SELECT to_char(observed_at AT TIME ZONE 'Asia/Seoul', 'MM-DD') AS d, count(*) FILTER (WHERE price < prev)::int AS down,
      count(*) FILTER (WHERE price > prev)::int AS up, round(avg((prev - price) * 100.0 / prev) FILTER (WHERE price < prev), 1)::float AS avg_down,
      count(*) FILTER (WHERE price <= prev * 0.8)::int AS d20
      FROM (${ch}) c WHERE prev IS NOT NULL AND price <> prev AND observed_at BETWEEN '2026-12-01T00:00:00+09:00' AND '2027-01-01T00:00:00+09:00' GROUP BY 1 ORDER BY 1`),
    // 12/10 가격을 100으로 본 평균 가격 (같은 상품끼리)
    giftAll: await q(sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE d24 > d10)::int AS up_before, count(*) FILTER (WHERE d24 < d10)::int AS down_before, count(*) FILTER (WHERE d24 > d10 AND d31 < d24)::int AS up_then_down, ${idx('d20')}, ${idx('d24')}, ${idx('d26')}, ${idx('d31')} FROM (${gift}) x WHERE ${sane}`),
    gifts: await q(sql`SELECT g, count(*)::int AS n, ${idx('d20')}, ${idx('d24')}, ${idx('d26')}, ${idx('d31')},
      count(*) FILTER (WHERE d31 < d24)::int AS down_after, count(*) FILTER (WHERE d31 > d24)::int AS up_after,
      count(*) FILTER (WHERE d24 > d10)::int AS up_before, count(*) FILTER (WHERE d24 < d10)::int AS down_before, count(*) FILTER (WHERE d24 > d10 AND d31 < d24)::int AS up_then_down FROM (${gift}) x WHERE g IS NOT NULL AND ${sane} GROUP BY 1 ORDER BY 2 DESC`),
    giftItems: await q(sql`SELECT g, json_agg(json_build_array(id, left(name, 50), rank, d10, d24, d26, d31) ORDER BY abs(d31 - d24) * 1.0 / d24 DESC) AS items FROM (
      SELECT *, row_number() OVER (PARTITION BY g ORDER BY abs(d31 - d24) * 1.0 / d24 DESC, rank NULLS LAST) AS rn FROM (${gift}) x0 WHERE g IS NOT NULL AND ${sane}) x WHERE rn <= 16 GROUP BY g`),
  };
}
