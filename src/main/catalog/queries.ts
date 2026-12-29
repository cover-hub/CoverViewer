// 작품 데이터베이스 조회. 검색 워커 안에서 돌고, 단독으로도 테스트할 수 있다.
// 역할별 조회는 query 폴더에 있고, CatalogQueries는 그것들을 묶어 워커에 한 이름으로 내놓는다.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import type { KnownParts } from '@shared/nameKo'
import { titleHash } from '@shared/titleKo'
import type {
  CoStars,
  EntityInfo,
  TermImpact,
  FollowKind,
  FollowNews,
  NameOverrides,
  PersonKind,
  RankDetail,
  SearchRequest,
  SearchResult,
  SeriesMap,
  SimilarDated,
  SimilarMode,
  SimilarWork,
  SuggestResult,
  TasteResult,
  TasteScore,
  TermKind,
  WorkDetail,
  WorkRuntime,
  WorkSummary,
} from '@shared/types'
import type { HideOptions } from '@shared/hideRules'
import { CodeAliases } from './codeAliases'
import { CoStarQueries } from './query/coStars'
import { Editions } from './query/editions'
import { Entities } from './query/entities'
import { FollowQueries } from './query/follows'
import { FollowTargets, type FollowTarget, type FollowTargetRow } from './query/followTargets'
import { HideIndex } from './query/hide'
import { PersonNames } from './query/names'
import { OwnedWorks } from './query/owned'
import { WorkRank } from './query/rank'
import { Search } from './query/search'
import { SeriesMapQueries } from './query/seriesMap'
import { SimilarQueries } from './query/similar'
import { SimilarDatedQueries } from './query/similarDated'
import type { CoverRow, Paged, Row } from './query/sql'
import { Suggest } from './query/suggest'
import { TasteQueries, type TasteRequest } from './query/taste'
import { TitleQueries, type TitleSource } from './query/titles'
import { WatchQueries, type WatchFollow, type WatchItem } from './query/watch'
import { Works, type WorkTags } from './query/works'

/**
 * 검색용으로 작품 데이터를 읽기 전용으로 연다. 번역 제목 파일이 있으면 붙인다(t).
 * 원제가 바뀐 작품은 예전 번역을 쓰지 않으려고 원제 해시 함수 h()를 등록한다.
 */
export function openCatalogDb(file: string, titlesFile?: string | null): { db: DatabaseSync; titles: boolean } {
  const db = new DatabaseSync(file, { readOnly: true })
  // 임시 표(다른 판 짝)·정렬용 임시 자료는 메모리에 둔다 (%TEMP%에 파일을 만들지 않게)
  db.exec('PRAGMA cache_size = -131072; PRAGMA mmap_size = 1073741824; PRAGMA temp_store = MEMORY;')
  db.function('h', { deterministic: true }, (s: unknown) => (typeof s === 'string' ? titleHash(s) : null))
  let titles = false
  if (titlesFile && fs.existsSync(titlesFile)) {
    try {
      db.prepare('ATTACH DATABASE ? AS t').run(titlesFile)
      titles = true
    } catch (e) {
      console.error('번역 제목 파일을 붙이지 못했습니다', e)
    }
  }
  return { db, titles }
}

export class CatalogQueries {
  private names = new PersonNames()
  private works: Works
  private owned: OwnedWorks
  private entities: Entities
  private searcher: Search
  private suggester: Suggest
  private titleQueries: TitleQueries
  private follows: FollowQueries
  /** 팔로우 조회의 입구 (배우는 follows에 맡긴다) */
  private followTargets: FollowTargets
  private similars: SimilarQueries
  private dated: SimilarDatedQueries
  /** 시리즈 수집 지도 */
  private seriesMaps: SeriesMapQueries
  /** 같이 나온 배우 */
  private coStarQueries: CoStarQueries
  private tastes: TasteQueries
  private editions: Editions
  private hide: HideIndex
  /** 대작순 점수 */
  private rank: WorkRank
  /** 관심 작품 정보 변경의 사본 */
  private watch: WatchQueries

