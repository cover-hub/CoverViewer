import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type {
  CatalogStatus,
  FollowKind,
  FollowStatus,
  HistoryEntry,
  LibraryEntry,
  LibraryPatch,
  PersonKind,
  Settings,
  SimilarDated,
  SimilarMode,
  SimilarWork,
  TranslateStatus,
  WorkSummary,
} from '@shared/types'
import { linkedPush, openBack, openForward, relocateViewers, viewerCodes, type OpenNav } from './navHistory'
import { errMsg } from './util'
import { snapshotStore, type SnapshotStore } from './snapshotStore'
import { useSnapshot } from './useSnapshot'
import { mergePage, type PageLoad } from './viewerLogic'
import { EMPTY_TORRENTS, type TorrentEntry, type TorrentStatus } from '@shared/torrents'
import { receivedEntries } from './torrentView'
import { extendViewerPages, viewerPage } from './tabStateView'
import type { ViewerPaging } from './viewerPaging'
export type { ViewerPaging } from './viewerPaging'

const api = window.api

export interface Toast {
  id: number
  msg: string
  action?: { label: string; run(): void }
}

export interface ViewerState {
  items: WorkSummary[]
  index: number
  /** 쪽 단위 목록이면 */
  paging?: ViewerPaging
  /** 비슷한 작품을 눌러 넘어오기 전의 뷰어 (뒤로 가기로 돌아간다) */
  back?: ViewerState
  /** 뒤로 가기로 떠난 뷰어 (앞으로 가기로 다시 연다. 계산은 navHistory.ts) */
  forward?: ViewerState
}

/** 열린 뷰어와, 뒤로 가기로 닫은 뷰어 (앞으로 가기로 다시 연다. 화면을 옮기거나 다른 뷰어를 열면 버린다) */
type ViewerNav = OpenNav<ViewerState>

interface AppState {
  settings: Settings
  updateSettings(patch: Partial<Settings>): Promise<void>
  library: Map<string, LibraryEntry>
  patchLibrary(code: string, patch: LibraryPatch): Promise<LibraryEntry | null | undefined>
  history: Map<string, HistoryEntry>
  catalog: CatalogStatus | null
  /** ms: 보이는 시간 (기본은 3초, 단추가 있으면 6초) */
  toast(msg: string, action?: Toast['action'], ms?: number): void
  toasts: Toast[]
  locked: boolean
  lock(): void
  unlock(pin: string): Promise<{ ok: boolean; retryAfterMs: number }>
  viewer: ViewerState | null
  /** push: 지금 뷰어를 뒤로 가기 자리에 남긴다 (비슷한 작품을 눌렀을 때) */
  openViewer(items: WorkSummary[], index: number, push?: boolean, paging?: ViewerPaging): void
  /** 불러온 쪽을 지금 뷰어에 이어 붙인다 (그사이 뷰어가 바뀌었으면 버린다) */
  mergeViewerPage(key: string, load: PageLoad, incoming: WorkSummary[]): void
  setViewerIndex(index: number): void
  /** 비슷한 작품에서 넘어왔으면 그 전 작품으로, 아니면 닫는다 (닫은 뷰어는 앞으로 가기로 다시 연다) */
  viewerBack(): void
  /** 뒤로 가기로 떠난 작품으로 (뒤로 가기로 닫았으면 다시 연다) */
  viewerForward(): void
  /** 작품 데이터가 바뀌었다: 뷰어의 작품 번호를 품번으로 다시 찾는다 (실패하면 예외) */
  relocateViewer(): Promise<void>
  /** 뒤로 가기로 닫은 뷰어가 있어 앞으로 가기로 다시 열 수 있다 */
  viewerReopenable: boolean
  /** 화면을 옮겼다: 뒤로 가기로 닫은 뷰어는 더 다시 열지 않는다 */
  forgetClosedViewer(): void
  closeViewer(): void
  /** 클립보드에서 찾은 품번 */
  clipCodes: string[] | null
  closeClip(): void
  /** 사용자가 고친 한글 이름 ("actress:123" → 이름) */
  names: Map<string, string>
  setName(kind: PersonKind, id: number, name: string | null): Promise<void>
  /** 이번에 번역돼 들어온 한국어 제목 (품번 → 제목, 번역 실패는 null) */
  koTitles: Map<string, string | null>
  translate: TranslateStatus | null
  /** 팔로우한 배우·시리즈·감독·레이블과 새 작품 수 */
  follows: FollowStatus | null
  torrents: TorrentStatus
  received: Map<string, TorrentEntry>
  torrentGroups: Record<string, string[]>
  /** 팔로우하기·끊기 (on: 팔로우) */
  setFollow(kind: FollowKind, id: number, name: string, on: boolean): Promise<void>
}

