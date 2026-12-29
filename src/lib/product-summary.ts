import type { Product } from '@/lib/types';
import { won } from '@/lib/format';
import { displayName } from '@/lib/seo-name';

/**
 * 상품 페이지용 설명글·FAQ 자동 생성 (가격 기록 기반, 외부 API 없음).
 * 상품마다 숫자·날짜가 달라 페이지별로 다른 본문이 만들어집니다 — 검색엔진의 '빈 페이지' 판정 방지용.
 */

const kDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
};

// 받침에 따라 은/는 (상품명이 영문·숫자로 끝나면 '은(는)')
function eunNeun(word: string): string {
  const c = word.trim().slice(-1);
  const code = c.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return '은(는)';
  return code % 28 ? '은' : '는';
}

const pct = (a: number, b: number) => Math.round(((a - b) / b) * 1000) / 10;

export type Faq = { q: string; a: string };

/** 질문용 짧은 상품명: 첫 쉼표 앞, 괄호 제거, 앞 4단어·24자 이내 ("AMD 라이젠5 5세대 7500F") */
export function shortName(name: string): string {
  const base = name.split(',')[0].replace(/[(\[][^)\]]*[)\]]/g, ' ').replace(/\s+/g, ' ').trim() || name;
  let out = '';
  for (const w of base.split(' ').slice(0, 4)) {
    if (out && (out + ' ' + w).length > 24) break;
    out = out ? `${out} ${w}` : w;
  }
  return out || base.slice(0, 24);
}

// 상품마다 고정으로 다른 문장을 고르기 위한 간단한 해시 (같은 상품은 항상 같은 문장)
function pick<T>(list: T[], seed: string, salt: number): T {
  let h = salt;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

/**
 * 상품 소개 칸 해석: 본문 + 상품별 FAQ.
 * 소개 칸에 "Q. 질문" / "A. 답" 줄을 쓰면 '자주 묻는 질문'으로 들어감 (매크로 AI·관리자 공용 형식)
 */
export function splitDescription(desc?: string): { intro: string; faq: Faq[] } {
  const intro: string[] = [];
  const faq: Faq[] = [];
  let cur: Faq | undefined;
  for (const raw of (desc ?? '').split(/\n/)) {
    const line = raw.trim();
    const q = line.match(/^Q\s*[.:)]\s*(.+)$/i);
    const a = line.match(/^A\s*[.:)]\s*(.+)$/i);
    if (q) {
      cur = { q: q[1].trim(), a: '' };
      faq.push(cur);
    } else if (a && cur) {
      cur.a = a[1].trim();
    } else if (line && cur && cur.a) {
      cur.a += ' ' + line; // 답이 여러 줄
    } else if (line && !cur) {
      intro.push(line);
    }
  }
  return { intro: intro.join('\n'), faq: faq.filter((f) => f.q && f.a).slice(0, 5) };
}

