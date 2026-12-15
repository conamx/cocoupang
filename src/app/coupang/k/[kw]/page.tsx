import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getKeywordCounts, getKeywordProducts } from '@/lib/data';
import { ProductCard } from '@/components/ProductCard';
import { site } from '@/lib/site';
import { won } from '@/lib/format';
import { productPath } from '@/lib/product-url';
import { categoryPath } from '@/lib/category-url';
import { KEYWORD_MIN_PRODUCTS, findKeyword, keywordPath, keywordsInCategory } from '@/lib/keyword-url';
import { md } from '@/lib/price-stats';
import type { Product } from '@/lib/types';

/**
 * 품목(검색어)별 쿠팡 최저가 모음 — "계란 최저가", "생수 최저가" 같은 검색으로 들어오는 페이지.
 * 하루 한 번 새로 만듦 (상품 가격은 매시간 수집에서 갱신, 이 페이지는 하루 단위로 반영).
 */
// 6시간마다 갱신 (방문 시 저장된 페이지를 바로 보여주고 뒤에서 새로 만듦) — 가격은 매시간 수집.
// 넷리파이 때는 비용 때문에 하루였음 → 11/24 오라클 서버로 옮겨 6시간으로 (보이는 가격이 덜 묵게)
export const revalidate = 21600;
export const dynamicParams = true;
export function generateStaticParams() {
  return [];
}

const atLowest = (p: Product) => p.highestPrice > p.lowestPrice && p.currentPrice <= p.lowestPrice;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');
// 검색어 단어가 상품명에 몇 개 들어 있나 (라이젠 CPU 페이지에 인텔 i7, SSD 2TB 페이지에 512GB 가 최저가로 뜨던 문제)
// 숫자가 든 단어(모델명·용량: 4060, 2tb)는 10배 — 12/15 'RTX 4060' 페이지 맨 앞에 'RTX 3050 그래픽카드'가 나왔음 ('그래픽카드'만 맞아도 같은 점수)
const matchScore = (name: string, words: string[]) =>
  words.reduce((n, w) => n + (norm(name).includes(w) ? (/\d/.test(w) ? 10 : 1) : 0), 0);

/**
 * 검색어와 맞는 상품 / 쿠팡 검색에 같이 나온 다른 상품으로 나눔 (각 묶음 안 순서는 그대로).
 * 모델명·용량(숫자 든 단어)이 있으면 그것이 전부 들어간 상품, 없으면 단어가 가장 많이 들어간 상품이 '맞는 상품'.
 */
function splitByMatch(products: Product[], keyword: string) {
  const words = keyword.split(/\s+/).map(norm).filter(Boolean);
  const model = words.filter((w) => /\d/.test(w));
  const best = Math.max(0, ...products.map((p) => matchScore(p.name, words)));
  const hit = (p: Product) => (model.length ? model.every((w) => norm(p.name).includes(w)) : matchScore(p.name, words) === best);
  const main = products.filter(hit);
  // 맞는 상품이 하나도 없으면(이름 표기가 전혀 다를 때) 원래대로 전부
  return main.length ? { main, other: products.filter((p) => !hit(p)) } : { main: products, other: [] as Product[] };
}

function summarize(products: Product[], keyword = '') {
  // 1) 검색어 단어가 가장 많이 들어간 상품만 2) 그중 중앙값의 30% 미만은 액세서리·소모품으로 보고 '가장 싼 가격'에서 뺌
  const words = keyword.split(/\s+/).map(norm).filter(Boolean);
  const best = Math.max(0, ...products.map((p) => matchScore(p.name, words)));
  const named = best > 0 ? products.filter((p) => matchScore(p.name, words) === best) : products;
  const sorted = named.map((p) => p.currentPrice).sort((a, b) => a - b);
  const floor = (sorted[Math.floor(sorted.length / 2)] ?? 0) * 0.3;
  const main = named.filter((p) => p.currentPrice >= floor);
  const prices = main.map((p) => p.currentPrice);
  const cheapest = main.reduce<Product | undefined>((a, p) => (!a || p.currentPrice < a.currentPrice ? p : a), undefined);
  const lowestNow = products.filter(atLowest);
  const updated = products.reduce((a, p) => (p.updatedAt > a ? p.updatedAt : a), '');
  return { min: prices.length ? Math.min(...prices) : 0, max: prices.length ? Math.max(...prices) : 0, cheapest, lowestNow, updated };
}

