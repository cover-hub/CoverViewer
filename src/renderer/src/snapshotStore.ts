/** context에는 고정된 저장소를 두고, 화면은 필요한 값이 바뀐 때만 구독한다. */
export function snapshotStore<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set(next: T) {
      if (Object.is(value, next)) return
      value = next
      for (const listener of listeners) listener()
    },
  }
}

export type SnapshotStore<T> = ReturnType<typeof snapshotStore<T>>

/** 선택 결과는 원시값 또는 얕은 필드 묶음이다. Map·배열은 참조로 비교한다. */
export function sameSelection<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false
  const keys = Object.keys(a) as (keyof T)[]
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
}

/** getSnapshot은 같은 선택 결과에 같은 참조를 돌려야 React가 다시 그리지 않는다. */
export function selectedSnapshot<T, S>(get: () => T, select: (value: T) => S) {
  let cached: { source: T; selected: S } | undefined
  return () => {
    const source = get()
    if (cached && Object.is(cached.source, source)) return cached.selected
    const next = select(source)
    const selected = cached && sameSelection(cached.selected, next) ? cached.selected : next
    cached = { source, selected }
    return selected
  }
}
