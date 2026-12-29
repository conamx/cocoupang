import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import type { DiscountBrand, Post, Product } from '@/lib/types';
import { seedProducts } from '@/lib/seed/products';
import { seedPosts } from '@/lib/seed/posts';
import { seedBrands } from '@/lib/seed/brands';
import { coupangCategories, etcCategory } from '@/lib/site';
import { discountRate, dropRate } from '@/lib/format';
import { expandQuery } from '@/lib/search-synonyms';

/**
 * 데이터 접근 계층(Repository).
 *
 * DATA_SOURCE=db 이면 Postgres(src/lib/data-db.ts)를, 아니면 시드 데이터를 사용합니다.
 * UI/페이지는 이 모듈만 바라보므로 소스를 바꿔도 화면 코드는 그대로입니다.
 */
const useDb = () => (process.env.DATA_SOURCE ?? 'seed') === 'db';

type Repo = typeof import('@/lib/data-db').dbData;

// 빌드(next build) 중에는 DB 를 읽지 않음 — Netlify 빌드 서버에서 DB 연결이 멈춰 빌드가 실패하는 일이 있어서.
// 빌드 때는 빈 데이터로 페이지 틀만 만들고, 배포 직후 수집 작업(/api/revalidate)이 실제 데이터로 다시 만듦.
const isBuild = () => process.env.NEXT_PHASE === 'phase-production-build';
const EMPTY: { [K in keyof Repo]: Awaited<ReturnType<Repo[K]>> } = {
  getProducts: [],
  getProduct: null,
  getRedirect: null,
  getKeywordProducts: [],
  getKeywordCounts: {},
  getRelatedProducts: [],
  getSpecialProducts: { products: [], total: 0 },
  getProductSections: { goldbox: [], lowest: [], drops: [], byCategory: [] },
  getCategoryCounts: {},
  getSiteStats: { products: 0, history: 0, checked: 0 },
  getProductIndex: [],
  getPosts: [],
  getPost: null,
  search: { products: [], related: [], posts: [] },
};
// 'then' 은 undefined 로 — 아니면 await 가 이 객체를 Promise 로 착각해 영원히 기다림
const buildStub = new Proxy({} as Repo, {
  get: (_, k) => (k === 'then' || !(k in EMPTY) ? undefined : async () => EMPTY[k as keyof Repo]),
});

// 모든 DB 조회에 시간 제한을 씌운 저장소 (한 번 만들어 재사용)
let guarded: Repo | null = null;

async function repo(): Promise<Repo> {
  if (isBuild()) return buildStub;
  if (guarded) return guarded;
  // 지연 import: 시드 모드에서는 DB 드라이버를 아예 로드하지 않음.
  const [{ dbData }, { withDbTimeout }] = await Promise.all([import('@/lib/data-db'), import('@/db/client')]);
  // 응답 없는 조회가 페이지를 영원히 붙잡지 않게: 시간 제한을 넘기면 오류 → 다음 요청이 새 연결로 다시 만듦
  guarded = new Proxy(dbData, {
    get(t, k) {
      const f = (t as Record<PropertyKey, unknown>)[k];
      if (typeof f !== 'function') return f;
      const call = (args: unknown[], ms?: number) => withDbTimeout((f as (...a: unknown[]) => Promise<unknown>).apply(t, args), String(k), ms);
      // 12/9: 하루 10건쯤 500 — 풀러가 끊은 연결(CONNECTION_DESTROYED)·20초 무응답. 바로 다음 요청은 정상이라
      // 끊김·시간초과일 때만 새 연결로 한 번 더 (첫 시도는 10초까지만 기다림)
      return (...args: unknown[]) =>
        call(args, 10_000).catch((e: { message?: string; cause?: unknown }) =>
          /DB timeout|CONNECTION_/.test(`${e?.message} ${e?.cause}`) ? call(args) : Promise.reject(e),
        );
    },
  }) as Repo;
  return guarded;
}

// 인기순(수집 순위) → 최신순. 목록용이라 DB 모드에선 가격 이력을 싣지 않습니다.
const byRank = (a: Product, b: Product) =>
  (a.rank ?? 9999) - (b.rank ?? 9999) || b.updatedAt.localeCompare(a.updatedAt);

