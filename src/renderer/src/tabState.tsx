// 저장은 메모리 참조와 IPC만 바꾼다. 한 탭의 입력 때문에 다른 탭을 다시 그리지 않는다.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import type { TabSection, TabState, TabValue } from '@shared/tabState'
import { coveredScroll, restoredTabPage, restoredValue, type CoveredScroll } from './tabStateView'

interface TabSession {
  initial: TabState | null
  read(scope: string, key: string): unknown
  write(scope: string, key: string, value: unknown): void
  routes(section: TabSection, routes: TabState['routes']): void
  capture(fn: () => void): () => void
  beforeQuit(fn: () => Promise<boolean>): () => void
  prepareQuit(): Promise<boolean>
}
const Session = createContext<TabSession | null>(null)
const Scope = createContext('')
const Active = createContext(true)

export function useTabSession(): TabSession | null {
  return useContext(Session)
}
export function useTabScope(): string {
  return useContext(Scope)
}
export function TabScopeProvider({ scope, active = true, children }: { scope: string; active?: boolean; children: ReactNode }) {
  return (
    <Scope.Provider value={scope}>
      <Active.Provider value={active}>{children}</Active.Provider>
    </Scope.Provider>
  )
}

export function TabStateProvider({ initial, children }: { initial: TabState | null; children: ReactNode }) {
  const [session] = useState<TabSession>(() => {
    let state: TabState = initial ?? { version: 1, section: 'search', routes: {}, views: {} }
    const captures = new Set<() => void>()
    const saves = new Set<() => Promise<boolean>>()
    const save = () => {
      if (state.routes[state.section]) void window.api.app.saveTabState(state).catch(() => {})
    }
    return {
      initial,
      read: (scope, key) => state.views[scope]?.[key],
      write: (scope, key, value) => {
        // optional 값은 JSON에 남기지 않고, 동일 값의 반복 알림도 보내지 않는다.
        const encoded = JSON.stringify(value)
        if (encoded === undefined) {
          if (!(key in (state.views[scope] ?? {}))) return
          const view = { ...state.views[scope] }
          delete view[key]
          state = { ...state, views: { ...state.views, [scope]: view } }
          save()
          return
        }
        const next = JSON.parse(encoded) as TabValue
        if (JSON.stringify(state.views[scope]?.[key]) === JSON.stringify(next)) return
        state = { ...state, views: { ...state.views, [scope]: { ...state.views[scope], [key]: next } } }
        save()
      },
      routes: (section, routes) => {
        if (state.section === section && JSON.stringify(state.routes) === JSON.stringify(routes)) return
        state = { ...state, section, routes }
        save()
      },
      capture: (fn) => {
        captures.add(fn)
        return () => void captures.delete(fn)
      },
      beforeQuit: (fn) => {
        saves.add(fn)
        return () => void saves.delete(fn)
      },
      prepareQuit: async () => (await Promise.all([...saves].map((save) => save()))).every((ok) => ok),
      // 종료 요청과 beforeunload는 화면의 마지막 스크롤을 먼저 모은다.
      finish: () => {
        captures.forEach((fn) => fn())
        return state
      },
    }
  })
  useEffect(() => {
    const finish = () => (session as TabSession & { finish(): TabState }).finish()
    const beforeUnload = () => void window.api.app.saveTabState(finish()).catch(() => {})
    const off = window.api.app.onSaveTabState(() => {
      void (async () => {
        await window.api.app.savingTabState()
        let saved = false
        try {
          saved = await session.prepareQuit()
        } finally {
          await window.api.app.finishTabState(finish(), saved)
        }
      })().catch(() => {})
    })
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      off()
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [session])
  return <Session.Provider value={session}>{children}</Session.Provider>
}

/** 기존의 useState와 같은 지역 상태. 입력한 시점에만 기록하며 전체 화면 구독을 만들지 않는다. */
export function useTabValue<T>(scope: string, key: string, initial: T | (() => T), restore: (raw: unknown, fallback: T) => T = restoredValue): [T, Dispatch<SetStateAction<T>>] {
  const session = useTabSession()
  const active = useContext(Active)
  const [state, setState] = useState(() => {
    const fallback = typeof initial === 'function' ? (initial as () => T)() : initial
    return { scope, key, value: restore(session?.read(scope, key), fallback) }
  })
  const valueRef = useRef(state.value)
  useEffect(() => {
    if (!session || !active) return
    const capture = () => session.write(scope, key, valueRef.current)
    // 뒤로 가기로 예전 화면을 다시 보였을 때 그 지역 상태가 마지막 탭 기록이 된다.
    capture()
    return session.capture(capture)
  }, [session, active, scope, key])
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (update) => {
      const next = typeof update === 'function' ? (update as (value: T) => T)(valueRef.current) : update
      if (Object.is(next, valueRef.current)) return
      valueRef.current = next
      session?.write(scope, key, next)
      setState({ scope, key, value: next })
    },
    [session, scope, key],
  )
  return [state.value, set]
}

/** 조건을 실제로 바꿨을 때만 1쪽으로. 켤 때의 첫 효과가 저장한 쪽을 덮어쓰지 않는다. */
export function useTabPage(scope: string, reset: string, key = 'page'): [number, Dispatch<SetStateAction<number>>] {
  const session = useTabSession()
  const active = useContext(Active)
  const [page, setStoredPage] = useTabValue(scope, key, 1, (raw, fallback) => restoredTabPage(raw, session?.read(scope, `${key}.reset`), reset, fallback))
  const setPage = useCallback<Dispatch<SetStateAction<number>>>(
    (next) => {
      session?.write(scope, `${key}.reset`, reset)
      setStoredPage(next)
    },
    [session, scope, key, reset, setStoredPage],
  )
  useEffect(() => {
    if (!session || !active) return
    const capture = () => session.write(scope, `${key}.reset`, reset)
    capture()
    return session.capture(capture)
  }, [session, active, scope, key, reset])
  const last = useRef(reset)
  useEffect(() => {
    if (last.current === reset) return
    last.current = reset
    setPage(1)
  }, [reset, setPage])
  return [page, setPage]
}

