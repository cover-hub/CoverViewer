// 내 취향 추천. PC 안의 데이터만 쓴다 (요청 없음).
//  1. 취향 만들기: 가진 작품(무게 = 평점·재생·즐겨찾기, @shared/taste)의 배우·시리즈·감독·레이블·제작사를 무게대로 더하고,
//     보고 평점 없이 버린 작품이 있는 배우·시리즈·감독·레이블은 조금 깎는다.
//     장르는 "내 작품에서의 비율 ÷ 전체에서의 비율"(드문 장르를 많이 가졌을수록 크다), 제목 주제어는 내 작품 여럿에 나온 드문 낱말.
//  2. 후보 모으기: 취향 위쪽에서 작품을 모으고 조건·보유 여부·기간·가리기로 거른다. 보유 후보는 따로 모은다.
//     새 작품(scoreAll)은 기간 안의 작품을 모두 채점한다 (처음 보는 배우의 데뷔작도 장르·주제어·레이블·감독으로 걸린다).
//  3. 점수: 후보마다 겹치는 것들의 합. 보유 작품은 자신의 기여를 뺀다. 같은 까닭이 목록을 채우지 않게 되풀이되면 깎는다.
//  4. 보유 아닌 후보는 가진 작품·뺀 작품의 다른 판을 빼고, 추천끼리도 한 판만 남긴다 (variants.ts의 isVariant).
import type { DatabaseSync } from 'node:sqlite'
import { boostFactorOf, DISLIKE_MAX, DISLIKE_WEIGHT, TORRENT_WEIGHT, tasteJitter, type TasteSeed } from '@shared/taste'
import type { OwnedFilter, TasteCondition, TasteEntry, TasteFilters, TasteKind, TastePick, TasteResult, TasteScore } from '@shared/types'
import type { PersonNames } from './names'
import type { OwnedWorks } from './owned'
import { isHiddenGenre } from '@shared/genreKo'
import { NEWCOMER_GENRES } from '@shared/hideRules'
import { castNames, CorpusStats, THEME_MAX_WORKS, titleKeywords, titlePhrase, type GenreFlags } from './corpusStats'
import type { HideIndex } from './hide'
import { jpToday, personName, type Paged, type Row } from './sql'
import { isVariant, mergeVariant, variantKeyOf, type VariantKey } from './variants'
import type { Works } from './works'

export interface TasteRequest extends TasteFilters {
  /** 추천 순서에만 약한 무작위 흔들림을 주는 화면 시드 */
  shuffleSeed?: number
  seeds: TasteSeed[]
  /** 추천에서 뺄 품번 (확인 완료, 본 작품 등) */
  exclude: string[]
  /** 취향에서 뺀 것 ("actress:123", "title:同窓会") */
  muted: string[]
  /** 모두 만족하는 작품만. 점수를 매기거나 개수를 자르기 전에 거른다 */
  only?: TasteCondition[]
  /** 어느 하나라도 만족하면 숨긴다 (취향에서는 빼지 않는다) */
  hidden?: TasteCondition[]
  /** 올릴 항목 (취향에서 뺀 항목은 올리지 않는다) */
  boosted?: string[]
  /** 올릴 항목마다의 배율 (없으면 2배, 허용 범위로 자른다) */
  boostFactors?: Record<string, number>
  /** main이 저장한 받은 토렌트 품번. 생략하면 기존 추천 조건을 유지한다 */
  downloaded?: { codes: string[]; filter: 'hide' | 'only' | 'all' }
  /** 토렌트 때문에 새로 넣은 씨앗만. 기존 보유·즐겨찾기 씨앗은 여기에 넣지 않는다 */
  torrentSeeds?: string[]
  /** 보고 평점 없이 버린 작품. 그 배우·시리즈·감독·레이블의 무게를 조금 깎기만 한다 (씨앗이 아니라 작품 수·장르·주제어에는 넣지 않는다) */
  disliked?: string[]
  /** 생략하면 없는 작품만. 가진 작품은 자신을 뺀 취향으로 채점한다 */
  owned?: OwnedFilter | 'all'
  /** 이 날 이후 발매 (null = 전체) */
  since: string | null
  upcoming: boolean
  /** 요약 표시용: 평점·재생 기록이 있는 작품 수, 즐겨찾기 수, 토렌트 전용 씨앗 수 (main이 센다) */
  counts: { rated: number; played: number; favorites: number; torrents?: number }
  /** 새 작품: 기간(since~) 안의 작품을 모두 채점한다 (취향 위쪽에서 모으지 않고) */
  scoreAll?: boolean
  /** 마지막으로 새 작품을 본 상태. 그 뒤에 들어온 작품에 fresh 표시 (팔로우와 같은 방식) */
  seen?: TasteSeen | null
  limit?: number
}

/** 새 작품을 본 때: 그날(일본 날짜)과 그때 이미 있던 발매 예정 품번 */
export interface TasteSeen {
  seenDate: string
  seenCodes: string[]
}

/** 새 작품 채점의 상한 (기간이 길어도 최근 것부터 이만큼) */
export const SCORE_ALL_MAX = 30_000

type EntityKind = Exclude<TasteKind, 'genre' | 'title'>