export async function getProducts(categoryId?: string, limit?: number, offset = 0): Promise<Product[]> {
  if (useDb()) return (await repo()).getProducts(categoryId, limit, offset);
  const list = categoryId ? seedProducts.filter((p) => p.categoryId === categoryId) : seedProducts;
  const sorted = [...list].sort(byRank).slice(offset);
  return limit ? sorted.slice(0, limit) : sorted;
}

export type ProductSections = {
  goldbox: Product[]; // 오늘의 골드박스 특가
  lowest: Product[]; // 지금 역대최저가
  drops: Product[]; // 가격 하락 TOP
  byCategory: { id: string; label: string; products: Product[] }[]; // 카테고리별 인기
};

/** 홈 상단 상품 섹션 — 상품을 최대한 많이, 클릭하고 싶은 순서로 노출 */
export async function getProductSections(perSection = 12, perCategory = 6): Promise<ProductSections> {
  if (useDb()) return (await repo()).getProductSections(perSection, perCategory);
  const all = [...seedProducts].sort(byRank);
  return {
    goldbox: all.filter((p) => p.source === 'goldbox').slice(0, perSection),
    lowest: all
      .filter((p) => p.currentPrice <= p.lowestPrice && p.highestPrice > p.lowestPrice)
      .sort((a, b) => discountRate(b) - discountRate(a))
      .slice(0, perSection),
    drops: all
      .filter((p) => p.prevPrice && p.prevPrice > p.currentPrice)
      .sort((a, b) => dropRate(b) - dropRate(a))
      .slice(0, perSection),
    byCategory: [...coupangCategories, etcCategory]
      .map((c) => ({ ...c, products: all.filter((p) => p.categoryId === c.id).slice(0, perCategory) }))
      .filter((c) => c.products.length > 0),
  };
}

/** 특가 목록 (역대최저가·가격하락·골드박스) 더보기 페이지 */
export type SpecialKind = 'lowest' | 'drops' | 'goldbox';
export async function getSpecialProducts(kind: SpecialKind, limit: number, offset = 0): Promise<{ products: Product[]; total: number }> {
  if (useDb()) return (await repo()).getSpecialProducts(kind, limit, offset);
  const all = [...seedProducts].sort(byRank);
  const list =
    kind === 'goldbox'
      ? all.filter((p) => p.source === 'goldbox')
      : kind === 'lowest'
        ? all.filter((p) => p.currentPrice <= p.lowestPrice && p.highestPrice > p.lowestPrice).sort((a, b) => discountRate(b) - discountRate(a))
        : all.filter((p) => p.prevPrice && p.prevPrice > p.currentPrice).sort((a, b) => dropRate(b) - dropRate(a));
  return { products: list.slice(offset, offset + limit), total: list.length };
}

/** 사이트맵용 (id·수정일만) */
/** 카테고리별 상품 수 (상품 없는 카테고리 숨기기·많은 순 정렬용) */
export const getCategoryCounts = cache(async (): Promise<Record<string, number>> => {
  if (useDb()) return (await repo()).getCategoryCounts();
  const out: Record<string, number> = {};
  for (const p of seedProducts) out[p.categoryId] = (out[p.categoryId] ?? 0) + 1;
  return out;
});

/** 소개 페이지 숫자 (시드 모드에선 0 → 화면에서 숨김) */
export async function getSiteStats() {
  return useDb() ? (await repo()).getSiteStats() : { products: 0, history: 0, checked: 0 };
}

/** 상품이 있는 카테고리만, 상품 많은 순 ('기타'는 항상 맨 뒤) */
export async function getActiveCategories(): Promise<{ id: string; label: string; count: number }[]> {
  const counts = await getCategoryCounts();
  const main = coupangCategories
    .map((c) => ({ ...c, count: counts[c.id] ?? 0 }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);
  const etc = counts[etcCategory.id] ? [{ ...etcCategory, count: counts[etcCategory.id] }] : [];
  return [...main, ...etc];
}

export async function getProductIndex(): Promise<{ id: string; name: string; updatedAt: string }[]> {
  if (useDb()) return (await repo()).getProductIndex();
  return seedProducts.map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt }));
}

