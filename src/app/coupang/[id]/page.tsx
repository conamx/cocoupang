import Link from 'next/link';
import { productSummary } from '@/lib/product-summary';
import { md, priceInsight, priceStats, weekdayInsight } from '@/lib/price-stats';
import { RemoteImg } from '@/components/RemoteImg';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { decodedParam, productIdFromParam, productPath, productSlug } from '@/lib/product-url';
import { getProduct, getRedirect, getRelatedProducts } from '@/lib/data';
import { findKeyword, keywordPath, keywordSlug } from '@/lib/keyword-url';
import { won, isoDate, coupangLink } from '@/lib/format';
import { site } from '@/lib/site';
import { PriceChart } from '@/components/PriceChart';
import { ProductCard } from '@/components/ProductCard';
import { BookmarkButton } from '@/components/BookmarkButton';
import type { Product, ProductOption } from '@/lib/types';
import { optionLabel, unitPrice } from '@/lib/unit-price';

// 6시간마다 갱신 (방문 시 저장된 페이지를 바로 보여주고 뒤에서 새로 만듦) — 가격은 매시간 수집.
// 넷리파이 때는 비용 때문에 하루였음 → 11/24 오라클 서버로 옮겨 6시간으로 (보이는 가격이 덜 묵게)
export const revalidate = 21600;

// 빌드 때 미리 만들지 않고 첫 방문 때 만들어 캐시 (빌드 중 DB 호출이 몰려 시간 초과 나는 것 방지)
export const dynamicParams = true;
export async function generateStaticParams() {
  return [];
}

/** 제목·설명용 상품명: 첫 쉼표 앞, 너무 길면 자름 */
const DAY = 86_400_000;
const toneCls = {
  down: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  up: 'bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-300',
  flat: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
} as const;
/** 한국 시각 '21:40' — 날짜만 보이면 하루 지난 가격처럼 보여서 확인 시각까지 */
const hm = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(11, 16);
/** 마지막 가격 확인이 며칠 전인지 (0 = 오늘·어제) */
const staleDays = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / DAY);

/** 옵션별 가격: 같은 옵션 이름은 가장 싼 값 하나, 단위 가격 붙여서 */
function optionRows(p: Product) {
  const byName = new Map<string, ProductOption>();
  for (const o of p.options ?? []) {
    const prev = byName.get(o.name);
    if (!prev || o.current || (!prev.current && o.price < prev.price)) byName.set(o.name, o);
  }
  return [...byName.values()]
    .map((o) => ({ ...o, label: optionLabel(o.name), unit: unitPrice(o.name, o.price) }))
    .sort((a, b) => a.price - b.price);
}

const headName = (name: string) => {
  const h = name.split(',')[0].trim() || name;
  return h.length > 42 ? h.slice(0, 41).trim() + '…' : h;
};

