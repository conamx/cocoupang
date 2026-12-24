/**
 * 쿠팡 파트너스 실적(주문) 확인 — /reports/orders (시간당 500회 한도, 실적은 매일 15시 갱신).
 * 공개 저장소라 Actions 기록에 금액·상품명은 안 남기고 개수만 출력. 들어간 상품(ctag)·주문된 상품번호는 sync_state 'ordered_ids' 에 저장 → 재확인 맨 앞 순서.
 * shortcut: 서명 코드를 src/lib/coupang.ts 에서 복사함 (그 파일을 고치면 사이트가 다시 빌드돼서), 사이트 코드 배포 때 call() 을 export 해 합치기
 */
import crypto from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';

type OrderRow = { date?: string; subId?: string; addtag?: string; ctag?: string; subParam?: string; productId?: number | string; productName?: string; quantity?: number; categoryName?: string };

async function report<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const query = Object.entries(params).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  const full = `/v2/providers/affiliate_open_api/apis/openapi/v1${path}`;
  const iso = new Date().toISOString();
  const dt = iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10) + 'T' + iso.slice(11, 13) + iso.slice(14, 16) + iso.slice(17, 19) + 'Z';
  const sig = crypto.createHmac('sha256', process.env.COUPANG_SECRET_KEY!).update(dt + 'GET' + full + query).digest('hex');
  const res = await fetch(`https://api-gateway.coupang.com${full}?${query}`, {
    headers: {
      Authorization: `CEA algorithm=HmacSHA256, access-key=${process.env.COUPANG_ACCESS_KEY}, signed-date=${dt}, signature=${sig}`,
      'Content-Type': 'application/json;charset=UTF-8',
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`coupang ${res.status} ${path}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text) as { rCode?: string; rMessage?: string; data?: T };
  if (json.rCode && json.rCode !== '0') throw new Error(`coupang rCode ${json.rCode}: ${json.rMessage}`);
  return json.data as T;
}

const ymd = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');

/** 최근 days 일 주문 (한 번에 최대 30일) */
export async function fetchOrders(days = 30): Promise<OrderRow[]> {
  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 86400_000);
  const rows: OrderRow[] = [];
  for (let page = 0; page < 20; page++) {
    const data = await report<OrderRow[] | { data?: OrderRow[] }>('/reports/orders', { startDate: ymd(start), endDate: ymd(end), page });
    const list = Array.isArray(data) ? data : (data?.data ?? []);
    if (!list.length) break;
    rows.push(...list);
  }
  return rows;
}

type ClickRow = { date?: string; ctag?: string; click?: number | string };

/** 최근 days 일 클릭 (/reports/clicks, 주문과 같은 기간·쪽 방식). 날짜별 클릭 수 합계 + 눌린 상품 수만 돌려줌 */
export async function clicksByDay(days = 30) {
  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 86400_000);
  const rows: ClickRow[] = [];
  for (let page = 0; page < 20; page++) {
    const data = await report<ClickRow[] | { data?: ClickRow[] }>('/reports/clicks', { startDate: ymd(start), endDate: ymd(end), page });
    const list = Array.isArray(data) ? data : (data?.data ?? []);
    if (!list.length) break;
    rows.push(...list);
  }
  const byDay: Record<string, number> = {};
  for (const r of rows) byDay[String(r.date ?? '-')] = (byDay[String(r.date ?? '-')] ?? 0) + Number(r.click ?? 0);
  return { 날짜별: Object.fromEntries(Object.entries(byDay).sort()), '눌린 상품 수': new Set(rows.map((r) => r.ctag).filter(Boolean)).size, '그날 가격': await clickedVsLow(rows) };
}

/**
 * 12/24: 눌린 상품이 그날 최저가였는지 (클릭이 '최저가일 때' 나는지 보려고). 개수만 — 공개 기록이라 상품은 안 찍음.
 * 그날 가격 = 그날(한국 자정) 전 마지막 기록, 최저가 = 그 전까지의 최저. 비교 기준: 지금 모든 상품 중 최저가인 비율
 */
async function clickedVsLow(rows: ClickRow[]) {
  const vals = rows.filter((r) => /^\d{5,}$/.test(String(r.ctag ?? '')) && /^\d{8}$/.test(String(r.date ?? '')));
  if (!vals.length) return {};
  const list = sql.join(vals.map((r) => sql`(${String(r.ctag)}::text, ${String(r.date)}::text, ${Number(r.click ?? 0)}::int)`), sql`, `);
  const [c] = (await db().execute(sql`
    WITH c(pid, d, n) AS (VALUES ${list}),
    x AS (SELECT c.n, ((to_date(c.d, 'YYYYMMDD') + 1)::timestamp AT TIME ZONE 'Asia/Seoul') AS e, c.pid FROM c)
    SELECT coalesce(sum(n) FILTER (WHERE cur <= lo AND hi > lo), 0)::int AS low, coalesce(sum(n) FILTER (WHERE hi = lo), 0)::int AS flat, coalesce(sum(n) FILTER (WHERE cur > lo AND cur <= lo * 1.05), 0)::int AS near,
      coalesce(sum(n) FILTER (WHERE cur > lo * 1.05), 0)::int AS above, coalesce(sum(n) FILTER (WHERE cur IS NULL), 0)::int AS unknown
    FROM x, LATERAL (SELECT
      (SELECT price FROM price_history WHERE product_id = x.pid AND observed_at < x.e ORDER BY observed_at DESC LIMIT 1) AS cur,
      (SELECT min(price) FROM price_history WHERE product_id = x.pid AND observed_at < x.e) AS lo,
      (SELECT max(price) FROM price_history WHERE product_id = x.pid AND observed_at < x.e) AS hi) y`)) as unknown as { low: number; flat: number; near: number; above: number; unknown: number }[];
  const [b] = (await db().execute(sql`
    SELECT round(100.0 * count(*) FILTER (WHERE p.current_price <= h.lo) / nullif(count(*), 0))::int AS pct
    FROM products p JOIN (SELECT product_id, min(price) AS lo, count(DISTINCT price) AS k FROM price_history GROUP BY product_id) h ON h.product_id = p.id
    WHERE h.k >= 2`)) as unknown as { pct: number }[];
  return { '최저가(가격 바뀐 적 있음)': c.low, '가격 늘 같음': c.flat, '최저가+5% 안': c.near, '그보다 비쌈': c.above, 모름: c.unknown, '비교: 가격이 바뀐 적 있는 상품 중 지금 최저가 비율': `${b.pct}%` };
}

export async function ordersCheck(days = 30) {
  const rows = await fetchOrders(days);
  const clicks = await clicksByDay(days).catch((e) => ({ 오류: (e as Error).message.slice(0, 160) }));
  const count = (f: (r: OrderRow) => string) =>
    Object.fromEntries(Object.entries(rows.reduce<Record<string, number>>((m, r) => ((m[f(r)] = (m[f(r)] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]));
  const ids = [...new Set(rows.map((r) => String(r.productId ?? '')).filter(Boolean))];
  // 12/21: ctag = 사람이 눌러서 쿠팡으로 들어간 우리 사이트의 상품(주문은 그 뒤 장바구니 전체가 잡힘) → 이게 판매를 부르는 상품
  const entry = [...new Set(rows.map((r) => String(r.ctag ?? '')).filter((x) => /^\d{5,}$/.test(x)))];
  const save = [...new Set([...entry, ...ids])];
  const arr = sql`ARRAY[${sql.join((ids.length ? ids : ['-']).map((x) => sql`${x}`), sql`, `)}]::text[]`;
  const [m] = (await db().execute(sql`
    SELECT count(*)::int AS here, count(*) FILTER (WHERE updated_at > now() - interval '24 hours')::int AS fresh
    FROM products WHERE id = ANY(${arr})`)) as unknown as { here: number; fresh: number }[];
  await db().execute(sql`
    INSERT INTO sync_state (key, value, updated_at) VALUES ('ordered_ids', ${JSON.stringify(save)}::text, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
  return {
    기간: `${days}일`,
    주문줄: rows.length,
    필드: rows[0] ? Object.keys(rows[0]) : [],
    날짜별: count((r) => String(r.date ?? '-')),
    분류별: count((r) => r.categoryName ?? '-'),
    subId별: count((r) => r.subId || '(없음)'),
    '링크 종류(addtag/ctag/subParam)별': count((r) => [r.addtag, r.ctag, r.subParam].map((x) => x || '-').join(' / ')),
    서로다른상품: ids.length,
    '들어간 상품(ctag)': entry.length,
    '우리 DB에 있음': m.here,
    '그중 24시간 안 확인': m.fresh,
    클릭: clicks,
  };
}

/** 하루 한 번(실적은 매일 15시 갱신 → 20시간 지났으면) 주문 실적을 받아 저장 */
export async function ordersDaily() {
  const r = (await db().execute(sql`SELECT updated_at FROM sync_state WHERE key = 'ordered_ids' AND updated_at > now() - interval '20 hours'`)) as unknown as unknown[];
  if (r.length) return;
  const o = await ordersCheck(30);
  console.log('주문 실적:', JSON.stringify({ 주문줄: o.주문줄, '들어간 상품': o['들어간 상품(ctag)'], 'DB에 있음': o['우리 DB에 있음'], 클릭: o.클릭 }));
}
