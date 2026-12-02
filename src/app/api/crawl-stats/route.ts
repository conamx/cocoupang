import { readFile } from 'node:fs/promises';

// 검색 봇 방문 요약 (오라클 서버의 자동 배포 스크립트가 1시간마다 /var/lib/shareinfo/crawl.json 에 씀).
// 봇 이름별 방문 수·응답 코드·최근 네이버 방문 주소만 — 개인정보 없음. robots.txt 에서 /api/ 는 수집 제외.
export const dynamic = 'force-dynamic';

export async function GET() {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
  const read = (f: string) => readFile(`/var/lib/shareinfo/${f}`, 'utf8').catch(() => null);
  const [stats, err] = await Promise.all([read('crawl.json'), read('caddy-log-error.txt')]);
  if (stats) return new Response(stats, { headers });
  return new Response(JSON.stringify({ 상태: err ? '접속 기록 켜기 실패' : '아직 요약 없음 (접속 기록을 켠 뒤 1시간 안에 생김)', 오류: err ?? undefined }), { headers });
}
