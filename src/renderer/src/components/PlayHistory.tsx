// 뷰어 "내 파일"의 재생 기록: "마지막 재생 3일 전 · 2번 · 처음 재생 2026. 10. 1."과 펼쳐 보는 재생 날짜 (재생 로그에서)
import { useEffect, useState } from 'react'
import type { PlayEntry, PlayHistory as History } from '@shared/videoTypes'
import { playedLabel } from '../videos'

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토']

/** "10. 11. (일) 20:05" (올해가 아니면 앞에 연도) */
export function playTime(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}. `
  return `${year}${d.getMonth() + 1}. ${d.getDate()}. (${WEEKDAY[d.getDay()]}) ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** code: 품번 (재생 기록의 열쇠). entry가 바뀌면(새로 재생) 다시 받는다. */
export function PlayHistory({ code, entry }: { code: string; entry: PlayEntry }) {
  const [history, setHistory] = useState<History | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    window.api.videos.playHistory(code).then(
      (h) => alive && setHistory(h),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [code, entry.at, entry.count])

  const first = history?.first
  return (
    <div className="mf-played ph muted small">
      {playedLabel(entry)}
      {first ? ` · 처음 재생 ${new Date(first).toLocaleDateString('ko-KR')}` : ''}
      {!!history?.times.length && (
        <button className="link ph-toggle" title="재생한 날짜 (PotPlayer에서 바로 연 것은 앱이 알아챈 때)" onClick={() => setOpen((o) => !o)}>
          {open ? '접기' : '재생 날짜'}
        </button>
      )}
      {open && history && (
        <ol className="ph-list">
          {history.times.map((t, i) => (
            <li key={i}>{playTime(t)}</li>
          ))}
          {history.beforeLog > 0 && <li className="ph-before">그 전 {history.beforeLog}번은 날짜 기록 없음</li>}
        </ol>
      )}
    </div>
  )
}
