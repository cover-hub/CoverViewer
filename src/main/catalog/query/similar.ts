// 비슷한 작품 (뷰어 아래). PC 안의 데이터만 쓴다. 후보는 다음에서 모은다:
//  - 같은 시리즈·배우·감독·레이블·제작사, 같은 계열의 가까운 번호
//  - 제목의 주제어: 원제에서 드문 낱말(同窓会처럼 한자 3자·가타카나 3자 이상, 배우 이름은 뺀다)이 들어간 다른 작품 (다른 제작사의 같은 소재물)
// 점수는 그 까닭들의 합에 겹치는 장르(드문 장르일수록 크게)를 더한다. 총집편·VR은 원래 작품과 종류가 다르면 깎는다.
import type { DatabaseSync } from 'node:sqlite'
import { exceptOwn, hidesAny } from '@shared/hideRules'
import type { SimilarMode, SimilarReason, SimilarWork } from '@shared/types'
import { castNames, CorpusStats, THEME_MAX_WORKS, titleKeywords, titlePhrase } from './corpusStats'
import type { HideIndex } from './hide'
import type { Paged, Row } from './sql'
import { isVariant, mergeVariant, variantKeyOf, type VariantKey } from './variants'
import type { Works } from './works'

/** 배우·감독·시리즈 한 갈래에서 모으는 후보 수 (발매일이 가까운 것부터). 6천 편이 넘는 배우도 있다 */
const PER_SOURCE = 1500
/** 레이블·제작사는 작품이 많아 발매일 앞뒤로 이만큼씩만 */
const NEARBY = 60
/** 같은 계열에서 번호가 이만큼 가까우면 후보 */
const NUMBER_SPAN = 5
/** 주제어 하나로 모으는 후보 수 (최근 작품부터) */
const PER_THEME = 400
/** 이보다 점수가 낮으면 보이지 않는다 (제작사만 같은 작품 등) */
const MIN_SCORE = 8
// 점수: 시리즈 50, 배우 30(한 명마다), 주제어 드문 정도×6(최대 50), 감독 12, 장르 최대 25, 레이블 5, 제작사 3, 가까운 번호 1~6

export interface Source {
  id: number
  prefix: string
  num: number
  date: string | null
  maker: number | null
  label: number | null
  series: number | null
  actresses: number[]
  directors: number[]
  /** 장르 번호 → 드문 정도 (ln(전체 작품 수 / 그 장르 작품 수)) */
  genres: Map<number, number>
  /** 주제어 → 드문 정도 (드문 것 몇 개만) */
  themes: Map<string, number>
  /** 다른 판 알아보기용 */
  key: VariantKey
}

const ids = (rows: Row[]) => rows.map((r) => Number(r.id))

export class SimilarQueries {
  /** 총집편·VR 장르, 전체 작품 수, 주제어가 나오는 작품 수 (데이터를 다시 열면 새로 만든다) */
  private stats: CorpusStats

  constructor(
    private db: DatabaseSync,
    private works: Works,
    private hide: HideIndex | null = null,
  ) {
    this.stats = new CorpusStats(db)
  }

  /** 설정의 가리기에 걸리는 후보를 뺀다. 보는 작품이 이미 그 종류면(총집편을 보는 중 등) 그 종류는 가리지 않는다 */
  private dropHidden(id: number, cand: Set<number>): void {
    const rule = this.hide?.active
    if (!rule) return
    const own = this.hide!.facts(id)
    const o = exceptOwn(rule, own.kinds, own.people)
    if (hidesAny(o)) for (const h of this.hide!.hiddenIds(cand, o)) cand.delete(h)
  }

