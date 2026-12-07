import { site } from '@/lib/site';
import { getCategoryCounts } from '@/lib/data';
import { PRODUCTS_PER_SITEMAP, indexXml } from '@/lib/sitemap';

// 사이트맵 목록: 상품 수만 세서 묶음 주소를 나열 (가벼운 조회라 매번 새로 — 빌드 때 빈 목록이 박히지 않게)
export const dynamic = 'force-dynamic';

export async function GET() {
  const total = Object.values(await getCategoryCounts()).reduce((a, b) => a + b, 0);
  const n = Math.ceil(total / PRODUCTS_PER_SITEMAP);
  const locs = Array.from({ length: n + 1 }, (_, i) => `${site.url}/sitemap/${i}.xml`);
  return new Response(indexXml(locs), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
