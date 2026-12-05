import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { productPath } from '@/lib/product-url';
import { findKeyword, keywordPath } from '@/lib/keyword-url';
import { submitIndexNow } from '@/lib/sync/indexnow';

/**
 * 판매종료 정리 (12/5, 하루 한 번).
 * 재확인에서 사흘 연속 못 찾은 '판매종료 의심' 상품이 그 뒤로도 14일 넘게 어디서도 다시 안 잡히면:
 *  - 같은 상품 후보(product_successors)가 있으면 → 후보 상품 페이지로 영구 이동(301).
 *    후보가 아직 우리 DB 에 없으면 후보를 새 상품으로 등록(재확인 대기열 맨 앞에 오도록 '확인 시각'은 후보를 찾은 때로).
 *  - 후보가 없으면 → 그 상품이 수집된 품목 페이지(/coupang/k/…)로, 그것도 없으면 카테고리 페이지로 영구 이동.
 *  - 상품 데이터(가격 기록·옵션 기록 등)는 지움 → DB 용량 절약. 옛 주소는 product_redirects 에만 남김.
 * 상품명 같은 세부 키워드로 검색 노출이 생기고 있어서(서치어드바이저·서치콘솔), 주소를 그냥 404 로 버리지 않고 비슷한 곳으로 넘김.
 */
const ENDED_DAYS = 14;
const MAX_PER_RUN = 500;

type Target = { id: string; name: string; category_id: string; search_terms: string | null };
type Cand = {
  candidate_id: string;
  name: string;
  price: number;
  image: string | null;
  affiliate_url: string | null;
  is_rocket: boolean | null;
  found_at: string;
  in_db: boolean;
  db_name: string | null;
};

export async function ensureRedirects() {
  await db().execute(sql`CREATE TABLE IF NOT EXISTS product_redirects (
    from_id text PRIMARY KEY, to_id text, to_path text NOT NULL, reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now())`);
  await db().execute(sql`CREATE INDEX IF NOT EXISTS product_redirects_to_idx ON product_redirects (to_id)`);
}

const vendorOf = (url?: string | null) => url?.match(/vendorItemId=(\d+)/)?.[1] ?? null;

function fallbackPath(t: Target): { path: string; reason: string } {
  for (const term of (t.search_terms ?? '').split('|').filter(Boolean)) {
    const k = findKeyword(term.trim().replace(/\s+/g, '-'));
    if (k) return { path: keywordPath(k.keyword), reason: 'keyword' };
  }
  return { path: `/coupang/category/${t.category_id}`, reason: 'category' };
}

