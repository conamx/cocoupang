import Link from 'next/link';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getKeywordCounts, getProduct, getRedirect, search } from '@/lib/data';
import { productPath } from '@/lib/product-url';
import { ProductCard } from '@/components/ProductCard';
import { KEYWORD_MIN_PRODUCTS, keywordPath } from '@/lib/keyword-url';
import { searchKeywords } from '@/lib/sync/keywords';
import type { Product } from '@/lib/types';
import { won } from '@/lib/format';

export const metadata: Metadata = {
  title: '검색',
  robots: { index: false, follow: true },
};

const SHOW = 60;
const atLow = (p: Product) => p.currentPrice <= p.lowestPrice && p.highestPrice > p.lowestPrice;
const dropPct = (p: Product) => (p.highestPrice > 0 ? (p.highestPrice - p.currentPrice) / p.highestPrice : 0);
const SORTS: { id: string; label: string; apply: (l: Product[]) => Product[] }[] = [
  { id: '', label: '추천순', apply: (l) => l },
  { id: 'low', label: '낮은 가격순', apply: (l) => [...l].sort((a, b) => a.currentPrice - b.currentPrice) },
  { id: 'drop', label: '최고가보다 많이 내린 순', apply: (l) => [...l].sort((a, b) => dropPct(b) - dropPct(a)) },
  { id: 'lowest', label: '지금 역대최저가', apply: (l) => l.filter(atLow).sort((a, b) => dropPct(b) - dropPct(a)) },
];
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, '');
const chip =
  'rounded-full bg-white px-3 py-1.5 text-[13px] text-gray-700 ring-1 ring-gray-200 hover:bg-gray-100 dark:bg-gray-900 dark:text-gray-200 dark:ring-gray-800';

