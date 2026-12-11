import type { Metadata, Viewport } from 'next';
import './globals.css';
import { NewVersion } from '@/components/NewVersion';

export const metadata: Metadata = {
  title: '원서 읽기 도우미',
  description: '여러 원서를 서재에 두고 한국어 해석·요약·질문·찾기로 공부하는 도구',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body><NewVersion />{children}</body>
    </html>
  );
}
