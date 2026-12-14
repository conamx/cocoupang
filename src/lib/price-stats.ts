import type { Product } from '@/lib/types';
import { won } from '@/lib/format';

/**
 * 상품 페이지 가격 요약 (가격 기록 기반, 계산만).
 * 같은 최저·최고가가 여러 날이면 가장 최근 날짜를 씁니다.
 */
export type PriceStats = {
  count: number; // 기록 수
  days: number; // 첫 기록부터 오늘까지 일수
  firstAt?: string;
  checkedAt: string; // 마지막 확인일
  low: { price: number; at?: string };
  high: { price: number; at?: string };
  avg: number;
  changes30: number; // 최근 30일 가격이 바뀐 횟수
  pos: number; // 최저(0)~최고(100) 사이 현재 가격 위치 %
  avgPos: number; // 같은 기준의 평균 위치 %
  verdict: { text: string; tone: 'down' | 'up' | 'flat' };
};

const DAY = 86_400_000;

export const md = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000); // 한국 날짜
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
};

export function priceStats(p: Product): PriceStats {
  const hist = [...p.history].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const count = hist.length;
  const prices = hist.map((h) => h.price);
  const lowPrice = count ? Math.min(...prices) : p.lowestPrice;
  const highPrice = count ? Math.max(...prices) : p.highestPrice;
  const lowAt = [...hist].reverse().find((h) => h.price === lowPrice)?.observedAt;
  const highAt = [...hist].reverse().find((h) => h.price === highPrice)?.observedAt;
  const avg = count ? Math.round(prices.reduce((s, v) => s + v, 0) / count / 10) * 10 : p.currentPrice;
  const firstAt = hist[0]?.observedAt;
  const days = firstAt ? Math.max(1, Math.round((Date.now() - new Date(firstAt).getTime()) / DAY) + 1) : 1;

  const since = Date.now() - 30 * DAY;
  let changes30 = 0;
  for (let i = 1; i < count; i++) {
    if (new Date(hist[i].observedAt).getTime() >= since && hist[i].price !== hist[i - 1].price) changes30++;
  }

  const span = Math.max(1, highPrice - lowPrice);
  const clamp = (v: number) => Math.min(100, Math.max(0, Math.round(v * 10) / 10));
  const pos = clamp(((p.currentPrice - lowPrice) / span) * 100);
  const avgPos = clamp(((avg - lowPrice) / span) * 100);

  const cur = p.currentPrice;
  const diffPct = avg ? Math.round((Math.abs(cur - avg) / avg) * 100) : 0;
  // 짧은 라벨 하나로만 판정 (문장 반복 없이)
  let verdict: PriceStats['verdict'];
  if (count < 2) verdict = { text: '가격 기록 시작', tone: 'flat' };
  else if (highPrice === lowPrice) verdict = { text: '가격 변동 없음', tone: 'flat' };
  else if (cur <= lowPrice) verdict = { text: '지금 최저가', tone: 'down' };
  else if (cur >= highPrice) verdict = { text: '최근 최고가', tone: 'up' };
  else if (cur < avg) verdict = { text: `평균보다 ${diffPct}% 저렴`, tone: 'down' };
  else if (cur > avg) verdict = { text: `평균보다 ${diffPct}% 비쌈`, tone: 'up' };
  else verdict = { text: '평균 가격', tone: 'flat' };

  return {
    count,
    days,
    firstAt,
    checkedAt: p.updatedAt,
    low: { price: lowPrice, at: lowAt },
    high: { price: highPrice, at: highAt },
    avg,
    changes30,
    pos,
    avgPos,
    verdict,
  };
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/**
 * 요일별 평균가 (가격 기록을 날짜별로 펼쳐서 한국 요일로 묶음).
 * 기록이 4주 미만이거나 가격이 3번 미만 바뀌었거나 가장 싼 요일이 평균보다 3% 미만 낮으면 없음 (우연을 패턴처럼 보이지 않게).
 */
export function weekdayInsight(p: Product): { low: string; pct: number; days: number } | undefined {
  const hist = [...p.history].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  if (hist.length < 2) return undefined;
  let changes = 0;
  for (let i = 1; i < hist.length; i++) if (hist[i].price !== hist[i - 1].price) changes++;
  const kstDay = (iso: string) => Math.floor((new Date(iso).getTime() + 9 * 3600_000) / DAY);
  const first = kstDay(hist[0].observedAt);
  const last = Math.max(kstDay(p.updatedAt), kstDay(hist[hist.length - 1].observedAt));
  if (changes < 3 || last - first + 1 < 28) return undefined;
  // 그날 마지막 기록 가격 → 기록 없는 날은 전날 가격 유지
  const dayPrice = new Map<number, number>();
  for (const h of hist) dayPrice.set(kstDay(h.observedAt), h.price);
  const sum = Array(7).fill(0);
  const n = Array(7).fill(0);
  let price = hist[0].price;
  for (let d = first; d <= last; d++) {
    price = dayPrice.get(d) ?? price;
    const wd = (d + 4) % 7; // 1970-01-01 = 목요일
    sum[wd] += price;
    n[wd]++;
  }
  const avg = sum.map((s, i) => s / n[i]);
  const lo = avg.indexOf(Math.min(...avg));
  // 가장 비싼 요일은 동률이 많아서 비교 기준은 전체 평균
  const pct = Math.round((1 - (avg[lo] * 7) / avg.reduce((a, b) => a + b, 0)) * 1000) / 10;
  if (pct < 3) return undefined; // 3% 미만 차이는 우연과 구분이 안 됨
  return { low: WEEKDAYS[lo], pct, days: last - first + 1 };
}

export type Tone = 'down' | 'up' | 'flat';
/**
 * 가격 판단 (기록한 가격만으로): 살 만한지 한 줄 판정 + 평균 대비·최근 추세·가격 범위 안 위치.
 * 가격이 한 번도 안 바뀐 상품은 없음 (판단할 거리가 없음).
 */
export function priceInsight(
  p: Product,
  s: PriceStats,
): { tags: { text: string; tone: Tone }[]; lines: { text: string; tone: Tone }[]; vsAvg: number } | undefined {
  const hist = [...p.history].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  if (hist.length < 2 || s.high.price === s.low.price || !s.avg) return undefined;
  const cur = p.currentPrice;
  const pct = (a: number, b: number) => Math.round(((a - b) / b) * 1000) / 10;
  const tags: { text: string; tone: Tone }[] = [];
  const lines: { text: string; tone: Tone }[] = [];

  // 평균 대비
  const vsAvg = pct(cur, s.avg);
  lines.push(
    Math.abs(vsAvg) < 1
      ? { text: `지금 가격은 기록한 평균 ${won(s.avg)}과 비슷해요.`, tone: 'flat' }
      : { text: `지금 가격은 기록한 평균 ${won(s.avg)}보다 ${Math.abs(vsAvg)}% ${vsAvg < 0 ? '낮아요' : '높아요'}.`, tone: vsAvg < 0 ? 'down' : 'up' },
  );

  // 최근 추세: 2주 전 가격과 비교 (기록이 2주가 안 되면 첫 기록과)
  const ago = Date.now() - 14 * DAY;
  const spanDays = (Date.now() - Date.parse(hist[0].observedAt)) / DAY;
  const longEnough = Date.parse(hist[0].observedAt) <= ago;
  let base = hist[0].price;
  if (longEnough) for (const h of hist) if (Date.parse(h.observedAt) <= ago) base = h.price;
  const since = longEnough ? '2주 전' : `첫 기록(${md(hist[0].observedAt)})`;
  const sinceShort = longEnough ? '2주 전' : `${md(hist[0].observedAt)} 첫 기록`;
  const tr = pct(cur, base);
  // 기록이 1주가 안 되면 추세는 말하지 않음 (며칠치로 '추세'라고 하면 과장)
  if (spanDays < 7) {
    // 추세 생략
  } else if (tr <= -3) {
    tags.push({ text: '최근 하락 추세', tone: 'down' });
    lines.push({ text: `${since}보다 ${Math.abs(tr)}% 내렸어요 (${won(base)} → ${won(cur)}).`, tone: 'down' });
  } else if (tr >= 3) {
    tags.push({ text: '최근 상승 추세', tone: 'up' });
    lines.push({ text: `${since}보다 ${tr}% 올랐어요 (${won(base)} → ${won(cur)}).`, tone: 'up' });
  } else lines.push({ text: `${sinceShort}과 거의 같은 가격이에요.`, tone: 'flat' });

  // 기록한 가격 범위 안 위치
  const range = `${s.low.price.toLocaleString('ko-KR')}~${won(s.high.price)}`;
  if (s.pos <= 33) {
    if (cur > s.low.price) tags.push({ text: '저가 구간', tone: 'down' }); // 최저가면 판정과 겹쳐서 생략
    lines.push({ text: `기록한 가격(${range}) 중 낮은 쪽이에요.`, tone: 'down' });
  } else if (s.pos >= 67) {
    tags.push({ text: '고가 구간', tone: 'up' });
    lines.push({ text: `기록한 가격(${range}) 중 높은 쪽이에요.`, tone: 'up' });
  } else lines.push({ text: `기록한 가격(${range}) 중 중간쯤이에요.`, tone: 'flat' });

  // 한 줄 판정 — 최저가가 아니어도 평균보다 싸거나 낮은 쪽이면 '살 만한 가격'
  tags.unshift(
    cur <= s.low.price
      ? { text: '지금 최저가', tone: 'down' }
      : s.pos <= 35 || vsAvg <= -3
        ? { text: '살 만한 가격', tone: 'down' }
        : s.pos >= 70 && vsAvg >= 3
          ? { text: '기다려 볼 만해요', tone: 'up' }
          : { text: '보통 가격', tone: 'flat' },
  );
  return { tags, lines, vsAvg };
}
