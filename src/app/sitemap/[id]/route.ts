import { pageEntries, productEntries, urlsetXml } from '@/lib/sitemap';

// 예약 발행한 정보글·새 상품이 들어가도록 1시간마다 새로 만듦 (첫 요청 때 생성 → 빌드 때 빈 파일이 박히지 않음)
export const revalidate = 3600;
// 빈 목록 = 빌드 때는 안 만들고, 첫 요청 때 만든 걸 1시간 캐시 (이게 없으면 요청마다 DB 에서 3만 줄을 읽음)
export async function generateStaticParams() {
  return [];
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const m = (await params).id.match(/^(\d+)\.xml$/);
  if (!m) return new Response('Not Found', { status: 404 });
  const n = Number(m[1]);
  const entries = n === 0 ? await pageEntries() : await productEntries(n);
  if (entries.length === 0 && n > 0) return new Response('Not Found', { status: 404 });
  return new Response(urlsetXml(entries), { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
