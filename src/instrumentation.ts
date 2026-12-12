import type { Instrumentation } from 'next';

export function register() {}

// 12/12: 'Invalid time value' 오류가 하루 몇 번 나는데 로그에 주소가 없어서 — 오류 난 주소를 한 줄로 남김
// (서버 update.sh 가 "error" 들어간 줄을 /api/crawl-stats 의 사이트 오류 로그로 보여 줌)
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[req-error] ${request.method} ${request.path} (${context.routerKind} ${context.routePath} ${context.renderSource ?? ''} ${context.revalidateReason ?? ''}) ${msg}`.slice(0, 280));
};