/** 비동기의 목록이 그려진 뒤 저장한 스크롤을 되살린다. 숨긴 화면은 마지막 탭의 기록을 덮어쓰지 않는다. */
export function TabScroll({ scope, route, active, covered = false, children }: { scope: string; route: string; active: boolean; covered?: boolean; children: ReactNode }) {
  const session = useTabSession()
  const elRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef(active)
  const captureRef = useRef<() => void>(() => {})
  const hideRef = useRef<() => void>(() => {})
  const heldRef = useRef<CoveredScroll | null>(null)
  useLayoutEffect(() => {
    const el = elRef.current
    if (!el || !session) return
    const saved = session.read(scope, 'scroll') as { route?: unknown; top?: unknown; left?: unknown } | undefined
    let target = saved?.route === route && typeof saved.top === 'number' ? Math.max(0, saved.top) : 0
    let restoring = target > 0
    const previousAnchor = el.style.overflowAnchor
    if (restoring) el.style.overflowAnchor = 'none'
    let last = { route, top: target, left: 0 }
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame: number | undefined
    const sample = () => {
      if (activeRef.current && !restoring) last = coveredScroll(heldRef.current, { route, top: el.scrollTop, left: el.scrollLeft })
    }
    const commit = () => {
      if (activeRef.current) session.write(scope, 'scroll', last)
    }
    const capture = () => {
      sample()
      commit()
    }
    captureRef.current = capture
    hideRef.current = () => {
      clearTimeout(timer)
      timer = undefined
      commit()
    }
    const cancel = () => {
      restoring = false
      target = 0
      el.style.overflowAnchor = previousAnchor
      sample()
    }
    const scroll = () => {
      // DOM은 이벤트 때 읽고, IPC 송신만 모은다. 다음 하위 탭의 DOM으로 바뀐 뒤 읽지 않는다.
      sample()
      if (timer !== undefined) return
      timer = setTimeout(() => {
        timer = undefined
        // 목록의 크기가 바뀌지 않은 채 다른 위치로 옮긴 것은 프로그램에서 준 스크롤도 포함한 새 조작이다.
        if (restoring && el.scrollHeight - el.clientHeight >= target - 1 && Math.abs(el.scrollTop - target) >= 1) cancel()
        commit()
      }, 100)
    }
    const interact = () => {
      cancel()
      scroll()
    }
    const restore = () => {
      const held = heldRef.current
      if (held?.route === route && activeRef.current) {
        el.scrollTop = held.top
        el.scrollLeft = held.left
        return
      }
      if (!restoring) return
      el.scrollTop = target
    }
    const layoutChanged = () => {
      restore()
      if (frame !== undefined) cancelAnimationFrame(frame)
      // 구역이 늦게 붙은 뒤의 레이아웃·스크롤 앵커 조정까지 끝난 위치에 다시 맞춘다.
      frame = requestAnimationFrame(() => {
        frame = undefined
        restore()
      })
    }
    el.scrollTop = target
    restore()
    capture()
    const resize = new ResizeObserver(layoutChanged)
    if (el.firstElementChild) resize.observe(el.firstElementChild)
    const mutation = new MutationObserver(layoutChanged)
    mutation.observe(el, { childList: true, characterData: true, subtree: true })
    el.addEventListener('scroll', scroll, { passive: true })
    el.addEventListener('wheel', interact, { passive: true })
    el.addEventListener('pointerdown', interact, { passive: true })
    el.addEventListener('keydown', interact)
    el.addEventListener('input', interact)
    el.addEventListener('click', interact)
    const off = session.capture(capture)
    return () => {
      // 여기서는 자식이 이미 바뀌어 높이가 줄었을 수 있으므로 마지막 샘플만 보낸다.
      commit()
      clearTimeout(timer)
      if (frame !== undefined) cancelAnimationFrame(frame)
      el.style.overflowAnchor = previousAnchor
      off()
      resize.disconnect()
      mutation.disconnect()
      el.removeEventListener('scroll', scroll)
      el.removeEventListener('wheel', interact)
      el.removeEventListener('pointerdown', interact)
      el.removeEventListener('keydown', interact)
      el.removeEventListener('input', interact)
      el.removeEventListener('click', interact)
    }
  }, [session, scope, route])
  useLayoutEffect(() => {
    const el = elRef.current
    if (!el) return
    if (!covered || !active) {
      heldRef.current = null
      return
    }
    heldRef.current = coveredScroll(heldRef.current, { route, top: el.scrollTop, left: el.scrollLeft })
    // 최근 본 기록 등이 뒤 목록을 재정렬할 때 브라우저의 스크롤 앵커가 위치를 바꾸지 않게 한다.
    const anchor = el.style.overflowAnchor
    el.style.overflowAnchor = 'none'
    return () => {
      const held = heldRef.current
      if (held?.route === route) {
        el.scrollTop = held.top
        el.scrollLeft = held.left
      }
      el.style.overflowAnchor = anchor
    }
  }, [covered, active, scope, route])
  useLayoutEffect(() => {
    if (!active) hideRef.current()
    activeRef.current = active
    // 예전 검색/폴더를 다시 보이면 그 DOM의 위치가 마지막 기록이 된다.
    if (active) captureRef.current()
  }, [active])
  return (
    <div ref={elRef} className={`route${active ? '' : ' route-hidden'}`} aria-hidden={!active}>
      {children}
    </div>
  )
}
