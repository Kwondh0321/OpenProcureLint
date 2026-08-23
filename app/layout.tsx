import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL('https://openprocurelint.ssun7559.chatgpt.site'),
  title: 'OpenProcureLint — 공공 조달 벤더 종속성 탐지기',
  description: 'PDF·HWP·HWPX 조달 문서의 특정 제품, 독점 포맷, 제조사 확약 요구를 근거 문장과 함께 검사합니다.',
  openGraph: {
    type: 'website',
    locale: 'ko_KR',
    url: 'https://openprocurelint.ssun7559.chatgpt.site',
    siteName: 'OpenProcureLint',
    title: 'OpenProcureLint — 공공 조달 벤더 종속성 탐지기',
    description: '공공 조달 PDF·HWP·HWPX 원문에서 특정 제품, 공급자 제한, 폐쇄형 포맷을 근거와 함께 찾습니다.',
    images: [{
      url: 'https://openprocurelint.ssun7559.chatgpt.site/og.png',
      width: 1200,
      height: 630,
      alt: 'OpenProcureLint — 공공 조달 문서의 벤더 종속성을 찾습니다',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OpenProcureLint — 공공 조달 벤더 종속성 탐지기',
    description: '공공 조달 PDF·HWP·HWPX 원문에서 특정 제품, 공급자 제한, 폐쇄형 포맷을 근거와 함께 찾습니다.',
    images: ['https://openprocurelint.ssun7559.chatgpt.site/og.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
