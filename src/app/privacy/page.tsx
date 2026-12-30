import type { Metadata } from 'next';
import Link from 'next/link';
import { site } from '@/lib/site';

export const metadata: Metadata = {
  title: '개인정보처리방침',
  description: '셰어인포가 처리하는 정보의 항목, 목적, 보유 기간과 쿠키·광고, 이용자의 권리를 안내합니다.',
  alternates: { canonical: '/privacy' },
};

export default function PrivacyPage() {
  return (
    <article className="prose-body mx-auto max-w-2xl text-[15px] text-gray-800 dark:text-gray-200">
      <h1 className="text-2xl font-bold">개인정보처리방침</h1>
      <ul>
        <li>시행일: 2026년 12월 30일</li>
      </ul>
      <p>
        {site.name}(이하 &quot;사이트&quot;)는 「개인정보 보호법」 등 관련 법령을 지키며, 이용자의 정보를 꼭 필요한 만큼만
        처리합니다. 이 방침은 {site.name} 웹사이트(shareinfo.co.kr)에 적용됩니다.
      </p>

      <h2>1. 처리하는 정보</h2>
      <p>
        {site.name}는 회원가입과 로그인이 없습니다. 이름, 이메일, 전화번호, 주소, 결제 정보를 받지 않습니다. 다만 다음 정보가
        처리됩니다.
      </p>
      <ul>
        <li>
          <strong>서버 접속 기록</strong>: IP 주소, 접속 일시, 요청한 주소, 들어온 곳(리퍼러), 브라우저·기기 정보(User-Agent)
        </li>
        <li>
          <strong>사이트 안 검색어</strong>: 어떤 단어가 많이 검색되는지 보는 통계로만 쓰며, 누가 검색했는지는 따로 남기지
          않습니다.
        </li>
        <li>
          <strong>방문 통계</strong>: Google Analytics, 네이버 애널리틱스가 쿠키로 수집하는 방문 페이지, 머문 시간, 기기
          종류 등
        </li>
        <li>
          <strong>문의 메일</strong>: 이용자가 직접 보낸 이메일 주소와 내용
        </li>
      </ul>
      <p>
        찜한 상품과 화면 테마(밝게·어둡게) 설정은 이용자의 브라우저 저장소(localStorage)에만 저장되며, 서버로 보내지 않습니다.
        브라우저 데이터를 지우면 함께 지워집니다.
      </p>

      <h2>2. 처리 목적</h2>
      <ul>
        <li>사이트 운영, 장애 대응, 비정상적인 대량 접속 차단 (서버 접속 기록)</li>
        <li>어떤 페이지와 상품이 많이 보이는지 파악해 서비스를 개선 (검색어, 방문 통계)</li>
        <li>광고 게재와 광고 성과 측정 (쿠키, 아래 4항)</li>
        <li>문의 답변 (문의 메일)</li>
      </ul>

      <h2>3. 보유 기간</h2>
      <ul>
        <li>서버 접속 기록: 최대 3개월 보관 후 자동으로 지웁니다.</li>
        <li>검색어 통계: 단어와 횟수만 남기며, 개인을 알아볼 수 있는 정보와 연결하지 않습니다.</li>
        <li>문의 메일: 답변을 마치고 1년 뒤 지웁니다. 이용자가 요청하면 바로 지웁니다.</li>
        <li>Google, 네이버가 수집한 정보: 각 회사의 개인정보처리방침에 따릅니다.</li>
      </ul>

      <h2>4. 쿠키와 광고</h2>
      <p>사이트에는 다음 회사의 쿠키가 설치될 수 있습니다.</p>
      <ul>
        <li>Google Analytics, 네이버 애널리틱스: 방문 통계</li>
        <li>
          Google 애드센스: 광고 게재. Google을 포함한 제3자 광고 사업자는 쿠키를 사용해 이용자가 이 사이트와 다른 사이트를
          방문한 기록을 바탕으로 광고를 보여줄 수 있습니다.
        </li>
        <li>쿠팡: 쿠팡 파트너스 링크를 눌러 쿠팡으로 이동하면, 쿠팡이 구매 실적을 확인하려고 쿠키를 사용합니다.</li>
      </ul>
      <p>맞춤 광고를 원하지 않으면 다음 방법으로 끌 수 있습니다.</p>
      <ul>
        <li>
          Google 광고 설정(
          <a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer">
            adssettings.google.com
          </a>
          )에서 맞춤 광고 끄기
        </li>
        <li>
          제3자 광고 사업자의 쿠키 거부(
          <a href="https://www.aboutads.info" target="_blank" rel="noopener noreferrer">
            www.aboutads.info
          </a>
          )
        </li>
        <li>브라우저 설정에서 쿠키 차단·삭제 (Chrome: 설정 &gt; 개인 정보 보호 및 보안 &gt; 서드 파티 쿠키)</li>
      </ul>
      <p>쿠키를 막아도 가격 검색, 가격 그래프, 찜 등 사이트의 모든 기능을 그대로 쓸 수 있습니다.</p>

      <h2>5. 쿠팡 파트너스</h2>
      <p>
        {site.name}는 쿠팡 파트너스 활동으로 수수료를 받을 수 있습니다. 쿠팡은 링크를 통한 구매 실적(상품, 수량, 금액, 주문
        일시)을 사이트에 알려 주지만, 구매자의 이름, 연락처, 배송지, 결제 정보는 알려 주지 않으며 사이트도 이를 받지
        않습니다.
      </p>

      <h2>6. 제3자 제공과 처리 위탁</h2>
      <p>사이트는 이용자의 정보를 다른 곳에 팔거나 제공하지 않습니다. 사이트 운영을 위해 다음 서비스를 이용합니다.</p>
      <ul>
        <li>Oracle Cloud (일본 오사카 리전): 웹 서버와 데이터베이스 운영, 서버 접속 기록 보관</li>
        <li>Google LLC (미국): 방문 통계(Google Analytics), 광고(Google 애드센스)</li>
        <li>네이버 주식회사: 방문 통계(네이버 애널리틱스)</li>
        <li>GitHub (미국): 가격 수집 작업 실행. 이용자의 접속 기록은 보내지 않습니다.</li>
      </ul>
      <p>
        서버 접속 기록은 사이트를 이용할 때 일본에 있는 서버로 전송되어 보관되고, 방문 통계와 광고 정보는 페이지를 볼 때
        Google로 전송됩니다. 쿠키를 차단하면 Google로의 전송을 막을 수 있습니다.
      </p>

      <h2>7. 만 14세 미만 아동</h2>
      <p>사이트는 회원가입이 없고, 나이를 확인하거나 아동을 대상으로 정보를 수집하지 않습니다.</p>

      <h2>8. 이용자의 권리</h2>
      <p>
        이용자는 자신의 정보에 대해 열람, 정정, 삭제, 처리정지를 요구할 수 있습니다. 아래 이메일로 보내 주시면 10일 안에
        처리 결과를 알려 드립니다. 다만 사이트는 이름이나 연락처를 받지 않기 때문에, 서버 접속 기록처럼 개인을 알아볼 수 없는
        정보는 본인 확인이 어려울 수 있습니다.
      </p>

      <h2>9. 안전성 확보 조치</h2>
      <ul>
        <li>모든 통신을 HTTPS로 암호화합니다.</li>
        <li>데이터베이스는 외부에서 접속할 수 없게 막고, 관리자 화면은 비밀번호로 보호합니다.</li>
        <li>서버 접속 기록을 통계로 볼 때는 IP 주소 끝자리를 가립니다.</li>
      </ul>

      <h2>10. 개인정보 보호책임자</h2>
      <ul>
        <li>책임자: {site.name} 운영자</li>
        <li>
          이메일: <a href="mailto:dndhkdusdl@naver.com">dndhkdusdl@naver.com</a> (<Link href="/contact">문의하기</Link>)
        </li>
      </ul>
      <p>개인정보 침해 상담은 다음 기관에도 신청할 수 있습니다.</p>
      <ul>
        <li>개인정보침해신고센터: 국번 없이 118 (privacy.kisa.or.kr)</li>
        <li>개인정보분쟁조정위원회: 1833-6972 (www.kopico.go.kr)</li>
      </ul>

      <h2>11. 방침의 변경</h2>
      <p>내용이 바뀌면 시행 7일 전부터 이 페이지에 알립니다.</p>
    </article>
  );
}
