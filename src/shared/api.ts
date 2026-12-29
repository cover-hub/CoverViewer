import type { TabState } from './tabState'
import type { SavedSearch } from './savedSearches'
import type { SearchAlertStatus } from './searchAlerts'
import type { WorkList } from './workLists'
import type { BackupInfo, RestoreCheck } from './backup'
import type {
  CacheStats,
  CatalogStatus,
  CoverFailure,
  CoverInfo,
  CoStars,
  EntityInfo,
  FollowKind,
  FollowNews,
  FollowStatus,
  HistoryEntry,
  ImportResult,
  LibraryEntry,
  LibraryPatch,
  NameOverrides,
  PersonKind,
  RankDetail,
  RestoreChoices,
  RestoreRequest,
  SearchHistoryEntry,
  SearchRequest,
  SearchResult,
  SeriesMap,
  Settings,
  SimilarDated,
  SimilarMode,
  SimilarWork,
  SuggestResult,
  TasteOptions,
  TasteResult,
  TasteScore,
  TermImpact,
  TermKind,
  TitleKo,
  TranslateStatus,
  WatchReport,
  WorkDetail,
  WorkRuntime,
  WorkSummary,
} from './types'
import type { UserTerm } from './userTerms'
import type { VideosApi } from './videoApi'
import type { InterestShift } from './videoTypes'
import type { TorrentStatus } from './torrents'
import type { OperationSnapshot } from './operations'

type Off = () => void

/** 표지 하나를 가리키는 값 */
export interface CoverRef {
  id: number | null
  code: string
}

/** preload가 window.api로 노출하는 인터페이스 */
export interface Api {
  /** 중요한 작업 결과와 현재 저장 문제. 화면에서 임의 기록이나 파일 작업 재실행은 받지 않는다. */
  operations: {
    list(): Promise<OperationSnapshot>
    onChanged(cb: () => void): Off
  }
  search(req: SearchRequest): Promise<SearchResult>
  suggest(text: string): Promise<SuggestResult>
  detail(id: number): Promise<WorkDetail | null>
  /** 뷰어 아래의 비슷한 작품 (같은 시리즈·배우·감독·제목 주제어·레이블·가까운 번호·장르) */
  similar(id: number, mode: SimilarMode): Promise<SimilarWork[]>
  /** 비슷한 작품의 한 기준(종합 말고)에 드는 작품을 발매일순으로 (offset 생략: 보는 작품 둘레, 지정: 그 자리부터 최대 48편) */
  similarDated(id: number, mode: SimilarMode, order: 'new' | 'old', offset?: number): Promise<SimilarDated>
  entity(kind: TermKind, id: number): Promise<EntityInfo | null>
  /** 시리즈 수집 지도: 그 시리즈의 작품을 발매일 옛것부터, 같은 작품의 판 품번과 함께 (작품 데이터가 없으면 null) */
  seriesMap(seriesId: number): Promise<SeriesMap | null>
  /** 배우 머리말의 "함께 출연": 함께 나온 배우·공동 작품 수·그중 보유 수 (작품 데이터가 없으면 null) */
  coStars(actressId: number): Promise<CoStars | null>
  /** 뷰어의 제작 규모 점수 내역: 대작순과 같은 규칙의 가산·감점과 판의 발매일 차이 (판매·인기 아님, 작품 데이터가 없으면 null) */
  rankDetail(id: number): Promise<RankDetail | null>
  byCodes(codes: string[]): Promise<WorkSummary[]>
  /** 품번들의 수록 시간(분)과 총집편 여부 (내 영상의 길이 검사, 읽기만. 데이터에 없는 품번은 빠진다, 데이터를 열기 전이면 null) */
  runtimes(codes: string[]): Promise<WorkRuntime[] | null>
  /** 내 취향 추천: 내 영상(평점·재생)과 즐겨찾기로 취향을 만들고 보유 여부로 고른다. 보유 작품은 자신의 기여를 뺀다 (데이터 없으면 null) */
  taste(opts: TasteOptions): Promise<TasteResult | null>
  /** 현재 기록으로 계산한 작품 하나의 취향 점수와 항목별 기여 */
  tasteScore(id: number): Promise<TasteScore | null>
  /** 가진 작품의 품번 → 취향 점수 (내 영상 › 정리 후보. 작품 데이터에 없는 품번은 빠지고, 데이터가 없으면 null) */
  ownedTaste(): Promise<Record<string, number> | null>
  /** 새 작품을 지금 봤다고 남긴다 (다음부터 이 뒤에 들어온 작품에만 "새로 들어옴") */
  tasteSeen(): Promise<void>
  /** 통계 › 재생의 최근 관심 변화: 최근 30일 재생의 배우·장르와 가진 작품 구성 (작품 데이터·내 영상이 준비 전이면 null) */
  interestShift(): Promise<InterestShift | null>