/** 종류마다 친밀도 = 최대 × (1 − e^(−무게 합 ÷ 기울기)). 몇 편만 가져도 크게 오르고, 많이 가질수록 천천히 오른다. */
const CAP: Record<EntityKind, number> = { actress: 40, series: 30, director: 16, label: 10, maker: 5 }
const TAU: Record<EntityKind, number> = { actress: 15, series: 4, director: 15, label: 40, maker: 60 }
/** 후보를 모으는 위쪽 몇 개와 하나에서 모으는 작품 수 (발매일 최근부터) */
const GATHER: Record<EntityKind | 'title', [top: number, per: number]> = {
  actress: [40, 200],
  series: [30, 200],
  director: [20, 150],
  label: [10, 200],
  maker: [0, 0],
  title: [20, 150],
}
/** 취향 요약에 보일 수 */
const SHOWN: Record<TasteKind, number> = { actress: 10, series: 6, director: 5, label: 5, maker: 3, genre: 8, title: 8 }
/** 장르: 내 작품의 무게 합이 이보다 작으면 우연으로 본다 */
const GENRE_MIN = 3
/** 재생 횟수에서 나온 소수를 뺄 때의 오차로 경계에 딱 맞는 항목을 빠뜨리지 않는다 */
const PROFILE_EPSILON = 1e-9
/** 주제어: 내 작품 둘 이상에 나오고, 무게 합이 큰 것부터 이만큼만 센다 (FTS로 세는 데 시간이 든다) */
const THEME_TOP = 120
/** 주제어로 치지 않는 낱말: 장르인 말이 붙어 잘린 것 (浮気中出し → 浮気中出, 一晩中何度も → 一晩中何度) */
const NOT_THEME = /中出|何度$/
/** 같은 까닭(첫 까닭)이 또 나올 때마다 곱한다. 같은 시리즈도 따로 조금씩 깎는다 (배우가 달라도 같은 틀이 이어지지 않게) */
const REPEAT = 0.8
const SERIES_REPEAT = 0.85
/** 판매·화질 표시라 취향으로 치지 않는 장르 (VR·총집편은 따로 깎는다) */
const NOT_TASTE = /^(?:4K|8K|ギリモザ|デジモ|単体作品|4時間以上作品|16時間以上作品|VR専用|ハイクオリティVR|8KVR|ベスト・総集編)$/

/** 한정판·특전판: 【FANZA限定】【特典版】【数量限定】 같은 꼬리표, 기호 없는 품번(D7YMDD502), 번호 뒤 글자(START-498V) */
export function isLimitedEdition(code: string, title: string): boolean {
  return /^【[^】]*(?:限定|特典|版)[^】]*】/.test(title) || !code.includes('-') || /\d[A-Z]+$/.test(code)
}

interface Acc {
  kind: TasteKind
  id: number | null
  name: string
  ko: string | null
  /** 무게 합 */
  sum: number
  works: number
  /** 친밀도 (점수에 그대로 더한다) */
  aff: number
}

interface Cand {
  id: number
  code: string
  key: VariantKey
  limited: boolean
  score: number
  /** 까닭: 열쇠 → 점수 (큰 것부터) */
  parts: [string, number][]
  series: number | null
  /** 마지막으로 새 작품을 본 뒤에 들어옴 */
  fresh: boolean
  reasons: TasteEntry[]
  detail?: TasteScore
}

/** 씨앗의 작품 정보는 한 번 읽고, 자기 기여를 뺄 때도 메모리에서 다시 계산한다 */
interface SeedData {
  weights: Map<number, number>
  torrentSeeds: Set<number>
  /** 버린 작품 때문에 깎을 무게 (열쇠 → 합) */
  dislikes: Map<string, number>
  rowById: Map<number, Row>
  castBy: Map<number, Row[]>
  genreRows: Row[]
  names: Record<'series' | 'label' | 'maker', Map<number, string>>
  themes: Map<number, string[]>
  directorsBy: Map<number, Row[]>
  genresBy: Map<number, Row[]>
}

interface ProfileTotals {
  acc: Map<string, Acc>
  genreSum: Map<number, number>
  genreWorks: Map<number, number>
  themeSum: Map<string, { sum: number; works: number }>
  totalWeight: number
  vrWeight: number
  omnibusWeight: number
}

/** 1단계(취향 만들기)의 결과 */
interface Profile {
  /** 가진 작품 번호 → 무게 */
  weightById: Map<number, number>
  /** 기존 씨앗·다른 받은 판과 겹치지 않고 취향에 남은 토렌트 전용 씨앗 */
  torrentSeeds: Set<number>
  /** 열쇠("actress:123", "title:同窓会") → 모은 것 */
  acc: Map<string, Acc>
  /** 종류마다 친밀도가 큰 것부터 (친밀도가 0 이하인 것은 뺀다) */
  byKind: (kind: TasteKind) => Acc[]
  /** 화면에 보낼 모양 (무게 막대는 그 종류에서 가장 큰 것을 1로) */
  entry: (a: Acc) => TasteEntry
  /** 취향 요약 */
  profile: TasteEntry[]
  totalWeight: number
  vrWeight: number
  omnibusWeight: number
  without: (ids: number[]) => Profile
}

/** 2단계(후보 모으기)의 결과 */
interface Candidates {
  /** 후보 작품 번호 (보유 여부·조건·제외를 적용한 뒤) */
  cand: Set<number>
  /** 뺄 품번의 작품 번호 */
  excluded: number[]
  /** 기간 안의 작품을 모두 채점한다 (새 작품) */
  scoreAll: boolean
  owned: Set<number>
  /** 토렌트로만 넣은 씨앗은 후보에서 빼지 않는다 */
  torrentSeeds: Set<number>
}

const YEAR = 365.25 * 86_400_000

const keyOf = (kind: TasteKind, id: number | string) => `${kind}:${id}`

/** 간단한 최대 힙 (점수 순으로 꺼내기) */
class Heap<T> {
  private a: T[] = []
  constructor(private score: (t: T) => number) {}
  get size(): number {
    return this.a.length
  }
  push(t: T): void {
    const a = this.a
    a.push(t)
    let i = a.length - 1
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.score(a[p]) >= this.score(a[i])) break
      ;[a[p], a[i]] = [a[i], a[p]]
      i = p
    }
  }
  pop(): T | undefined {
    const a = this.a
    if (!a.length) return undefined
    const top = a[0]
    const last = a.pop()!
    if (a.length) {
      a[0] = last
      let i = 0
      for (;;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < a.length && this.score(a[l]) > this.score(a[m])) m = l
        if (r < a.length && this.score(a[r]) > this.score(a[m])) m = r
        if (m === i) break
        ;[a[m], a[i]] = [a[i], a[m]]
        i = m
      }
    }
    return top
  }
  peek(): T | undefined {
    return this.a[0]
  }
}

