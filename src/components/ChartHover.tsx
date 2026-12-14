'use client';

import { useState } from 'react';

export type HoverPoint = { x: number; y: number; label: string; price: number; diff: number; low?: boolean };

/**
 * 가격 그래프 위에 덮는 투명한 층 — 마우스를 올리거나 손가락으로 누르면 그날 가격을 보여 줌.
 * x, y 는 그래프 너비·높이에 대한 % (SVG 가 비율 그대로 늘어나므로 % 로 맞춤).
 */
export function ChartHover({ points, plot }: { points: HoverPoint[]; plot: { top: number; bottom: number } }) {
  const [i, setI] = useState<number | null>(null);
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100;
    let best = 0;
    for (let k = 1; k < points.length; k++) if (Math.abs(points[k].x - x) < Math.abs(points[best].x - x)) best = k;
    setI(best);
  };
  const p = i === null ? null : points[i];
  return (
    <div
      className="absolute inset-0 cursor-crosshair"
      style={{ touchAction: 'pan-y' }}
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setI(null)}
    >
      {p && (
        <>
          <div
            className="pointer-events-none absolute w-px bg-gray-300 dark:bg-gray-600"
            style={{ left: `${p.x}%`, top: `${plot.top}%`, bottom: `${100 - plot.bottom}%` }}
          />
          <div
            className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-600 shadow dark:border-gray-900 dark:bg-blue-400"
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
          />
          <div
            className="pointer-events-none absolute -top-2 whitespace-nowrap rounded-lg bg-gray-900 px-2.5 py-1.5 text-xs text-white shadow-lg dark:bg-gray-100 dark:text-gray-900"
            style={
              p.x < 25
                ? { left: `${p.x}%` }
                : p.x > 75
                  ? { right: `${100 - p.x}%` }
                  : { left: `${p.x}%`, transform: 'translateX(-50%)' }
            }
          >
            <span className="opacity-70">{p.label}</span> <b className="tabular-nums">{p.price.toLocaleString('ko-KR')}원</b>
            {p.low && <span className="ml-1 rounded bg-red-500 px-1 py-px text-[10px] font-bold text-white">최저</span>}
            {p.diff !== 0 && (
              <span className={`ml-1 font-semibold ${p.diff < 0 ? 'text-sky-300 dark:text-blue-600' : 'text-rose-300 dark:text-rose-600'}`}>
                {p.diff < 0 ? '▼' : '▲'}
                {Math.abs(p.diff).toLocaleString('ko-KR')}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
