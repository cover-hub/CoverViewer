// 작품 요약·표지 주소·품번으로 찾기, 번역해 둔 한국어 제목·시리즈 이름 읽기.
import type { DatabaseSync } from 'node:sqlite'
import { isHiddenGenre } from '@shared/genreKo'
import { seriesKey, titleHash } from '@shared/titleKo'
import type { Named, WorkRuntime, WorkSummary } from '@shared/types'
import type { CodeAliases } from '../codeAliases'
import type { Editions } from './editions'
import type { PersonNames } from './names'
import { jpToday, personName, type CoverRow, type Paged, type Row } from './sql'

/** 품번마다 배우·장르 번호와 그 이름 표 (workTags) */
export interface WorkTags {
  works: { code: string; actresses: number[]; genres: number[] }[]
  actresses: Named[]
  genres: Named[]
}

export class Works {
  /** titles: 번역 제목 파일(t)이 붙어 있음 */
  constructor(
    private db: DatabaseSync,
    private titles: boolean,
    private names: PersonNames,
    /** 같은 작품의 다른 판 (카드의 판 수, 뷰어의 "다른 판") */
    private editions: Editions | null,
    private aliases: CodeAliases,
  ) {}

  meta(): Record<string, string> {
    const rows = this.db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]
    return Object.fromEntries(rows.map((r) => [r.key, r.value]))
  }

  /** 번역해 둔 시리즈 이름 (일본어 이름이 바뀌었으면 쓰지 않는다) */
  seriesKo(id: number, ja: string | null): string | null {
    if (!this.titles || !ja) return null
    const r = this.db.prepare('SELECT ko FROM t.ko_title WHERE code = ? AND h = ?').get(seriesKey(id), titleHash(ja)) as { ko: string | null } | undefined
    return r?.ko ?? null
  }

  summaries(ids: number[]): Paged<WorkSummary[]> {
    if (!ids.length) return { value: [], covers: [] }
    const json = JSON.stringify(ids)
    const rows = this.db
      .prepare(`SELECT id, code, cid, title_ja, title_en, ${this.titleKoCol('work')} AS title_ko, date, jacket, alt FROM work WHERE id IN (SELECT value FROM json_each(?))`)
      .all(json) as Row[]
    const cast = this.db
      .prepare(
        `SELECT wa.work_id, a.id, a.kanji, a.romaji, a.kana FROM work_actress wa JOIN actress a ON a.id = wa.actress_id
         WHERE wa.work_id IN (SELECT value FROM json_each(?)) ORDER BY wa.work_id, wa.ord, a.id`,
      )
      .all(json) as Row[]
    const people = new Map<number, Named[]>()
    for (const c of cast) {
      const list = people.get(Number(c.work_id)) ?? []
      list.push({ id: Number(c.id), name: personName(c), ko: this.names.personKo('actress', c) })
      people.set(Number(c.work_id), list)
    }
    const byId = new Map(rows.map((r) => [Number(r.id), r]))
    const value: WorkSummary[] = []
    const covers: CoverRow[] = []
    for (const id of ids) {
      const r = byId.get(id)
      if (!r) continue
      value.push({
        id,
        code: this.code(id, String(r.code)),
        cid: r.cid as string,
        titleJa: r.title_ja as string | null,
        titleEn: r.title_en as string | null,
        titleKo: (r.title_ko as string | null) ?? null,
        date: r.date as string | null,
        actresses: people.get(id) ?? [],
        ...this.editionCount(id),
      })
      covers.push([id, this.code(id, String(r.code)), r.jacket as string | null, r.alt ? String(r.alt).split('\n') : []])
    }
    return { value, covers }
  }

  private editionCount(id: number): { editions?: number } {
    const n = this.editions?.count(id) ?? 0
    return n ? { editions: n } : {}
  }

  /** 같은 작품의 다른 판 요약 (원래 품번 먼저) */
  editionSummaries(id: number): Paged<WorkSummary[]> {
    return this.summaries(this.editions?.others(id) ?? [])
  }

  /** 번역해 둔 한국어 제목 (원제가 바뀌었으면 쓰지 않는다) */
  titleKoCol(alias: string): string {
    if (!this.titles) return 'NULL'
    const canonical = `k.code = catalog_code(${alias}.id, ${alias}.code) AND k.h = h(${alias}.title_ja)`
    return `CASE WHEN EXISTS (SELECT 1 FROM t.ko_title k WHERE ${canonical})
      THEN (SELECT k.ko FROM t.ko_title k WHERE ${canonical})
      ELSE (SELECT k.ko FROM t.ko_title k WHERE k.code = ${alias}.code AND k.h = h(${alias}.title_ja)) END`
  }

  /** 정상 품번 번역을 먼저 쓰고, 옛 품번에 쌓인 번역도 읽는다. 원제 해시는 둘 다 확인한다 */
  titleMatch(alias: string): string {
    return `k.code IN (${alias}.code, catalog_code(${alias}.id, ${alias}.code)) AND k.h = h(${alias}.title_ja)`
  }

  code(id: number, stored: string): string {
    return this.aliases.code(id, stored)
  }

  storedCodes(codes: string[]): string[] {
    return codes.map((code) => this.aliases.storedCode(code))
  }

  /** 품번 → 작품 번호 */
  idsByCodes(codes: string[]): Map<string, number> {
    return this.aliases.idsByCodes(codes)
  }

  /** 품번 목록의 요약 (보관함·기록 화면). 데이터에 없는 품번은 빠진다. */
  byCodes(codes: string[]): Paged<WorkSummary[]> {
    const ids = this.idsByCodes(codes)
    return this.summaries([...new Set(codes.map((c) => ids.get(c)).filter((x): x is number => x !== undefined))])
  }

  /** 받은 토렌트의 표시·보유 판단은 같은 작품의 다른 판에도 이어진다. 작품 정보 전체는 읽지 않는다 */
  relatedCodes(codes: string[]): Record<string, string[]> {
    if (!codes.length) return {}
    const ids = this.idsByCodes(codes)
    const groups = new Map(codes.map((c) => [c, ids.has(c) ? (this.editions?.group(ids.get(c)!) ?? [ids.get(c)!]) : []]))
    const all = [...new Set([...groups.values()].flat())]
    const rows = this.db.prepare('SELECT id, code FROM work WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(all)) as Row[]
    const codeById = new Map(rows.map((r) => [Number(r.id), this.code(Number(r.id), String(r.code))]))
    return Object.fromEntries(codes.map((c) => [c, [...new Set([c, ...(groups.get(c) ?? []).flatMap((id) => (codeById.has(id) ? [codeById.get(id)!] : []))])]]))
  }

  /** 받은 품번 가운데 after(YYYY-MM-DD)의 다음 날부터 오늘까지 발매된 것 */
  releasedCodes(codes: string[], after: string): string[] {
    if (!codes.length) return []
    const ids = this.idsByCodes(codes)
    const rows = this.db
      .prepare('SELECT id FROM work WHERE id IN (SELECT value FROM json_each(?)) AND date > ? AND date <= ?')
      .all(JSON.stringify([...ids.values()]), after, jpToday()) as Row[]
    const released = new Set(rows.map((r) => Number(r.id)))
    return codes.filter((c) => released.has(ids.get(c)!))
  }

  /** 품번 목록의 수록 시간(분)과 총집편 여부. 데이터에 없는 품번은 빠진다 (내 영상의 길이 검사, 읽기만) */
  runtimes(codes: string[]): WorkRuntime[] {
    if (!codes.length) return []
    const ids = this.idsByCodes(codes)
    const rows = this.db
      .prepare(
        `SELECT w.id, w.code, w.runtime,
                EXISTS (SELECT 1 FROM work_genre wg JOIN genre g ON g.id = wg.genre_id WHERE wg.work_id = w.id AND g.ja LIKE '%総集編%') AS compilation
         FROM work w WHERE w.id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify([...ids.values()])) as Row[]
    return rows.map((r) => ({
      code: this.code(Number(r.id), String(r.code)),
      runtime: r.runtime === null || r.runtime === undefined ? null : Number(r.runtime),
      compilation: Number(r.compilation) === 1,
    }))
  }

  /**
   * 품번 목록의 배우·장르 번호와 이름 (재생 통계의 최근 관심 변화, 읽기만). 판매·행사 표시 장르(isHiddenGenre)는 뺀다.
   * 데이터에 없는 품번은 빠진다. 열쇠는 받은 품번 그대로다 (옛 품번 별칭도 같은 작품으로).
   */
  workTags(codes: string[]): WorkTags {
    const out: WorkTags = { works: [], actresses: [], genres: [] }
    if (!codes.length) return out
    const ids = this.idsByCodes(codes)
    const wanted = [...new Set(ids.values())]
    if (!wanted.length) return out
    const json = JSON.stringify(wanted)
    const cast = this.db
      .prepare(
        `SELECT wa.work_id, a.id, a.kanji, a.romaji, a.kana FROM work_actress wa JOIN actress a ON a.id = wa.actress_id WHERE wa.work_id IN (SELECT value FROM json_each(?))`,
      )
      .all(json) as Row[]
    const genres = this.db
      .prepare(`SELECT wg.work_id, g.id, g.ja, g.en FROM work_genre wg JOIN genre g ON g.id = wg.genre_id WHERE wg.work_id IN (SELECT value FROM json_each(?))`)
      .all(json) as Row[]
    const byWork = new Map<number, { actresses: number[]; genres: number[] }>(wanted.map((id) => [id, { actresses: [], genres: [] }]))
    const people = new Map<number, Named>()
    for (const c of cast) {
      const id = Number(c.id)
      byWork.get(Number(c.work_id))?.actresses.push(id)
      if (!people.has(id)) people.set(id, { id, name: personName(c), ko: this.names.personKo('actress', c) })
    }
    const kinds = new Map<number, Named>()
    for (const g of genres) {
      const name = String(g.ja ?? g.en ?? `#${g.id}`)
      if (isHiddenGenre(name)) continue
      const id = Number(g.id)
      byWork.get(Number(g.work_id))?.genres.push(id)
      if (!kinds.has(id)) kinds.set(id, { id, name })
    }
    for (const code of codes) {
      const tags = ids.has(code) ? byWork.get(ids.get(code)!) : undefined
      if (tags) out.works.push({ code, ...tags })
    }
    out.actresses = [...people.values()]
    out.genres = [...kinds.values()]
    return out
  }

  /** 같은 계열의 최근 작품 표지 주소 (데이터에 없는 새 작품의 주소를 짐작할 때 쓴다) */
  prefixSamples(prefix: string, limit = 3): { num: number; urls: string[] }[] {
    const rows = this.db.prepare('SELECT num, jacket, alt FROM work WHERE prefix = ? AND jacket IS NOT NULL ORDER BY num DESC LIMIT ?').all(prefix, limit) as Row[]
    return rows.map((r) => ({ num: Number(r.num), urls: [String(r.jacket), ...(r.alt ? String(r.alt).split('\n') : [])] }))
  }

  covers(ids: number[]): CoverRow[] {
    if (!ids.length) return []
    const rows = this.db.prepare('SELECT id, code, jacket, alt FROM work WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as Row[]
    return rows.map((r) => [Number(r.id), this.code(Number(r.id), String(r.code)), r.jacket as string | null, r.alt ? String(r.alt).split('\n') : []])
  }
}
