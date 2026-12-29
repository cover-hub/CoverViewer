// 작품 데이터 IPC: 검색·자동완성·상세, 데이터 확인·받기·가져오기, 팔로우(배우·시리즈·감독·레이블).
import { dialog, type BrowserWindow } from 'electron'
import type { Api } from '@shared/api'
import { SIMILAR_MODES, type Settings } from '@shared/types'
import type { VideoListing } from '@shared/videoTypes'
import type { CatalogService } from '../catalog/service'
import type { FollowService } from '../follows'
import type { JsonStore } from '../jsonStore'
import type { LibraryStore } from '../library'
import { cleanTasteOptions, tasteRequest, type PicksState } from '../taste'
import { jpToday } from '../catalog/query/sql'
import { interestShift } from '../videos/interest'
import { ownedCodes } from '../videos/listing'
import type { VideoService } from '../videos/service'
import type { TitleSearch } from '../translate/search'
import type { TorrentLibrary } from '../torrentLibrary'
import { cleanTerms, flag, followKindOf, isTermKind, oneOf, optFollowRefs, str, strList } from './args'
import type { Handlers } from './register'

/** 작품·배우·시리즈 번호: 양의 정수만 (아니면 null) */
function posId(v: unknown): number | null {
  const id = Number(v)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export interface CatalogIpcDeps {
  catalog: CatalogService
  titleSearch?: TitleSearch
  follows: FollowService
  /** 확인·본 작품 숨기기 필터, 취향 추천의 즐겨찾기 */
  library: LibraryStore
  /** 취향 추천의 평점·재생 (내 영상은 작품 데이터를 연 뒤에 만든다) */
  videos: () => VideoService | null
  settings: JsonStore<Settings>
  /** 새 작품을 마지막으로 본 상태 */
  picks: JsonStore<PicksState>
  torrents?: TorrentLibrary
  win: () => BrowserWindow | null
}

export function catalogHandlers({
  catalog,
  titleSearch,
  follows,
  library,
  videos,
  settings,
  picks,
  torrents,
  win,
}: CatalogIpcDeps): Pick<
  Handlers<Api>,
  | 'search'
  | 'suggest'
  | 'detail'
  | 'similar'
  | 'similarDated'
  | 'entity'
  | 'seriesMap'
  | 'coStars'
  | 'rankDetail'
  | 'byCodes'
  | 'runtimes'
  | 'taste'
  | 'tasteScore'
  | 'ownedTaste'
  | 'tasteSeen'
  | 'interestShift'
  | 'catalog'
  | 'follows'
> {
  const torrentInput = () => {
    const s = torrents?.status()
    return s?.folder ? { torrents: { codes: s.entries.map((e) => e.code), useTaste: settings.get().torrentTaste } } : {}
  }
  const trashedInput = (listing: VideoListing | undefined) => (listing?.trashed ? { trashed: { works: listing.trashed, useTaste: settings.get().trashedTaste } } : {})
  const scoreRequest = () => {
    const v = videos()
    const listing = v?.listing()
    return tasteRequest(
      listing?.files ?? [],
      v?.playedMap() ?? {},
      library.list(),
      [],
      { mode: 'all', period: 'all', upcoming: true, showViewed: true, owned: 'all', downloaded: 'all' },
      settings.get().tasteMuted,
      null,
      { boosted: settings.get().tasteBoosted, boostFactors: settings.get().tasteBoostFactors, ...torrentInput(), ...trashedInput(listing) },
    )
  }
  return {
    search: (req) => {
      const exclude = new Set<string>()
      if (req?.filters?.hideChecked) for (const e of library.list()) if (e.checked) exclude.add(e.code)
      if (req?.filters?.hideViewed) for (const h of library.historyList()) exclude.add(h.code)
      // 조건의 종류는 SQL 열 이름이 되므로 모르는 종류의 조건은 뺀다 (나머지 요청은 그대로)
      const clean = { ...req, text: str(req?.text), terms: cleanTerms(req?.terms) }
      const taste = clean.sort === 'taste' ? scoreRequest() : undefined
      if (taste) return titleSearch ? titleSearch.search(clean, [...exclude], taste) : catalog.search(clean, [...exclude], null, taste)
      return titleSearch ? titleSearch.search(clean, [...exclude]) : catalog.search(clean, [...exclude])
    },
    suggest: (text) => catalog.suggest(str(text)),
    detail: (id) => catalog.detail(Number(id)),
    similar: (id, mode) => catalog.similar(Number(id), oneOf(mode, SIMILAR_MODES, 'all')),
    similarDated: (id, mode, order, offset) =>
      catalog.similarDated(
        Number(id),
        oneOf(mode, SIMILAR_MODES, 'all'),
        order === 'old' ? 'old' : 'new',
        offset == null || !Number.isFinite(Number(offset)) ? undefined : Math.max(0, Math.floor(Number(offset))),
      ),
    // 모르는 종류는 SQL에 넣지 않고 없는 것으로 답한다
    entity: (kind, id) => (isTermKind(kind) ? catalog.entity(kind, Number(id)) : null),
    seriesMap: (raw) => {
      const id = posId(raw)
      return id === null ? null : catalog.seriesMap(id)
    },
    coStars: (raw) => {
      const id = posId(raw)
      return id === null ? null : catalog.coStars(id)
    },
    rankDetail: (raw) => {
      const id = posId(raw)
      return id === null ? null : catalog.rankDetail(id)
    },
    byCodes: (codes) => catalog.byCodes(strList(codes, 5000)),
    runtimes: (codes) => catalog.runtimes(strList(codes, 5000)),
    taste: (opts) => {
      const v = videos()
      const listing = v?.listing()
      const req = tasteRequest(
        listing?.files ?? [],
        v?.playedMap() ?? {},
        library.list(),
        library.historyList(),
        cleanTasteOptions(opts),
        settings.get().tasteMuted,
        picks.get().seen,
        {
          hidden: settings.get().tasteHidden,
          boosted: settings.get().tasteBoosted,
          boostFactors: settings.get().tasteBoostFactors,
          ...torrentInput(),
          ...trashedInput(listing),
        },
      )
      return catalog.taste(req)
    },
    tasteSeen: async () => {
      const today = jpToday()
      const codes = await catalog.upcomingCodes(today)
      if (codes) picks.set({ seen: { seenDate: today, seenCodes: codes } })
    },
    // 최근 재생·가진 작품은 main의 기록에서 만든다 (화면에서 받지 않는다)
    interestShift: async () => {
      const v = videos()
      if (!v) return null
      const window = v.recentWindow()
      const owned = [...new Set(ownedCodes(v.listing()))]
      const tags = await catalog.workTags([...new Set([...owned, ...window.codes.keys()])])
      return tags ? interestShift(window, owned, tags) : null
    },
    tasteScore: (raw) => {
      const id = Number(raw)
      return Number.isSafeInteger(id) && id > 0 ? catalog.tasteScore(scoreRequest(), id) : null
    },
    ownedTaste: () => {
      const v = videos()
      return v ? catalog.ownedTaste(scoreRequest(), [...new Set(ownedCodes(v.listing()))]) : null
    },

    catalog: {
      status: () => catalog.status(),
      check: async () => {
        await catalog.check()
      },
      update: (force) => catalog.update(flag(force)),
      importFile: async () => {
        const r = await dialog.showOpenDialog(win()!, {
          title: 'r18.dev 덤프 파일 선택',
          properties: ['openFile'],
          filters: [{ name: 'r18.dev 덤프 (sql.gz)', extensions: ['gz'] }],
        })
        if (r.canceled || !r.filePaths[0]) return
        await catalog.importFile(r.filePaths[0])
      },
      cancel: () => catalog.cancel(),
      watchReport: () => catalog.watchReport(),
      watchSeen: () => catalog.markWatchSeen(),
    },

    follows: {
      status: () => follows.status(),
      follow: async (id, name, kind) => follows.follow(Number(id), str(name), followKindOf(kind)),
      unfollow: async (id, kind) => follows.unfollow(Number(id), followKindOf(kind)),
      seen: (keys) => follows.markSeen(optFollowRefs(keys)),
      news: (keys) => follows.news(optFollowRefs(keys)),
    },
  }
}
