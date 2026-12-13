// 내 평점 (파일 이름의 ㅁ 개수, 1~4): ■ 네 칸. onSet이 있으면 눌러서 바꾼다 (같은 칸을 다시 누르면 지운다).
import { useState } from 'react'
import { MAX_RATING } from '@shared/rating'

const STEPS = Array.from({ length: MAX_RATING }, (_, i) => i + 1)

export function ratingTitle(r: number): string {
  return r ? `내 평점 ${r}점 (파일 이름의 ㅁ ${r}개)` : '평점 없음'
}

export function Rating({ value, onSet, busy }: { value: number; onSet?: (n: number) => void; busy?: boolean }) {
  const [hover, setHover] = useState(0)
  if (!onSet)
    return value ? (
      <span className="rating" title={ratingTitle(value)}>
        {STEPS.map((n) => (
          <i key={n} className={n <= value ? 'on' : ''} />
        ))}
      </span>
    ) : null
  const shown = hover || value
  return (
    <span
      className={`rating edit${busy ? ' busy' : ''}`}
      title={`${ratingTitle(value)}\n눌러서 바꾸면 파일 이름의 ㅁ 부분만 고칩니다 (같은 칸을 다시 누르면 지움, 검수 탭 기록에서 되돌리기)\n뷰어에서는 Shift+1~4로도 매깁니다 (Shift+0은 지우기)`}
      onClick={(e) => e.stopPropagation()}
      onMouseLeave={() => setHover(0)}
    >
      {STEPS.map((n) => (
        <button
          key={n}
          type="button"
          className={n <= shown ? 'on' : ''}
          aria-label={`${n}점`}
          disabled={busy}
          onMouseEnter={() => setHover(n)}
          onClick={(e) => {
            // 두 번 누르기(더블클릭)의 두 번째는 "지우기"가 되므로 무시한다
            if (e.detail > 1) return
            onSet(n === value ? 0 : n)
          }}
        />
      ))}
    </span>
  )
}
