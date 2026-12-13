// 정렬 막대의 순서·방향을 탭 기록에 기억하는 훅. 옛 localStorage는 처음 옮길 때만 읽고 계산은 sortView.ts.
import { useCallback, useEffect } from 'react'
import { dirOfSort, flipDir, parseSortPref, serializeSortPref, type SortDir, type SortPref } from './sortView'
import { useTabScope, useTabValue } from './tabState'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
/**
 * key 화면의 순서와 방향. 순서마다 방향을 따로 기억한다 (평점순은 내림, 품번순은 오름 …).
 * forced가 있으면 그동안은 그 순서로 보여 준다 (자막 없음을 볼 때 평점순부터). 그 동안 고른 순서는 기억에 쓰지 않고,
 * forced가 풀리면 원래 고르던 순서로 돌아온다 ("자막 없음"을 눌렀다 떼면 평점순이 남던 문제).
 */
export function useSortPref<S extends string>(
  key: string,
  valid: readonly S[],
  fallback: S,
  defaults: Record<S, SortDir>,
  forced: S | null = null,
): { sort: S; dir: SortDir; setSort(s: S): void; toggleDir(): void } {
  const scope = useTabScope()
  const [pref, setPref] = useTabValue<SortPref<S>>(
    scope,
    key,
    () => parseSortPref(read(key), valid, fallback),
    (v, f) => (v && typeof v === 'object' ? parseSortPref(serializeSortPref(v as SortPref<S>), valid, f.sort) : f),
  )
  const [forcedPick, setForcedPick] = useTabValue<S | null>(scope, `${key}.forced`, null, (v) => (typeof v === 'string' && valid.includes(v as S) ? (v as S) : null))
  useEffect(() => {
    if (!forced) setForcedPick(null)
  }, [forced, setForcedPick])

  const sort: S = forced ? (forcedPick ?? forced) : pref.sort
  const dir = dirOfSort(pref, sort, defaults)

  const save = useCallback(
    (next: SortPref<S>) => {
      setPref(next)
    },
    [setPref],
  )
  const setSort = (s: S) => (forced ? setForcedPick(s) : save({ ...pref, sort: s }))
  const toggleDir = () => save({ ...pref, dirs: { ...pref.dirs, [sort]: flipDir(dir) } })
  return { sort, dir, setSort, toggleDir }
}