export async function generateMetadata({ params }: { params: Promise<{ kw: string }> }): Promise<Metadata> {
  const k = findKeyword((await params).kw);
  if (!k) return {};
  const all = await getKeywordProducts(k.keyword, 120);
  const { main: products } = splitByMatch(all, k.keyword);
  const s = summarize(products, k.keyword);
  const title = `${k.keyword} 최저가 · 쿠팡 가격변동 비교`;
  const description = products.length
    ? `쿠팡 ${k.keyword} 인기 상품 ${products.length}개의 오늘 가격과 역대가를 비교했어요. ${won(s.min)}부터${s.lowestNow.length ? ` · 지금 역대 최저가 ${s.lowestNow.length}개` : ''} · ${md(s.updated)} 기준.`
    : `쿠팡 ${k.keyword} 가격 변동과 역대 최저가를 매일 기록합니다.`;
  return {
    title,
    description,
    alternates: { canonical: keywordPath(k.keyword) },
    // 상품이 너무 적으면 빈 페이지로 보이지 않게 검색 노출 제외
    ...(all.length < KEYWORD_MIN_PRODUCTS ? { robots: { index: false, follow: true } } : {}),
    openGraph: { title, description, url: `${site.url}${keywordPath(k.keyword)}`, images: products[0] ? [products[0].image] : undefined },
  };
}