/** 품목(검색어) 페이지 상품 */
export const getKeywordProducts = cache(async (keyword: string, limit = 40): Promise<Product[]> => {
  if (useDb()) return (await repo()).getKeywordProducts(keyword, limit);
  return seedProducts.filter((p) => p.name.includes(keyword)).slice(0, limit);
});

/** 검색어별 수집 상품 수 */
// 1시간 동안 요청 사이에 공유 (전체 상품을 훑는 무거운 조회 — 품목 페이지마다 돌아 전송량·DB 시간을 많이 씀)
const keywordCountsCached = unstable_cache(async () => (await repo()).getKeywordCounts(), ['keyword-counts'], { revalidate: 3600 });
export const getKeywordCounts = cache(async (): Promise<Record<string, number>> => {
  if (useDb()) return keywordCountsCached();
  return {};
});

// cache: 같은 요청 안에서 메타데이터·본문이 같은 상품을 두 번 조회하지 않게
export const getProduct = cache(async (id: string): Promise<Product | null> => {
  if (useDb()) return (await repo()).getProduct(id);
  return seedProducts.find((p) => p.id === id) ?? null;
});

/** 정리된(판매종료) 상품의 옛 주소 → 넘길 주소 (없으면 null) */
export async function getRedirect(id: string): Promise<string | null> {
  if (useDb()) return (await repo()).getRedirect(id);
  return null;
}

// 같은 카테고리에서 가격대가 가까운 순 (상세 페이지 하단 관련상품)
export async function getRelatedProducts(id: string, limit = 12): Promise<Product[]> {
  if (useDb()) return (await repo()).getRelatedProducts(id, limit);
  const p = seedProducts.find((x) => x.id === id);
  if (!p) return [];
  return seedProducts
    .filter((x) => x.id !== id && x.categoryId === p.categoryId)
    .sort((a, b) => Math.abs(a.currentPrice - p.currentPrice) - Math.abs(b.currentPrice - p.currentPrice))
    .slice(0, limit);
}

// 발행일(오전 9시, 한국시간)이 아직 안 된 예약 글은 사이트·사이트맵·검색에 보이지 않습니다.
const isPublished = (p: Post) => p.date <= new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

// 기본 정보글 — DB 정보글과 함께 보여 줌 (지금 사이트 방향과 맞는 글만; 핫딜·여행 글은 기능을 없애서 제외)
const BASE_POSTS = new Set(['coupang-lowest-price-guide']);
const basePosts = () => seedPosts.filter((p) => BASE_POSTS.has(p.slug) && isPublished(p));

export async function getPosts(): Promise<Post[]> {
  if (!useDb()) return seedPosts.filter(isPublished).sort((a, b) => b.date.localeCompare(a.date));
  const fromDb = await (await repo()).getPosts();
  const slugs = new Set(fromDb.map((p) => p.slug));
  return [...fromDb, ...basePosts().filter((p) => !slugs.has(p.slug))].sort((a, b) => b.date.localeCompare(a.date));
}

export async function getPost(slug: string): Promise<Post | null> {
  if (useDb()) return (await (await repo()).getPost(slug)) ?? basePosts().find((p) => p.slug === slug) ?? null;
  return seedPosts.find((p) => p.slug === slug && isPublished(p)) ?? null;
}

// 할인코드 브랜드는 정적 목록(시드)으로 관리.
export async function getBrands(group?: DiscountBrand['group']): Promise<DiscountBrand[]> {
  return group ? seedBrands.filter((b) => b.group === group) : seedBrands;
}

export async function getBrand(slug: string): Promise<DiscountBrand | null> {
  return seedBrands.find((b) => b.slug === slug) ?? null;
}

export async function search(q: string): Promise<{ products: Product[]; related: Product[]; posts: Post[] }> {
  const needle = q.trim();
  if (!needle) return { products: [], related: [], posts: [] };
  if (useDb()) return (await repo()).search(needle);
  const n = needle.toLowerCase();
  const match = (s: string) => s.toLowerCase().includes(n);
  const terms = expandQuery(needle).map((t) => t.toLowerCase());
  return {
    products: seedProducts.filter((p) => terms.some((t) => p.name.toLowerCase().includes(t))),
    related: [],
    posts: seedPosts.filter((p) => isPublished(p) && (match(p.title) || match(p.summary))),
  };
}