type ViewerActions = Pick<AppState, 'openViewer' | 'mergeViewerPage' | 'setViewerIndex' | 'viewerBack' | 'viewerForward' | 'forgetClosedViewer' | 'closeViewer' | 'relocateViewer'>
type ViewerValue = Pick<AppState, 'viewer' | 'viewerReopenable'>
type BaseAppState = Omit<AppState, keyof ViewerActions | keyof ViewerValue | 'toasts' | 'koTitles' | 'translate'>

// 자주 바뀌는 값은 쓰는 화면만 구독한다. 뷰어를 여는 함수는 작품 이동에도 같은 참조를 유지한다.
const Ctx = createContext<BaseAppState | null>(null)
const ViewerCtx = createContext<ViewerValue | null>(null)
const ViewerActionsCtx = createContext<ViewerActions | null>(null)
const ToastsCtx = createContext<Toast[] | null>(null)
const TitlesCtx = createContext<SnapshotStore<Map<string, string | null>> | null>(null)
const TranslateCtx = createContext<TranslateStatus | null | undefined>(undefined)

export function useApp(): BaseAppState {
  const v = useContext(Ctx)
  if (!v) throw new Error('AppProvider 밖에서 useApp 사용')
  return v
}

export function useViewer(): ViewerValue {
  const v = useContext(ViewerCtx)
  if (!v) throw new Error('AppProvider 밖에서 useViewer 사용')
  return v
}

export function useViewerActions(): ViewerActions {
  const v = useContext(ViewerActionsCtx)
  if (!v) throw new Error('AppProvider 밖에서 useViewerActions 사용')
  return v
}

export function useToasts(): Toast[] {
  const v = useContext(ToastsCtx)
  if (!v) throw new Error('AppProvider 밖에서 useToasts 사용')
  return v
}

export function useKoTitles<S = Map<string, string | null>>(select: (titles: Map<string, string | null>) => S = (v) => v as S): S {
  const v = useContext(TitlesCtx)
  if (!v) throw new Error('AppProvider 밖에서 useKoTitles 사용')
  return useSnapshot(v, select)
}

export function useTranslate(): TranslateStatus | null {
  const v = useContext(TranslateCtx)
  if (v === undefined) throw new Error('AppProvider 밖에서 useTranslate 사용')
  return v
}

