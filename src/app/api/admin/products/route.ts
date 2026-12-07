import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { db, schema, useDb } from '@/db/client';
import { isAdmin } from '@/lib/admin-auth';
import { badImageReason, cleanDescription, isAffiliateLink, parsePaste, productIdFromUrl, type ParsedRow } from '@/lib/manual-import';
import { coupangCategories, etcCategory, site } from '@/lib/site';
import { upsertProducts, type UpsertRow } from '@/lib/sync/upsert';
import { productPath } from '@/lib/product-url';

/**
 * 관리자 상품 API (헤더 x-admin-key = ADMIN_PASSWORD)
 *   GET    ?           로그인 확인
 *   GET    ?list=1&q=&cat=&stale=1&nodesc=1&offset=&limit=   상품 목록·검색 (티스토리 매크로도 사용, nodesc=소개 없는 상품)
 *   POST   {rows} 또는 {text}                         붙여넣기 등록 (text 는 서버에서 해석)
 *                                                    rows[].description 은 기존 소개가 없을 때만 저장
 *   PATCH  {id, name?, price?, image?, categoryId?, affiliateUrl?, description?}   수정 (description '' = 삭제)
 *   DELETE ?id=                                      삭제 (가격 이력 포함)
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 26;

const P = schema.products;
const ALL_CATS = [...coupangCategories, etcCategory];
const labelOf = (id: string) => ALL_CATS.find((c) => c.id === id)?.label ?? etcCategory.label;

type ProductRow = typeof P.$inferSelect;

/** 관리자 화면·매크로가 쓰는 상품 형태 */
function toAdminProduct(r: ProductRow) {
  return {
    id: r.id,
    name: r.name,
    image: r.image,
    price: r.currentPrice,
    prevPrice: r.prevPrice,
    lowestPrice: r.lowestPrice,
    highestPrice: r.highestPrice,
    categoryId: r.categoryId,
    categoryLabel: r.categoryLabel,
    description: r.description,
    affiliateUrl: r.affiliateUrl,
    buyUrl: r.affiliateUrl ?? `https://www.coupang.com/vp/products/${r.id}`,
    pageUrl: `${site.url}${productPath(r)}`,
    source: r.source,
    updatedAt: r.updatedAt.toISOString(),
  };
}

const unauthorized = () => new Response('Unauthorized', { status: 401 });
const noDb = () => Response.json({ error: 'DB 미연결(DATA_SOURCE=db 필요)' }, { status: 400 });

// 한국 날짜 기준 오늘 갱신되지 않은 상품
const staleToday = sql`(${P.updatedAt} AT TIME ZONE 'Asia/Seoul')::date < (now() AT TIME ZONE 'Asia/Seoul')::date`;

/**
 * 관리자 현황판 숫자 (?stats=1): 매일 가격 확인이 잘 되고 있는지 한눈에.
 * refresh_tries·option_changes 는 수집 작업이 만드는 표 — 없으면 0.
 */
async function collectStats() {
  const q = async <T,>(s: SQL) => ((await db().execute(s).catch(() => [])) as unknown as T[])[0];
  const [age, ended, today, recent] = await Promise.all([
    q<{ total: number; d1: number; h1: number; desc: number; d3: number }>(sql`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE updated_at > now() - interval '24 hours')::int AS d1,
        count(*) FILTER (WHERE updated_at > now() - interval '1 hour')::int AS h1,
        count(*) FILTER (WHERE updated_at <= now() - interval '3 days')::int AS d3,
        count(*) FILTER (WHERE description IS NOT NULL)::int AS desc
      FROM products`),
    q<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM products p JOIN refresh_tries t ON t.id = p.id
      WHERE t.misses >= 3 AND t.tried_at > p.updated_at`),
    q<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM products
      WHERE (updated_at AT TIME ZONE 'Asia/Seoul')::date = (now() AT TIME ZONE 'Asia/Seoul')::date`),
    q<{ name: string; at: Date }>(sql`SELECT name, updated_at AS at FROM products ORDER BY updated_at DESC LIMIT 1`),
  ]);
  const total = age?.total ?? 0;
  const live = total - (ended?.n ?? 0);
  return {
    total,
    live,
    ended: ended?.n ?? 0,
    checked24h: age?.d1 ?? 0,
    coverage: live ? Math.round(((age?.d1 ?? 0) / live) * 1000) / 10 : 0,
    lastHour: age?.h1 ?? 0,
    today: today?.n ?? 0,
    older3d: age?.d3 ?? 0,
    withDesc: age?.desc ?? 0,
    lastUpdate: recent ? { name: recent.name, at: new Date(recent.at).toISOString() } : null,
  };
}