  /** titles: 번역 제목 파일(t)이 붙어 있음 */
  constructor(db: DatabaseSync, titles = false) {
    const aliases = new CodeAliases(db)
    this.editions = new Editions(db)
    this.hide = new HideIndex(db)
    this.rank = new WorkRank(db, this.editions)
    this.works = new Works(db, titles, this.names, this.editions, aliases)
    this.owned = new OwnedWorks(db, this.works)
    this.entities = new Entities(db, this.names, this.works, this.owned, this.editions)
    this.tastes = new TasteQueries(db, this.works, this.owned, this.names, this.hide)
    this.searcher = new Search(db, titles, this.works, this.owned, this.entities, this.editions, this.hide, this.tastes, this.rank)
    this.suggester = new Suggest(db, this.names, this.works)
    this.titleQueries = new TitleQueries(db, titles, this.names, this.works)
    this.follows = new FollowQueries(db, this.works, this.entities, this.editions, this.hide)
    this.followTargets = new FollowTargets(db, this.works, this.entities, this.editions, this.follows, this.hide)
    this.similars = new SimilarQueries(db, this.works, this.hide)
    this.dated = new SimilarDatedQueries(db, this.works, this.editions, this.similars, this.hide)
    this.seriesMaps = new SeriesMapQueries(db, this.works, this.editions)
    this.coStarQueries = new CoStarQueries(db, this.names, this.editions, this.hide, this.owned)
    this.watch = new WatchQueries(db, this.works)
  }

  /**
   * 같은 작품의 다른 판 짝을 읽는다. 데이터에 표가 없으면(예전 가져오기) 찾는 단계 함수를 돌려준다:
   * 워커가 사이사이 부르고, 끝나면 true. 그 전의 검색은 판을 묶지 않는다.
   */
  openEditions(): (() => boolean) | null {
    return this.editions.open()
  }

  /**
   * 대작순 점수 표를 연다. 데이터에 표가 없으면(예전 가져오기) 만드는 단계 함수를 돌려준다 (끝나면 true).
   * 판 점수를 쓰므로 다른 판을 다 찾은 뒤에 부른다. 그 전의 대작순은 최신순과 같다.
   */
  openRank(): (() => boolean) | null {
    return this.rank.open()
  }

  /** 가릴 수 있는 작품 표를 만드는 단계 함수 (끝나면 true). 그 전의 검색·추천은 가리지 않는다 */
  openHide(): () => boolean {
    return this.hide.open()
  }

  /** 가리기 설정 (null이면 가리지 않는다). 검색·추천·비슷한 작품·팔로우 소식이 쓴다 */
  setHide(o: HideOptions | null): void {
    this.hide.setOptions(o)
  }

  // ---------- 이름·내 영상 ----------

  setOverrides(map: NameOverrides): void {
    this.names.setOverrides(map)
  }

  setOwned(codes: string[]): void {
    this.owned.set(codes)
  }

  setKnown(known: KnownParts): void {
    this.names.setKnown(known)
  }

  /** 한글 이름 (자동). 사용자가 고친 이름은 화면이 덮어쓴다. */
  personKo(kind: PersonKind, r: Row): string | null {
    return this.names.personKo(kind, r)
  }

  // ---------- 제목 번역 ----------

  titleSources(codes: string[], all = false): { todo: TitleSource[]; done: { code: string; ko: string | null }[] } {
    return this.titleQueries.titleSources(codes, all)
  }

  termImpact(sources: string[], limit: number): TermImpact[] | null {
    return this.titleQueries.termImpact(sources, limit)
  }

  // ---------- 작품 요약 ----------

  meta(): Record<string, string> {
    return this.works.meta()
  }

  summaries(ids: number[]): Paged<WorkSummary[]> {
    return this.works.summaries(ids)
  }

  idsByCodes(codes: string[]): Map<string, number> {
    return this.works.idsByCodes(codes)
  }

  byCodes(codes: string[]): Paged<WorkSummary[]> {
    return this.works.byCodes(codes)
  }

  relatedCodes(codes: string[]): Record<string, string[]> {
    return this.works.relatedCodes(codes)
  }

  runtimes(codes: string[]): WorkRuntime[] {
    return this.works.runtimes(codes)
  }

  workTags(codes: string[]): WorkTags {
    return this.works.workTags(codes)
  }

  // ---------- 관심 작품 정보 변경 (바꾸기 전·뒤 사본) ----------

