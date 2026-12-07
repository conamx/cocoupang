/**
 * 사이트맵의 모든 주소를 네이버·빙에 IndexNow 로 한꺼번에 알림 (한 번씩 손으로 실행).
 * 12/1: 11/20~23 서버 장애(503) 때 네이버가 홈을 '접근 불가'로 기록한 뒤 다시 오지 않아 검색에서 빠짐 →
 * 홈·목록·카테고리·품목 페이지를 먼저, 그다음 상품 페이지를 1만 개씩 보내 다시 수집하게 함.
 */
import { submitIndexNow } from '@/lib/sync/indexnow';

export async function indexNowAll() {
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!site) return 'NEXT_PUBLIC_SITE_URL 없음';
  const get = async (u: string) => (await fetch(u, { signal: AbortSignal.timeout(120_000) })).text();
  const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  // /sitemap.xml 은 묶음 목록(12/7부터) → 각 묶음의 주소를 모음
  const xmls = await Promise.all(locs(await get(`${site}/sitemap.xml`)).map(get));
  const paths = xmls
    .flatMap(locs)
    .map((u) => u.replace(/&amp;/g, '&'))
    .filter((u) => u.startsWith(site))
    .map((u) => {
      const p = u.slice(site.length) || '/';
      try {
        return decodeURI(p); // submitIndexNow 가 다시 인코딩함 (두 번 인코딩 방지)
      } catch {
        return p;
      }
    });
  const isProduct = (p: string) => /^\/coupang\/[^/]+-\d+$/.test(p);
  const ordered = [...paths.filter((p) => !isProduct(p)), ...paths.filter(isProduct)];
  const out: string[] = [`사이트맵 ${paths.length}개 (상품 외 ${paths.length - paths.filter(isProduct).length}개 먼저)`];
  for (let i = 0; i < ordered.length; i += 10_000) {
    out.push(await submitIndexNow(ordered.slice(i, i + 10_000)));
    await new Promise((r) => setTimeout(r, 5_000));
  }
  return out.join('\n');
}