export function AppProvider({ initialSettings, children }: { initialSettings: Settings; children: ReactNode }) {
  const [settings, setSettings] = useState(initialSettings)
  const [library, setLibrary] = useState<Map<string, LibraryEntry>>(new Map())
  const [history, setHistory] = useState<Map<string, HistoryEntry>>(new Map())
  const [catalog, setCatalog] = useState<CatalogStatus | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [viewerNav, setViewerNav] = useState<ViewerNav>({ open: null, closed: null })
  const viewer = viewerNav.open
  const viewerRef = useRef(viewer)
  viewerRef.current = viewer
  const viewerNavRef = useRef(viewerNav)
  viewerNavRef.current = viewerNav
  const followedViewerPage = useRef(false)
  const [clipCodes, setClipCodes] = useState<string[] | null>(null)
  const [names, setNames] = useState<Map<string, string>>(new Map())
  const [koTitles, setKoTitles] = useState<Map<string, string | null>>(new Map())
  const [titlesStore] = useState(() => snapshotStore(koTitles))
  useLayoutEffect(() => titlesStore.set(koTitles), [titlesStore, koTitles])
  const [translate, setTranslate] = useState<TranslateStatus | null>(null)
  const [follows, setFollows] = useState<FollowStatus | null>(null)
  const [torrents, setTorrents] = useState<TorrentStatus>({ ...EMPTY_TORRENTS, folder: '', error: null, busy: false })
  const relatedKey = JSON.stringify([torrents.folder, torrents.scannedAt, catalog?.ready, catalog?.importedAt])
  const [related, setRelated] = useState<{ key: string; groups: Record<string, string[]> } | null>(null)
  const torrentGroups = useMemo(() => (related?.key === relatedKey ? related.groups : {}), [related, relatedKey])
  const received = useMemo(() => receivedEntries(torrents.entries, torrentGroups), [torrents.entries, torrentGroups])
  // PIN이 있으면 잠긴 채로 시작한다.
  const [locked, setLocked] = useState(initialSettings.pinEnabled)
  const toastSeq = useRef(0)

  const toast = useCallback((msg: string, action?: Toast['action'], ms?: number) => {
    const id = ++toastSeq.current
    setToasts((t) => [...t.slice(-3), { id, msg, action }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms ?? (action ? 6000 : 3000))
  }, [])

  useEffect(() => {
    let torrentAlive = true
    let torrentChanged = false
    const offTorrent = api.torrents.onChanged((s) => {
      torrentChanged = true
      setTorrents(s)
    })
    const loadLib = () => api.library.list().then((l) => setLibrary(new Map(l.map((e) => [e.code, e]))))
    const loadHist = () => api.history.list().then((l) => setHistory(new Map(l.map((e) => [e.code, e]))))
    loadLib()
    loadHist()
    api.catalog.status().then(setCatalog)
    api.names.list().then((m) => setNames(new Map(Object.entries(m))))
    api.titles.status().then(setTranslate)
    api.follows.status().then(setFollows, () => {})
    api.torrents.status().then(
      (s) => torrentAlive && !torrentChanged && setTorrents(s),
      () => {},
    )
    const offs = [
      api.names.onChanged((m) => setNames(new Map(Object.entries(m)))),
      api.titles.onStatus(setTranslate),
      api.follows.onChanged(setFollows),
      offTorrent,
      api.titles.onDone((list) =>
        setKoTitles((m) => {
          const n = new Map(m)
          for (const t of list) n.set(t.code, t.ko)
          return n
        }),
      ),
      api.library.onChanged((code, entry) =>
        setLibrary((m) => {
          const n = new Map(m)
          if (entry) n.set(code, entry)
          else n.delete(code)
          return n
        }),
      ),
      api.library.onReload(loadLib),
      api.history.onChanged(loadHist),
      api.catalog.onStatus(setCatalog),
      api.settings.onChanged(setSettings),
      api.app.onLock(() => setLocked(true)),
      api.app.onClipboardCodes((codes) => setClipCodes(codes)),
    ]
    return () => {
      torrentAlive = false
      offs.forEach((off) => off())
    }
  }, [])

  useEffect(() => {
    if (!torrents.entries.length || !catalog?.ready) return
    let alive = true
    api.torrents.related().then(
      (groups) => alive && setRelated({ key: relatedKey, groups }),
      (e) => alive && toast(`토렌트의 다른 판 정보를 읽지 못했습니다: ${errMsg(e)}`),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relatedKey])

  // 잠겨 있는 동안 main이 창 소리를 끈다 (잠금 화면 뒤에서 샘플 영상이 울리지 않게)
  useEffect(() => {
    void api.app.setLocked(locked)
  }, [locked])

  // 자리 비움 자동 잠금
  useEffect(() => {
    if (!settings.pinEnabled || !settings.lockAfterMin || locked) return
    let timer = setTimeout(() => setLocked(true), settings.lockAfterMin * 60_000)
    const reset = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setLocked(true), settings.lockAfterMin * 60_000)
    }
    const events = ['mousemove', 'keydown', 'wheel', 'mousedown'] as const
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }))
    return () => {
      clearTimeout(timer)
      events.forEach((e) => window.removeEventListener(e, reset))
    }
  }, [settings.pinEnabled, settings.lockAfterMin, locked])

  const updateSettings = useCallback(
    async (patch: Partial<Settings>) => {
      try {
        setSettings(await api.settings.set(patch))
      } catch (e) {
        toast(`설정을 저장하지 못했습니다: ${errMsg(e)}`)
      }
    },
    [toast],
  )

  const patchLibrary = useCallback(
    async (code: string, patch: LibraryPatch) => {
      try {
        return await api.library.patch(code, patch)
      } catch (e) {
        toast(`저장하지 못했습니다: ${errMsg(e)}`)
        return undefined
      }
    },
    [toast],
  )

  const lock = useCallback(() => {
    if (settings.pinEnabled) setLocked(true)
  }, [settings.pinEnabled])

  const unlock = useCallback(async (pin: string) => {
    const r = await api.pin.verify(pin)
    if (r.ok) setLocked(false)
    return r
  }, [])

  /** 열린 뷰어만 바꾼다 (같은 것을 돌려주면 그대로) */
  const setViewer = useCallback(
    (fn: (v: ViewerState) => ViewerState) =>
      setViewerNav((n) => {
        if (!n.open) return n
        const open = fn(n.open)
        return open === n.open ? n : { ...n, open }
      }),
    [],
  )
  const openViewer = useCallback(
    (items: WorkSummary[], index: number, push = false, paging?: ViewerPaging) =>
      setViewerNav((n) => {
        const next: ViewerState = { items, index, ...(paging ? { paging } : {}) }
        // 새로 연 뷰어는 앞으로 갈 곳이 없다 (뒤로 가기로 닫은 뷰어도 버린다)
        return { open: push && n.open ? linkedPush(n.open, next) : next, closed: null }
      }),
    [],
  )
  const mergeViewerPage = useCallback(
    (key: string, load: PageLoad, incoming: WorkSummary[]) =>
      setViewer((v) => {
        if (!v.paging || v.paging.key !== key) return v
        const m = mergePage(v.items, v.index, v.paging, load, incoming)
        return m.items === v.items
          ? v
          : { ...v, items: m.items, index: m.index, paging: { ...v.paging, ...m.span, pageByCode: extendViewerPages(v.paging.pageByCode, incoming, load.page) } }
      }),
    [setViewer],
  )
  const setViewerIndex = useCallback((index: number) => setViewer((v) => (v.index === index ? v : { ...v, index })), [setViewer])
  const reflectViewerPage = useCallback(() => {
    let source = viewerRef.current
    while (source?.back) source = source.back
    if (!source?.paging) return
    const page = viewerPage(source.items, source.index, source.paging.pageByCode)
    if (page !== null && source.paging.onClose?.(page) === true) followedViewerPage.current = true
  }, [])
  const viewerBack = useCallback(() => {
    if (viewerRef.current && !viewerRef.current.back) reflectViewerPage()
    setViewerNav(openBack)
  }, [reflectViewerPage])
  const viewerForward = useCallback(() => setViewerNav(openForward), [])
  const forgetClosedViewer = useCallback(() => {
    // 뒤 목록의 쪽 반영은 다른 화면으로 이동한 것이 아니다. 앞으로 다시 여는 기록을 지킨다.
    if (followedViewerPage.current) {
      followedViewerPage.current = false
      return
    }
    setViewerNav((n) => (n.closed ? { ...n, closed: null } : n))
  }, [])
  const closeViewer = useCallback(() => {
    reflectViewerPage()
    setViewerNav({ open: null, closed: null })
  }, [reflectViewerPage])
  const relocateViewer = useCallback(async () => {
    const codes = viewerCodes(viewerNavRef.current)
    if (!codes.length) return
    const found = new Map<string, WorkSummary>()
    for (let i = 0; i < codes.length; i += 2000) for (const w of await api.byCodes(codes.slice(i, i + 2000))) found.set(w.code, w)
    const asked = new Set(codes)
    setViewerNav((n) => relocateViewers(n, asked, found))
  }, [])
  // 작품 데이터를 새로 넣으면 작품 번호가 바뀐다: 열린 뷰어가 다른 작품의 정보·표지를 보이거나 그 제목을 보관함에 저장하지 않게 다시 찾는다.
  // 상태가 오기 전의 짧은 틈과 여기서 못 찾은 것은 useViewerDetail이 품번이 다른 정보를 버리고 다시 부른다
  const importedAt = catalog?.ready ? catalog.importedAt : null
  const lastImport = useRef(importedAt)
  useEffect(() => {
    if (importedAt === null) return
    const before = lastImport.current
    lastImport.current = importedAt
    if (before !== null && before !== importedAt) relocateViewer().catch(() => {})
  }, [importedAt, relocateViewer])
  const viewerReopenable = !viewer && !!viewerNav.closed
  const closeClip = useCallback(() => setClipCodes(null), [])

  const setName = useCallback(
    async (kind: PersonKind, id: number, name: string | null) => {
      try {
        setNames(new Map(Object.entries(await api.names.set(kind, id, name))))
      } catch (e) {
        toast(`이름을 저장하지 못했습니다: ${errMsg(e)}`)
      }
    },
    [toast],
  )

  const setFollow = useCallback(
    async (kind: FollowKind, id: number, name: string, on: boolean) => {
      try {
        setFollows(await (on ? api.follows.follow(id, name, kind) : api.follows.unfollow(id, kind)))
        toast(on ? `${name} 팔로우를 시작했습니다. 새 작품이 들어오면 보관함 → 팔로우에 모입니다` : `${name} 팔로우를 끊었습니다`)
      } catch (e) {
        toast(errMsg(e))
      }
    },
    [toast],
  )

  const value = useMemo(
    () => ({
      settings,
      updateSettings,
      library,
      patchLibrary,
      history,
      catalog,
      toast,
      locked,
      lock,
      unlock,
      clipCodes,
      closeClip,
      names,
      setName,
      follows,
      torrents,
      received,
      torrentGroups,
      setFollow,
    }),
    // prettier-ignore
    [
      settings, updateSettings, library, patchLibrary, history, catalog, toast, locked, lock, unlock,
      clipCodes, closeClip, names, setName, follows, torrents, received, torrentGroups, setFollow,
    ],
  )
  const viewerValue = useMemo(() => ({ viewer, viewerReopenable }), [viewer, viewerReopenable])
  const viewerActions = useMemo(
    () => ({ openViewer, mergeViewerPage, setViewerIndex, viewerBack, viewerForward, forgetClosedViewer, closeViewer, relocateViewer }),
    [openViewer, mergeViewerPage, setViewerIndex, viewerBack, viewerForward, forgetClosedViewer, closeViewer, relocateViewer],
  )
  return (
    <Ctx.Provider value={value}>
      <ViewerActionsCtx.Provider value={viewerActions}>
        <ViewerCtx.Provider value={viewerValue}>
          <ToastsCtx.Provider value={toasts}>
            <TitlesCtx.Provider value={titlesStore}>
              <TranslateCtx.Provider value={translate}>{children}</TranslateCtx.Provider>
            </TitlesCtx.Provider>
          </ToastsCtx.Provider>
        </ViewerCtx.Provider>
      </ViewerActionsCtx.Provider>
    </Ctx.Provider>
  )
}

