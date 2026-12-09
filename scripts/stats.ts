/** 수집 상태 점검 — 상품별 마지막 가격 확인 시점 분포 (읽기만 함) */
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';

export async function stats() {
  const q = async <T,>(s: ReturnType<typeof sql>) => (await db().execute(s)) as unknown as T[];
  const [age] = await q<Record<string, number>>(sql`
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE updated_at > now() - interval '1 hour')::int AS "1시간 안",
      count(*) FILTER (WHERE updated_at > now() - interval '6 hours')::int AS "6시간 안",
      count(*) FILTER (WHERE updated_at > now() - interval '24 hours')::int AS "24시간 안(정확)",
      count(*) FILTER (WHERE updated_at > now() - interval '26 hours')::int AS "24시간 안",
      count(*) FILTER (WHERE updated_at <= now() - interval '26 hours' AND updated_at > now() - interval '3 days')::int AS "1~3일",
      count(*) FILTER (WHERE updated_at <= now() - interval '3 days' AND updated_at > now() - interval '7 days')::int AS "3~7일",
      count(*) FILTER (WHERE updated_at <= now() - interval '7 days')::int AS "7일 넘음",
      count(*) FILTER (WHERE search_terms IS NOT NULL)::int AS "꼬리표 있음",
      count(*) FILTER (WHERE description IS NOT NULL)::int AS "소개글 있음"
    FROM products`);
  const bySource = await q<{ source: string; n: number; fresh: number }>(sql`
    SELECT source, count(*)::int AS n, count(*) FILTER (WHERE updated_at > now() - interval '26 hours')::int AS fresh
    FROM products GROUP BY source ORDER BY n DESC`);
  const days = await q<{ days: number; n: number }>(sql`
    SELECT d AS days, count(*)::int AS n FROM (
      SELECT count(DISTINCT (observed_at AT TIME ZONE 'Asia/Seoul')::date) AS d FROM price_history GROUP BY product_id
    ) t GROUP BY d ORDER BY d`);
  const [hist] = await q<{ rows: number; mb: number }>(sql`
    SELECT count(*)::int AS rows, round(pg_total_relation_size('price_history') / 1048576.0, 1)::float AS mb FROM price_history`);
  // 재확인에서 사흘 연속 못 찾은 상품 (판매종료 의심 → 7일에 한 번만 재확인). 컬럼이 아직 없으면 0
  const ended = await q<{ n: number; miss1: number; miss2: number; optdiff: number; optdiff3: number }>(sql`
    SELECT count(*) FILTER (WHERE t.misses >= 3 AND t.tried_at > p.updated_at)::int AS n,
      count(*) FILTER (WHERE t.misses = 1 AND t.tried_at > p.updated_at)::int AS miss1,
      count(*) FILTER (WHERE t.misses = 2 AND t.tried_at > p.updated_at)::int AS miss2,
      count(*) FILTER (WHERE t.misses = 0 AND t.tried_at > p.updated_at)::int AS optdiff,
      count(*) FILTER (WHERE t.misses = 0 AND t.tried_at > p.updated_at AND p.updated_at < now() - interval '3 days')::int AS optdiff3
    FROM products p JOIN refresh_tries t ON t.id = p.id`).catch(() => [{ n: 0, miss1: 0, miss2: 0, optdiff: 0, optdiff3: 0 }]);
  const [sw] = await q<{ n: number }>(sql`SELECT count(*) FILTER (WHERE switched_at > now() - interval '24 hours')::int AS n FROM vendor_switches`).catch(() => [{ n: 0 }]);
  const [succ] = await q<{ n: number }>(sql`SELECT count(DISTINCT product_id)::int AS n FROM product_successors`).catch(() => [{ n: 0 }]);
  // 최근 판매자 전환 10건 (가격이 이상하게 튀지 않았는지 눈으로 확인용)
  const swList = await q<Record<string, unknown>>(sql`
    SELECT left(p.name, 40) AS name, s.price AS "전환가", p.current_price AS "지금가", p.lowest_price AS "최저", p.highest_price AS "최고",
      to_char(s.switched_at AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI') AS at
    FROM vendor_switches s JOIN products p ON p.id = s.product_id ORDER BY s.switched_at DESC LIMIT 10`).catch(() => []);
  const [oc] = await q<{ n: number; all: number }>(sql`
    SELECT count(*) FILTER (WHERE changed_at > now() - interval '24 hours')::int AS n, count(*)::int AS all FROM option_changes`).catch(() => [{ n: 0, all: 0 }]);
  // 같은 상품이 옵션을 여러 번 오가는지 (왔다 갔다 하면 그래프가 자주 끊김)
  const [flip] = await q<{ twice: number; thrice: number }>(sql`
    SELECT count(*) FILTER (WHERE n >= 2)::int AS twice, count(*) FILTER (WHERE n >= 3)::int AS thrice
    FROM (SELECT product_id, count(*) AS n FROM option_changes GROUP BY product_id) x`).catch(() => [{ twice: 0, thrice: 0 }]);
  const ocList = await q<Record<string, unknown>>(sql`
    SELECT left(from_name, 30) AS "전", left(to_name, 30) AS "후", to_char(changed_at AT TIME ZONE 'Asia/Seoul', 'MM-DD HH24:MI') AS at
    FROM option_changes ORDER BY changed_at DESC LIMIT 10`).catch(() => []);
  // 12/5: 7일 넘게 갱신 안 된 상품이 왜 그런지 (정리 기준 정하려고) — 판매종료 의심(후보 유무·기간) / 못 찾는 중 / 옵션 달라 / 아직 시도 안 함
  const staleWhy = await q<Record<string, unknown>>(sql`
    SELECT CASE
        WHEN t.id IS NULL OR t.tried_at < p.updated_at THEN '아직 재확인 안 함'
        WHEN t.misses >= 3 AND EXISTS (SELECT 1 FROM product_successors s WHERE s.product_id = p.id) THEN '판매종료 의심 + 대체 후보 있음'
        WHEN t.misses >= 3 THEN '판매종료 의심 + 후보 없음'
        WHEN t.misses > 0 THEN '1~2번 못 찾음'
        ELSE '찾았지만 옵션 달라'
      END AS "이유",
      count(*)::int AS n,
      count(*) FILTER (WHERE p.updated_at < now() - interval '14 days')::int AS "14일 넘음",
      count(*) FILTER (WHERE p.updated_at < now() - interval '30 days')::int AS "30일 넘음",
      count(*) FILTER (WHERE p.description IS NOT NULL)::int AS "소개글 있음"
    FROM products p LEFT JOIN refresh_tries t ON t.id = p.id
    WHERE p.updated_at < now() - interval '7 days'
    GROUP BY 1 ORDER BY 2 DESC`).catch((e) => [{ error: String(e).slice(0, 200) }]);
  // 대체 후보가 이미 우리 DB 에 있는 상품인지 (있으면 바로 그 페이지로 넘길 수 있음)
  const [succIn] = await q<Record<string, unknown>>(sql`
    SELECT count(DISTINCT s.product_id)::int AS "후보 있는 판매종료 의심",
      count(DISTINCT s.product_id) FILTER (WHERE pr.id IS NOT NULL)::int AS "그중 후보가 이미 DB 에 있음"
    FROM product_successors s JOIN refresh_tries t ON t.id = s.product_id JOIN products p ON p.id = s.product_id
    LEFT JOIN products pr ON pr.id = s.candidate_id
    WHERE t.misses >= 3 AND t.tried_at > p.updated_at`).catch((e) => [{ error: String(e).slice(0, 200) }]);
  // 12/7: 판매종료 정리 결과 (어디로 넘겼는지 종류별 개수, 확인용 최근 3건)
  const redir = await q<Record<string, unknown>>(sql`
    SELECT reason, count(*)::int AS n FROM product_redirects GROUP BY reason ORDER BY 2 DESC`).catch(() => []);
  const redirRecent = await q<Record<string, unknown>>(sql`
    SELECT from_id, to_path, reason FROM product_redirects ORDER BY created_at DESC LIMIT 3`).catch(() => []);
  // 12/8: DB 정리 계획용 — 같은 가격이 연속으로 반복된 줄(지워도 그래프가 같은 줄), 오래 안 보인 옵션, 지운 뒤 재사용 안 된 공간
  const [slim] = await q<Record<string, unknown>>(sql`
    SELECT
      (SELECT count(*)::int FROM option_price_history) AS "옵션기록 전체",
      (SELECT count(*)::int FROM (SELECT price, lag(price) OVER (PARTITION BY product_id, vendor_item_id, coalesce(source, '') ORDER BY observed_at) AS b
         FROM option_price_history) x WHERE b = price) AS "옵션기록 중 직전과 같은 가격",
      (SELECT count(*)::int FROM (SELECT price, lag(price) OVER (PARTITION BY product_id, vendor_item_id ORDER BY observed_at) AS b
         FROM option_price_history) x WHERE b = price) AS "옵션기록 중 직전과 같은 가격(출처 무시)",
      (SELECT count(*)::int FROM price_history) AS "가격기록 전체",
      (SELECT count(*)::int FROM (SELECT price, lag(price) OVER (PARTITION BY product_id ORDER BY observed_at) AS b
         FROM price_history) x WHERE b = price) AS "가격기록 중 직전과 같은 가격",
      (SELECT count(*)::int FROM product_options) AS "옵션 전체",
      (SELECT count(*)::int FROM product_options WHERE last_seen < now() - interval '30 days') AS "30일 넘게 안 보인 옵션",
      (SELECT count(*)::int FROM product_options o WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.id = o.product_id)) AS "상품 없는 옵션"`).catch((e) => [{ error: String(e).slice(0, 200) }]);
  const dead = await q<Record<string, unknown>>(sql`
    SELECT relname AS "표", n_live_tup::int AS "살아있는 줄", n_dead_tup::int AS "지운 줄", last_autovacuum AS "자동청소"
    FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 6`).catch(() => []);
  const idx = await q<Record<string, unknown>>(sql`
    SELECT relname AS "표", round(pg_relation_size(relid) / 1048576.0, 1)::float AS "데이터MB",
      round(pg_indexes_size(relid) / 1048576.0, 1)::float AS "색인MB"
    FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 6`).catch(() => []);
  // 12/9: 옵션 갈아타기가 회차당 40% — 같은 두 옵션 사이를 왔다 갔다 하는지, '사흘 안 보임' 규칙 탓인지, 그래프가 비는지
  const [flipCheck] = await q<Record<string, unknown>>(sql`
    SELECT
      (SELECT count(DISTINCT a.product_id)::int FROM option_changes a JOIN option_changes b
         ON b.product_id = a.product_id AND b.changed_at > a.changed_at AND b.to_vendor = a.from_vendor) AS "되돌아간 적 있는 상품(A→B→A)",
      (SELECT count(DISTINCT a.product_id)::int FROM option_changes a JOIN option_changes b
         ON b.product_id = a.product_id AND b.changed_at > a.changed_at AND b.to_vendor = a.from_vendor
         WHERE b.changed_at > now() - interval '7 days') AS "그중 최근 7일에 되돌아감",
      (SELECT count(*)::int FROM option_changes WHERE changed_at > now() - interval '24 hours') AS "24시간 갈아타기",
      (SELECT count(*)::int FROM option_changes c WHERE c.changed_at > now() - interval '24 hours' AND NOT EXISTS (
         SELECT 1 FROM product_options o WHERE o.product_id = c.product_id AND o.vendor_item_id = c.from_vendor
           AND o.last_seen > c.changed_at - interval '3 days')) AS "그중 사흘 안 보여서(추정)",
      (SELECT count(*)::int FROM option_changes c WHERE c.changed_at > now() - interval '24 hours'
         AND (SELECT count(*) FROM price_history h WHERE h.product_id = c.product_id) <= 1) AS "그중 그래프 점 1개 이하",
      (SELECT count(*)::int FROM option_changes c WHERE c.changed_at > now() - interval '24 hours' AND EXISTS (
         SELECT 1 FROM option_changes e WHERE e.product_id = c.product_id AND e.changed_at < c.changed_at)) AS "그중 전에도 바꾼 적 있음"`).catch((e) => [{ error: String(e).slice(0, 200) }]);
  const flipDaily = await q<Record<string, unknown>>(sql`
    SELECT to_char(changed_at AT TIME ZONE 'Asia/Seoul', 'MM-DD') AS d, count(*)::int AS n
    FROM option_changes WHERE changed_at > now() - interval '10 days' GROUP BY 1 ORDER BY 1`).catch(() => []);
  const [dbsize] = await q<{ mb: number }>(sql`SELECT round(pg_database_size(current_database()) / 1048576.0, 1)::float AS mb`);
  // 표별 용량 (12/1 추가: 무료 500MB 한도 대비 무엇이 큰지)
  const tables = await q<{ name: string; mb: number }>(sql`
    SELECT c.relname AS name, round(pg_total_relation_size(c.oid) / 1048576.0, 1)::float AS mb
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 10`);
  return { 상품: age, 수집경로별: bySource, '기록된 날 수 분포': days, 가격기록: hist, 'DB 전체 MB': dbsize.mb, '표별 MB': Object.fromEntries(tables.map((t) => [t.name, t.mb])),
    '판매종료 의심(사흘 연속 못 찾음)': ended[0].n, '하루 못 찾음': ended[0].miss1, '이틀 연속 못 찾음': ended[0].miss2,
    '찾았지만 옵션 달라 못 갱신': ended[0].optdiff, '그중 3일 넘음': ended[0].optdiff3,
    'DB 줄일 거리': slim, '표 상태': dead, '표 크기 나눔': idx, '7일 넘음 이유': staleWhy, '판매종료 정리(누적)': redir, '정리 최근': redirRecent, '판매종료 대체 후보': succIn,
    '판매자 자동 전환(24시간)': sw.n, '대체 후보 있는 상품': succ.n, '최근 판매자 전환': swList,
    '옵션 갈아타기(24시간/전체)': `${oc.n}/${oc.all}`, '최근 옵션 갈아타기': ocList, '옵션 2번 이상 바뀐 상품': flip.twice, '3번 이상': flip.thrice,
    '옵션 왔다 갔다 확인': flipCheck, '옵션 갈아타기 날짜별(한국)': flipDaily };
}
