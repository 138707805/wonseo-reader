import type { Metadata } from 'next';
import Link from 'next/link';
import { DailyReview } from '@/components/DailyReview';

export const metadata: Metadata = { title: '오늘의 5개 복습 · 원서 읽기 도우미' };

export default function ReviewPage() {
  return (
    <main className="wrap stack">
      <div className="row">
        <h1 style={{ margin: 0 }}>오늘의 5개 복습</h1>
        <span className="row" style={{ marginLeft: 'auto' }}>
          <Link href="/" replace>
            ← 서재
          </Link>
        </span>
      </div>
      <p className="muted">
        여러 책의 단어장에서 오늘 복습할 때가 된 단어부터 5개를 골라 카드로 복습해요. 기한이 된 단어가 5개보다 적으면 곧 복습할 단어로 채우고, 미리 맞힌 단어의 간격은 앞당기지 않아요.
      </p>
      <DailyReview />
    </main>
  );
}
