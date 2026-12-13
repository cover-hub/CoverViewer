import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { OperationSnapshot } from '@shared/operations'
import { unseenOperations } from './operationView'
import { useTabValue } from './tabState'
import { errMsg } from './util'

const EMPTY: OperationSnapshot = { entries: [], issues: [] }
interface OperationsValue extends OperationSnapshot {
  error: string
  unread: number
  markSeen(): void
  refresh(): void
}
const OperationsContext = createContext<OperationsValue | null>(null)

/** 로그 알림만 구독한다. 화면의 영상·검색 목록 상태에는 결과 목록을 섞지 않는다. */
export function OperationsProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState(EMPTY)
  const [error, setError] = useState('')
  const [seenAt, setSeenAt] = useTabValue('operations', 'seenAt', 0)
  const loader = useRef<() => void>(() => {})
  useEffect(() => {
    let alive = true
    let requested = 0
    const load = () => {
      const version = ++requested
      void window.api.operations.list().then(
        (value) => {
          if (!alive || version !== requested) return
          setSnapshot(value)
          setError('')
        },
        (e) => {
          if (alive && version === requested) setError(errMsg(e))
        },
      )
    }
    loader.current = load
    const off = window.api.operations.onChanged(load)
    load()
    return () => {
      alive = false
      off()
      loader.current = () => {}
    }
  }, [])
  const refresh = useCallback(() => loader.current(), [])
  const markSeen = useCallback(() => {
    const latest = snapshot.entries.reduce((at, entry) => Math.max(at, entry.at), seenAt)
    if (latest > seenAt) setSeenAt(latest)
  }, [snapshot.entries, seenAt, setSeenAt])
  const value = useMemo(() => ({ ...snapshot, error, unread: unseenOperations(snapshot.entries, seenAt), markSeen, refresh }), [snapshot, error, seenAt, markSeen, refresh])
  return <OperationsContext.Provider value={value}>{children}</OperationsContext.Provider>
}

export function useOperations(): OperationsValue {
  const value = useContext(OperationsContext)
  if (!value) throw new Error('OperationsProvider 밖에서 useOperations 사용')
  return value
}
