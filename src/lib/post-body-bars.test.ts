import assert from 'node:assert/strict';
import { parseBody } from './post-import';
const b = parseBody('글\n\n[막대:요일별 하락|월요일=4,828=9.5%|화요일=4977|잘못=abc]\n\n끝');
assert.deepEqual(b[1], { t: 'bars', title: '요일별 하락', rows: [{ label: '월요일', value: 4828, note: '9.5%' }, { label: '화요일', value: 4977, note: '' }] });
assert.equal(b.length, 3);
console.log('bars ok');