export async function GET(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  const url = new URL(req.url);
  if (url.searchParams.get('stats')) return useDb() ? Response.json(await collectStats()) : noDb();
  if (!url.searchParams.get('list')) return Response.json({ ok: true, db: useDb() });
  if (!useDb()) return noDb();

  const q = (url.searchParams.get('q') ?? '').trim();
  const cat = url.searchParams.get('cat') ?? '';
  const stale = url.searchParams.get('stale') === '1';
  const noDesc = url.searchParams.get('nodesc') === '1';
  const limit = Math.min(Number(url.searchParams.get('limit') ?? 50) || 50, 200);
  const offset = Math.max(Number(url.searchParams.get('offset') ?? 0) || 0, 0);

  // 검색어는 단어별로 OR 매칭 후, 많이 맞는 순으로 정렬 ("물티슈 추천" → '물티슈' 포함 상품)
  const words = q.split(/\s+/).filter((w) => w.length >= 2).slice(0, 5);
  const conds: SQL[] = [];
  if (words.length) conds.push(or(...words.map((w) => ilike(P.name, `%${w}%`)))!);
  else if (q) conds.push(ilike(P.name, `%${q}%`));
  if (/^\d+$/.test(q)) conds.push(eq(P.id, q));
  const where = and(
    conds.length ? or(...conds) : undefined,
    cat ? eq(P.categoryId, cat) : undefined,
    stale ? staleToday : undefined,
    noDesc ? isNull(P.description) : undefined,
  );
  // 검색어 단어가 많이 맞는 순 (검색어 없으면 생략 — ORDER BY 상수는 Postgres 오류)
  const byScore = words.length
    ? [
        desc(
          sql`(${sql.join(
            words.map((w) => sql`(CASE WHEN ${P.name} ILIKE ${`%${w}%`} THEN 1 ELSE 0 END)`),
            sql` + `,
          )})`,
        ),
      ]
    : [];

  const [rows, total] = await Promise.all([
    db()
      .select()
      .from(P)
      .where(where)
      .orderBy(...byScore, stale ? asc(P.updatedAt) : desc(P.updatedAt))
      .limit(limit)
      .offset(offset),
    db().select({ n: sql<number>`count(*)::int` }).from(P).where(where),
  ]);
  return Response.json({ total: total[0]?.n ?? 0, products: rows.map(toAdminProduct) });
}