/** 검색 결과에 보이는 제목·설명 — 가격 숫자를 앞에 (클릭률) */
function seoText(p: Product) {
  const s = priceStats(p);
  const name = headName(p.name);
  if (s.count < 2) {
    return {
      title: `${name} 쿠팡 가격 ${won(p.currentPrice)}, 가격 변동 기록`,
      description: `${name} 쿠팡 가격 ${won(p.currentPrice)} (${md(s.checkedAt)} 기준). 가격이 바뀔 때마다 기록해 그래프로 보여 드려요.`,
    };
  }
  return {
    title: `${name} 최저가 ${won(s.low.price)}, 쿠팡 가격 변동`,
    description: `${name} 지금 ${won(p.currentPrice)} · 최저 ${won(s.low.price)}(${md(s.low.at)}) · 평균 ${won(s.avg)}. ${s.days}일간 쿠팡 가격 그래프.`,
  };
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const id = productIdFromParam((await params).id);
  const p = id ? await getProduct(id) : undefined;
  if (!p) return {};
  const { title, description } = seoText(p);
  return {
    title,
    description,
    // 판매종료(의심) 상품: 페이지는 남기되 검색 결과에서는 빼기 (다시 판매되면 자동으로 원래대로)
    ...(p.ended ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: productPath(p) },
    openGraph: {
      type: 'website',
      title,
      description,
      images: [p.image],
      url: `${site.url}${productPath(p)}`,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [p.image],
    },
    keywords: ['최저가', '가격비교', '쿠팡', p.name, p.categoryLabel],
  };
}

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const param = (await params).id;
  const id = productIdFromParam(param);
  // 상품·관련상품을 동시에 조회 (순서대로 기다리지 않게)
  const [p, related] = id ? await Promise.all([getProduct(id), getRelatedProducts(id, 10)]) : [undefined, []];
  if (!p) {
    // 판매종료로 정리된 상품 → 같은 상품(후보)이나 품목 페이지로 영구 이동 (검색 노출·링크를 버리지 않게)
    const to = id ? await getRedirect(id) : null;
    if (to) permanentRedirect(encodeURI(to));
    notFound();
  }
  // 예전 주소(/coupang/{ID})나 상품명이 바뀐 주소 → 현재 주소로 영구 이동 (검색엔진도 새 주소로 갱신)
  // Location 헤더에는 한글을 그대로 못 넣으므로 인코딩 (안 하면 500 오류)
  if (decodedParam(param) !== productSlug(p)) permanentRedirect(encodeURI(productPath(p)));
  const affiliate = coupangLink(p);
  const summary = productSummary(p);
  const s = priceStats(p);
  const wd = weekdayInsight(p);
  const ins = priceInsight(p, s);
  // 가격 옆 판정은 아래 '가격 판단'과 같은 것 하나로 (둘이 다르게 말하지 않게)
  const badge = ins
    ? { text: ins.tags[0].text + (ins.vsAvg <= -3 ? ` · 평균보다 ${Math.round(-ins.vsAvg)}%↓` : ''), tone: ins.tags[0].tone }
    : s.verdict;
  const url = `${site.url}${productPath(p)}`;
  const hasRange = s.count >= 2 && s.high.price > s.low.price;
  // 그래프를 오늘(마지막 확인)까지 이어 그리기 위한 지금 가격
  const cur = { price: p.currentPrice, at: s.checkedAt };
  // 이 상품이 수집된 검색어 중 페이지가 있는 것 (품목별 최저가 모음으로 연결)
  const terms = (p.searchTerms ?? []).filter((w) => findKeyword(keywordSlug(w))).slice(0, 6);

  const validUntil = new Date(new Date(s.checkedAt).getTime() + 2 * 86_400_000).toISOString().slice(0, 10);
  const stale = staleDays(s.checkedAt);
  const unit = unitPrice(p.name, p.currentPrice);
  const options = optionRows(p);
  const curUnit = options.find((o) => o.current)?.unit ?? unit;
  // 옵션 변경은 30일 안의 것만 안내
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: p.name,
      image: [p.image],
      sku: p.id,
      description: summary.intro || seoText(p).description,
      offers: {
        '@type': 'Offer',
        price: p.currentPrice,
        priceCurrency: 'KRW',
        validFrom: isoDate(s.checkedAt), // 이 가격을 확인한 날
        priceValidUntil: validUntil,
        itemCondition: 'https://schema.org/NewCondition',
        availability: p.ended ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        url,
        seller: { '@type': 'Organization', name: '쿠팡' },
      },
      ...(hasRange
        ? {
            additionalProperty: [
              {
                '@type': 'PropertyValue',
                name: `최근 ${s.days}일 최저가`,
                value: s.low.price,
                unitText: 'KRW',
              },
              {
                '@type': 'PropertyValue',
                name: `최근 ${s.days}일 최고가`,
                value: s.high.price,
                unitText: 'KRW',
              },
              {
                '@type': 'PropertyValue',
                name: `최근 ${s.days}일 평균가`,
                value: s.avg,
                unitText: 'KRW',
              },
              {
                '@type': 'PropertyValue',
                name: '가격 기준',
                value: '쿠팡 표시 판매가 (쿠폰·카드 할인 제외)',
              },
            ],
          }
        : {}),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: summary.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '셰어인포', item: site.url },
        {
          '@type': 'ListItem',
          position: 2,
          name: `${p.categoryLabel} 최저가`,
          item: `${site.url}/coupang/category/${p.categoryId}`,
        },
        { '@type': 'ListItem', position: 3, name: p.name, item: url },
      ],
    },
  ];

  const verdictCls = {
    down: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
    up: 'bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300',
    flat: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300',
  }[badge.tone];
  const card = 'rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-gray-950';

  return (
    <article className="mx-auto max-w-4xl">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <nav aria-label="breadcrumb" className="mb-3 flex items-center gap-1 text-xs text-gray-400">
        <Link href="/coupang" className="hover:text-blue-600">
          쿠팡최저가
        </Link>
        <span>›</span>
        <Link href={`/coupang/category/${p.categoryId}`} className="hover:text-blue-600">
          {p.categoryLabel}
        </Link>
      </nav>

      <div className="grid gap-4 md:grid-cols-[300px_minmax(0,1fr)] md:items-start">
        {/* 사진: 모바일은 작게, PC는 왼쪽 */}
        <div className="hidden aspect-square overflow-hidden rounded-2xl border border-gray-200 bg-white md:block dark:border-gray-800">
          <RemoteImg src={p.image} alt={p.name} lazy={false} size={492} className="h-full w-full object-contain" />
        </div>

        <div className={card}>
          <div className="flex items-start gap-3">
            <div className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-gray-50 md:hidden dark:bg-gray-900">
              <RemoteImg src={p.image} alt="" lazy={false} size={230} className="h-full w-full object-contain" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="line-clamp-3 text-[17px] font-bold leading-snug md:text-xl">{p.name}</h1>
              <p className="mt-1 text-xs text-gray-400">
                {p.categoryLabel}
                {p.isRocket ? ' · 로켓배송' : ''}
                {p.option ? ` · ${p.option}` : ''}
              </p>
            </div>
            <BookmarkButton
              type="product"
              id={p.id}
              title={p.name}
              image={p.image}
              href={productPath(p)}
              price={won(p.currentPrice)}
            />
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-[34px] font-bold leading-none tracking-tight tabular-nums">{won(p.currentPrice)}</span>
            <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${verdictCls}`}>{badge.text}</span>
          </div>
          <p className="mt-1.5 text-xs text-gray-400">
            쿠팡 표시가 · {md(s.checkedAt)} {hm(s.checkedAt)} 확인 · 쿠폰·카드 할인 제외
            {unit && (
              <span className="ml-1.5 font-semibold text-gray-500 dark:text-gray-300">
                · {unit.label} {won(unit.price)}
              </span>
            )}
          </p>
          {p.ended ? (
            <div className="mt-2 rounded-lg bg-gray-100 px-2.5 py-2 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-200">
              <b>판매가 끝났거나 일시품절인 것 같아요.</b> {md(s.checkedAt)} 이후로 쿠팡에서 이 상품을 찾지 못했어요. 위 가격은 마지막으로 확인한
              가격이에요. 다시 판매되면 자동으로 가격 기록을 이어 가요.
            </div>
          ) : (
            stale >= 2 && (
              <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                {stale}일 전에 확인한 가격이에요. 지금 가격은 쿠팡에서 확인해 주세요.
              </p>
            )
          )}
          {p.source === 'goldbox' && (
            <p className="mt-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
              오늘의 골드박스 상품이에요. 골드박스 할인은 옵션(용량·구성)마다 다를 수 있어서, 할인 가격은 쿠팡에서 확인해 주세요.
            </p>
          )}

          <div className="mt-4 rounded-xl bg-gray-50 px-3 pb-3 pt-2 dark:bg-gray-900">
            <PriceChart history={p.history} mini current={cur} />
            {hasRange ? (
              <div className="mt-1 grid grid-cols-3 text-center text-[11px] text-gray-400">
                <span>
                  최저<b className="block text-sm text-blue-600 tabular-nums dark:text-blue-400">{won(s.low.price)}</b>
                </span>
                <span>
                  평균<b className="block text-sm text-gray-700 tabular-nums dark:text-gray-200">{won(s.avg)}</b>
                </span>
                <span>
                  최고<b className="block text-sm text-gray-700 tabular-nums dark:text-gray-200">{won(s.high.price)}</b>
                </span>
              </div>
            ) : (
              <p className="mt-1 text-center text-[12px] text-gray-500">
                {s.days > 1 ? `${md(s.firstAt)}부터 ${s.days}일째 같은 가격` : '오늘부터 가격을 기록하고 있어요'}
              </p>
            )}
          </div>

          <a
            href={affiliate}
            target="_blank"
            rel="noopener noreferrer nofollow sponsored"
            className="mt-4 block rounded-xl bg-blue-600 py-3.5 text-center text-[15px] font-bold text-white transition hover:bg-blue-700"
          >
            쿠팡에서 가격 확인
          </a>
          <p className="mt-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300">{site.partnersDisclosure}</p>
        </div>
      </div>

      {p.ended && (p.successors?.length ?? 0) > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-base font-bold">비슷한 상품 (지금 판매 중)</h2>
          <p className="mb-2 text-xs text-gray-400">이름과 가격대가 비슷한 상품이에요. 브랜드·구성(정품·벌크·수량)이 다를 수 있으니 확인해 주세요.</p>
          <div className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-950">
            {p.successors!.map((c) => {
              const inner = (
                <>
                  <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-gray-50 dark:bg-gray-900">
                    {c.image && <RemoteImg src={c.image} alt="" size={230} className="h-full w-full object-contain" />}
                  </div>
                  <span className="line-clamp-2 min-w-0 flex-1 text-[13px]">{c.name}</span>
                  <b className="shrink-0 text-sm tabular-nums">{won(c.price)}</b>
                </>
              );
              const cls = 'flex items-center gap-3 px-3 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-900';
              return c.onSite ? (
                <Link key={c.id} href={productPath({ id: c.id, name: c.name })} className={cls}>
                  {inner}
                </Link>
              ) : (
                <a key={c.id} href={c.affiliateUrl ?? coupangLink({ id: c.id })} target="_blank" rel="noopener noreferrer nofollow sponsored" className={cls}>
                  {inner}
                </a>
              );
            })}
          </div>
        </section>
      )}

      {options.length >= 2 && (
        <section className="mt-6">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-base font-bold">옵션별 가격</h2>
            <span className="text-[11px] text-gray-400">누르면 쿠팡 해당 옵션으로 이동</span>
          </div>
          <div className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-950">
            {options.map((o) => {
              const save =
                o.unit && curUnit && o.unit.label === curUnit.label && o.unit.price < curUnit.price
                  ? Math.round((1 - o.unit.price / curUnit.price) * 100)
                  : 0;
              return (
                <a
                  key={o.name}
                  href={o.current ? affiliate : (o.url ?? affiliate)}
                  target="_blank"
                  rel="noopener noreferrer nofollow sponsored"
                  className="flex items-center gap-2 px-4 py-2.5 text-[13px] transition hover:bg-blue-50/60 dark:hover:bg-blue-950/30"
                >
                  <span className="min-w-0 flex-1">
                    {o.label}
                    {o.current && (
                      <span className="ml-1.5 rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                        이 페이지 기준
                      </span>
                    )}
                  </span>
                  <span className="whitespace-nowrap text-right">
                    <b className="tabular-nums">{won(o.price)}</b>
                    {o.unit && (
                      <span className="block text-[11px] text-gray-400">
                        {o.unit.label} {won(o.unit.price)}
                        {save >= 3 && <span className="ml-1 font-semibold text-blue-600 dark:text-blue-400">{save}% 절약</span>}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs font-bold text-blue-600 dark:text-blue-400">쿠팡 ›</span>
                </a>
              );
            })}
            <p className="px-4 pb-2 pt-1.5 text-[11px] text-gray-400">최근 7일 안에 쿠팡에서 확인한 옵션 가격 · 단위 가격은 상품명 기준 참고용</p>
          </div>
        </section>
      )}

      {/* 가격이 그대로여도 그래프는 항상 (오늘까지 가로선) */}
      {(
        <section className="mt-8">
          <h2 className="mb-2 text-base font-bold">가격 변동</h2>
          <div className={card}>
            <div className="sm:hidden">
              <PriceChart history={p.history} avg={hasRange ? s.avg : undefined} compact current={cur} />
            </div>
            <div className="hidden sm:block">
              <PriceChart history={p.history} avg={hasRange ? s.avg : undefined} current={cur} />
            </div>
            <p className="mt-1 text-center text-[11px] text-gray-400">그래프를 누르거나 마우스를 올리면 그날 가격이 보여요</p>
            {ins && (
              <div className="mt-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="mr-1 text-sm font-bold">가격 판단</h3>
                  {ins.tags.map((t) => (
                    <span key={t.text} className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${toneCls[t.tone]}`}>
                      {t.text}
                    </span>
                  ))}
                </div>
                <ul className="mt-2 space-y-1 text-[13px] text-gray-700 dark:text-gray-300">
                  {ins.lines.map((l) => (
                    <li key={l.text} className="flex gap-1.5">
                      <span className={l.tone === 'down' ? 'text-blue-600' : l.tone === 'up' ? 'text-red-500' : 'text-gray-400'}>
                        {l.tone === 'down' ? '↘' : l.tone === 'up' ? '↗' : '→'}
                      </span>
                      {l.text}
                    </li>
                  ))}
                  {wd && (
                    <li className="flex gap-1.5">
                      <span className="text-gray-400">→</span>
                      <span>
                        기록한 {wd.days}일 동안 <b>{wd.low}요일</b>이 평균 {wd.pct}% 가장 쌌어요.
                      </span>
                    </li>
                  )}
                </ul>
                <p className="mt-2 text-[11px] text-gray-400">기록한 가격 기준이며, 앞으로의 가격 예측은 아니에요.</p>
              </div>
            )}
            <details className="mt-3 border-t border-gray-100 pt-3 text-sm dark:border-gray-800">
              <summary className="cursor-pointer text-[13px] font-semibold text-gray-500">날짜별 가격</summary>
              <table className="mt-2 w-full">
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {[...p.history].reverse().map((h, i) => (
                    <tr key={i}>
                      <td className="py-2 text-gray-500">{isoDate(h.observedAt)}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">
                        {won(h.price)}
                        {h.price === s.low.price && <span className="ml-1.5 text-xs text-blue-600">최저</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        </section>
      )}

      {/* 그래프를 본 다음 바로 누를 수 있게 한 번 더 */}
      <a
        href={affiliate}
        target="_blank"
        rel="noopener noreferrer nofollow sponsored"
        className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-blue-800 transition hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200"
      >
        <span className="text-[13px]">
          {badge.tone === 'down' ? `${badge.text} · ` : ''}쿠팡 현재가{' '}
          <b className="whitespace-nowrap tabular-nums">{won(p.currentPrice)}</b>
        </span>
        <span className="shrink-0 text-sm font-bold">쿠팡에서 확인 ›</span>
      </a>

      {summary.intro && (
        <section className="mt-8">
          <h2 className="mb-2 text-base font-bold">상품 소개</h2>
          <div className={`${card} space-y-2 text-[14px] leading-relaxed text-gray-700 dark:text-gray-300`}>
            {summary.intro.split(/\n+/).map((t, i) => (
              <p key={i}>{t}</p>
            ))}
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className="mb-2 text-base font-bold">자주 묻는 질문</h2>
        <div className="divide-y divide-gray-100 rounded-2xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-950">
          {summary.faq.map((f, i) => (
            <details key={f.q} className="px-4 py-3" open={i === 0}>
              <summary className="cursor-pointer text-[14px] font-semibold">{f.q}</summary>
              <p className="mt-1.5 text-[14px] leading-relaxed text-gray-600 dark:text-gray-400">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {terms.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-base font-bold">비슷한 상품 가격 비교</h2>
          <div className="flex flex-wrap gap-1.5">
            {terms.map((w) => (
              <Link
                key={w}
                href={keywordPath(w)}
                className="rounded-full bg-white px-3 py-1.5 text-[13px] text-gray-700 ring-1 ring-gray-200 hover:bg-gray-100 dark:bg-gray-900 dark:text-gray-200 dark:ring-gray-800"
              >
                {w} 최저가 모아보기 ›
              </Link>
            ))}
          </div>
        </section>
      )}

      {related.length > 0 && (
        <section className="mt-8">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="text-base font-bold">같은 카테고리 상품</h2>
            <Link href={`/coupang/category/${p.categoryId}`} className="text-xs font-semibold text-blue-600 hover:underline">
              {p.categoryLabel} 더보기 ›
            </Link>
          </div>
          <div className="no-scrollbar -mx-4 grid auto-cols-[46%] grid-flow-col gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:auto-cols-auto sm:grid-flow-row sm:grid-cols-4 sm:overflow-visible sm:px-0 lg:grid-cols-5">
            {related.map((r) => (
              <ProductCard key={r.id} product={r} showRange />
            ))}
          </div>
        </section>
      )}


      {/* 모바일: 하단 고정 구매 버튼 (하단 탭바 바로 위) */}
      <div className="h-16 sm:hidden" />
      <div className="fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-30 border-t border-gray-200 bg-white/95 px-4 py-2 backdrop-blur sm:hidden dark:border-gray-800 dark:bg-gray-950/95">
        <a
          href={affiliate}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
          className="flex items-center justify-between gap-3 rounded-xl bg-blue-600 px-4 py-2.5 text-white"
        >
          <span className="text-[15px] font-bold tabular-nums">{won(p.currentPrice)}</span>
          <span className="text-sm font-bold">쿠팡에서 가격 확인 ›</span>
        </a>
      </div>
    </article>
  );
}
