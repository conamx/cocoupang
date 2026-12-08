/**
 * DB 정리 (12/8, 한 번 실행). 무료 500MB 한도까지 여유 늘리기.
 *  1) 옵션별 가격 기록에서 '직전과 같은 가격' 줄 삭제 → 가격이 바뀐 시점만 남음 (옵션 갈아타기 때 그래프 재구성도 바뀐 시점만 씀)
 *  2) 우리 상품이 아닌(저장 안 된) 상품의 옵션·옵션 가격 기록 삭제
 *  3) VACUUM FULL 로 지운 자리를 실제로 비워 DB 크기를 줄임 (표를 잠깐 잠금 — 수집은 몇 초 기다렸다가 이어감)
 * slim-db-dry: 지울 줄 수만 셈
 */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';

const REPEATS = sql`
  SELECT ctid AS c FROM (
    SELECT ctid, price, lag(price) OVER (PARTITION BY product_id, vendor_item_id, coalesce(source, '') ORDER BY observed_at) AS b
    FROM option_price_history) x
  WHERE b = price`;

const count = async (q: ReturnType<typeof sql>) =>
  ((await db().execute(sql`SELECT count(*)::int AS n FROM (${q}) z`)) as unknown as { n: number }[])[0].n;
const mb = async () =>
  ((await db().execute(sql`SELECT round(pg_database_size(current_database()) / 1048576.0, 1)::float AS mb`)) as unknown as { mb: number }[])[0].mb;

export async function slimDb(dry: boolean) {
  const out: Record<string, unknown> = { '시작 DB MB': await mb() };
  out['반복 가격 줄'] = await count(REPEATS);
  out['상품 없는 옵션'] = await count(sql`SELECT 1 FROM product_options o WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.id = o.product_id)`);
  out['상품 없는 옵션 가격 줄'] = await count(
    sql`SELECT 1 FROM option_price_history h WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.id = h.product_id)`,
  );
  if (dry) return out;

  await db().execute(sql`DELETE FROM option_price_history h USING (${REPEATS}) d WHERE h.ctid = d.c`);
  await deleteOrphanOptions();
  for (const t of ['option_price_history', 'product_options', 'price_history', 'products'])
    await db().execute(sql.raw(`VACUUM (FULL, ANALYZE) ${t}`));
  out['끝 DB MB'] = await mb();
  return out;
}

/** 저장 안 된 상품의 옵션 (검색 결과에만 나온 상품) — 매일 정리에서도 호출 */
export async function deleteOrphanOptions() {
  await db().execute(sql`DELETE FROM option_price_history h WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.id = h.product_id)`);
  await db().execute(sql`DELETE FROM product_options o WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.id = o.product_id)`);
}