// 파트너스 단축링크(link.coupang.com/a/…) → 리다이렉트를 따라가 상품 ID 확인
async function resolveProductId(link: string): Promise<string | undefined> {
  const direct = productIdFromUrl(link);
  if (direct) return direct;
  let url = link;
  for (let hop = 0; hop < 4; hop++) {
    try {
      const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
      const loc = res.headers.get('location');
      if (!loc) return undefined;
      url = new URL(loc, url).toString();
      const id = productIdFromUrl(url);
      if (id) return id;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

type Result = {
  link: string;
  ok: boolean;
  id?: string;
  error?: string;
  created?: boolean;
  product?: ReturnType<typeof toAdminProduct>;
};

// 붙여넣기 등록 — 새 상품은 상품명·이미지·가격 필수, 기존 상품은 빈 칸이면 기존 값 유지
export async function POST(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  if (!useDb()) return noDb();

  const body = (await req.json().catch(() => ({}))) as {
    rows?: ParsedRow[];
    text?: string;
    defaultCategoryId?: string;
  };
  const input = (body.text ? parsePaste(body.text) : (body.rows ?? [])).slice(0, 50); // 함수 시간 제한

  // 매크로가 상품 ID를 알려주면 그대로 사용 (단축링크 해석 생략)
  const ids = await Promise.all(
    input.map((r) => (r.productId && /^\d+$/.test(r.productId) ? r.productId : resolveProductId(r.link))),
  );
  const known = ids.filter((x): x is string => Boolean(x));
  const existing = known.length ? await db().select().from(P).where(inArray(P.id, known)) : [];
  const byId = new Map(existing.map((e) => [e.id, e]));

  const results: Result[] = [];
  const toSave: UpsertRow[] = [];
  const descs = new Map<string, string>();
  input.forEach((r, i) => {
    const id = ids[i];
    if (!id) return results.push({ link: r.link, ok: false, error: '상품 ID를 찾지 못함 (쿠팡 상품 링크인지 확인)' });
    const prev = byId.get(id);
    const imgErr = badImageReason(r.image?.trim());
    if (imgErr) return results.push({ link: r.link, ok: false, id, error: imgErr });
    const name = r.name?.trim() || prev?.name;
    const image = r.image?.trim() || prev?.image;
    const price = r.price ?? prev?.currentPrice;
    const missing = [!name && '상품명', !image && '이미지', !price && '가격'].filter(Boolean);
    if (missing.length) return results.push({ link: r.link, ok: false, id, error: `${missing.join('·')} 없음` });
    const categoryId = r.categoryId || prev?.categoryId || body.defaultCategoryId || etcCategory.id;
    toSave.push({
      productId: id,
      name: name!,
      image: image!,
      price: price!,
      categoryId,
      categoryLabel: labelOf(categoryId),
      affiliateUrl: isAffiliateLink(r.link) ? r.link : undefined,
      source: 'manual',
    });
    const desc = cleanDescription(r.description);
    if (desc && !prev?.description) descs.set(id, desc);
    results.push({ link: r.link, ok: true, id, created: !prev });
  });

  if (toSave.length) {
    await upsertProducts(toSave);
    for (const [id, description] of descs) {
      await db().update(P).set({ description }).where(and(eq(P.id, id), isNull(P.description)));
    }
    // 저장된 최종 상태를 함께 돌려줌 (매크로가 글에 상품 카드를 넣을 때 사용)
    const saved = await db().select().from(P).where(inArray(P.id, toSave.map((s) => s.productId)));
    saved.forEach((p, i) => revalidateProduct(p, i === saved.length - 1)); // 상품 페이지들 + 목록은 한 번만
    const savedById = new Map(saved.map((s) => [s.id, toAdminProduct(s)]));
    for (const r of results) if (r.ok && r.id) r.product = savedById.get(r.id);
  }
  return Response.json({ results });
}

// 상품 수정 — 가격이 바뀌면 가격 이력·전일대비가 함께 갱신됨
/** 상품 하나 바뀜 → 그 상품 페이지 (+ 목록이 바뀌는 수정이면 홈·목록·사이트맵) */
function revalidateProduct(p: ProductRow | undefined, lists: boolean) {
  if (p) {
    const path = productPath(p);
    revalidatePath(path);
    revalidatePath(encodeURI(path));
  }
  if (lists) {
    revalidatePath('/');
    revalidatePath('/coupang');
    revalidatePath('/coupang/category/[cat]', 'page');
    revalidatePath('/coupang/category/[cat]/[page]', 'page');
    revalidatePath('/sitemap/0.xml'); // 상품 외 페이지 묶음 (상품 묶음은 1시간마다 새로 만듦)
  }
}

export async function PATCH(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  if (!useDb()) return noDb();
  const b = (await req.json().catch(() => ({}))) as {
    id?: string;
    name?: string;
    price?: number;
    image?: string;
    categoryId?: string;
    affiliateUrl?: string;
    description?: string;
  };
  if (!b.id) return Response.json({ error: 'id 필요' }, { status: 400 });
  const [prev] = await db().select().from(P).where(eq(P.id, b.id)).limit(1);
  if (!prev) return Response.json({ error: '상품 없음' }, { status: 404 });

  const imgErr = badImageReason(b.image?.trim());
  if (imgErr) return Response.json({ error: imgErr }, { status: 400 });
  if (b.price !== undefined && !(Number.isInteger(b.price) && b.price > 0))
    return Response.json({ error: '가격은 0보다 큰 숫자' }, { status: 400 });
  if (b.categoryId && !ALL_CATS.some((c) => c.id === b.categoryId))
    return Response.json({ error: '알 수 없는 카테고리' }, { status: 400 });
  if (b.affiliateUrl && !isAffiliateLink(b.affiliateUrl))
    return Response.json({ error: '파트너스 링크(link.coupang.com)가 아님' }, { status: 400 });

  const name = b.name?.trim() || prev.name;
  const image = b.image?.trim() || prev.image;
  const categoryId = b.categoryId || prev.categoryId;

  if (b.price !== undefined) {
    // 가격 입력은 수집과 같은 경로로 (이력·전일가·최저/최고 자동 계산).
    // 같은 가격이어도 '오늘 확인'으로 갱신일이 바뀌고, 이력은 하루 1건만 남음.
    await upsertProducts([
      {
        productId: prev.id,
        name,
        image,
        price: b.price,
        categoryId,
        categoryLabel: labelOf(categoryId),
        affiliateUrl: b.affiliateUrl || undefined,
        source: 'manual',
      },
    ]);
  }
  // 이름·이미지·카테고리·링크는 그대로 덮어쓰기 ('기타'로 옮기는 경우 포함)
  await db()
    .update(P)
    .set({
      name,
      image,
      categoryId,
      categoryLabel: labelOf(categoryId),
      ...(b.affiliateUrl ? { affiliateUrl: b.affiliateUrl } : {}),
      ...(b.description !== undefined ? { description: cleanDescription(b.description) ?? null } : {}),
    })
    .where(eq(P.id, prev.id));

  const [after] = await db().select().from(P).where(eq(P.id, prev.id)).limit(1);
  // 소개글만 바꾼 경우(매크로 '소개글 채우기')는 그 상품 페이지만 새로 만듦 —
  // 사이트 전체 캐시를 비우면 수천 번 호출될 때 모든 페이지가 계속 다시 만들어져 느려지고 Netlify 사용량이 늘어남
  const onlyDesc =
    b.description !== undefined && b.price === undefined && !b.name && !b.image && !b.categoryId && !b.affiliateUrl;
  revalidateProduct(after, !onlyDesc);
  return Response.json({ ok: true, product: toAdminProduct(after) });
}

export async function DELETE(req: Request) {
  if (!isAdmin(req)) return unauthorized();
  if (!useDb()) return noDb();
  const id = new URL(req.url).searchParams.get('id');
  if (!id) return Response.json({ error: 'id 필요' }, { status: 400 });
  const r = await db().delete(P).where(eq(P.id, id)).returning({ id: P.id, name: P.name });
  if (!r.length) return Response.json({ error: '상품 없음' }, { status: 404 });
  revalidateProduct(r[0] as ProductRow, true); // 지운 상품 페이지(→404) + 목록
  return Response.json({ ok: true });
}