  /** 보는 작품의 기준들 (발매일순 목록 similarDated.ts도 쓴다) */
  source(id: number): Source | null {
    const r = this.db.prepare('SELECT id, code, prefix, num, date, maker_id, label_id, series_id, title_ja FROM work WHERE id = ?').get(id) as Row | undefined
    if (!r) return null
    this.stats.genreFlags()
    const rarity = (works: number) => Math.log(Math.max(1, this.stats.total) / Math.max(1, works))
    const genres = new Map<number, number>()
    for (const g of this.db.prepare('SELECT g.id, g.works FROM work_genre wg JOIN genre g ON g.id = wg.genre_id WHERE wg.work_id = ?').all(id) as Row[])
      genres.set(Number(g.id), rarity(Number(g.works)))
    const cast = this.db.prepare('SELECT a.id, a.kanji FROM work_actress wa JOIN actress a ON a.id = wa.actress_id WHERE wa.work_id = ? ORDER BY wa.ord').all(id) as Row[]
    const names = castNames(cast)
    // 자기 말고도 나오는, 너무 흔하지 않은 낱말 중 드문 것 3개
    const themes = new Map<string, number>()
    for (const [w, n] of titleKeywords(String(r.title_ja ?? ''), names)
      .map((w) => [w, this.stats.themeCount(w)] as const)
      .filter(([, n]) => n > 1 && n <= THEME_MAX_WORKS)
      .sort((a, b) => a[1] - b[1])
      .slice(0, 3))
      themes.set(w, rarity(n))
    return {
      id,
      prefix: String(r.prefix),
      num: Number(r.num),
      date: (r.date as string | null) ?? null,
      maker: (r.maker_id as number | null) ?? null,
      label: (r.label_id as number | null) ?? null,
      series: (r.series_id as number | null) ?? null,
      actresses: ids(cast.slice(0, 8)),
      directors: ids(this.db.prepare('SELECT director_id id FROM work_director WHERE work_id = ?').all(id) as Row[]),
      genres,
      themes,
      key: variantKeyOf(r),
    }
  }

  /** 후보 모으기: 갈래마다 발매일이 가까운 작품부터. 기준을 고르면(mode) 그 갈래에서만 더 많이 모은다. */
  private candidates(s: Source, mode: SimilarMode): Set<number> {
    const want = (m: SimilarMode) => mode === 'all' || mode === m
    const out = new Set<number>()
    const add = (rows: Row[]) => rows.forEach((r) => out.add(Number(r.id)))
    const date = s.date ?? '9999-12-31'
    // 시리즈·레이블·제작사: (열, 발매일) 색인으로 앞뒤를 따로 읽는다
    const around = (col: 'series_id' | 'label_id' | 'maker_id', value: number | null, n: number) => {
      if (value === null) return
      add(this.db.prepare(`SELECT id FROM work WHERE ${col} = ? AND date <= ? ORDER BY date DESC LIMIT ?`).all(value, date, n) as Row[])
      add(this.db.prepare(`SELECT id FROM work WHERE ${col} = ? AND date > ? ORDER BY date ASC LIMIT ?`).all(value, date, n) as Row[])
    }
    if (want('series')) around('series_id', s.series, PER_SOURCE / 2)
    if (want('label')) around('label_id', s.label, mode === 'label' ? NEARBY * 5 : NEARBY)
    if (mode === 'all') around('maker_id', s.maker, NEARBY)
    const people = (table: 'work_actress' | 'work_director', col: 'actress_id' | 'director_id', list: number[]) => {
      const stmt = this.db.prepare(
        `SELECT x.work_id id FROM ${table} x JOIN work w ON w.id = x.work_id WHERE x.${col} = ?
         ORDER BY w.date IS NULL, ABS(julianday(w.date) - julianday(?)) LIMIT ?`,
      )
      for (const p of list) add(stmt.all(p, date, PER_SOURCE) as Row[])
    }
    if (want('actress')) people('work_actress', 'actress_id', s.actresses)
    if (want('director')) people('work_director', 'director_id', s.directors)
    if (mode === 'all') add(this.db.prepare('SELECT id FROM work WHERE prefix = ? AND num BETWEEN ? AND ?').all(s.prefix, s.num - NUMBER_SPAN, s.num + NUMBER_SPAN) as Row[])
    const theme = this.db.prepare('SELECT w.id FROM work w WHERE w.id IN (SELECT rowid FROM work_fts WHERE work_fts MATCH ?) ORDER BY w.date DESC LIMIT ?')
    if (want('title')) for (const w of s.themes.keys()) add(theme.all(titlePhrase(w), mode === 'title' ? PER_THEME * 2 : PER_THEME) as Row[])
    out.delete(s.id)
    return out
  }