  /** 받은 .torrent 파일의 품번·날짜. 파일과 사이트는 건드리지 않는다 */
  torrents: {
    status(): Promise<TorrentStatus>
    /** 받은 품번 → 같은 작품의 모든 판 품번 (작품 데이터만 읽기) */
    related(): Promise<Record<string, string[]>>
    chooseFolder(): Promise<TorrentStatus | null>
    refresh(): Promise<TorrentStatus>
    clearFolder(): Promise<TorrentStatus>
    onChanged(cb: (s: TorrentStatus) => void): Off
  }

  savedSearches: {
    list(): Promise<SavedSearch[]>
    save(entry: SavedSearch): Promise<SavedSearch[]>
    remove(name: string): Promise<SavedSearch[]>
    alertStatus(): Promise<SearchAlertStatus[]>
    setAlert(name: string, enabled: boolean): Promise<SearchAlertStatus[]>
    seenAlerts(name: string): Promise<SearchAlertStatus[]>
    onChanged(cb: () => void): Off
  }

  /** 보관함 › 내 목록 (이름 붙인 작품 목록, 한 작품이 여러 목록에). 바꾸면 기록 파일에 쓴 뒤의 모든 목록을 돌려준다 */
  lists: {
    list(): Promise<WorkList[]>
    create(name: string): Promise<WorkList[]>
    rename(id: string, name: string): Promise<WorkList[]>
    remove(id: string): Promise<WorkList[]>
    add(id: string, codes: string[]): Promise<WorkList[]>
    removeCodes(id: string, codes: string[]): Promise<WorkList[]>
    reorder(id: string, codes: string[]): Promise<WorkList[]>
  }

  searches: {
    list(): Promise<SearchHistoryEntry[]>
    add(e: Omit<SearchHistoryEntry, 'at'>): Promise<void>
    /** 남은 목록을 돌려준다 */
    remove(label: string): Promise<SearchHistoryEntry[]>
    clear(): Promise<void>
  }

  library: {
    list(): Promise<LibraryEntry[]>
    patch(code: string, patch: LibraryPatch): Promise<LibraryEntry | null>
    remove(code: string): Promise<void>
    importCsv(): Promise<ImportResult | null>
    exportCsv(codes?: string[]): Promise<string | null>
    exportTxt(codes: string[]): Promise<string | null>
    onChanged(cb: (code: string, entry: LibraryEntry | null) => void): Off
    onReload(cb: () => void): Off
  }

  history: {
    list(): Promise<HistoryEntry[]>
    add(code: string, title: string | null): Promise<void>
    remove(code: string): Promise<void>
    clear(): Promise<void>
    onChanged(cb: () => void): Off
  }

  /** 배우·시리즈·감독·레이블 팔로우 (새 작품 알림) */
  follows: {
    status(): Promise<FollowStatus>
    follow(id: number, name: string, kind: FollowKind): Promise<FollowStatus>
    unfollow(id: number, kind: FollowKind): Promise<FollowStatus>
    /** 새 작품을 확인함으로. keys: 팔로우 열쇠(followKey, "series:77"), 없으면 모두 */
    seen(keys?: string[]): Promise<FollowStatus>
    news(keys?: string[]): Promise<FollowNews[]>
    onChanged(cb: (s: FollowStatus) => void): Off
  }

  covers: {
    info(ref: CoverRef): Promise<CoverInfo>
    failure(code: string): Promise<CoverFailure | null>
    save(ref: CoverRef): Promise<string | null>
    saveMany(refs: CoverRef[]): Promise<{ saved: number; failed: number; dir: string } | null>
    setOverride(code: string, url: string | null): Promise<CoverInfo | null>
    override(code: string): Promise<string | null>
    onSaveProgress(cb: (done: number, total: number) => void): Off
  }

  catalog: {
    status(): Promise<CatalogStatus>
    check(): Promise<void>
    update(force?: boolean): Promise<void>
    importFile(): Promise<void>
    cancel(): Promise<void>
    /** 마지막 업데이트에서 바뀐 관심 작품 (발매일·제목·배우 …, 팔로우 새 작품과 따로. 견준 적 없으면 null) */
    watchReport(): Promise<WatchReport | null>
    /** 바뀐 관심 작품을 확인함으로 */
    watchSeen(): Promise<WatchReport | null>
    onStatus(cb: (s: CatalogStatus) => void): Off
  }

  /** 한글 이름 고치기 */
  names: {
    list(): Promise<NameOverrides>
    /** name이 비었으면 자동 이름으로 되돌린다 */
    set(kind: PersonKind, id: number, name: string | null): Promise<NameOverrides>
    onChanged(cb: (map: NameOverrides) => void): Off
  }

  /** 내 용어집: 제목을 번역하기 전에 원문 속 용어를 정한 한국어로 바꿔 넣는다 (새로 번역하는 제목부터 적용) */
  terms: {
    list(): Promise<UserTerm[]>
    /** 거른 목록(원문·한국어가 모두 있는 것, 같은 원문은 앞의 것, 500개까지)을 저장하고 돌려준다 */
    set(list: UserTerm[]): Promise<UserTerm[]>
    /** 고치거나 더한 원문마다 그 글자가 원제에 들어간 기존 번역 (직접 고친 제목 표시, 다시 번역은 하지 않는다. 준비 전이면 null) */
    impact(sources: string[]): Promise<TermImpact[] | null>
  }

