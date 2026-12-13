// 비교함 상태: 카드·뷰어의 "비교에 담기"로 모은 품번 (4편까지). 탭 기록(DATA.tabState)의 'compare' 칸에 남겨 다시 켜도 이어진다.
// 카드는 자기 품번이 담겼는지만 구독한다 (담을 때마다 모든 카드를 다시 그리지 않는다).
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { MAX_COMPARE, restoredCompare, toggleCompare } from './compareView'
import { snapshotStore, type SnapshotStore } from './snapshotStore'
import { useApp } from './store'
import { useTabSession } from './tabState'
import { useSnapshot } from './useSnapshot'

/** 탭 기록 안의 자리 (화면 묶음의 탭 기록과 겹치지 않는 이름) */
const SCOPE = 'compare'
const KEY = 'codes'

interface CompareActions {
  /** 담겨 있으면 빼고, 없으면 담는다 (가득 찼으면 알리고 그대로) */
  toggle(code: string): void
  remove(code: string): void
  clear(): void
}

const Ctx = createContext<{ store: SnapshotStore<string[]>; actions: CompareActions } | null>(null)

export function CompareProvider({ children }: { children: ReactNode }) {
  const session = useTabSession()
  const { toast } = useApp()
  const [store] = useState(() => snapshotStore(restoredCompare(session?.read(SCOPE, KEY))))
  const actions = useMemo<CompareActions>(() => {
    const set = (next: string[]) => {
      store.set(next)
      session?.write(SCOPE, KEY, next)
    }
    return {
      toggle(code) {
        const r = toggleCompare(store.get(), code)
        if (r.full) {
          toast(`비교함에는 ${MAX_COMPARE}편까지 담습니다. 하나를 뺀 뒤 담아 주세요`)
          return
        }
        set(r.list)
      },
      remove(code) {
        set(store.get().filter((c) => c !== code))
      },
      clear() {
        set([])
      },
    }
  }, [store, session, toast])
  const value = useMemo(() => ({ store, actions }), [store, actions])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

function useCtx() {
  const v = useContext(Ctx)
  if (!v) throw new Error('CompareProvider 밖에서 비교함 사용')
  return v
}

const all = (codes: string[]) => codes

/** 담은 품번 (담은 순서) */
export function useCompareCodes(): string[] {
  return useSnapshot(useCtx().store, all)
}

/** 이 품번이 담겼는지만 구독한다 (카드·뷰어 단추) */
export function useInCompare(code: string): boolean {
  const select = useMemo(() => (codes: string[]) => codes.includes(code), [code])
  return useSnapshot(useCtx().store, select)
}

export function useCompareActions(): CompareActions {
  return useCtx().actions
}
