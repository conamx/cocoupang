import type { PricePoint } from '@/lib/types';
import { ChartHover, type HoverPoint } from '@/components/ChartHover';

/**
 * 가격 그래프 (서버에서 그리는 SVG, 마우스·터치로 날짜별 가격을 보는 층만 ChartHover). 가격은 하루 동안 그대로라 계단형 선.
 *   mini    — 가격 카드 안에 들어가는 작은 선 (글자 없음)
 *   compact — 모바일용 비율 (글자가 작아지지 않게)
 */
export function PriceChart({
  history,
  avg,
  compact,
  mini,
  current,
}: {
  history: PricePoint[];
  avg?: number;
  compact?: boolean;
  mini?: boolean;
  /** 지금 가격과 확인 시각 — 기록이 하루뿐이거나 가격이 그대로여도 '오늘까지' 선을 이어 그림 */
  current?: { price: number; at: string };
}) {
  // 하루에 여러 번 바뀐 날은 그날 마지막 가격 하나로 (한국 날짜 기준) → 세로로 튀는 선 없이 날짜별로
  const byDay = new Map<string, PricePoint>();
  for (const p of [...history].sort((a, b) => a.observedAt.localeCompare(b.observedAt))) {
    byDay.set(new Date(new Date(p.observedAt).getTime() + 9 * 3600_000).toISOString().slice(0, 10), p);
  }
  const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  // 마지막 기록 이후에 확인한 가격이 있으면 그 날짜까지 선을 이어 줌 (같은 가격이 계속돼도 '유지'가 보이게)
  // 12/23: 같은 날 더 늦게 확인한 가격이 다르면 그 시각에 한 칸 더 (오늘 새벽 골드박스 6,800원 → 낮 11,940원인데 '지금 6,800'으로 보였음)
  let tail: PricePoint | null = null;
  if (current) {
    const last = [...byDay.values()].pop();
    if (!last || kst(current.at) > kst(last.observedAt)) byDay.set(kst(current.at), { price: current.price, observedAt: current.at });
    else if (Date.parse(current.at) > Date.parse(last.observedAt) && current.price !== last.price) tail = { price: current.price, observedAt: current.at };
  }
  const data = [...byDay.values()];
  if (tail) data.push(tail);
  if (data.length === 0) return null;
  // 기록이 하루뿐이면 같은 가격으로 가로선 (오늘 처음 기록된 상품)
  if (data.length === 1) data.unshift({ ...data[0], observedAt: new Date(new Date(data[0].observedAt).getTime() - 3600_000).toISOString() });
  const w = mini ? 400 : compact ? 380 : 640;
  const h = mini ? 64 : compact ? 200 : 210;
  const padL = mini ? 4 : 8;
  const padR = mini ? 6 : 8;
  const padT = mini ? 6 : 24;
  const padB = mini ? 6 : 24;
  const id = mini ? 'pcm' : compact ? 'pcc' : 'pcd';

  const prices = data.map((p) => p.price);
  let lo = Math.min(...prices);
  let hi = Math.max(...prices);
  if (lo === hi) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * (mini ? 0.08 : 0.2);
  lo -= pad;
  hi += pad;

  const t0 = new Date(data[0].observedAt).getTime();
  const t1 = new Date(data[data.length - 1].observedAt).getTime();
  const X = (iso: string) => padL + (w - padL - padR) * (t1 === t0 ? 0.5 : (new Date(iso).getTime() - t0) / (t1 - t0));
  const Y = (v: number) => padT + (h - padT - padB) * (1 - (v - lo) / (hi - lo));
  const pts = data.map((p) => ({ x: X(p.observedAt), y: Y(p.price), ...p }));

  let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) d += `H${pts[i].x.toFixed(1)}V${pts[i].y.toFixed(1)}`;
  const end = pts[pts.length - 1];

  // 같은 값이면 가장 최근 지점
  const mn = pts.reduce((a, p) => (p.price <= a.price ? p : a));
  const mx = pts.reduce((a, p) => (p.price >= a.price ? p : a));
  const labelX = (x: number) => Math.min(Math.max(x, 44), w - 44);
  // 날짜 눈금: 기간을 고르게 나눠 4~6개 (기록이 띄엄띄엄해 보이지 않게). 한국 날짜, 같은 날짜는 한 번만
  const md = (t: number) => {
    const [, m, dd] = kst(new Date(t).toISOString()).split('-');
    return `${+m}/${+dd}`;
  };
  // 12/23: 매주 월요일(한국 0시)에 눈금+세로 보조선 — 고르게 나누면 8·9일 간격이 섞여 읽기 어려웠음. 주가 많으면 2·3주 간격
  const k0 = new Date(t0 + 9 * 3600_000);
  let mon = Date.UTC(k0.getUTCFullYear(), k0.getUTCMonth(), k0.getUTCDate()) - ((k0.getUTCDay() + 6) % 7) * DAY - 9 * 3600_000;
  if (mon < t0) mon += 7 * DAY;
  const weeks: number[] = [];
  for (let t = mon; t <= t1; t += 7 * DAY) weeks.push(t);
  const step = Math.ceil(weeks.length / (compact ? 4 : 7));
  const weekly = weeks.length >= 2;
  const n = Math.max(1, Math.min(compact ? 3 : 5, Math.round((t1 - t0) / DAY)));
  const ticks = weekly
    ? weeks.filter((_, i) => i % step === 0).map((t) => [md(t), t] as [string, number])
    : [...new Map(Array.from({ length: n + 1 }, (_, i) => t0 + ((t1 - t0) * i) / n).map((t) => [md(t), t])).entries()];
  // 가장 쌌던 가격 (가격이 한 번이라도 바뀐 상품만) — 툴팁에 '최저'
  const lowest = mn.price !== mx.price ? mn.price : null;
  // 12/23: 점은 '지금'(파랑)과 가장 최근 최저(빨강) 둘만, 숫자는 최저·최고·지금·평균만 — 최저·최고로 갈 때마다 점을 찍으니 어지러웠음
  const won = (v: number) => v.toLocaleString('ko-KR');
  const endIsLow = lowest !== null && mn === end;
  const endIsHigh = lowest !== null && mx === end;
  const endLabel = `${endIsLow ? '최저 · ' : endIsHigh ? '최고 · ' : ''}지금 ${won(end.price)}`;
  // 지금 가격 글씨는 점 아래(자리 없거나 최저 글씨와 겹치면 위)
  const endBelow = end.y + 18 < h - padB + 4 && !(lowest !== null && !endIsLow && end.x - mn.x < 90 && mn.y > end.y - 20);

  // 12/23: 글씨는 SVG 가 아니라 HTML 로 (SVG 글씨는 그래프 크기에 따라 늘었다 줄었다 하고 윈도우에서 흐릿·삐뚤게 보였음)
  type Label = { x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string; cls: string };
  const labels: Label[] = [];
  if (!mini) {
    if (avg !== undefined && avg > lo && avg < hi) labels.push({ x: padL + 2, y: Y(avg) - 4, anchor: 'start', text: `평균 ${won(Math.round(avg))}`, cls: 'text-[11px] text-gray-400' });
    if (lowest !== null && !endIsLow) labels.push({ x: labelX(mn.x), y: mn.y + 19, anchor: 'middle', text: `최저 ${won(mn.price)}`, cls: 'text-[13px] font-bold text-red-500' });
    if (lowest !== null && !endIsHigh) labels.push({ x: labelX(mx.x), y: mx.y - 9, anchor: 'middle', text: `최고 ${won(mx.price)}`, cls: 'text-[13px] font-bold text-gray-700 dark:text-gray-200' });
    labels.push({ x: w - padR, y: endBelow ? end.y + 19 : end.y - 9, anchor: 'end', text: endLabel, cls: `text-[13px] font-bold ${endIsLow ? 'text-red-500' : 'text-blue-600 dark:text-blue-400'}` });
    ticks.forEach(([label, t], i) => {
      const x = X(new Date(t).toISOString());
      const anchor = weekly ? (x < 20 ? 'start' : x > w - 20 ? 'end' : 'middle') : i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle';
      labels.push({ x, y: h - 5, anchor, text: label, cls: 'text-[11px] text-gray-400' });
    });
  }

  const svg = (
    <svg viewBox={`0 0 ${w} ${h}`} className={mini ? 'w-full' : 'block w-full'} role="img" aria-label="날짜별 쿠팡 판매가 그래프">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
        </linearGradient>
      </defs>
      {!mini &&
        weekly &&
        ticks.map(([label, t]) => (
          <line key={`g${label}`} x1={X(new Date(t).toISOString())} x2={X(new Date(t).toISOString())} y1={padT} y2={h - padB} className="stroke-gray-200 dark:stroke-gray-800" strokeWidth={1} />
        ))}
      <path d={`${d}V${h - padB}H${pts[0].x.toFixed(1)}Z`} fill={`url(#${id})`} />
      {!mini && avg !== undefined && avg > lo && avg < hi && (
        <>
          <line x1={padL} x2={w - padR} y1={Y(avg)} y2={Y(avg)} className="stroke-gray-300 dark:stroke-gray-600" strokeDasharray="3 4" strokeWidth={1} />
        </>
      )}
      <path d={d} fill="none" className="stroke-blue-600 dark:stroke-blue-400" strokeWidth={mini ? 2 : 2.2} strokeLinejoin="round" />
      {!mini && lowest !== null && !endIsLow && <circle cx={mn.x} cy={mn.y} r={4.5} className="fill-red-500 stroke-white dark:stroke-gray-950" strokeWidth={1.5} />}
      <circle cx={end.x} cy={end.y} r={mini ? 3.5 : 5} className={endIsLow && !mini ? 'fill-red-500 stroke-white dark:stroke-gray-950' : 'fill-blue-600 stroke-white dark:fill-blue-400 dark:stroke-gray-950'} strokeWidth={mini ? 0 : 1.5} />
    </svg>
  );
  if (mini) return svg;
  return (
    <div className="relative select-none">
      {svg}
      {labels.map((l) => (
        <span
          key={l.text}
          className={`pointer-events-none absolute whitespace-nowrap leading-none tabular-nums [text-shadow:0_0_3px_#fff,0_0_3px_#fff] dark:[text-shadow:0_0_3px_#030712,0_0_3px_#030712] ${l.cls}`}
          style={{ left: `${(l.x / w) * 100}%`, top: `${(l.y / h) * 100}%`, transform: `translate(${l.anchor === 'start' ? '0' : l.anchor === 'middle' ? '-50%' : '-100%'}, -80%)` }}
        >
          {l.text}
        </span>
      ))}
      <ChartHover points={dailyPoints(tail ? new Map([...byDay, [kst(tail.observedAt), tail]]) : byDay, X, Y, padL, w - padR).map((p) => ({ ...p, x: (p.x / w) * 100, y: (p.y / h) * 100, low: p.price === lowest }))} plot={{ top: (padT / h) * 100, bottom: ((h - padB) / h) * 100 }} />
    </div>
  );
}

