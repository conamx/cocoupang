import Link from 'next/link';
import { RemoteImg } from '@/components/RemoteImg';
import type { Product } from '@/lib/types';
import { coupangLink, won } from '@/lib/format';
import { PriceChange } from '@/components/PriceChange';
import { productPath } from '@/lib/product-url';

/** 등록·갱신 3일 이내면 NEW */
const isNew = (iso: string) => Date.now() - new Date(iso).getTime() < 3 * 86_400_000;

export function ProductCard({ product, rank, showRange }: { product: Product; rank?: number; showRange?: boolean }) {
  const atLow = product.currentPrice <= product.lowestPrice && product.highestPrice > product.lowestPrice;
  const href = productPath(product);
  return (
    <div className="pc group">
      <Link href={href} className="pc-media">
        {/* 쿠팡 CDN 이미지를 그대로 사용 — Netlify 이미지 변환/대역폭 크레딧을 쓰지 않음 */}
        <RemoteImg
          src={product.image}
          alt={product.name}
          className="pc-img"
        />
        {rank && (
          <span className="pc-rank">
            {rank}
          </span>
        )}
        <div className="pc-tags">
          {atLow && (
            <span className="pc-tag bg-emerald-600">역대최저</span>
          )}
          {!atLow && product.source === 'goldbox' && (
            <span className="pc-tag bg-amber-500">골드박스</span>
          )}
          {!atLow && product.source !== 'goldbox' && isNew(product.updatedAt) && (
            <span className="pc-tag bg-blue-600">NEW</span>
          )}
        </div>
      </Link>
      <div className="pc-body">
        <div>
        <Link
          href={href}
          className="pc-name"
        >
          {product.name}
        </Link>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
          <span className="pc-price">{won(product.currentPrice)}</span>
          <PriceChange currentPrice={product.currentPrice} prevPrice={product.prevPrice} className="text-xs font-semibold" />
        </p>
        {showRange && product.highestPrice > product.lowestPrice && (
          <p className="text-[11px] text-gray-400">
            가격폭 {won(product.lowestPrice)} ~ {won(product.highestPrice)}
          </p>
        )}
        {product.isRocket && <p className="text-[11px] font-semibold text-blue-600">로켓배송</p>}
        </div>
        <a
          href={coupangLink(product)}
          target="_blank"
          rel="noopener noreferrer nofollow sponsored"
          className="pc-cta"
        >
          쿠팡 최저가 보기 ›
        </a>
      </div>
    </div>
  );
}