export class TasteQueries {
  /** 총집편·VR 장르, 전체 작품 수, 주제어가 나오는 작품 수 (데이터를 다시 열면 새로 만든다) */
  private stats: CorpusStats
  /** 마지막 결과 (같은 요청·같은 가진 작품이면 다시 계산하지 않는다) */
  private last: { key: string; value: Paged<TasteResult> } | null = null
  /** 마지막 가진 작품 점수 (정리 후보를 다시 열 때. 자기 기여를 작품마다 빼서 1,700편에 3초쯤 걸린다) */
  private lastOwned: { key: string; value: Record<string, number> } | null = null

  constructor(
    private db: DatabaseSync,
    private works: Works,
    private owned: OwnedWorks,
    private names: PersonNames,
    private hide: HideIndex | null = null,
  ) {
    this.stats = new CorpusStats(db)
  }

  taste(req: TasteRequest): Paged<TasteResult> {
    const cacheKey = JSON.stringify([req, this.owned.ids, this.hide?.recommendation(req.omnibus) ?? null])
    if (this.last?.key === cacheKey) return this.last.value
    const value = this.compute(req)
    this.last = { key: cacheKey, value }
    return value
  }

  /** 검색 결과도 같은 점수로 채점한다. 0점·보유 작품을 남기며 검색의 조건과 판 묶기를 그대로 따른다 */
  scores(req: TasteRequest, ids: number[]): Map<number, number> {
    const flags = this.stats.genreFlags()
    const p = this.buildProfile(req, flags)
    const c: Candidates = { cand: new Set(ids), excluded: [], scoreAll: true, owned: new Set(JSON.parse(this.owned.ids) as number[]), torrentSeeds: new Set() }
    return new Map(this.scoreCandidates(req, flags, p, c).map((t) => [t.id, t.score]))
  }

  /** 가진 작품(품번)마다의 취향 점수 (내 영상 › 정리 후보). 데이터에 없는 품번은 빠진다 */
  ownedScores(req: TasteRequest, codes: string[]): Record<string, number> {
    const key = JSON.stringify([req, this.owned.ids, codes])
    if (this.lastOwned?.key === key) return this.lastOwned.value
    const ids = this.works.idsByCodes(codes)
    const scores = this.scores(req, [...new Set(ids.values())])
    const value = Object.fromEntries([...ids].flatMap(([code, id]) => (scores.has(id) ? [[code, Math.round(scores.get(id)! * 10) / 10]] : [])))
    this.lastOwned = { key, value }
    return value
  }

  /** 가려짐·보유 여부와 관계없이 지금 뷰어 작품 하나만 설명한다 */
  scoreDetail(req: TasteRequest, id: number): TasteScore | null {
    const flags = this.stats.genreFlags()
    const p = this.buildProfile(req, flags)
    const c: Candidates = { cand: new Set([id]), excluded: [], scoreAll: true, owned: new Set(JSON.parse(this.owned.ids) as number[]), torrentSeeds: new Set() }
    return this.scoreCandidates(req, flags, p, c, true)[0]?.detail ?? null
  }

  private compute(req: TasteRequest): Paged<TasteResult> {
    const flags = this.stats.genreFlags()
    const limit = Math.max(1, Math.min(1000, req.limit ?? 400))
    const p = this.buildProfile(req, flags)
    const c = this.gatherCandidates(req, p)
    const seeds = { works: p.weightById.size, ...req.counts }
    if (p.torrentSeeds.size) seeds.torrents = p.torrentSeeds.size
    else delete seeds.torrents
    if (!c.cand.size) return { value: { profile: p.profile, picks: [], seeds }, covers: [] }
    const top = this.pickTop(p, c, this.scoreCandidates(req, flags, p, c), limit, req.shuffleSeed)

    const found = this.works.summaries(top.map((t) => t.id))
    const byId = new Map(found.value.map((v) => [v.id, v]))
    const picks: TastePick[] = top.flatMap((t) => {
      const work = byId.get(t.id)
      if (!work) return []
      return [{ work, reasons: t.reasons, score: Math.round(t.score * 10) / 10, ...(t.fresh ? { fresh: true } : {}) }]
    })
    return { value: { profile: p.profile, picks, seeds }, covers: found.covers }
  }

