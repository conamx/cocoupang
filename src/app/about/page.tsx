import type { Metadata } from 'next';
import Link from 'next/link';
import { site } from '@/lib/site';
import { getSiteStats } from '@/lib/data';

export const revalidate = 3600;

export const metadata: Metadata = {
  title: '셰어인포 소개',
  description: '셰어인포가 어떤 서비스인지, 쿠팡 가격을 어떻게 기록하고 보여주는지 설명합니다.',
  alternates: { canonical: '/about' },
};

export default async function AboutPage() {
  const st = await getSiteStats().catch(() => null);
  const n = (v: number) => v.toLocaleString('ko-KR');
  return (
    <article className="prose-body mx-auto max-w-2xl text-[15px] text-gray-800 dark:text-gray-200">
      <h1 className="text-2xl font-bold">셰어인포 소개</h1>
      <p>
        {site.name}는 쿠팡 상품의 가격을 날마다 기록해서, 지금 가격이 싼 편인지 비싼 편인지 한눈에 보여주는
        가격 기록 서비스입니다. 2026년 11월부터 생활용품, 식품, 가전, 패션 등 여러 분야의 상품 가격을 모으고 있어요.
      </p>

      {st && st.products > 0 && (
        <>
          <h2>지금 모으고 있는 데이터</h2>
          <ul>
            <li>가격을 추적 중인 쿠팡 상품: <strong>{n(st.products)}개</strong></li>
            <li>지금까지 쌓인 가격 기록: <strong>{n(st.history)}건</strong></li>
            <li>최근 24시간 안에 가격을 다시 확인한 상품: <strong>{n(st.checked)}개</strong></li>
          </ul>
          <p>숫자는 한 시간마다 실제 데이터로 자동으로 바뀝니다. 가격 하락 알림 기능은 아직 없고, 관심 상품은 찜하기로 모아 볼 수 있어요.</p>
        </>
      )}

      <h2>왜 만들었나요</h2>
      <p>
        쿠팡 가격은 판매자, 재고, 행사에 따라 하루에도 여러 번 바뀝니다. 그래서 지금 보이는 가격만으로는 싸게 사는
        건지 알기 어렵습니다. 같은 상품의 지난 가격을 그래프로 보면 &quot;지금 살지, 조금 기다릴지&quot;를 훨씬 쉽게
        정할 수 있어서 이 서비스를 만들었습니다.
      </p>

      <h2>가격은 어떻게 모으나요</h2>
      <ul>
        <li>쿠팡 파트너스가 공식으로 제공하는 상품 정보(API)로 가격을 확인합니다. 쿠팡 사이트를 몰래 긁어 오지 않아요.</li>
        <li>사람들이 많이 보는 상품은 하루 안에, 나머지 상품도 며칠 간격으로 다시 확인합니다.</li>
        <li>가격이 바뀌면 그 시각과 가격을 기록하고, 역대 최저가, 평균가, 최고가를 계산합니다.</li>
        <li>가격은 쿠팡에 표시된 판매가 기준입니다. 쿠폰, 카드 할인, 와우 회원 할인은 들어 있지 않아요.</li>
      </ul>

      <h2>무엇을 볼 수 있나요</h2>
      <ul>
        <li>상품별 가격 그래프와 역대 최저가, 평균가, 최고가</li>
        <li>지금 역대 최저가인 상품, 최근 가격이 크게 내린 상품 모음</li>
        <li>
          가격 기록으로 직접 분석한 <Link href="/blog">정보 글</Link> (언제 사면 좋은지, 어떤 품목이 가격이 자주
          바뀌는지 등)
        </li>
      </ul>

      <h2>수익과 광고</h2>
      <p>
        {site.name}는 회원가입 없이 무료로 쓸 수 있습니다. 상품 링크를 통해 쿠팡에서 구매하면 쿠팡 파트너스 활동으로
        일정 수수료를 받을 수 있으며, 이 수익으로 서버를 운영합니다. 수수료가 있어도 구매하시는 가격은 똑같습니다.
      </p>

      <h2>운영과 문의</h2>
      <p>
        {site.name}는 개인이 운영하는 서비스입니다. 가격 오류, 판매 종료된 상품, 제휴 문의는{' '}
        <Link href="/contact">문의하기</Link> 페이지의 이메일로 보내 주세요.
      </p>
    </article>
  );
}
