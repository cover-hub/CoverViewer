// 화면에서 고른 것을 탭 기록에 기억한다. 옛 localStorage 값은 처음 옮겨 올 때만 읽는다.
// 고를 수 있는 값이 바뀌어(옛 판의 값 등) 맞지 않으면 기본값으로 돌아간다.
import { useCallback } from 'react'
import { useTabScope, useTabValue } from './tabState'

/** 고를 수 있는 값의 목록, 또는 기억한 글을 맞는 값으로 고치는 함수(맞지 않으면 null. 여러 조건을 함께 고른 값 등) */
export type RememberedValid<T extends string> = readonly T[] | ((raw: string) => T | null)

/** 기억한 글이 고를 수 있는 것 중 하나면 그것, 아니면 fallback */
export function pickRemembered<T extends string>(raw: string | null, valid: RememberedValid<T>, fallback: T): T {
  if (raw === null) return fallback
  if (typeof valid === 'function') return valid(raw) ?? fallback
  return (valid as readonly string[]).includes(raw) ? (raw as T) : fallback
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * [값, 기본 고르기 바꾸기, 지금 보기만 바꾸기]. 지금 보기도 껐다 켤 때 이어 열되 기본 고르기는 따로 둔다.
 * start는 새 영상 알림의 "보기"처럼 들어온 길이 정한 첫 보기다.
 */
export function useRemembered<T extends string>(key: string, valid: RememberedValid<T>, fallback: T, start?: T): [T, (v: T) => void, (v: T) => void] {
  const scope = useTabScope()
  const [saved, setSaved] = useTabValue<T>(
    scope,
    key,
    () => pickRemembered(read(key), valid, fallback),
    (v, f) => pickRemembered(typeof v === 'string' ? v : null, valid, f),
  )
  const [value, setValue] = useTabValue<T>(
    scope,
    `${key}.view`,
    () => start ?? saved,
    (v, f) => start ?? pickRemembered(typeof v === 'string' ? v : null, valid, f),
  )
  const choose = useCallback(
    (v: T) => {
      setValue(v)
      setSaved(v)
    },
    [setValue, setSaved],
  )
  return [value, choose, setValue]
}
