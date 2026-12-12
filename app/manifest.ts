import type { MetadataRoute } from 'next';

/** Installs the site as an app (home screen icon, full screen); components/Pwa.tsx offers the install. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '원서 읽기 도우미',
    short_name: '원서 읽기',
    description: '원서를 서재에 두고 한국어 해석·요약·질문·찾기로 공부하는 도구',
    lang: 'ko',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f7f6f2',
    theme_color: '#2c5fb3',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
