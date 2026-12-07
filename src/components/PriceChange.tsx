import { dayChange, won } from '@/lib/format';

// 전일대비 상승/하락 표시 — 상승 빨강 ▲, 하락 파랑 ▼ (국내 증권 표기 관례)
export function PriceChange({
  currentPrice,
  prevPrice,
  withAmount,
  className = '',
}: {
  currentPrice: number;
  prevPrice?: number;
  withAmount?: boolean;
  className?: string;
}) {
  const rate = dayChange({ currentPrice, prevPrice });
  if (rate === null) return null;
  if (rate === 0) return null; // 변동 없음은 표시 안 함 (카드마다 '0%'가 반복돼 정보 없이 눈만 어지러웠음)
  const up = rate > 0;
  const diff = Math.abs(currentPrice - (prevPrice ?? currentPrice));
  return (
    <span className={`${up ? 'text-red-500' : 'text-blue-600 dark:text-blue-400'} ${className}`}>
      {up ? '▲' : '▼'}
      {withAmount && ` ${won(diff)} `}
      {withAmount ? `(${Math.abs(rate)}%)` : `${Math.abs(rate)}%`}
    </span>
  );
}
