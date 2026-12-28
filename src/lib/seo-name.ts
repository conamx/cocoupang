/**
 * 검색 결과 제목용 짧은 상품명 (12/23). 판매자가 붙인 광고 문구·괄호를 빼고 같은 단어 반복을 없앤 뒤
 * 24자 안쪽에서 단어 단위로 자름 → 제목 뒤쪽의 '최저가 ○원'이 모바일 검색 결과에서도 잘리지 않게.
 */
// 대괄호 안이 이런 문구면 통째로 빼고, 아니면(브랜드 등) 괄호만 벗김
const JUNK = /로켓|쿠팡|특가|무료배송|당일|홈쇼핑|\d\+\d|\d+%|단독|한정|증정|사은품|신상|NEW|HOT|BEST|베스트|빠른배송|정품|할인|이벤트|\d+위/i;
const PROMO = /(^|\s)(\d\+\d(\+\d)?|TV\s*홈쇼핑\s*\d*위?|홈쇼핑\s*\d*위?|무료배송|당일\s*(발송|출고)|특가|사은품\s*증정|사은품|증정|BEST|베스트)(?=\s|$)/gi;

export function seoName(name: string, max = 24): string {
  let s = (name.split(',')[0] || name)
    .replace(/\[([^\]]*)\]|【([^】]*)】/g, (_, a, b) => (JUNK.test(a ?? b) ? ' ' : ` ${a ?? b} `))
    .replace(/\([^)]*\)|<[^>]*>/g, ' ') // 소괄호 안 (용량·구성 등)
    .replace(/^[^[\]]*\]/, ' ') // 앞쪽 짝 잃은 '…]' (예: '1초 퀵폴딩] 의자')
    .replace(/[[(【<].*$/, ' ') // 뒤쪽 짝 잃은 '[…'
    .replace(PROMO, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const seen = new Set<string>();
  s = s.split(' ').filter((w) => !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).join(' ');
  if (s.length < 4) s = (name.split(',')[0] || name).trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const sp = cut.lastIndexOf(' ');
  return (sp >= max * 0.6 ? cut.slice(0, sp) : s.slice(0, max)).trim();
}

/**
 * 12/28: 상품 페이지 큰 제목(H1)용 — 네이버가 상품 페이지 제목으로 H1 을 골라 씀. 쿠팡 이름 앞뒤의 짝 잃은 괄호 조각만 뺌
 * ('1초 퀵폴딩] 항공 등급…' → '항공 등급…'). 1+1·용량 같은 정보는 그대로.
 */
export function displayName(name: string): string {
  const s = name
    .replace(/^[^[\]【】]{1,20}[\]】]\s*/, '')
    .replace(/\s*[[【][^\]】]*$/, '')
    .trim();
  return s.length >= 4 ? s : name;
}
