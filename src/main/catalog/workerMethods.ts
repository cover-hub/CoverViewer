// 작품 데이터베이스 워커가 하는 일 (검색 워커·가져오기 워커 같은 것). 워커 진입(worker.ts)은 메시지만 넘기고,
// 여기는 스레드에 손대지 않아서 테스트에서 같은 스레드로 돌릴 수 있다. CatalogMethods가 곧 워커 요청의 계약이다 (WorkerClient.request).
import type { DatabaseSync } from 'node:sqlite'
import { errText } from '@shared/errText'
import type { HideOptions } from '@shared/hideRules'
import { learnParts, type KnownParts } from '@shared/nameKo'
import type { FollowKind, NameOverrides, SearchRequest, SimilarMode, TermKind } from '@shared/types'
import { ImportCanceled, importDump, type ImportProgress } from './importer'
import { CatalogQueries, openCatalogDb } from './queries'
import type { FollowTarget } from './query/followTargets'
import type { WatchFollow } from './query/watch'
import type { TasteRequest } from './query/taste'

/** 워커 요청 하나의 모양 (WorkerClient가 보낸다) */
export interface WorkerRequest {
  id: number
  method: string
  args: unknown[]
}

/** 워커가 하는 일을 상태와 함께 만든다. postProgress: 가져오기 진행 알림 */
export function createCatalogMethods(postProgress: (progress: ImportProgress) => void) {
  let db: DatabaseSync | null = null
  let queries: CatalogQueries | null = null
  let importAbort: AbortController | null = null
  let overrides: NameOverrides = {}
  /** 내 영상에 파일이 있는 품번 (데이터를 다시 열어도 다시 붙인다) */
  let owned: string[] = []
  /** 데이터를 다시 열면 늘어나 진행 중인 학습을 멈춘다 */
  let openSeq = 0
  /** 이름 학습이 덜 끝났으면 남은 부분을 마저 하는 함수 */
  let finishLearning: (() => void) | null = null
  /** 다른 판 짝을 덜 찾았으면(예전 데이터) 남은 단계를 마저 하는 함수 */
  let finishEditions: (() => void) | null = null
  /** 가리기 설정 (데이터를 다시 열어도 다시 건다. null이면 가리지 않는다) */
  let hide: HideOptions | null = null
  /** 가릴 수 있는 작품 표를 덜 만들었으면 남은 단계를 마저 하는 함수 */
  let finishHide: (() => void) | null = null
  /** 대작순 점수 표를 덜 만들었으면(예전 데이터) 남은 단계를 마저 하는 함수. 대작순 검색만 기다린다 */
  let finishRank: (() => void) | null = null

  function need(): CatalogQueries {
    if (!queries) throw new Error('작품 데이터가 열려 있지 않습니다')
    // 학습 중에 검색이 오면 남은 부분을 먼저 끝낸다 (처음 화면의 이름도 바르게 나뉘게).
    finishLearning?.()
    // 다른 판도 마저 찾는다 (처음 검색부터 같은 작품을 한 장으로 묶고 개수가 바뀌지 않게)
    finishEditions?.()
    // 가릴 작품 표도 마저 만든다 (처음 검색부터 가리고 개수가 바뀌지 않게)
    finishHide?.()
    return queries
  }

  function close(): void {
    queries = null
    openSeq++
    if (db) {
      try {
        db.close()
      } catch {
        // 이미 닫힘
      }
      db = null
    }
  }

  /**
   * 로마자가 없는 배우 이름을 나누려고, 로마자가 있는 배우들에서 성·이름을 모은다 (약 0.4초).
   * 검색을 막지 않게 5,000명씩 나눠서 한다.
   */
  function learnNames(seq: number): void {
    const d = db
    if (!d) return
    const rows = d.prepare('SELECT kana, romaji FROM actress WHERE kana IS NOT NULL AND romaji IS NOT NULL').all() as { kana: string; romaji: string }[]
    const known: KnownParts = { family: new Map(), given: new Map() }
    let i = 0
    const done = () => {
      finishLearning = null
      queries?.setKnown(known)
    }
    const step = () => {
      if (seq !== openSeq || !queries || i >= rows.length) return
      learnParts(rows.slice(i, i + 5000), known)
      i += 5000
      if (i < rows.length) setImmediate(step)
      else done()
    }
    finishLearning = () => {
      if (seq !== openSeq) return void (finishLearning = null)
      learnParts(rows.slice(i), known)
      i = rows.length
      done()
    }
    setImmediate(step)
  }

  /**
   * 같은 작품의 다른 판 짝. 가져올 때 만든 표가 있으면 바로 읽고, 없는 예전 데이터는
   * 단계를 나눠 찾는다 (실제 데이터로 2초 남짓, 한 단계는 0.3초 안). 그 전에 요청이 오면 need()가 남은 단계를 마저 한다.
   */
  function scanEditions(seq: number): void {
    const step = queries?.openEditions()
    // 대작순 점수는 판 점수를 쓰므로 짝을 다 읽은 뒤에 만든다
    if (!step) return buildRank(seq)
    const run = () => {
      if (seq !== openSeq || !finishEditions) return
      if (step()) {
        finishEditions = null
        buildRank(seq)
      } else setImmediate(run)
    }
    finishEditions = () => {
      if (seq === openSeq) {
        while (!step());
        finishEditions = null
        buildRank(seq)
      } else finishEditions = null
    }
    setImmediate(run)
  }

  /**
   * 대작순 점수 표. 가져올 때 만든 표가 있으면 바로 쓰고, 없는 예전 데이터는 단계를 나눠 만든다
   * (실제 데이터로 2초 안팎, 가장 긴 단계는 정렬 색인 0.4~0.7초). 대작순 검색이 그 전에 오면 남은 단계를 마저 한다 (다른 요청은 기다리지 않는다).
   */
  function buildRank(seq: number): void {
    if (seq !== openSeq) return
    const step = queries?.openRank()
    if (!step) return
    const run = () => {
      if (seq !== openSeq || !finishRank) return
      if (step()) finishRank = null
      else setImmediate(run)
    }
    finishRank = () => {
      if (seq === openSeq) while (!step());
      finishRank = null
    }
    setImmediate(run)
  }

  /** 가릴 수 있는 작품 표 (실제 데이터로 0.5초쯤, 한 단계는 0.3초 안). 다른 판 찾기처럼 사이사이 만들고, 그 전에 요청이 오면 마저 한다 */
  function buildHide(seq: number): void {
    const step = queries?.openHide()
    if (!step) return
    const run = () => {
      if (seq !== openSeq || !finishHide) return
      if (step()) finishHide = null
      else setImmediate(run)
    }
    finishHide = () => {
      if (seq === openSeq) while (!step());
      finishHide = null
    }
    setImmediate(run)
  }

  return {
    /** titlesFile: 번역 제목 파일. 있으면 붙여서 한글 제목 검색과 카드 제목에 쓴다. */
    open(file: string, titlesFile?: string | null) {
      close()
      const opened = openCatalogDb(file, titlesFile)
      db = opened.db
      queries = new CatalogQueries(db, opened.titles)
      queries.setOverrides(overrides)
      queries.setOwned(owned)
      queries.setHide(hide)
      learnNames(openSeq)
      scanEditions(openSeq)
      buildHide(openSeq)
      return queries.meta()
    },
    close,
    setNames(map: NameOverrides) {
      overrides = map ?? {}
      queries?.setOverrides(overrides)
    },
    setOwned(codes: string[]) {
      owned = codes ?? []
      queries?.setOwned(owned)
    },
    setHide(o: HideOptions | null) {
      hide = o ?? null
      queries?.setHide(hide)
    },
    search: (req: SearchRequest, exclude: string[], japanese: string | null = null, taste?: TasteRequest) => {
      const q = need()
      // 대작순만 점수 표를 기다린다 (need()가 다른 판을 마저 찾아 점수 만들기가 시작된 뒤)
      if (req?.sort === 'scale') finishRank?.()
      return q.search(req, exclude, japanese, taste)
    },
    suggest: (text: string) => need().suggest(text),
    matchingCodes: (req: SearchRequest, exclude: string[], japanese: string | null) => need().matchingCodes(req, exclude, japanese),
    releasedCodes: (codes: string[], after: string) => need().releasedCodes(codes, after),
    detail: (id: number) => need().detail(id),
    similar: (id: number, mode: SimilarMode) => need().similar(id, mode),
    similarDated: (id: number, mode: SimilarMode, order: 'new' | 'old', offset?: number) => need().similarDated(id, mode, order, offset),
    seriesMap: (seriesId: number) => need().seriesMap(seriesId),
    coStars: (actressId: number) => need().coStars(actressId),
    rankDetail: (id: number) => need().rankDetail(id),
    taste: (req: TasteRequest) => need().taste(req),
    tasteScore: (req: TasteRequest, id: number) => need().tasteScore(req, id),
    ownedTaste: (req: TasteRequest, codes: string[]) => need().ownedTaste(req, codes),
    upcomingCodes: (today: string) => need().upcomingCodes(today),
    entity: (kind: TermKind, id: number) => need().entity(kind, id),
    byCodes: (codes: string[]) => need().byCodes(codes),
    relatedCodes: (codes: string[]) => need().relatedCodes(codes),
    runtimes: (codes: string[]) => need().runtimes(codes),
    workTags: (codes: string[]) => need().workTags(codes),
    watchFollowCodes: (list: WatchFollow[], since: string, max: number) => need().watchFollowCodes(list, since, max),
    watchSnapshot: (codes: string[]) => need().watchSnapshot(codes),
    idByCode: (code: string) => need().idsByCodes([code]).get(code) ?? null,
    covers: (ids: number[]) => need().covers(ids),
    prefixSamples: (prefix: string) => need().prefixSamples(prefix),
    titleSources: (codes: string[], all?: boolean) => need().titleSources(codes, all),
    termImpact: (sources: string[], limit: number) => need().termImpact(sources, limit),
    followState: (list: FollowTarget[]) => need().followState(list),
    followNews: (list: FollowTarget[]) => need().followNews(list),
    followSeen: (ids: number[], today: string, kind?: FollowKind) => need().followSeen(ids, today, kind),
    followActressCodes: (ids: number[]) => need().followActressCodes(ids),
    async import(source: string, target: string, dumpDate: string | null) {
      importAbort = new AbortController()
      try {
        return await importDump(source, target, {
          dumpDate,
          signal: importAbort.signal,
          onProgress: postProgress,
        })
      } finally {
        importAbort = null
      }
    },
    cancelImport() {
      importAbort?.abort()
    },
  } satisfies Record<string, (...args: any[]) => unknown>
}

export type CatalogMethods = ReturnType<typeof createCatalogMethods>

/**
 * 요청 하나를 처리해 답을 보낸다: { id, value } 또는 { id, error, canceled }.
 * canceled는 가져오기를 취소해서 멈췄다는 표시다 (CatalogService가 "취소했습니다"로 보인다).
 */
export async function answer(methods: CatalogMethods, m: WorkerRequest, post: (reply: unknown) => void): Promise<void> {
  try {
    const fn = (methods as Record<string, (...args: unknown[]) => unknown>)[m.method]
    if (!fn) throw new Error(`알 수 없는 요청: ${m.method}`)
    const value = await fn(...m.args)
    post({ id: m.id, value })
  } catch (e) {
    post({ id: m.id, error: errText(e), canceled: e instanceof ImportCanceled })
  }
}
