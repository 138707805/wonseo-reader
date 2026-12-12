import type { Metadata, Viewport } from 'next';
import './globals.css';
import { NewVersion } from '@/components/NewVersion';
import { SyncAgent } from '@/components/Sync';
import { Pwa } from '@/components/Pwa';

export const metadata: Metadata = {
  title: '원서 읽기 도우미',
  description: '여러 원서를 서재에 두고 한국어 해석·요약·질문·찾기로 공부하는 도구',
  icons: { icon: '/icon-192.png', apple: '/apple-icon.png' },
  appleWebApp: { capable: true, title: '원서 읽기' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#2c5fb3' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body><NewVersion /><SyncAgent /><Pwa />{children}</body>
    </html>
  );
}
