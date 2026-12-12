/** 점검용 (읽기만): 상품 페이지 'Invalid time value' 원인 찾기 — 날짜로 못 바꾸는 값 */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
export async function inspect() {
  const bad = (v: unknown) => v != null && isNaN(new Date(v as string).getTime());
  const opts = (await db().execute(sql`SELECT product_id, last_seen FROM product_options WHERE last_seen > now() - interval '7 days'`)) as unknown as { product_id: string; last_seen: unknown }[];
  const ch = (await db().execute(sql`SELECT product_id, changed_at FROM option_changes`)) as unknown as { product_id: string; changed_at: unknown }[];
  const hist = (await db().execute(sql`SELECT count(*)::int AS n FROM price_history WHERE observed_at IS NULL`)) as unknown as { n: number }[];
  return {
    options: opts.length,
    optionSample: opts.slice(0, 2).map((o) => [typeof o.last_seen, String(o.last_seen)]),
    badOptions: opts.filter((o) => bad(o.last_seen)).slice(0, 10).map((o) => [o.product_id, String(o.last_seen)]),
    changes: ch.length,
    changeSample: ch.slice(0, 2).map((o) => [typeof o.changed_at, String(o.changed_at)]),
    badChanges: ch.filter((o) => o.changed_at == null || bad(o.changed_at)).slice(0, 10).map((o) => [o.product_id, String(o.changed_at)]),
    nullHistory: hist[0]?.n,
  };
}
