// 내 목록 상태: main의 기록(data\work-lists.json)을 받아 두고, 바꾸면 main이 저장한 뒤 돌려준 목록으로 고친다 (실패하면 알리고 그대로).
// 카드·뷰어의 "목록에 넣기"는 화면에 하나뿐인 작은 창(ListPicker)을 연다. 카드는 목록을 구독하지 않는다.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { WorkList } from '@shared/workLists'
import { snapshotStore, type SnapshotStore } from './snapshotStore'
import { useApp } from './store'
import { useSnapshot } from './useSnapshot'
import { errMsg } from './util'

export interface ListsState {
  lists: WorkList[]
  loaded: boolean
  error: string | null
}

/** 목록에 넣기 창: 어느 품번을, 어느 단추 옆에 */
export interface PickerTarget {
  code: string
  anchor: { left: number; top: number; bottom: number }
}

export interface ListsActions {
  /** 새 목록. 만든 목록(실패하면 null) */
  create(name: string): Promise<WorkList | null>
  rename(id: string, name: string): Promise<boolean>
  remove(id: string): Promise<boolean>
  add(id: string, codes: string[]): Promise<boolean>
  removeCodes(id: string, codes: string[]): Promise<boolean>
  reorder(id: string, codes: readonly string[]): Promise<boolean>
  openPicker(code: string, el: Element): void
  closePicker(): void
}

const Ctx = createContext<{ store: SnapshotStore<ListsState>; picker: SnapshotStore<PickerTarget | null>; actions: ListsActions } | null>(null)

export function WorkListsProvider({ children }: { children: ReactNode }) {
  const { toast } = useApp()
  const [store] = useState(() => snapshotStore<ListsState>({ lists: [], loaded: false, error: null }))
  const [picker] = useState(() => snapshotStore<PickerTarget | null>(null))
  useEffect(() => {
    let alive = true
    window.api.lists.list().then(
      (lists) => alive && store.set({ lists, loaded: true, error: null }),
      (e) => alive && store.set({ lists: [], loaded: true, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
  }, [store])
  const actions = useMemo<ListsActions>(() => {
    /** main이 저장까지 마친 목록만 받는다. 실패하면 알리고 지금 목록 그대로 */
    const run = async (call: () => Promise<WorkList[]>): Promise<WorkList[] | null> => {
      try {
        const lists = await call()
        store.set({ lists, loaded: true, error: null })
        return lists
      } catch (e) {
        toast(errMsg(e))
        return null
      }
    }
    const api = window.api.lists
    return {
      async create(name) {
        const before = new Set(store.get().lists.map((l) => l.id))
        const lists = await run(() => api.create(name))
        return lists?.find((l) => !before.has(l.id)) ?? null
      },
      rename: async (id, name) => !!(await run(() => api.rename(id, name))),
      remove: async (id) => !!(await run(() => api.remove(id))),
      add: async (id, codes) => !!(await run(() => api.add(id, codes))),
      removeCodes: async (id, codes) => !!(await run(() => api.removeCodes(id, codes))),
      reorder: async (id, codes) => !!(await run(() => api.reorder(id, [...codes]))),
      openPicker(code, el) {
        const r = el.getBoundingClientRect()
        picker.set({ code, anchor: { left: r.left, top: r.top, bottom: r.bottom } })
      },
      closePicker() {
        picker.set(null)
      },
    }
  }, [store, picker, toast])
  const value = useMemo(() => ({ store, picker, actions }), [store, picker, actions])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

function useCtx() {
  const v = useContext(Ctx)
  if (!v) throw new Error('WorkListsProvider 밖에서 내 목록 사용')
  return v
}

const whole = (s: ListsState) => s

export function useWorkLists(): ListsState {
  return useSnapshot(useCtx().store, whole)
}

const same = (t: PickerTarget | null) => t

export function useListPicker(): PickerTarget | null {
  return useSnapshot(useCtx().picker, same)
}

export function useWorkListActions(): ListsActions {
  return useCtx().actions
}
