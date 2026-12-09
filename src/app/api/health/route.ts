import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { db, withDbTimeout } from '@/db/client';

// 서버 상태 점검 (오라클 서버의 자동 점검이 5분마다 부름): DB 까지 실제로 다녀오는지 확인.
// 응답이 없거나 503 이면 서버 쪽 스크립트가 사이트를 재시작함.
export const dynamic = 'force-dynamic';

// 12/9: 지금 돌고 있는 배포 (커밋 앞 7자리, GitHub 빌드를 받아 썼으면 1) — 배포 스크립트가 남기는 파일
const read = (f: string) => { try { return readFileSync(f, 'utf8').trim(); } catch { return undefined; } };
const deploy = { sha: read('.deployed_sha')?.slice(0, 7), prebuilt: read('.prebuilt') };

export async function GET() {
  if ((process.env.DATA_SOURCE ?? 'seed') !== 'db') return Response.json({ ok: true, db: 'seed' });
  const t = Date.now();
  try {
    await withDbTimeout(db().execute(sql`select 1`), 'health', 10000);
    return Response.json({ ok: true, ms: Date.now() - t, ...deploy }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ ok: false, ms: Date.now() - t }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
