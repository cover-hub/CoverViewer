// 통계 화면의 막대·숫자 칸 (내 영상 → 통계). 모두 한 가지 값이라 막대 하나 색으로 그리고, 값은 막대 끝에 글자로 적는다.
// 모양은 videos.css의 .bars·.cols·.stat-tile을 쓴다. VideoStats(보유 통계)와 PlayStats(재생 통계)가 함께 쓴다.

export interface Bar {
  key: string
  label: string
  value: number
  /** 막대 끝에 적을 글 (없으면 value) */
  text?: string
  title?: string
  onClick?: () => void
}

/**
 * 가로 막대 (항목 이름 → 값). 이름이 긴 범주에 쓴다.
 * reserve: 가장 긴 막대 끝에도 값 글자가 들어갈 자리(px). className: 이름 칸 너비 등을 바꿀 때
 */
export function BarList({ items, empty, reserve = 130, className }: { items: Bar[]; empty?: string; reserve?: number; className?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  if (!items.length) return <p className="muted small">{empty ?? '자료가 없습니다'}</p>
  return (
    <ul className={className ? `bars ${className}` : 'bars'}>
      {items.map((i) => (
        <li key={i.key} title={i.title ?? `${i.label}: ${i.text ?? i.value.toLocaleString()}`} className={i.onClick ? 'click' : ''} onClick={i.onClick}>
          <span className="bar-label">{i.label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `calc((100% - ${reserve}px) * ${Math.max(0.005, i.value / max)})` }} />
            <span className="bar-value">{i.text ?? i.value.toLocaleString()}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** 세로 막대 (시간 순서). 값은 마우스를 올리면, 가장 큰 막대만 글자로. */
export function Columns({ items }: { items: Bar[] }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  const peak = items.reduce((a, i) => (i.value > a ? i.value : a), 0)
  return (
    <div className="cols">
      {items.map((i) => (
        <div key={i.key} className="col" title={i.title ?? `${i.label}: ${i.text ?? i.value.toLocaleString()}`}>
          <span className="col-value">{i.value === peak && peak > 0 ? (i.text ?? i.value.toLocaleString()) : ''}</span>
          <span className="col-bar" style={{ height: `${(i.value / max) * 100}%` }} />
          <span className="col-label">{i.label}</span>
        </div>
      ))}
    </div>
  )
}

export function Tile({ label, value, sub, title }: { label: string; value: string; sub?: string; title?: string }) {
  return (
    <div className="stat-tile" title={title}>
      <span className="st-label">{label}</span>
      <span className="st-value">{value}</span>
      {sub && <span className="st-sub muted small">{sub}</span>}
    </div>
  )
}

/** 큰 수는 12.3K처럼 */
export const compact = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K` : n.toLocaleString())