  /**
   * mode: all(종합, 점수 순) 또는 고른 기준(그 까닭이 있는 작품만으로 채운다). 같은 시리즈는 발매일 순(최신 먼저).
   */
  similar(id: number, mode: SimilarMode = 'all', limit = 24): Paged<SimilarWork[]> {
    const s = this.source(id)
    if (!s) return { value: [], covers: [] }
    const cand = this.candidates(s, mode)
    this.dropHidden(id, cand)
    if (!cand.size) return { value: [], covers: [] }
    const json = JSON.stringify([...cand])
    const flags = this.stats.genreFlags()
    const countBy = (table: string, col: string, list: number[]) => {
      const m = new Map<number, number>()
      if (!list.length) return m
      const rows = this.db
        .prepare(`SELECT work_id, COUNT(*) n FROM ${table} WHERE work_id IN (SELECT value FROM json_each(?)) AND ${col} IN (SELECT value FROM json_each(?)) GROUP BY work_id`)
        .all(json, JSON.stringify(list)) as Row[]
      for (const r of rows) m.set(Number(r.work_id), Number(r.n))
      return m
    }
    const sharedActresses = countBy('work_actress', 'actress_id', s.actresses)
    const sharedDirectors = countBy('work_director', 'director_id', s.directors)
    // 겹치는 장르의 드문 정도 합, 그리고 총집편·VR 여부
    const genreSum = new Map<number, number>()
    const isOmnibus = new Set<number>()
    const isVr = new Set<number>()
    const wanted = [...new Set([...s.genres.keys(), ...flags.omnibus, ...flags.vr])]
    for (const r of this.db
      .prepare('SELECT work_id, genre_id FROM work_genre WHERE work_id IN (SELECT value FROM json_each(?)) AND genre_id IN (SELECT value FROM json_each(?))')
      .all(json, JSON.stringify(wanted)) as Row[]) {
      const w = Number(r.work_id)
      const g = Number(r.genre_id)
      const rare = s.genres.get(g)
      if (rare !== undefined) genreSum.set(w, (genreSum.get(w) ?? 0) + rare)
      if (flags.omnibus.has(g)) isOmnibus.add(w)
      if (flags.vr.has(g)) isVr.add(w)
    }
    const srcOmnibus = [...s.genres.keys()].some((g) => flags.omnibus.has(g))
    const srcVr = [...s.genres.keys()].some((g) => flags.vr.has(g))
    // 출연자가 많은 작품(총집편 등)은 배우 한 명이 겹치는 것의 무게를 줄인다
    const actressWeight = s.actresses.length <= 3 ? 30 : 12

    const rows = this.db
      .prepare('SELECT id, code, prefix, num, date, maker_id, label_id, series_id, title_ja FROM work WHERE id IN (SELECT value FROM json_each(?))')
      .all(json) as Row[]
    const scored: {
      id: number
      key: VariantKey
      series: number | null
      date: string | null
      limited: boolean
      score: number
      near: number
      reasons: SimilarReason[]
      theme: string | null
    }[] = []
    for (const r of rows) {
      const w = Number(r.id)
      const parts: [SimilarReason, number][] = []
      if (s.series !== null && r.series_id === s.series) parts.push(['series', 50])
      const a = sharedActresses.get(w) ?? 0
      if (a) parts.push(['actress', a * actressWeight])
      const d = sharedDirectors.get(w) ?? 0
      if (d) parts.push(['director', d * 12])
      // 제목에 같은 주제어 (드문 말일수록 크게)
      const title = String(r.title_ja ?? '')
      let themeScore = 0
      let theme: string | null = null
      for (const [word, rare] of s.themes)
        if (title.includes(word)) {
          themeScore += rare * 6
          if (!theme) theme = word
        }
      if (themeScore) parts.push(['title', Math.min(50, themeScore)])
      const diff = Math.abs(Number(r.num) - s.num)
      if (r.prefix === s.prefix && diff <= NUMBER_SPAN) parts.push(['number', 1 + NUMBER_SPAN - diff])
      if (s.label !== null && r.label_id === s.label) parts.push(['label', 5])
      if (s.maker !== null && r.maker_id === s.maker) parts.push(['maker', 3])
      const g = Math.min(25, (genreSum.get(w) ?? 0) * 1.5)
      if (g > 0) parts.push(['genre', g])
      let score = parts.reduce((sum, [, p]) => sum + p, 0)
      if (isOmnibus.has(w) !== srcOmnibus) score *= 0.35
      if (isVr.has(w) !== srcVr) score *= 0.5
      // FANZA 한정판(D6YMDD-509, 【FANZA限定】)은 원래 품번과 겹치면 원래 품번이 남게 아주 조금 깎는다
      // (예전 가져오기는 한정판 표시가 붙은 품번을 하이픈 없이 D6YMDD509로 두었다)
      const limited = title.startsWith('【FANZA限定】') || !String(r.code).includes('-') || /^[A-Z]{1,2}\d{1,2}[A-Z]{2,}-/.test(String(r.code))
      if (limited) score *= 0.97
      if (mode === 'all' ? score < MIN_SCORE : !parts.some(([k]) => k === mode)) continue
      const near = r.date && s.date ? Math.abs(Date.parse(String(r.date)) - Date.parse(s.date)) : Number.MAX_SAFE_INTEGER
      const reasons = parts
        .filter(([k, p]) => k !== 'genre' || p >= 6)
        .sort((x, y) => y[1] - x[1])
        .map(([k]) => k)
      const date = (r.date as string | null) ?? null
      scored.push({
        id: w,
        key: variantKeyOf(r),
        series: (r.series_id as number | null) ?? null,
        date,
        limited,
        score,
        near,
        reasons,
        theme,
      })
    }
    const byDate = (x: (typeof scored)[number], y: (typeof scored)[number]) => (y.date ?? '').localeCompare(x.date ?? '') || Number(x.limited) - Number(y.limited) || y.id - x.id
    if (mode === 'series') scored.sort(byDate)
    else scored.sort((x, y) => y.score - x.score || x.near - y.near || y.id - x.id)
    // 같은 작품의 다른 판(FANZA 한정판 MXGS-1450D·DP, TKSNOS-392)은 원래 작품과 이미 고른 작품에서 뺀다.
    // 한정판이 먼저 잡혔으면 나중에 오는 원래 품번으로 바꿔 넣는다 (사용자가 찾고 가지고 있는 것은 원래 품번).
    // 종합에서는 원래 작품과 다른 시리즈를 한 시리즈에서 2편까지만 (같은 틀의 제목이 목록을 채우지 않게)
    const perSeries = new Map<number, number>()
    const top: typeof scored = []
    for (const t of scored) {
      if (isVariant(s.key, t.key)) continue
      if (mergeVariant(top, t)) continue
      if (top.length >= limit) continue
      if (mode === 'all' && t.series !== null && t.series !== s.series) {
        const n = perSeries.get(t.series) ?? 0
        if (n >= 2) continue
        perSeries.set(t.series, n + 1)
      }
      top.push(t)
    }
    // 원래 품번으로 바꿔 넣은 자리는 발매일이 다를 수 있다
    if (mode === 'series') top.sort(byDate)
    const found = this.works.summaries(top.map((t) => t.id))
    const byId = new Map(found.value.map((v) => [v.id, v]))
    return {
      value: top.flatMap((t) => {
        const work = byId.get(t.id)
        return work ? [{ work, reasons: t.reasons, theme: t.theme }] : []
      }),
      covers: found.covers,
    }
  }
}
