import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'OpenProcureLint — 공공 조달 벤더 종속성 탐지기',
  description: 'PDF·HWP·HWPX 조달 문서의 특정 제품, 독점 포맷, 제조사 확약 요구를 근거 문장과 함께 검사합니다.',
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
