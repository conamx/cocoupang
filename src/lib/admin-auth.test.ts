import assert from 'node:assert';
import { isAdmin } from './admin-auth';

process.env.ADMIN_PASSWORD = 'right';
const t = (key: string, ip: string) => isAdmin(new Request('http://x', { headers: { 'x-admin-key': key, 'x-forwarded-for': ip } }));
assert(t('right', '1.1.1.1'));
for (let i = 0; i < 9; i++) assert(!t('wrong', '1.1.1.1'));
assert(t('right', '1.1.1.1')); // 9번까지는 맞으면 통과 + 초기화
for (let i = 0; i < 10; i++) assert(!t('wrong', `9.9.9.${i}, 1.1.1.1`)); // 앞쪽 주소를 꾸며도 같은 사람으로 셈
assert(!t('right', '1.1.1.1')); // 잠김
assert(t('right', '2.2.2.2')); // 다른 사람은 영향 없음
const real = Date.now;
Date.now = () => real() + 16 * 60_000;
assert(t('right', '1.1.1.1')); // 15분 뒤 풀림
Date.now = real;
console.log('admin auth ok');