// ---------- 작품 상세 캐시 ----------

const detailCache = new Map<number, Promise<import('@shared/types').WorkDetail | null>>()

export function loadDetail(id: number) {
  let p = detailCache.get(id)
  if (!p) {
    p = api.detail(id)
    p.then(
      (detail) => {
        if (!detail) detailCache.delete(id)
      },
      () => detailCache.delete(id),
    )
    detailCache.set(id, p)
    if (detailCache.size > 500) detailCache.delete(detailCache.keys().next().value as number)
  }
  return p
}

const similarCache = new Map<string, Promise<SimilarWork[]>>()

/** 뷰어 아래의 비슷한 작품 (작품·기준마다 기억한다) */
export function loadSimilar(id: number, mode: SimilarMode): Promise<SimilarWork[]> {
  const key = `${id}:${mode}`
  let p = similarCache.get(key)
  if (!p) {
    p = api.similar(id, mode)
    p.catch(() => similarCache.delete(key))
    similarCache.set(key, p)
    if (similarCache.size > 300) similarCache.delete(similarCache.keys().next().value as string)
  }
  return p
}

const datedCache = new Map<string, Promise<SimilarDated>>()

/** 비슷한 작품의 한 기준을 발매일순으로 (작품·기준·순서마다 기억한다) */
export function loadSimilarDated(id: number, mode: SimilarMode, order: 'new' | 'old'): Promise<SimilarDated> {
  const key = `${id}:${mode}:${order}`
  let p = datedCache.get(key)
  if (!p) {
    p = api.similarDated(id, mode, order)
    p.catch(() => datedCache.delete(key))
    datedCache.set(key, p)
    if (datedCache.size > 300) datedCache.delete(datedCache.keys().next().value as string)
  }
  return p
}

/** 작품 데이터를 새로 가져오면 번호가 바뀌므로 비운다. */
export function clearDetailCache(): void {
  detailCache.clear()
  similarCache.clear()
  datedCache.clear()
}

/** 비슷한 작품만 비운다 (가리기 설정이 바뀌었을 때) */
export function clearSimilarCache(): void {
  similarCache.clear()
  datedCache.clear()
}