export function productSummary(p: Product): { intro: string; paragraphs: string[]; faq: Faq[]; meta: string } {
  const custom = splitDescription(p.description);
  const hist = [...p.history].sort((a, b) => a.observedAt.localeCompare(b.observedAt));
  const n = hist.length;
  const first = hist[0];
  const lowPoint = hist.reduce<(typeof hist)[number] | undefined>((m, h) => (!m || h.price < m.price ? h : m), undefined);
  const avg = n ? Math.round(hist.reduce((s, h) => s + h.price, 0) / n / 10) * 10 : p.currentPrice;
  const atLowest = p.currentPrice <= p.lowestPrice;
  const overLow = p.currentPrice - p.lowestPrice;
  const vsAvg = n >= 2 ? pct(p.currentPrice, avg) : 0;

  const paragraphs: string[] = [];
  paragraphs.push(
    `${p.name}${eunNeun(p.name)} 쿠팡 ${p.categoryLabel} 카테고리 상품으로, ${kDate(p.updatedAt)} 확인한 가격은 ${won(p.currentPrice)}입니다.` +
      (p.isRocket ? ' 로켓배송 상품이라 주문 다음 날 받아볼 수 있어요.' : ''),
  );

  if (n >= 2 && first) {
    paragraphs.push(
      `셰어인포는 ${kDate(first.observedAt)}부터 이 상품의 가격을 ${n}회 기록했습니다. ` +
        `이 기간 최저가는 ${won(p.lowestPrice)}${lowPoint ? `(${kDate(lowPoint.observedAt)})` : ''}, ` +
        `최고가는 ${won(p.highestPrice)}, 평균 가격은 약 ${won(avg)}이에요.`,
    );
    paragraphs.push(
      atLowest
        ? `지금 가격은 기록된 가격 중 가장 낮은 역대 최저가입니다. 평소보다 저렴할 때라 필요하다면 지금 구매하는 걸 추천해요.`
        : `지금 가격은 역대 최저가보다 ${won(overLow)} 높고, 평균 가격보다 ${Math.abs(vsAvg)}% ${vsAvg > 0 ? '비싼' : vsAvg < 0 ? '싼' : '비슷한'} 수준이에요. ` +
            (vsAvg > 0 ? '급하지 않다면 가격이 내려갈 때까지 기다려 보는 것도 방법입니다.' : '평소 가격과 비교하면 나쁘지 않은 가격이에요.'),
    );
  } else {
    paragraphs.push(
      `이 상품은 최근 가격 추적을 시작해 아직 기록이 많지 않아요. 가격이 확인될 때마다 아래 그래프와 이력에 쌓이며, 기록이 쌓이면 지금 가격이 싼지 비싼지 비교해 드립니다.`,
    );
  }
  paragraphs.push(
    `쿠팡 가격은 할인 쿠폰·재고·판매자에 따라 수시로 바뀌므로, 구매 전 쿠팡 상품 페이지에서 최종 가격을 꼭 확인하세요.`,
  );

  const sn = shortName(displayName(p.name)); // FAQ 질문에 '1초 퀵폴딩]' 같은 조각이 남지 않게 (주소용 shortName 은 그대로)
  const priceFaq: Faq[] = [
    {
      q: pick(
        [`${sn}, 지금 사도 될까요?`, `${sn} 지금 구매해도 괜찮을까요?`, `${sn} 지금 가격, 싼 편인가요?`, `${sn} 언제 사는 게 좋을까요?`],
        p.id,
        1,
      ),
      a:
        n < 2
          ? `아직 가격 기록이 적어 비교가 어려워요. 현재 가격은 ${won(p.currentPrice)}이며, 앞으로 쌓이는 가격 추이를 참고해 주세요.`
          : atLowest
            ? `네. 현재 ${won(p.currentPrice)}으로 셰어인포가 기록한 역대 최저가예요.`
            : `현재 ${won(p.currentPrice)}으로 역대 최저가(${won(p.lowestPrice)})보다 ${won(overLow)} 높아요. ${vsAvg > 0 ? '가격 하락을 기다려 보는 것을 추천해요.' : '평균보다는 저렴한 편이에요.'}`,
    },
    {
      q: pick([`${sn} 역대 최저가는 얼마인가요?`, `${sn} 가장 쌌을 때 가격은요?`, `${sn} 최저가 기록이 궁금해요`], p.id, 2),
      a: `셰어인포 기록 기준 역대 최저가는 ${won(p.lowestPrice)}${lowPoint && n >= 2 ? `(${kDate(lowPoint.observedAt)})` : ''}이고, 최고가는 ${won(p.highestPrice)}입니다.`,
    },
    {
      q: pick(['가격은 얼마나 자주 업데이트되나요?', '가격 정보는 언제 갱신되나요?'], p.id, 3),
      a: '쿠팡 가격을 확인할 때마다 기록하며, 같은 날 여러 번 확인해도 하루 한 건으로 남깁니다. 기록은 그래프와 가격 이력에 바로 반영돼요.',
    },
  ];

  // 상품별 질문이 있으면 가격 질문은 '지금 사도 될까요' 1개만
  const faq: Faq[] = custom.faq.length ? [...custom.faq, priceFaq[0]] : priceFaq;
  // 쿠팡 이용자가 자주 헷갈리는 부분 — 표시 가격 기준
  faq.push({
    q: '쿠폰이나 카드 할인까지 들어간 가격인가요?',
    a: '쿠팡 상품 페이지에 표시된 판매가 기준이라 쿠폰·카드 할인은 빠져 있어요. 결제 직전 금액은 쿠팡에서 한 번 더 확인하세요.',
  });

  // 검색 결과 설명: 상품 소개가 있으면 첫 문장 + 가격, 없으면 가격 위주
  const intro = custom.intro.replace(/\s+/g, ' ').trim();
  if (intro) {
    const firstSentence = intro.match(/^.{20,110}?[.!?。](\s|$)/)?.[0]?.trim() ?? intro.slice(0, 100);
    return {
      intro: custom.intro,
      paragraphs,
      faq,
      meta: `${firstSentence} 쿠팡 현재가 ${won(p.currentPrice)}, 역대 최저가 ${won(p.lowestPrice)} — 가격 변동 추이를 확인하세요.`,
    };
  }
  const meta =
    `${p.name} 쿠팡 현재가 ${won(p.currentPrice)}, 역대 최저가 ${won(p.lowestPrice)}.` +
    (n >= 2 ? ` ${n}회 가격 기록으로 본 가격 변동 추이와 구매 타이밍을 확인하세요.` : ' 가격 변동 추이를 확인하세요.');

  return { intro: custom.intro, paragraphs, faq, meta };
}
