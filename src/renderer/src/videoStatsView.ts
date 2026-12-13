// 내 영상 통계의 달별 그래프 계산. window.api를 읽지 않는 순수 함수라 단위 테스트가 직접 부른다.
// "지금"은 인수로 받는다 (컴포넌트가 달이 바뀔 때만 새 값을 넘긴다).
import { formatBytes } from './util'
import type { Bar } from './components/statCharts'

/** 그래프에 그리는 달 수 (지금 달 포함) */
export const MONTHS_SHOWN = 24

/** 한 번에 기다리는 최대 시간. setTimeout은 2^31-1 ms(약 24.8일)를 넘으면 바로 불리므로 1시간으로 잘라 다시 건다 */
export const MAX_WAIT_MS = 3600_000

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`

/** 그 달 1일 0시 (ms). 달이 바뀌었는지는 이 값이 달라졌는지로 본다 */
export function monthStartOf(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime()
}

/** 다음 달 1일 0시까지 남은 ms. 12월 → 1월, 윤년 2월은 Date가 알아서 넘긴다 */
export function msUntilNextMonth(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime() - now.getTime()
}

/** 이번에 기다릴 시간: 다음 달까지 남은 시간과 MAX_WAIT_MS 중 짧은 쪽 */
export function nextWait(now: Date): number {
  return Math.min(msUntilNextMonth(now), MAX_WAIT_MS)
}

/** 최근 24달(오래된 달부터) 막대. 파일은 수정 시각(mtime)이 속한 달에 센다 */
export function monthBars(files: readonly { mtime: number; size: number }[], now: Date): Bar[] {
  const out: Bar[] = []
  const counts = new Map<string, { n: number; bytes: number }>()
  for (const f of files) {
    const k = monthKey(new Date(f.mtime))
    const e = counts.get(k) ?? { n: 0, bytes: 0 }
    e.n++
    e.bytes += f.size
    counts.set(k, e)
  }
  for (let i = MONTHS_SHOWN - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const k = monthKey(d)
    const e = counts.get(k) ?? { n: 0, bytes: 0 }
    out.push({
      key: k,
      label: d.getMonth() === 0 || i === MONTHS_SHOWN - 1 ? `${String(d.getFullYear()).slice(2)}.${d.getMonth() + 1}` : `${d.getMonth() + 1}`,
      value: e.n,
      title: `${k}: ${e.n.toLocaleString()}개 · ${formatBytes(e.bytes)}`,
    })
  }
  return out
}