  watchFollowCodes(list: WatchFollow[], since: string, max: number): string[] {
    return this.watch.followCodes(list, since, max)
  }

  watchSnapshot(codes: string[]): WatchItem[] {
    return this.watch.snapshot(codes)
  }

  prefixSamples(prefix: string, limit = 3): { num: number; urls: string[] }[] {
    return this.works.prefixSamples(prefix, limit)
  }

  covers(ids: number[]): CoverRow[] {
    return this.works.covers(ids)
  }

  // ---------- 검색·자동완성 ----------

  search(req: SearchRequest, exclude: string[] = [], japanese: string | null = null, taste?: TasteRequest): Paged<SearchResult> {
    return this.searcher.search(req, exclude, japanese, taste)
  }

  matchingCodes(req: SearchRequest, exclude: string[], japanese: string | null): string[] {
    return this.searcher.matchingCodes(req, exclude, japanese)
  }

  releasedCodes(codes: string[], after: string): string[] {
    return this.works.releasedCodes(codes, after)
  }

  suggest(input: string): SuggestResult {
    return this.suggester.suggest(input)
  }

  // ---------- 팔로우 (배우·시리즈·감독·레이블) ----------

  followState(list: FollowTarget[]): FollowTargetRow[] {
    return this.followTargets.followState(list)
  }

  followNews(list: FollowTarget[]): Paged<FollowNews[]> {
    return this.followTargets.followNews(list)
  }

  followSeen(ids: number[], today: string, kind?: FollowKind): FollowTarget[] {
    return this.followTargets.followSeen(ids, today, kind)
  }

  /** 팔로우한 배우들의 작품 모두의 품번, 발매일 최신 순 (제목 미리 번역) */
  followActressCodes(ids: number[]): string[] {
    return this.followTargets.actressCodes(ids)
  }

  // ---------- 배우·제작사 정보, 작품 상세 ----------

  entity(kind: TermKind, id: number): EntityInfo | null {
    return this.entities.entity(kind, id)
  }
  /** 뷰어 아래의 비슷한 작품 */
  similar(id: number, mode?: SimilarMode, limit?: number): Paged<SimilarWork[]> {
    return this.similars.similar(id, mode, limit)
  }

  /** 비슷한 작품의 한 기준에 드는 작품을 발매일순으로 (offset 생략: 보는 작품 둘레, 지정: 그 자리부터 최대 48편) */
  similarDated(id: number, mode: SimilarMode, order: 'new' | 'old', offset?: number): Paged<SimilarDated> {
    return this.dated.dated(id, mode, order, offset)
  }

  /** 시리즈 수집 지도: 그 시리즈의 작품 모두를 발매일 옛것부터 (같은 작품의 다른 판은 한 편, 판 품번을 함께) */
  seriesMap(seriesId: number): SeriesMap {
    return this.seriesMaps.seriesMap(seriesId)
  }

  /** 뷰어의 제작 규모 점수 내역 (대작순과 같은 규칙, 판매·인기 아님). 작품이 없으면 null */
  rankDetail(id: number): RankDetail | null {
    return this.rank.detail(id, (i, stored) => this.works.code(i, stored))
  }

  /** 배우 머리말의 "함께 출연": 함께 나온 배우와 공동 작품 수·보유 수 (단체작·총집편·발매 예정은 세지 않는다) */
  coStars(actressId: number): CoStars {
    return this.coStarQueries.coStars(actressId)
  }

  /** 내 취향 추천 (가진 작품의 무게로 취향을 만들고 안 가진 작품에 점수를 매긴다) */
  taste(req: TasteRequest): Paged<TasteResult> {
    return this.tastes.taste(req)
  }

  ownedTaste(req: TasteRequest, codes: string[]): Record<string, number> {
    return this.tastes.ownedScores(req, codes)
  }

  tasteScore(req: TasteRequest, id: number): TasteScore | null {
    return this.tastes.scoreDetail(req, id)
  }

  /** 새 작품을 봤다고 남길 때: 오늘 뒤에 발매될 작품의 품번 */
  upcomingCodes(today: string): string[] {
    return this.tastes.upcomingCodes(today)
  }

  detail(id: number): Paged<WorkDetail> | null {
    return this.entities.detail(id)
  }
}
