import Script from 'next/script';

// GA4 / GTM: 환경변수가 있을 때만 로드.
//   NEXT_PUBLIC_GA_ID=G-XXXX  또는  NEXT_PUBLIC_GTM_ID=GTM-XXXX
export function Analytics() {
  // 12/9: 오라클 이전 때 환경변수가 빠져 태그가 안 나갔음 → 네이버 애널리틱스처럼 기본값 (측정 ID 는 공개값)
  const ga = process.env.NEXT_PUBLIC_GA_ID || 'G-B71LXPF76Y';
  const gtm = process.env.NEXT_PUBLIC_GTM_ID;

  return (
    <>
      {gtm && (
        <Script id="gtm" strategy="afterInteractive">
          {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${gtm}');`}
        </Script>
      )}
      {ga && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${ga}`} strategy="afterInteractive" />
          <Script id="ga" strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${ga}');`}
          </Script>
        </>
      )}
    </>
  );
}
