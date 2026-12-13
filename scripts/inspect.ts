/** 점검용 (읽기만): DB 전송량(egress)을 많이 쓰는 조회 — pg_stat_statements 의 반환 줄 수 기준 */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
export async function inspect() {
  const top = (await db().execute(sql`
    SELECT s.calls::int AS calls, s.rows::bigint AS rows, round(s.rows::numeric / nullif(s.calls, 0))::int AS rows_per_call,
      round(s.total_exec_time / 1000)::int AS sec, r.rolname AS role, left(regexp_replace(s.query, '\s+', ' ', 'g'), 260) AS q
    FROM pg_stat_statements s LEFT JOIN pg_roles r ON r.oid = s.userid
    ORDER BY s.rows DESC LIMIT 25`)) as unknown as Record<string, unknown>[];
  const since = (await db().execute(sql`SELECT stats_reset FROM pg_stat_statements_info`).catch(() => [])) as unknown as Record<string, unknown>[];
  return { since, top };
}