function Grid({ list }: { list: Product[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
      {list.map((p) => (
        <ProductCard key={p.id} product={p} showRange />
      ))}
    </div>
  );
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; sort?: string }>;
}) {
  const { q = '', sort = '' } = await searchParams;
  // 쿠팡 상품 링크나 상품번호를 붙여넣으면 그 상품 가격 기록으로 바로 ('쿠팡 가격변동 사이트'로 들어온 사람은 보던 상품이 있음)
  // 12/28: 공유용 짧은 링크(link.coupang.com/a/…)도 한 번 따라가서 상품번호를 찾음 (주 3번쯤 들어옴). 정해진 모양의 쿠팡 주소만, 5초 안에
  const short = q.match(/https?:\/\/link\.coupang\.com\/a\/[A-Za-z0-9]+/)?.[0];
  const longUrl = short
    ? await fetch(short, { redirect: 'follow', signal: AbortSignal.timeout(5000) }).then((r) => { void r.body?.cancel(); return r.url; }, () => '')
    : q;
  const pid = longUrl.match(/coupang\.com\/vp\/products\/(\d+)/)?.[1] ?? (/^\d{6,}$/.test(q.trim()) ? q.trim() : undefined);
  if (pid) {
    const p = await getProduct(pid);
    if (p) redirect(encodeURI(productPath(p))); // Location 헤더에 한글을 그대로 못 넣음
    const to = await getRedirect(pid);
    if (to) redirect(encodeURI(to));
  }
  const [{ products, related, posts }, counts] = await Promise.all([search(q), getKeywordCounts()]);
  const s = SORTS.find((x) => x.id === sort) ?? SORTS[0];
  const shown = s.apply(products).slice(0, SHOW);
  const lowCount = products.filter(atLow).length;
  const empty = q && products.length + related.length + posts.length === 0;

  // 검색어와 맞는 품목 모음 페이지 (가격 기록이 모여 있는 곳) — 상품 많은 순
  const nq = norm(q);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const kws = nq
    ? searchKeywords
        .map((k) => k.keyword)
        .filter((k) => (counts[k] ?? 0) >= KEYWORD_MIN_PRODUCTS)
        .filter((k) => norm(k).includes(nq) || nq.includes(norm(k)) || words.every((w) => norm(k).includes(w)))
        .sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0))
        .slice(0, 8)
    : [];
  // 결과가 없을 때 보여 줄 인기 품목
  const popular = empty
    ? searchKeywords
        .map((k) => k.keyword)
        .sort((a, b) => (counts[b] ?? 0) - (counts[a] ?? 0))
        .slice(0, 16)
    : [];
  const href = (id: string) => `/search?q=${encodeURIComponent(q)}${id ? `&sort=${id}` : ''}`;

  return (
    <div>
      <form action="/search" className="mb-4">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="상품 이름 또는 쿠팡 상품 링크"
          className="w-full rounded-full border border-gray-300 bg-white px-5 py-3 text-sm outline-none focus:border-blue-500 dark:border-gray-700 dark:bg-gray-900"
        />
      </form>

      {!q && <p className="py-16 text-center text-sm text-gray-400">상품 이름이나 쿠팡 상품 링크를 넣어 보세요.</p>}
      {pid && (
        <p className="mb-6 rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
          이 상품은 아직 가격을 기록하지 않았어요. 상품 이름으로 검색하면 비슷한 상품의 가격 기록을 볼 수 있어요.
        </p>
      )}

      {kws.length > 0 && (
        <section className="mb-5">
          <h2 className="mb-2 text-[13px] font-semibold text-gray-500">품목별 가격 기록 모아보기</h2>
          <div className="flex flex-wrap gap-1.5">
            {kws.map((k) => (
              <Link key={k} href={keywordPath(k)} className={chip}>
                {k} 최저가 <span className="text-gray-400">{counts[k]}개</span> ›
              </Link>
            ))}
          </div>
        </section>
      )}

      {products.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-1 text-base font-bold">
            &quot;{q}&quot; 상품 {products.length >= 300 ? '300개 이상' : `${products.length}개`}
          </h2>
          <p className="mb-3 text-[13px] text-gray-500">
            가장 싼 상품 {won(Math.min(...products.map((p) => p.currentPrice)))}
            {lowCount > 0 && (
              <>
                {' · '}
                <Link href={href('lowest')} className="font-semibold text-emerald-600">
                  지금 역대최저가 {lowCount}개
                </Link>
              </>
            )}
          </p>
          <div className="-mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1">
            {SORTS.map((x) => (
              <Link
                key={x.id}
                href={href(x.id)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-[13px] ${
                  x.id === s.id ? 'bg-gray-900 font-semibold text-white dark:bg-gray-100 dark:text-gray-900' : chip
                }`}
              >
                {x.label}
              </Link>
            ))}
          </div>
          {shown.length > 0 ? (
            <Grid list={shown} />
          ) : (
            <p className="py-8 text-center text-sm text-gray-400">지금 역대최저가인 상품이 없어요.</p>
          )}
          {products.length > SHOW && (
            <p className="mt-3 text-center text-xs text-gray-400">
              {SHOW}개까지 보여 드려요. 정렬을 바꾸거나 검색어를 더 자세히 넣어 보세요.
            </p>
          )}
        </section>
      )}

      {related.length > 0 && (
        <section className="mb-8">
          <h2 className="mb-3 text-base font-bold">
            {products.length ? '비슷한 상품' : `"${q}"와 딱 맞는 상품은 없지만, 비슷한 상품`}
          </h2>
          <Grid list={related} />
        </section>
      )}

      {empty && (
        <div className="py-10 text-center">
          <p className="text-sm text-gray-500">&quot;{q}&quot; 검색 결과가 없어요. 띄어쓰기를 바꾸거나 더 짧게 검색해 보세요.</p>
          {popular.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-[13px] font-semibold text-gray-500">많이 모인 품목</p>
              <div className="flex flex-wrap justify-center gap-1.5">
                {popular.map((k) => (
                  <Link key={k} href={keywordPath(k)} className={chip}>
                    {k}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {posts.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-bold">정보 {posts.length}</h2>
          <ul className="space-y-2">
            {posts.map((p) => (
              <li key={p.slug}>
                <Link href={`/blog/${p.slug}`} className="text-sm text-gray-700 hover:text-blue-600 dark:text-gray-300">
                  · {p.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