  // ---------- 1. 취향 만들기 ----------
  private loadSeeds(req: TasteRequest): SeedData {
    const weights = new Map<number, number>()
    const ids = this.works.idsByCodes(req.seeds.map((s) => s.code))
    const torrentCodes = new Set(req.torrentSeeds ?? [])
    for (const s of req.seeds) {
      const id = ids.get(s.code)
      if (id !== undefined && !torrentCodes.has(s.code)) weights.set(id, (weights.get(id) ?? 0) + s.weight)
    }
    const torrentSeeds = new Set<number>()
    if (torrentCodes.size) {
      // 기존 보유·즐겨찾기의 합산은 그대로 두고, 토렌트만 같은 작품에 한 번 더한다
      const groups = this.editionGroups([...ids.values()])
      const groupOf = (id: number) => groups?.get(id) ?? id
      const used = new Set([...weights.keys()].map(groupOf))
      for (const s of req.seeds) {
        const id = ids.get(s.code)
        if (!torrentCodes.has(s.code) || id === undefined || used.has(groupOf(id))) continue
        weights.set(id, TORRENT_WEIGHT)
        torrentSeeds.add(id)
        used.add(groupOf(id))
      }
    }
    const seedJson = JSON.stringify([...weights.keys()])
    const seedRows = this.db.prepare('SELECT id, series_id, label_id, maker_id, title_ja FROM work WHERE id IN (SELECT value FROM json_each(?))').all(seedJson) as Row[]
    const castBy = new Map<number, Row[]>()
    for (const r of this.db
      .prepare(
        `SELECT wa.work_id, a.id, a.kanji, a.kana, a.romaji FROM work_actress wa JOIN actress a ON a.id = wa.actress_id
         WHERE wa.work_id IN (SELECT value FROM json_each(?)) ORDER BY wa.work_id, wa.ord`,
      )
      .all(seedJson) as Row[]) {
      const list = castBy.get(Number(r.work_id)) ?? []
      list.push(r)
      castBy.set(Number(r.work_id), list)
    }
    const directors = this.db
      .prepare(
        `SELECT wd.work_id, d.id, d.kanji, d.kana, d.romaji FROM work_director wd JOIN director d ON d.id = wd.director_id
         WHERE wd.work_id IN (SELECT value FROM json_each(?))`,
      )
      .all(seedJson) as Row[]
    const genres = this.db.prepare('SELECT work_id, genre_id FROM work_genre WHERE work_id IN (SELECT value FROM json_each(?))').all(seedJson) as Row[]
    const genreRows = this.db
      .prepare('SELECT id, ja, en, works FROM genre WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify([...new Set(genres.map((r) => Number(r.genre_id)))])) as Row[]
    const named = (table: 'series' | 'label' | 'maker', idList: number[]) => {
      const m = new Map<number, string>()
      if (!idList.length) return m
      for (const r of this.db.prepare(`SELECT id, ja, en FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(idList)) as Row[])
        m.set(Number(r.id), String(r.ja ?? r.en ?? `#${r.id}`))
      return m
    }
    const col = (c: string) => [...new Set(seedRows.map((r) => r[c]).filter((v): v is number => v !== null))].map(Number)
    const group = (rows: Row[]) => {
      const map = new Map<number, Row[]>()
      for (const r of rows) {
        const id = Number(r.work_id)
        const list = map.get(id) ?? []
        list.push(r)
        map.set(id, list)
      }
      return map
    }
    return {
      weights,
      torrentSeeds,
      dislikes: this.dislikeWeights(req.disliked ?? []),
      rowById: new Map(seedRows.map((r) => [Number(r.id), r])),
      castBy,
      genreRows,
      names: { series: named('series', col('series_id')), label: named('label', col('label_id')), maker: named('maker', col('maker_id')) },
      themes: new Map(seedRows.map((r) => [Number(r.id), titleKeywords(String(r.title_ja ?? ''), castNames(castBy.get(Number(r.id)) ?? []))])),
      directorsBy: group(directors),
      genresBy: group(genres),
    }
  }

  /** 버린 작품의 배우·시리즈·감독·레이블마다 깎을 무게. 출연자가 많은 작품은 씨앗처럼 한 사람의 몫을 줄인다 */
  private dislikeWeights(codes: string[]): Map<string, number> {
    const out = new Map<string, number>()
    if (!codes.length) return out
    const json = JSON.stringify([...new Set(this.works.idsByCodes(codes).values())])
    const add = (kind: EntityKind, id: unknown, w = DISLIKE_WEIGHT) => out.set(keyOf(kind, Number(id)), (out.get(keyOf(kind, Number(id))) ?? 0) + w)
    for (const r of this.db.prepare('SELECT series_id, label_id FROM work WHERE id IN (SELECT value FROM json_each(?))').all(json) as Row[]) {
      if (r.series_id !== null) add('series', r.series_id)
      if (r.label_id !== null) add('label', r.label_id)
    }
    for (const r of this.db.prepare('SELECT director_id FROM work_director WHERE work_id IN (SELECT value FROM json_each(?))').all(json) as Row[]) add('director', r.director_id)
    const cast = this.db.prepare('SELECT actress_id, COUNT(*) OVER (PARTITION BY work_id) n FROM work_actress WHERE work_id IN (SELECT value FROM json_each(?))').all(json) as Row[]
    for (const r of cast) add('actress', r.actress_id, DISLIKE_WEIGHT * Math.min(1, 3 / Number(r.n)))
    return out
  }

  private buildProfile(req: TasteRequest, flags: GenreFlags, data = this.loadSeeds(req), omitted = new Set<number>(), base?: ProfileTotals): Profile {
    const muted = new Set(req.muted)
    const weightById = new Map([...data.weights].filter(([id]) => !omitted.has(id)))
    const { castBy } = data
    const { series: seriesNames, label: labelNames, maker: makerNames } = data.names
    const acc = new Map<string, Acc>(base ? [...base.acc].map(([k, a]) => [k, { ...a }]) : [])
    const add = (kind: TasteKind, id: number | null, word: string | null, name: string, ko: string | null, w: number) => {
      const k = keyOf(kind, id ?? word!)
      const a = acc.get(k) ?? { kind, id, name, ko, sum: 0, works: 0, aff: 0 }
      a.sum += w
      a.works += base ? -1 : 1
      if (a.works <= 0) acc.delete(k)
      else acc.set(k, a)
    }
    let totalWeight = base?.totalWeight ?? 0
    let vrWeight = base?.vrWeight ?? 0
    let omnibusWeight = base?.omnibusWeight ?? 0
    const genreSum = new Map(base?.genreSum)
    const genreWorks = new Map(base?.genreWorks)
    const themeSum = new Map<string, { sum: number; works: number }>(base ? [...base.themeSum].map(([k, t]) => [k, { ...t }]) : [])
    // 전체 합계는 한 번만 쌓고, 보유 작품마다 자신과 같은 판의 기여만 뺀다
    for (const id of base ? omitted : data.weights.keys()) {
      const r = data.rowById.get(id)
      if (!r) continue
      const w = (data.weights.get(id) ?? 0) * (base ? -1 : 1)
      totalWeight += w
      for (const d of data.directorsBy.get(id) ?? []) add('director', Number(d.id), null, personName(d), this.names.koShown('director', d), w)
      for (const gRow of data.genresBy.get(id) ?? []) {
        const g = Number(gRow.genre_id)
        genreSum.set(g, (genreSum.get(g) ?? 0) + w)
        genreWorks.set(g, (genreWorks.get(g) ?? 0) + (base ? -1 : 1))
        if (flags.vr.has(g)) vrWeight += w
        if (flags.omnibus.has(g)) omnibusWeight += w
      }
      const cast = castBy.get(id) ?? []
      // 출연자가 많은 작품(총집편 등)은 한 사람의 몫을 줄인다
      const share = cast.length <= 3 ? 1 : 3 / cast.length
      for (const a of cast.slice(0, 12)) add('actress', Number(a.id), null, personName(a), this.names.koShown('actress', a), w * share)
      if (r.series_id !== null) add('series', Number(r.series_id), null, seriesNames.get(Number(r.series_id)) ?? '', null, w)
      if (r.label_id !== null) add('label', Number(r.label_id), null, labelNames.get(Number(r.label_id)) ?? '', null, w)
      if (r.maker_id !== null) add('maker', Number(r.maker_id), null, makerNames.get(Number(r.maker_id)) ?? '', null, w)
      for (const word of data.themes.get(id) ?? []) {
        const t = themeSum.get(word) ?? { sum: 0, works: 0 }
        t.sum += w
        t.works += base ? -1 : 1
        themeSum.set(word, t)
      }
    }
    const totals = base ?? { acc: new Map([...acc].map(([k, a]) => [k, { ...a }])), genreSum, genreWorks, themeSum, totalWeight, vrWeight, omnibusWeight }
    // 보고 버린 작품은 있는 취향을 조금 깎기만 한다 (절반까지)
    const kept = (a: Acc) => a.sum - Math.min(a.sum * DISLIKE_MAX, data.dislikes.get(keyOf(a.kind, a.id ?? a.name)) ?? 0)
    for (const a of acc.values()) a.aff = CAP[a.kind as EntityKind] * (1 - Math.exp(-kept(a) / TAU[a.kind as EntityKind]))

    // 장르: 내 작품에서의 비율이 전체보다 얼마나 큰지 (ln). 우연히 몇 편 겹친 것은 줄인다.
    if (genreSum.size && totalWeight > 0) {
      for (const r of data.genreRows) {
        const id = Number(r.id)
        const sum = genreSum.get(id) ?? 0
        const lift = sum / totalWeight / (Math.max(1, Number(r.works)) / Math.max(1, this.stats.total))
        if (sum + PROFILE_EPSILON < GENRE_MIN || lift + PROFILE_EPSILON < 1.3 || isHiddenGenre(String(r.ja ?? '')) || NOT_TASTE.test(String(r.ja ?? ''))) continue
        const aff = Math.min(3, Math.log(lift)) * Math.min(1, sum / 8)
        acc.set(keyOf('genre', id), { kind: 'genre', id, name: String(r.ja ?? r.en ?? `#${id}`), ko: null, sum, works: genreWorks.get(id) ?? 0, aff })
      }
    }

    // 주제어: 내 작품 둘 이상에 나온 낱말 중 무게가 큰 것부터 세어, 너무 흔하지 않은 것만 (드물수록 크게)
    const themes = [...themeSum.entries()]
      .filter(([w, t]) => t.works >= 2 && !NOT_THEME.test(w))
      .sort((a, b) => b[1].sum - a[1].sum)
      .slice(0, THEME_TOP)
    for (const [word, t] of themes) {
      const n = this.stats.themeCount(word)
      if (n <= t.works || n > THEME_MAX_WORKS) continue
      const rare = Math.log(Math.max(1, this.stats.total) / n)
      acc.set(keyOf('title', word), { kind: 'title', id: null, name: word, ko: null, sum: t.sum, works: t.works, aff: Math.min(1, t.sum / 6) * Math.min(8, rare) })
    }
    for (const k of muted) acc.delete(k)
    const boosted = new Set(req.boosted ?? [])
    // 올린 항목의 배율 (고른 값을 허용 범위로 자른다, 없으면 2배). 장르·주제어 합계 상한은 채점에서 그대로 지킨다
    const boostOf = (key: string) => (boosted.has(key) ? boostFactorOf(req.boostFactors, key) : 1)
    for (const [key, a] of acc) if (boosted.has(key)) a.aff *= boostOf(key)

    const sorted = new Map<TasteKind, Acc[]>()
    for (const a of acc.values()) {
      if (a.aff <= 0) continue
      const list = sorted.get(a.kind)
      if (list) list.push(a)
      else sorted.set(a.kind, [a])
    }
    for (const list of sorted.values()) list.sort((x, y) => y.aff - x.aff || y.works - x.works)
    const byKind = (kind: TasteKind) => sorted.get(kind) ?? []
    // 화면에 보낼 모양. 무게 막대는 그 종류에서 가장 큰 것을 1로: 무게 합(친밀도는 많이 가지면 거의 같아진다), 장르만 친밀도
    const barMax = new Map<TasteKind, number>()
    const bar = (a: Acc) => (a.kind === 'genre' ? a.aff : kept(a) * boostOf(keyOf(a.kind, a.id ?? a.name)))
    for (const [kind, list] of sorted) barMax.set(kind, Math.max(...list.map(bar)) || 1)
    const entry = (a: Acc): TasteEntry => ({
      kind: a.kind,
      id: a.id,
      name: a.name,
      ko: a.ko,
      weight: bar(a) / (barMax.get(a.kind) ?? 1),
      works: a.works,
    })
    const profile: TasteEntry[] = []
    for (const kind of ['actress', 'series', 'director', 'label', 'maker', 'genre', 'title'] as TasteKind[]) profile.push(...byKind(kind).slice(0, SHOWN[kind]).map(entry))
    return {
      weightById,
      torrentSeeds: new Set([...data.torrentSeeds].filter((id) => !omitted.has(id))),
      acc,
      byKind,
      entry,
      profile,
      totalWeight,
      vrWeight,
      omnibusWeight,
      without: (ids) => this.buildProfile(req, flags, data, new Set(ids), totals),
    }
  }

  // ---------- 2. 후보 모으기 ----------
  private gatherCandidates(req: TasteRequest, p: Profile): Candidates {
    const { byKind } = p
    const today = jpToday()
    const upper = req.upcoming ? '9999-12-31' : today
    const lower = req.since ?? '0000-00-00'
    const cand = new Set<number>()
    const gather = (rows: Row[]) => rows.forEach((r) => cand.add(Number(r.id)))
    const only = req.only ?? []
    const includes = only.map((t) => this.conditionClause(t))
    const hides = (req.hidden ?? []).map((t) => this.conditionClause(t))
    const restrictions = [...includes.map((c) => c.sql), ...(hides.length ? [`NOT (${hides.map((c) => c.sql).join(' OR ')})`] : [])]
    const params = [...includes, ...hides].flatMap((c) => c.params)
    if (req.rookie) {
      restrictions.push(
        `${req.rookie === 'hide' ? 'NOT ' : ''}EXISTS (SELECT 1 FROM work_genre x JOIN genre g ON g.id = x.genre_id WHERE x.work_id = w.id AND g.ja IN (SELECT value FROM json_each(?)))`,
      )
      params.push(JSON.stringify(NEWCOMER_GENRES))
    }
    if (req.vr === false) {
      restrictions.push('NOT EXISTS (SELECT 1 FROM work_genre x WHERE x.work_id = w.id AND x.genre_id IN (SELECT value FROM json_each(?)))')
      params.push(JSON.stringify([...this.stats.genreFlags().vr]))
    }
    const rule = this.hide?.recommendation(req.omnibus)
    if (rule) {
      restrictions.push(`NOT ${this.hide!.hidden('w')}`)
      params.push(...this.hide!.params(rule))
    }
    if (req.downloaded && req.downloaded.filter !== 'all') {
      restrictions.push(`w.id ${req.downloaded.filter === 'hide' ? 'NOT ' : ''}IN (SELECT value FROM json_each(?))`)
      params.push(JSON.stringify(this.downloadedIds(req.downloaded.codes)))
    }
    const restriction = restrictions.join(' AND ') || '1'
    const scoreAll = (!!req.scoreAll && !!req.since) || only.length > 0 || req.rookie === 'only' || req.downloaded?.filter === 'only'
    if (req.owned !== 'have' && only.length) {
      gather(
        this.db
          .prepare(`SELECT w.id FROM work w WHERE w.date BETWEEN ? AND ? AND ${restriction} ORDER BY w.date DESC LIMIT ?`)
          .all(lower, upper, ...params, SCORE_ALL_MAX) as Row[],
      )
    } else if (req.owned !== 'have' && scoreAll)
      gather(
        this.db
          .prepare(`SELECT w.id FROM work w WHERE w.date BETWEEN ? AND ? AND ${restriction} ORDER BY w.date DESC LIMIT ?`)
          .all(lower, upper, ...params, SCORE_ALL_MAX) as Row[],
      )
    const people = (table: 'work_actress' | 'work_director', column: 'actress_id' | 'director_id', kind: 'actress' | 'director') => {
      const stmt = this.db.prepare(
        `SELECT x.work_id id FROM ${table} x JOIN work w ON w.id = x.work_id WHERE x.${column} = ? AND w.date BETWEEN ? AND ? AND ${restriction} ORDER BY w.date DESC LIMIT ?`,
      )
      const [top, per] = GATHER[kind]
      for (const a of byKind(kind).slice(0, top)) gather(stmt.all(a.id, lower, upper, ...params, per) as Row[])
    }
    if (req.owned !== 'have' && !scoreAll && !only.length) {
      people('work_actress', 'actress_id', 'actress')
      people('work_director', 'director_id', 'director')
      for (const kind of ['series', 'label'] as const) {
        const stmt = this.db.prepare(`SELECT w.id FROM work w WHERE w.${kind}_id = ? AND w.date BETWEEN ? AND ? AND ${restriction} ORDER BY w.date DESC LIMIT ?`)
        const [top, per] = GATHER[kind]
        for (const a of byKind(kind).slice(0, top)) gather(stmt.all(a.id, lower, upper, ...params, per) as Row[])
      }
      const stmt = this.db.prepare(
        `SELECT w.id FROM work w WHERE w.id IN (SELECT rowid FROM work_fts WHERE work_fts MATCH ?) AND w.date BETWEEN ? AND ? AND ${restriction} ORDER BY w.date DESC LIMIT ?`,
      )
      const [top, per] = GATHER.title
      for (const a of byKind('title').slice(0, top)) gather(stmt.all(titlePhrase(a.name), lower, upper, ...params, per) as Row[])
    }
    const owned = new Set(JSON.parse(this.owned.ids) as number[])
    if (req.owned === 'have' || req.owned === 'all') {
      gather(
        this.db
          .prepare(`SELECT w.id FROM json_each(?) j JOIN work w ON w.id = j.value WHERE w.date BETWEEN ? AND ? AND ${restriction}`)
          .all(this.owned.ids, lower, upper, ...params) as Row[],
      )
    } else for (const id of owned) cand.delete(id)
    // 가지지 않은 즐겨찾기는 계속 추천에서 빼고, 가진 작품은 자신을 뺀 취향으로 채점한다
    const torrentSeeds = p.torrentSeeds
    for (const id of p.weightById.keys()) if (!torrentSeeds.has(id) && (!owned.has(id) || (req.owned !== 'have' && req.owned !== 'all'))) cand.delete(id)
    const excluded = [...this.works.idsByCodes(req.exclude).values()]
    for (const id of excluded) cand.delete(id)
    // 세부 필터와 가리기는 각 후보 SQL에서 개수를 자르기 전에 적용했다.
    return { cand, excluded, scoreAll, owned, torrentSeeds }
  }

  /** 받은 판의 대표와 다른 판도 함께 거른다. 예전 데이터에서 짝을 읽는 중이면 직접 맞는 품번만 쓴다 */
  private downloadedIds(codes: string[]): number[] {
    const ids = [...this.works.idsByCodes(codes).values()]
    if (!ids.length) return ids
    const groups = this.editionGroups(ids)
    if (!groups) return ids
    const bases = [...new Set(ids.map((id) => groups.get(id) ?? id))]
    const others = this.db.prepare('SELECT work_id id FROM work_edition WHERE base_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(bases)) as Row[]
    return [...new Set([...ids, ...bases, ...others.map((r) => Number(r.id))])]
  }

  /** 대표 번호는 한 번에 읽고, 자기 기여를 빼는 계산에는 다시 읽지 않고 넘긴다 */
  private editionGroups(ids: number[]): Map<number, number> | null {
    const hasEditions = this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'work_edition' UNION ALL SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = 'work_edition'",
      )
      .get()
    if (!hasEditions) return null
    const rows = this.db
      .prepare('SELECT j.value id, COALESCE(e.base_id, j.value) base FROM json_each(?) j LEFT JOIN work_edition e ON e.work_id = j.value')
      .all(JSON.stringify(ids)) as Row[]
    return new Map(rows.map((r) => [Number(r.id), Number(r.base)]))
  }

  /** 종류는 고정 목록으로 확인한 값. 제목은 LIKE 기호가 아니라 글자 그대로 찾는다 */
  private conditionClause(t: TasteCondition): { sql: string; params: (number | string)[] } {
    if (t.kind === 'title') return { sql: 'COALESCE(instr(w.title_ja, ?), 0) > 0', params: [t.name] }
    if (t.kind === 'actress' || t.kind === 'director' || t.kind === 'genre') {
      return { sql: `EXISTS (SELECT 1 FROM work_${t.kind} x WHERE x.work_id = w.id AND x.${t.kind}_id = ?)`, params: [t.id!] }
    }
    return { sql: `w.${t.kind}_id IS ?`, params: [t.id!] }
  }

  // ---------- 3. 점수 ----------
  private scoreCandidates(req: TasteRequest, flags: GenreFlags, p: Profile, c: Candidates, explain = false): Cand[] {
    const { scoreAll } = c
    const json = JSON.stringify([...c.cand])
    const seedKeys = this.ownedVariantIndex([...p.weightById.keys()])
    const castOf = new Map<number, number[]>()
    for (const r of this.db.prepare('SELECT work_id, actress_id FROM work_actress WHERE work_id IN (SELECT value FROM json_each(?))').all(json) as Row[]) {
      const list = castOf.get(Number(r.work_id)) ?? []
      list.push(Number(r.actress_id))
      castOf.set(Number(r.work_id), list)
    }
    const directorsOf = new Map<number, number[]>()
    for (const r of this.db.prepare('SELECT work_id, director_id FROM work_director WHERE work_id IN (SELECT value FROM json_each(?))').all(json) as Row[]) {
      const list = directorsOf.get(Number(r.work_id)) ?? []
      list.push(Number(r.director_id))
      directorsOf.set(Number(r.work_id), list)
    }
    const genresOf = new Map<number, number[]>()
    const vrWorks = new Set<number>()
    const omnibusWorks = new Set<number>()
    for (const r of this.db.prepare('SELECT work_id, genre_id FROM work_genre WHERE work_id IN (SELECT value FROM json_each(?))').all(json) as Row[]) {
      const w = Number(r.work_id)
      const g = Number(r.genre_id)
      if (flags.vr.has(g)) vrWorks.add(w)
      if (flags.omnibus.has(g)) omnibusWorks.add(w)
      const list = genresOf.get(w) ?? []
      list.push(g)
      genresOf.set(w, list)
    }

    const rows = this.db
      .prepare('SELECT id, code, prefix, num, date, series_id, label_id, maker_id, title_ja FROM work WHERE id IN (SELECT value FROM json_each(?))')
      .all(json) as Row[]
    const scored: Cand[] = []
    const now = Date.now()
    // 마지막으로 본 날 뒤에 발매되고 그때는 없던 작품 (처음 보면 표시하지 않는다)
    const seenCodes = new Set(req.seen?.seenCodes ?? [])
    const isFresh = (code: string, date: string | null) => !!req.seen && !!date && date > req.seen.seenDate && !seenCodes.has(code)
    for (const r of rows) {
      const id = Number(r.id)
      const key = variantKeyOf(r)
      const omitted = c.owned.has(id)
        ? [
            ...new Set(
              seedKeys
                .lookup(key)
                .filter((o) => o.id === id || isVariant(o, key))
                .map((o) => o.id),
            ),
          ]
        : []
      const current = omitted.length ? p.without(omitted) : p
      const { acc, byKind, totalWeight, vrWeight, omnibusWeight } = current
      const aff = (kind: TasteKind, id: number | string) => acc.get(keyOf(kind, id))?.aff ?? 0
      const vrShare = totalWeight ? vrWeight / totalWeight : 0
      const omnibusShare = totalWeight ? omnibusWeight / totalWeight : 0
      const themeWords = byKind('title').map((a) => a.name)
      const parts: [string, number][] = []
      // 배우: 가장 좋아하는 사람 + 둘째의 반 + 셋째의 1/4. 출연자가 많으면 줄인다
      const cast = castOf.get(id) ?? []
      const castShare = cast.length <= 4 ? 1 : 4 / cast.length
      cast
        .map((a) => [keyOf('actress', a), aff('actress', a)] as [string, number])
        .filter(([, v]) => v > 0)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .forEach(([k, v], i) => parts.push([k, v * castShare * [1, 0.5, 0.25][i]]))
      if (r.series_id !== null) parts.push([keyOf('series', Number(r.series_id)), aff('series', Number(r.series_id))])
      const dirs = (directorsOf.get(id) ?? []).map((d) => [keyOf('director', d), aff('director', d)] as [string, number]).sort((x, y) => y[1] - x[1])
      if (dirs.length) parts.push(dirs[0])
      if (r.label_id !== null) parts.push([keyOf('label', Number(r.label_id)), aff('label', Number(r.label_id))])
      if (r.maker_id !== null) parts.push([keyOf('maker', Number(r.maker_id)), aff('maker', Number(r.maker_id))])
      // 장르는 합쳐서 최대 18, 까닭으로는 가장 큰 장르 하나
      const gs = (genresOf.get(id) ?? [])
        .map((g) => [keyOf('genre', g), aff('genre', g) * 3] as [string, number])
        .filter(([, v]) => v > 0)
        .sort((x, y) => y[1] - x[1])
      const gSum = Math.min(
        18,
        gs.reduce((s, [, v]) => s + v, 0),
      )
      if (gs.length) parts.push([gs[0][0], gSum])
      // 제목 주제어는 합쳐서 최대 15
      const title = String(r.title_ja ?? '')
      const ts = themeWords.filter((w) => title.includes(w)).map((w) => [keyOf('title', w), aff('title', w) * 2] as [string, number])
      if (ts.length)
        parts.push([
          ts.sort((x, y) => y[1] - x[1])[0][0],
          Math.min(
            15,
            ts.reduce((s, [, v]) => s + v, 0),
          ),
        ])
      let score = parts.reduce((s, [, v]) => s + v, 0)
      const modifiers: TasteScore['modifiers'] = []
      const multiply = (kind: TasteScore['modifiers'][number]['kind'], factor: number) => {
        const before = score
        score *= factor
        if (explain) modifiers.push({ kind, factor, delta: score - before })
      }
      // 새 작품·받은 것만은 겹치는 것이 없어도 맨 뒤에 둔다. 보유·토렌트 씨앗도 남긴다
      if (score <= 0 && !scoreAll && !c.owned.has(id) && !c.torrentSeeds.has(id)) continue
      if (vrWorks.has(id) && vrShare + PROFILE_EPSILON < 0.1) multiply('vr', 0.35)
      if (omnibusWorks.has(id) && omnibusShare + PROFILE_EPSILON < 0.15) multiply('omnibus', 0.4)
      // 새 작품을 조금 앞으로 (최대 +10%, 3년이면 그 1/e)
      const age = r.date ? (now - Date.parse(String(r.date))) / YEAR : 10
      multiply('recency', 1 + 0.1 * Math.exp(-Math.max(0, age) / 3))
      const limited = isLimitedEdition(String(r.code), title)
      if (limited) multiply('edition', 0.97)
      const positiveParts = parts.filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1])
      const reasons = positiveParts
        .filter(([k, v]) => v >= 4 && !k.startsWith('maker:'))
        .slice(0, 3)
        .flatMap(([k]) => {
          const a = current.acc.get(k)
          return a ? [current.entry(a)] : []
        })
      scored.push({
        id,
        code: String(r.code),
        key,
        limited,
        score,
        parts: positiveParts,
        reasons,
        ...(explain
          ? {
              detail: {
                score,
                selfExcluded: omitted.length > 0,
                modifiers,
                parts: positiveParts.map(([k, contribution]) => {
                  const keys = k.startsWith('genre:') ? gs.map(([g]) => g) : k.startsWith('title:') ? ts.map(([t]) => t) : [k]
                  const entries = keys.flatMap((key) => {
                    const a = current.acc.get(key)
                    return a ? [{ kind: a.kind, id: a.id, name: a.name, ko: a.ko }] : []
                  })
                  return { entries, score: contribution }
                }),
              },
            }
          : {}),
        series: (r.series_id as number | null) ?? null,
        fresh: isFresh(String(r.code), (r.date as string | null) ?? null),
      })
    }
    return scored
  }

  // ---------- 4·5. 가진 작품·뺀 작품의 다른 판을 빼고 고르기 ----------
  private pickTop(p: Profile, c: Candidates, scored: Cand[], limit: number, shuffleSeed?: number): Cand[] {
    // 4. 가진 작품·뺀 작품의 다른 판 빼기
    const ownedKeys = this.ownedVariantIndex([...p.weightById.keys()].filter((id) => !c.torrentSeeds.has(id)).concat([...c.owned], c.excluded))
    const ofOwned = (t: Cand) => ownedKeys.lookup(t.key).some((o) => isVariant(o, t.key))

    // 5. 고르기: 같은 까닭이 또 나오면 조금씩 깎는다
    const used = new Map<string, number>()
    const usedSeries = new Map<number, number>()
    const initial = (t: Cand) => t.score * tasteJitter(t.code, shuffleSeed)
    const adjusted = (t: Cand) => initial(t) * REPEAT ** (used.get(t.parts[0]?.[0] ?? '') ?? 0) * SERIES_REPEAT ** (t.series === null ? 0 : (usedSeries.get(t.series) ?? 0))
    const heap = new Heap<{ t: Cand; s: number }>((x) => x.s)
    for (const t of scored) heap.push({ t, s: initial(t) })
    const top: Cand[] = []
    while (heap.size && top.length < limit) {
      const item = heap.pop()!
      const s = adjusted(item.t)
      // 깎인 점수가 다음 것보다 작으면 다시 넣는다
      if (s < item.s - 1e-9 && heap.size && s < heap.peek()!.s) {
        heap.push({ t: item.t, s })
        continue
      }
      const t = item.t
      if (!c.owned.has(t.id) && ofOwned(t)) continue
      if (mergeVariant(top, t)) continue
      top.push(t)
      const k = t.parts[0]?.[0]
      if (k) used.set(k, (used.get(k) ?? 0) + 1)
      if (t.series !== null) usedSeries.set(t.series, (usedSeries.get(t.series) ?? 0) + 1)
    }
    return top
  }

  /** 지금 새 작품을 봤다고 남길 상태: 오늘 뒤에 발매될 작품의 품번 */
  upcomingCodes(today: string): string[] {
    return (this.db.prepare('SELECT code FROM work WHERE date > ?').all(today) as Row[]).map((r) => String(r.code))
  }

  /** 가진 작품의 다른 판 찾기용: 계열·번호, 제목 앞부분, 품번(앞 글자 붙은 것 포함)으로 찾아 둔다 */
  private ownedVariantIndex(idList: number[]): { lookup: (k: VariantKey) => (VariantKey & { id: number })[] } {
    const index = new Map<string, (VariantKey & { id: number })[]>()
    const put = (k: string, v: VariantKey & { id: number }) => {
      const list = index.get(k) ?? []
      list.push(v)
      index.set(k, list)
    }
    const rows = this.db
      .prepare('SELECT id, code, prefix, num, title_ja, date FROM work WHERE id IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify([...new Set(idList)])) as Row[]
    for (const r of rows) {
      const k = { ...variantKeyOf(r), id: Number(r.id) }
      if (k.num > 0) put(`pn:${k.prefix}|${k.num}`, k)
      if (k.title.length >= 15) put(`t:${k.title.slice(0, 15)}`, k)
      put(`c:${k.code}`, k)
      // 가진 것이 한정판(TKSNOS392)이면 원래 품번(SNOS392)으로도 찾는다
      for (let i = 1; i <= 3 && k.code.length - i >= 4; i++) put(`c:${k.code.slice(i)}`, k)
    }
    return {
      lookup: (k) => {
        const keys = [`c:${k.code}`]
        if (k.num > 0) keys.push(`pn:${k.prefix}|${k.num}`)
        if (k.title.length >= 15) keys.push(`t:${k.title.slice(0, 15)}`)
        for (let i = 1; i <= 3 && k.code.length - i >= 4; i++) keys.push(`c:${k.code.slice(i)}`)
        return keys.flatMap((x) => index.get(x) ?? [])
      },
    }
  }
}