export default async function KeywordPage({ params }: { params: Promise<{ kw: string }> }) {
  const k = findKeyword((await params).kw);
  if (!k) notFound();
  const [all, counts] = await Promise.all([getKeywordProducts(k.keyword, 120), getKeywordCounts()]);
  const { main, other } = splitByMatch(all, k.keyword);
  const products = main.slice(0, 40);
  const s = summarize(products, k.keyword);
  const url = `${site.url}${keywordPath(k.keyword)}`;
  // 같은 카테고리의 다른 품목 (상품이 충분히 모인 것만)
  const related = keywordsInCategory(k.categoryId)
    .filter((w) => w !== k.keyword && (counts[w] ?? 0) >= KEYWORD_MIN_PRODUCTS)
    .slice(0, 24);

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: `${k.keyword} 쿠팡 최저가`,
      numberOfItems: products.length,
      itemListElement: products.slice(0, 20).map((p, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: `${site.url}${productPath(p)}`,
        name: p.name,
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '셰어인포', item: site.url },
        { '@type': 'ListItem', position: 2, name: `${k.categoryLabel} 최저가`, item: `${site.url}${categoryPath(k.categoryId)}` },
        { '@type': 'ListItem', position: 3, name: `${k.keyword} 최저가`, item: url },
      ],
    },
  ];

  return (
    <div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <nav aria-label="breadcrumb" className="mb-3 flex items-center gap-1 text-xs text-gray-400">
        <Link href="/coupang" className="hover:text-blue-600">
          쿠팡최저가
        </Link>
        <span>›</span>
        <Link href={categoryPath(k.categoryId)} className="hover:text-blue-600">
          {k.categoryLabel}
        </Link>
      </nav>

      <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{k.keyword} 쿠팡 최저가 · 가격변동</h1>

      {products.length > 0 ? (
        <>
          {/* 한눈에 요약 */}
          <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-white p-3 ring-1 ring-gray-200 dark:bg-gray-950 dark:ring-gray-800">
              <dt className="text-[11px] text-gray-500">오늘 가장 싼 가격</dt>
              <dd className="mt-0.5 text-[15px] font-bold">{won(s.min)}</dd>
            </div>
            <div className="rounded-xl bg-white p-3 ring-1 ring-gray-200 dark:bg-gray-950 dark:ring-gray-800">
              <dt className="text-[11px] text-gray-500">지금 역대 최저가</dt>
              <dd className="mt-0.5 text-[15px] font-bold text-blue-600">{s.lowestNow.length}개</dd>
            </div>
            <div className="rounded-xl bg-white p-3 ring-1 ring-gray-200 dark:bg-gray-950 dark:ring-gray-800">
              <dt className="text-[11px] text-gray-500">비교한 상품</dt>
              <dd className="mt-0.5 text-[15px] font-bold">{products.length}개</dd>
            </div>
          </dl>
          <p className="mt-3 text-[13px] leading-relaxed text-gray-500">
            쿠팡에서 많이 팔리는 {k.keyword} 상품 {products.length}개의 가격을 매일 기록해 비교했어요. 가격은 {won(s.min)}~{won(s.max)}이고,
            {s.lowestNow.length > 0 ? ` 그중 ${s.lowestNow.length}개는 지금이 기록상 가장 싼 가격(역대가)이에요.` : ' 지금 역대 최저가인 상품은 없어요.'}{' '}
            {md(s.updated)} 기준 쿠팡 표시가이며 쿠폰·카드 할인은 빠져 있어요.
          </p>
          {/* AI(챗GPT·퍼플렉시티)가 그대로 인용하기 좋은 한 줄 답 + 표 — 12/11 챗GPT 유입이 네이버보다 많아서 */}
          {s.cheapest && (
            <p className="mt-2 text-[13px] leading-relaxed text-gray-700 dark:text-gray-300">
              {md(s.updated)} 기준 쿠팡 {k.keyword} 최저가는{' '}
              <Link href={productPath(s.cheapest)} className="font-semibold hover:text-blue-600">
                {s.cheapest.name}
              </Link>{' '}
              {won(s.cheapest.currentPrice)}이에요
              {s.cheapest.highestPrice > s.cheapest.lowestPrice
                ? ` (기록상 역대 최저 ${won(s.cheapest.lowestPrice)}, 최고 ${won(s.cheapest.highestPrice)}).`
                : '.'}
            </p>
          )}
          <details className="mt-3 rounded-xl bg-white text-[13px] ring-1 ring-gray-200 dark:bg-gray-950 dark:ring-gray-800">
            <summary className="cursor-pointer px-3 py-2 font-semibold">{k.keyword} 가격 비교표 (인기 {Math.min(10, products.length)}개)</summary>
            <div className="overflow-x-auto px-3 pb-3">
              <table className="w-full text-left">
                <thead className="text-[11px] text-gray-500">
                  <tr>
                    <th className="py-1 font-normal">상품</th>
                    <th className="py-1 text-right font-normal">지금</th>
                    <th className="py-1 text-right font-normal">역대 최저</th>
                    <th className="py-1 text-right font-normal">역대 최고</th>
                  </tr>
                </thead>
                <tbody>
                  {products.slice(0, 10).map((p) => (
                    <tr key={p.id} className="border-t border-gray-100 dark:border-gray-800">
                      <td className="max-w-[14rem] truncate py-1 pr-2">
                        <Link href={productPath(p)} className="hover:text-blue-600">
                          {p.name}
                        </Link>
                      </td>
                      <td className="py-1 text-right whitespace-nowrap">{won(p.currentPrice)}</td>
                      <td className="py-1 text-right whitespace-nowrap">{won(p.lowestPrice)}</td>
                      <td className="py-1 text-right whitespace-nowrap">{won(p.highestPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
          {other.length > 0 && (
            <section className="mt-10">
              <h2 className="mb-3 text-base font-bold">쿠팡 검색에 같이 나온 다른 상품</h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {other.slice(0, 20).map((p) => (
                  <ProductCard key={p.id} product={p} />
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <p className="py-16 text-center text-sm text-gray-400">{k.keyword} 상품 가격을 모으는 중이에요. 하루 안에 채워집니다.</p>
      )}

      {related.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-3 text-base font-bold">{k.categoryLabel} 다른 품목 최저가</h2>
          <div className="flex flex-wrap gap-1.5">
            {related.map((w) => (
              <Link
                key={w}
                href={keywordPath(w)}
                className="rounded-full bg-white px-3 py-1.5 text-[13px] text-gray-700 ring-1 ring-gray-200 hover:bg-gray-100 dark:bg-gray-900 dark:text-gray-200 dark:ring-gray-800"
              >
                {w} 최저가
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
