/** 점검용 (읽기만): DB 공간을 무엇이 차지하는지 — 컬럼별 합계·인덱스별 크기 */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
const q = async (s: ReturnType<typeof sql>) => (await db().execute(s)) as unknown as Record<string, unknown>[];
export async function inspect() {
  const cols: Record<string, unknown> = {};
  for (const t of ['products', 'product_options', 'option_price_history', 'price_history']) {
    const names = (await q(sql`SELECT column_name AS c FROM information_schema.columns WHERE table_name = ${t} ORDER BY ordinal_position`)).map((r) => String(r.c));
    const sums = names.map((c) => `round(sum(pg_column_size("${c}")) / 1048576.0, 2)::float AS "${c}"`).join(', ');
    cols[t] = (await q(sql.raw(`SELECT ${sums} FROM ${t}`)))[0];
  }
  const idx = await q(sql`SELECT relname AS t, indexrelname AS i, round(pg_relation_size(indexrelid) / 1048576.0, 1)::float AS mb, idx_scan AS scans
    FROM pg_stat_user_indexes ORDER BY pg_relation_size(indexrelid) DESC LIMIT 25`);
  const toast = await q(sql`SELECT c.relname AS t, round(pg_relation_size(c.oid) / 1048576.0, 1)::float AS heap, round(coalesce(pg_total_relation_size(c.reltoastrelid), 0) / 1048576.0, 1)::float AS toast
    FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 12`);
  const opt = await q(sql`SELECT count(*)::int AS n, count(*) FILTER (WHERE last_seen < now() - interval '14 days')::int AS old14,
    count(DISTINCT product_id)::int AS products, round(avg(length(coalesce(to_jsonb(product_options.*)->>'url', ''))))::int AS url_len FROM product_options`);
  const growth = await q(sql`SELECT to_char(created_at AT TIME ZONE 'Asia/Seoul', 'MM-DD') AS d, count(*)::int AS n FROM products WHERE created_at > now() - interval '8 days' GROUP BY 1 ORDER BY 1`).catch(() => []);
  return { cols, idx, toast, opt, growth };
}
