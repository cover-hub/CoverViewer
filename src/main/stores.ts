// 앱 기록(데이터 폴더의 JSON 파일) 열기. 파일 이름은 dataFiles.ts에 있다.
// 끌 때 내릴(flush) 목록도 여기서 함께 만든다: 새 기록 파일은 여기에 더하면 끄는 곳(index.ts)을 따로 고치지 않아도 된다.
import path from 'node:path'
import { cleanSavedSearches, type SavedSearch } from '@shared/savedSearches'
import { cleanSearchAlerts, type SearchAlert } from '@shared/searchAlerts'
import { cleanWorkLists, type WorkList } from '@shared/workLists'
import type { NameOverrides, SearchHistoryEntry } from '@shared/types'
import { cleanUserTerms, type UserTerm } from '@shared/userTerms'
import { cleanTorrentState, EMPTY_TORRENTS, type TorrentState } from '@shared/torrents'
import { cleanTabState, type TabState } from '@shared/tabState'
import { cleanOperations, type OperationEntry } from '@shared/operations'
import { logError } from './appLog'
import { cleanCatalogState, EMPTY_CATALOG_STATE, type CatalogState } from './catalog/checkSchedule'
import { cleanWatchState, EMPTY_WATCH, type WatchState } from './catalog/watch'
import { DATA } from './dataFiles'
import { JsonStore, openedJsonStores } from './jsonStore'
import { LibraryStore } from './library'
import { PinLock } from './security'
import { createSettingsStore } from './settings'
import { cleanPicksState, type PicksState } from './taste'
import { WindowStateKeeper } from './windowState'
import { cleanSearchTranslations, type SearchTranslations } from './translate/search'
import { OperationLog } from './operations'

/** 끌 때 남은 쓰기를 디스크에 내릴 수 있는 것 */
export interface Flushable {
  flush(): void
}

/** 고친 한글 이름 ("actress:123" → 이름). 열쇠 모양이 맞고 이름이 빈칸이 아닌 것만, 이름은 100자까지 */
export function cleanNameOverrides(loaded: unknown): NameOverrides {
  const out: NameOverrides = {}
  if (loaded && typeof loaded === 'object')
    for (const [k, v] of Object.entries(loaded as Record<string, unknown>))
      if (/^(actress|actor|director):\d+$/.test(k) && typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 100)
  return out
}

/** 데이터 폴더의 기록을 연다. saveRoot: 저장 기본 폴더 (CoverViewer\저장한 파일) */
export function openStores(userData: string, saveRoot: string) {
  const file = (name: string) => path.join(userData, name)
  const flushOnQuit: Flushable[] = []
  /** 끌 때 내릴 목록에 넣고 그대로 돌려준다 */
  const keep = <T extends Flushable>(s: T): T => {
    flushOnQuit.push(s)
    return s
  }
  // 데이터 폴더 바로 아래의 JSON 기록과 한글 검색어 캐시. 내 영상(videos\)은 VideoService가 맡는다.
  const dir = path.resolve(userData)
  const searchCacheFile = path.resolve(file(DATA.searchTranslations))
  const own = () => openedJsonStores().filter((s) => path.dirname(path.resolve(s.path)) === dir || path.resolve(s.path) === searchCacheFile)
  const name = (s: JsonStore<unknown>) => path.relative(dir, path.resolve(s.path))

  return {
    settings: keep(createSettingsStore(file(DATA.settings), saveRoot)),
    operations: keep(new OperationLog(new JsonStore<OperationEntry[]>(file(DATA.operations), [], cleanOperations), file(DATA.operationJournal))),
    tabState: keep(new JsonStore<TabState | null>(file(DATA.tabState), null, cleanTabState)),
    // PIN은 바꿀 때 바로 쓴다
    pin: new PinLock(file(DATA.security)),
    searches: keep(new JsonStore<SearchHistoryEntry[]>(file(DATA.searches), [])),
    savedSearches: keep(new JsonStore<SavedSearch[]>(file(DATA.savedSearches), [], cleanSavedSearches)),
    searchAlerts: keep(new JsonStore<SearchAlert[]>(file(DATA.searchAlerts), [], cleanSearchAlerts)),
    // 보관함 › 내 목록 (바꿀 때마다 바로 쓰고, 못 쓰면 되돌린다)
    workLists: keep(new JsonStore<WorkList[]>(file(DATA.workLists), [], cleanWorkLists)),
    overrides: keep(new JsonStore<Record<string, string>>(file(DATA.coverOverrides), {})),
    found: keep(new JsonStore<Record<string, { url: string; at: number }>>(file(DATA.coverFound), {})),
    catalogState: keep(new JsonStore<CatalogState>(file(DATA.catalogState), EMPTY_CATALOG_STATE, cleanCatalogState)),
    catalogWatch: keep(new JsonStore<WatchState>(file(DATA.catalogWatch), EMPTY_WATCH, cleanWatchState)),
    library: keep(new LibraryStore(file(DATA.library), file(DATA.history))),
    // 추천 › 새 작품을 마지막으로 본 상태 (그 뒤에 들어온 작품에 표시)
    picks: keep(new JsonStore<PicksState>(file(DATA.picks), { seen: null }, cleanPicksState)),
    torrents: keep(new JsonStore<TorrentState>(file(DATA.torrents), { folder: '', snapshot: EMPTY_TORRENTS }, cleanTorrentState)),
    // 창 위치는 창을 닫을 때 스스로 쓴다
    windowState: new WindowStateKeeper(file(DATA.window)),
    // ---------- 한글 이름 ----------
    // 사용자가 고친 한글 이름 ("actress:123" → 이름)
    names: keep(new JsonStore<NameOverrides>(file(DATA.names), {}, cleanNameOverrides)),
    // 내 용어집 (제목 번역 때 원문 속 용어를 정한 한국어로 바꿔 넣는다)
    terms: keep(new JsonStore<UserTerm[]>(file(DATA.terms), [], cleanUserTerms)),
    searchTranslations: keep(new JsonStore<SearchTranslations>(file(DATA.searchTranslations), {}, cleanSearchTranslations)),

    /** 나중에 만드는 기록(팔로우 등)도 끌 때 내릴 목록에 넣는다 */
    keep,
    /** 읽지 못해 기본값으로 시작한 기록 파일 이름 (그 파일은 쓰지 않는다) */
    readFailures(): string[] {
      return own()
        .filter((s) => s.readFailed)
        .map(name)
    },
    /** 끌 때 남은 쓰기를 모두 디스크에 내린다. 쓰지 못한 기록 파일 이름을 남기고 돌려준다. */
    flushAll(): string[] {
      for (const s of flushOnQuit) s.flush()
      // 아직 못 쓴 것(목록 밖에서 연 창 위치 등도)은 한 번 더 써 보고, 그래도 못 쓴 것만 알린다
      const failed = own()
        .filter((s) => s.unsaved && !s.flush())
        .map(name)
      if (failed.length) logError('stores 저장 실패', failed.join(', '))
      return failed
    },
  }
}

export type AppStores = ReturnType<typeof openStores>
