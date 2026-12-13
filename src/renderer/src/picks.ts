// 사이드바 "추천"의 배지: 마지막으로 새 작품을 본 뒤 들어온 작품 중 취향 점수 위쪽(FRESH_TOP편 안)에 든 수.
// 추천 › 새 작품을 보면 0이 되고, 그 탭을 떠날 때 "봤음"을 남긴다 (다음 주 덤프의 새 작품부터 다시 센다).
import { useEffect, useSyncExternalStore } from 'react'
import type { TasteOptions, TasteResult } from '@shared/types'

/** 새 작품 탭의 처음 조건 (배지도 이 조건으로 센다) */
export const FRESH_DEFAULT: TasteOptions = { mode: 'fresh', period: '1m', upcoming: true, showViewed: false }
/** 배지로 셀 위쪽 몇 편 */
export const FRESH_TOP = 60

let count = 0
const listeners = new Set<() => void>()

export function setFreshCount(n: number): void {
  if (n === count) return
  count = n
  listeners.forEach((l) => l())
}

export function freshCountOf(r: TasteResult | null): number {
  return r ? r.picks.slice(0, FRESH_TOP).filter((p) => p.fresh).length : 0
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** 배지 수. trigger가 바뀔 때(작품 데이터를 새로 넣었을 때 등) 다시 센다 */
export function useFreshCount(trigger: unknown, enabled: boolean): number {
  useEffect(() => {
    if (!enabled) return
    let alive = true
    window.api.taste(FRESH_DEFAULT).then(
      (r) => alive && setFreshCount(freshCountOf(r)),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [trigger, enabled])
  return useSyncExternalStore(subscribe, () => count)
}
