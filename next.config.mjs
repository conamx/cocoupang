/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'Strict-Transport-Security', value: 'max-age=15552000' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      // 관리자 화면을 남의 페이지 안에 몰래 띄우지 못하게
      { source: '/admin', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
    ];
  },
  // 빌드 중 DB 를 읽는 페이지가 느릴 때 바로 실패하지 않게 (기본 60초)
  staticPageGenerationTimeout: 180,
  // 예전 ?cat= 주소 → 정적 카테고리 페이지 (엣지 리다이렉트라 함수 실행 없음)
  async redirects() {
    return [
      {
        source: '/coupang',
        has: [{ type: 'query', key: 'cat', value: '(?<cat>[a-z0-9]+)' }],
        destination: '/coupang/category/:cat',
        permanent: true,
      },
      // 커뮤니티 핫딜 기능을 없앰 → 예전 핫딜 주소는 홈으로 (검색엔진에 남은 주소가 404 나지 않게)
      { source: '/deal', destination: '/', permanent: true },
      { source: '/deal/:path*', destination: '/', permanent: true },
    ];
  },
  images: {
    // 외부 이미지(쿠팡 CDN, 커뮤니티 썸네일, 자체 CDN) 허용 도메인.
    remotePatterns: [
      { protocol: 'https', hostname: '**.coupangcdn.com' },
      { protocol: 'https', hostname: '**.ppomppu.co.kr' },
      { protocol: 'https', hostname: 'cdn.shareinfo.co.kr' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
    ],
  },
};

export default nextConfig;
