import crypto from 'node:crypto';

// 비밀번호를 계속 찍어 보는 것 막기: 같은 IP 가 15분 안에 10번 틀리면 15분이 지날 때까지 맞는 비밀번호도 거절.
// shortcut: 서버 메모리에만 기억(재시작하면 초기화), 서버를 여러 대로 늘리면 DB 로
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60_000;
const fails = new Map<string, { n: number; until: number }>();

// 관리자 인증: 요청 헤더 x-admin-key 가 환경변수 ADMIN_PASSWORD 와 같아야 함.
export function isAdmin(req: Request): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  const given = req.headers.get('x-admin-key') ?? '';
  if (!expected || !given) return false;
  const ip = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() ?? ''; // 마지막 값 = Caddy 가 직접 본 주소 (앞쪽은 꾸며 보낼 수 있음)
  const now = Date.now();
  const f = fails.get(ip);
  if (f && f.until > now && f.n >= MAX_FAILS) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  if (crypto.timingSafeEqual(a, b)) {
    fails.delete(ip);
    return true;
  }
  if (fails.size > 10_000) fails.clear();
  fails.set(ip, f && f.until > now ? { n: f.n + 1, until: f.until } : { n: 1, until: now + WINDOW_MS });
  return false;
}