export async function cleanupEnded(dryRun = false) {
  const out = { targets: 0, toProduct: 0, newProducts: 0, toKeyword: 0, toCategory: 0, deleted: 0, indexnow: '', errors: [] as string[], sample: [] as string[] };
  await ensureRedirects();
  const targets = (await db().execute(sql`
    SELECT p.id, p.name, p.category_id, p.search_terms
    FROM products p JOIN refresh_tries t ON t.id = p.id
    WHERE t.misses >= 3 AND t.tried_at > p.updated_at
      AND p.updated_at < now() - make_interval(days => ${ENDED_DAYS})
      AND p.source <> 'manual'
    ORDER BY p.updated_at ASC LIMIT ${MAX_PER_RUN}`)) as unknown as Target[];
  out.targets = targets.length;
  const gone = new Set(targets.map((t) => t.id));
  const oldPaths: string[] = [];

  for (const t of targets) {
    try {
      // 후보: 이미 우리 DB 에 있는 것 먼저, 그다음 최근에 찾은 것. 같이 정리되는 상품은 제외
      const cands = (await db().execute(sql`
        SELECT s.candidate_id, s.name, s.price, s.image, s.affiliate_url, s.is_rocket, s.found_at,
          (pr.id IS NOT NULL) AS in_db, pr.name AS db_name
        FROM product_successors s LEFT JOIN products pr ON pr.id = s.candidate_id
        WHERE s.product_id = ${t.id}
        ORDER BY (pr.id IS NOT NULL) DESC, s.found_at DESC`)) as unknown as Cand[];
      const c = cands.find((x) => !gone.has(x.candidate_id) && x.image);
      let toId: string | null = null;
      let toPath: string;
      let reason: string;
      if (c) {
        toId = c.candidate_id;
        toPath = productPath({ id: c.candidate_id, name: c.in_db ? c.db_name! : c.name });
        reason = c.in_db ? 'successor' : 'successor-new';
      } else {
        ({ path: toPath, reason } = fallbackPath(t));
      }
      if (out.sample.length < 15) out.sample.push(`${t.name.slice(0, 30)} → ${toPath}`);
      if (reason === 'successor') out.toProduct++;
      else if (reason === 'successor-new') {
        out.toProduct++;
        out.newProducts++;
      }
      else if (reason === 'keyword') out.toKeyword++;
      else out.toCategory++;
      if (dryRun) continue;

      await db().transaction(async (tx) => {
        if (c && !c.in_db) {
          // 후보를 새 상품으로 (가격은 후보를 찾았을 때 값, 확인 시각도 그때로 → 재확인이 곧 최신 가격으로 갱신)
          await tx.execute(sql`
            INSERT INTO products (id, name, image, category_id, category_label, vendor_item_id, affiliate_url, is_rocket, source,
              current_price, lowest_price, highest_price, updated_at, search_terms)
            SELECT ${c.candidate_id}, ${c.name}, ${c.image}, p.category_id, p.category_label, ${vendorOf(c.affiliate_url)},
              ${c.affiliate_url}, ${c.is_rocket ?? false}, 'search', ${c.price}, ${c.price}, ${c.price}, ${c.found_at}::timestamptz, p.search_terms
            FROM products p WHERE p.id = ${t.id}
            ON CONFLICT (id) DO NOTHING`);
          await tx.execute(sql`
            INSERT INTO price_history (product_id, price, observed_at) VALUES (${c.candidate_id}, ${c.price}, ${c.found_at}::timestamptz)`);
        }
        await tx.execute(sql`
          INSERT INTO product_redirects (from_id, to_id, to_path, reason) VALUES (${t.id}, ${toId}, ${toPath}, ${reason})
          ON CONFLICT (from_id) DO UPDATE SET to_id = excluded.to_id, to_path = excluded.to_path, reason = excluded.reason, created_at = now()`);
        // 예전에 이 상품으로 넘기던 주소들도 새 목적지로 (이동이 두 번 이어지지 않게)
        await tx.execute(sql`UPDATE product_redirects SET to_id = ${toId}, to_path = ${toPath} WHERE to_id = ${t.id}`);
        for (const q of [
          sql`DELETE FROM option_price_history WHERE product_id = ${t.id}`,
          sql`DELETE FROM product_options WHERE product_id = ${t.id}`,
          sql`DELETE FROM option_changes WHERE product_id = ${t.id}`,
          sql`DELETE FROM price_history_archive WHERE product_id = ${t.id}`,
          sql`DELETE FROM product_successors WHERE product_id = ${t.id} OR candidate_id = ${t.id}`,
          sql`DELETE FROM vendor_switches WHERE product_id = ${t.id}`,
          sql`DELETE FROM refresh_tries WHERE id = ${t.id}`,
          sql`DELETE FROM products WHERE id = ${t.id}`, // price_history 는 함께 지워짐(cascade)
        ])
          await tx.execute(q);
      });
      out.deleted++;
      oldPaths.push(productPath(t));
    } catch (e) {
      out.errors.push(`${t.id}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  // 옛 주소를 네이버·빙에 알려 이동(301)을 빨리 확인하게
  if (oldPaths.length && process.env.INDEXNOW !== 'off') out.indexnow = await submitIndexNow(oldPaths).catch((e) => String(e));
  return out;
}
