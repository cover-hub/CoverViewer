import { useMemo, useSyncExternalStore } from 'react'
import { selectedSnapshot, type SnapshotStore } from './snapshotStore'

export function useSnapshot<T, S>(store: SnapshotStore<T>, select: (value: T) => S): S {
  const get = useMemo(() => selectedSnapshot(store.get, select), [store, select])
  return useSyncExternalStore(store.subscribe, get)
}
