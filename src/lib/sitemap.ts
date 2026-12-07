import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';
import { getProductIndex, getPosts, getActiveCategories, getKeywordCounts } from '@/lib/data';
import { KEYWORD_MIN_PRODUCTS, keywordPath } from '@/lib/keyword-url';
import { searchKeywords } from '@/lib/sync/keywords';
import { productPath } from '@/lib/product-url';
import { PER_PAGE, categoryPath } from '@/lib/category-url';

/**
 * 사이트맵 (12/7 나눔): 한 파일에 주소 3만 개·6MB 라 열기 느리고, 5만 개(사이트맵 한 파일 한도)에 한 달 안에 닿음
 * → /sitemap.xml 은 목록(인덱스)만, /sitemap/0.xml 은 상품 외 페이지, /sitemap/1.xml 부터 상품 1만 개씩
 */
export const PRODUCTS_PER_SITEMAP = 10_000;

type Entry = MetadataRoute.Sitemap[number];

/** 상품 N번째 묶음 (1부터). 상품번호 순으로 잘라서 묶음 경계가 매번 같게 */
export async function productEntries(n: number): Promise<Entry[]> {
  const products = (await getProductIndex()).sort((a, b) => (a.id < b.id ? -1 : 1));
  return products.slice((n - 1) * PRODUCTS_PER_SITEMAP, n * PRODUCTS_PER_SITEMAP).map((p) => ({
    url: `${site.url}${productPath(p)}`,
    lastModified: new Date(p.updatedAt),
    changeFrequency: 'daily' as const,
    priority: 0.8,
  }));
}

/** 상품 외 페이지: 홈·목록·카테고리·품목·정보글 */
export async function pageEntries(): Promise<Entry[]> {
  const base = site.url;
  const [posts, activeCats, kwCounts] = await Promise.all([
    getPosts(),
    getActiveCategories(),
    getKeywordCounts(),
  ]);

  const staticUrls: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: 'hourly', priority: 1 },
    { url: `${base}/coupang`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/coupang/category`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${base}/coupang/lowest`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/coupang/drops`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${base}/coupang/goldbox`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${base}/blog`, changeFrequency: 'weekly', priority: 0.7 },
  ];

  return [
    ...staticUrls,
    // 카테고리 1쪽 + 2쪽 이후 (상품이 많아져도 모든 상품까지 링크가 닿게)
    ...activeCats.flatMap((c) =>
      Array.from({ length: Math.max(1, Math.ceil(c.count / PER_PAGE)) }, (_, i) => ({
        url: `${base}${categoryPath(c.id, i + 1)}`,
        changeFrequency: 'daily' as const,
        priority: i === 0 ? 0.7 : 0.4,
      })),
    ),
    // 품목별 최저가 페이지 (상품이 충분히 모인 것만)
    ...searchKeywords
      .filter((k) => (kwCounts[k.keyword] ?? 0) >= KEYWORD_MIN_PRODUCTS)
      .map((k) => ({
        url: `${base}${keywordPath(k.keyword)}`,
        changeFrequency: 'daily' as const,
        priority: 0.8,
      })),
    ...posts.map((p) => ({
      url: `${base}/blog/${p.slug}`,
      lastModified: new Date(p.date),
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
  ];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const lastmod = (d: Entry['lastModified']) => (d ? `<lastmod>${new Date(d).toISOString()}</lastmod>` : '');

export function urlsetXml(entries: Entry[]): string {
  const body = entries
    .map((e) => `<url><loc>${esc(e.url)}</loc>${lastmod(e.lastModified)}<changefreq>${e.changeFrequency}</changefreq><priority>${e.priority}</priority></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>`;
}

export function indexXml(locs: string[]): string {
  const body = locs.map((l) => `<sitemap><loc>${esc(l)}</loc></sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>`;
}