const DAY = 86_400_000;
/**
 * 첫 기록일부터 마지막 날까지 하루 하나씩 (기록 없는 날은 전날 가격 그대로 — 계단선과 같은 값).
 * 기록 있는 날은 그 기록 위치, 없는 날은 그날 정오(한국) 위치.
 */
export function dailyPoints(
  byDay: Map<string, PricePoint>,
  X: (iso: string) => number,
  Y: (v: number) => number,
  xMin: number,
  xMax: number,
): HoverPoint[] {
  const keys = [...byDay.keys()];
  if (keys.length === 0) return [];
  const out: HoverPoint[] = [];
  let prev: number | null = null;
  for (let t = Date.parse(keys[0]); t <= Date.parse(keys[keys.length - 1]); t += DAY) {
    const day = new Date(t).toISOString().slice(0, 10);
    const rec = byDay.get(day);
    const price: number = rec ? rec.price : prev!;
    const x = X(rec ? rec.observedAt : `${day}T03:00:00Z`);
    const dt = new Date(t);
    out.push({
      x: Math.min(Math.max(x, xMin), xMax),
      y: Y(price),
      label: `${dt.getUTCMonth() + 1}월 ${dt.getUTCDate()}일 (${'일월화수목금토'[dt.getUTCDay()]})`,
      price,
      diff: prev === null ? 0 : price - prev,
    });
    prev = price;
  }
  return out;
}