  /** 제목 번역 (로컬 모델) */
  titles: {
    status(): Promise<TranslateStatus | null>
    /** viewer: 뷰어에 연 작품 (가장 먼저), visible: 화면에 보이는 카드 (예전 화면 요청을 대신한다) */
    request(codes: string[], prio: 'viewer' | 'visible'): Promise<void>
    retry(): Promise<void>
    /** 사이드바의 "번역 서버 지금 끄기" (내 영상 미리 번역은 서버를 다시 켤 때까지 쉼) */
    stopNow(): Promise<void>
    /** 사이드바·설정의 "번역 서버 켜기": 서버를 미리 띄우고 쉬던 내 영상 미리 번역을 이어서 한다 */
    startNow(): Promise<void>
    /** 뷰어의 "다시 번역": 예전 결과를 쓰지 않고 새로 번역해 그 제목을 돌려준다 */
    retranslate(code: string): Promise<string>
    /** 뷰어의 "직접 고치기" */
    edit(code: string, ko: string): Promise<void>
    /** 번역과 방법 (how 4 = 직접 고침) */
    info(code: string): Promise<{ ko: string | null; how: number } | null>
    clear(): Promise<void>
    bytes(): Promise<number>
    onStatus(cb: (s: TranslateStatus) => void): Off
    onDone(cb: (list: TitleKo[]) => void): Off
  }

  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
    onChanged(cb: (s: Settings) => void): Off
  }

  pin: {
    set(newPin: string, currentPin?: string): Promise<void>
    clear(currentPin: string): Promise<void>
    verify(pin: string): Promise<{ ok: boolean; retryAfterMs: number }>
  }

  /** 내 영상 (PC·외장하드의 영상 파일) */
  videos: VideosApi

  app: {
    /** 탭마다 하던 일과 위치. 기록이 없거나 모양이 맞지 않으면 null */
    getTabState(): Promise<TabState | null>
    saveTabState(state: TabState): Promise<void>
    /** 닫기 전에 마지막 스크롤까지 받아 곧바로 저장한다 */
    savingTabState(): Promise<void>
    finishTabState(state: TabState, saved: boolean): Promise<void>
    onSaveTabState(cb: () => void): Off
    openExternal(url: string): Promise<void>
    /** 설정의 품번 주소 틀(index번째)로 이 품번의 주소를 만들어 기본 브라우저로 연다 (그 사이트에 앱이 요청하지는 않는다) */
    openCodeUrl(index: number, code: string): Promise<boolean>
    copy(text: string): Promise<void>
    hide(): Promise<void>
    /** 화면의 PIN 잠금 상태를 알린다 (main이 잠긴 동안 창 소리를 끈다) */
    setLocked(locked: boolean): Promise<void>
    shortcutStatus(): Promise<{ accelerator: string; ok: boolean }>
    cacheStats(): Promise<CacheStats>
    clearCache(): Promise<number>
    clearFailures(): Promise<void>
    coolingHosts(): Promise<{ host: string; ms: number }[]>
    paths(): Promise<{ data: string; cache: string; catalog: string }>
    /** 열지 못하면 그 이유 (열면 빈 글자) */
    openFolder(which: 'data' | 'catalog' | 'backup' | 'logs'): Promise<string>
    /** data\backup의 일일·월별·수동·되살리기 전 보관본 (최신 먼저) */
    backups(): Promise<BackupInfo[]>
    backupNow(): Promise<string | null>
    deleteBackups(sources: string[]): Promise<{ deleted: string[]; failed: { day: string; error: string }[] }>
    /** 백업 되살리기에 고를 것: 백업마다의 파일, 지금 파일, 예약된 것, 막힌 까닭 */
    restoreChoices(): Promise<RestoreChoices>
    /** 다음에 켤 때 그 백업의 파일들을 되살리도록 예약한다 (지금 파일은 그때 옆에 보관). 막혀 있거나 백업에 없으면 예외 */
    scheduleRestore(from: string, files: string[]): Promise<RestoreRequest>
    /** 예약한 되살리기를 취소한다 */
    cancelRestore(): Promise<void>
    /** 고른 백업을 별도 사본으로 점검한다. 현재 파일·예약은 바꾸지 않는다. */
    checkRestore(from: string, files: string[]): Promise<RestoreCheck>
    /** 어느 판인지: "0.1.0 · abc1234 · 2026-10-12 13:05" (버전 · 커밋 · 빌드 시각. 빌드 정보가 없으면 버전만) */
    version(): Promise<string>
    /** 켤 때 main이 모아 둔 알림(읽지 못한 기록 파일 등)을 한 번 가져간다. 가져가면 비운다 */
    takeNotices(): Promise<string[]>
    onLock(cb: () => void): Off
    onClipboardCodes(cb: (codes: string[]) => void): Off
    onFullscreen(cb: (on: boolean) => void): Off
  }
}
