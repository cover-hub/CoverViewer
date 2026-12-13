// 배우·제작사·레이블·시리즈 등의 머리말 정보와 작품 상세.
import type { DatabaseSync } from 'node:sqlite'
import { genreKo, isHiddenGenre } from '@shared/genreKo'
import type { EntityInfo, GenreInfo, Named, PersonInfo, TermKind, WorkDetail } from '@shared/types'
import type { Editions } from './editions'
import type { PersonNames } from './names'
import type { OwnedWorks } from './owned'
import { actressImage, BIG_TERM, jpToday, parseGallery, personName, REL, type Paged, type Row } from './sql'
import type { Works } from './works'

/** 그 배우·제작사 등의 작품을 고르는 SQL: ids는 열 id로 작품 번호를 내고, on(작품 번호 식)은 그 작품이 이 조건인지 본다 (매개변수는 둘 다 조건 번호 하나) */
function termSql(kind: TermKind): { ids: string; on: (work: string) => string } {
  const r = REL[kind]
  if (r) return { ids: `SELECT work_id id FROM ${r[0]} WHERE ${r[1]} = ?`, on: (w) => `EXISTS (SELECT 1 FROM ${r[0]} y WHERE y.work_id = ${w} AND y.${r[1]} = ?)` }
  return { ids: `SELECT id FROM work WHERE ${kind}_id = ?`, on: (w) => `EXISTS (SELECT 1 FROM work y WHERE y.id = ${w} AND y.${kind}_id = ?)` }
}

export class Entities {
  constructor(
    private db: DatabaseSync,
    private names: PersonNames,
    private works: Works,
    private owned: OwnedWorks,
    /** 머리말의 작품 수를 검색처럼 같은 작품의 다른 판은 한 편으로 센다 */
    private editions: Editions | null = null,
  ) {}

  /**
   * 머리말의 작품 수와 보유 수: 같은 작품의 다른 판(한정판 …)은 검색의 판 묶기와 같이 한 편으로 센다.
   * 판과 그 대표가 둘 다 이 조건에 걸리면 대표만 센다 (판에만 나오는 배우면 판을 센다). 보유 수는 "가진 작품만" 검색처럼
   * 판과 대표를 둘 다 가졌을 때만 하나로 센다. 짝을 다 읽기 전(예전 데이터를 여는 중)에는 판마다 센다.
   */
  private counts(kind: TermKind, id: number, works: number): { works: number; owned: number } {
    const t = termSql(kind)
    const owned = this.owned.count(kind, id)
    const hidden = this.editions?.hiddenAmong(t.ids, t.on('e.base_id'))
    if (!hidden) return { works, owned }
    const n = (sql: string, ...p: (string | number)[]) => Number((this.db.prepare(sql).get(...p) as { n: number }).n)
    const ownedHidden = owned
      ? n(
          this.editions!.hiddenAmong(`SELECT j.value id FROM json_each(?) j WHERE ${t.on('j.value')}`, `e.base_id IN (SELECT value FROM json_each(?)) AND ${t.on('e.base_id')}`)!,
          this.owned.ids,
          id,
          this.owned.ids,
          id,
        )
      : 0
    return { works: works - n(hidden, id, id), owned: owned - ownedHidden }
  }

  /** 발매된 작품(오늘까지)의 첫해·마지막 해. 작품이 아주 많은 장르(거유 21만 편)는 다 훑어야 해서 세지 않는다. */
  private activeYears(kind: TermKind, id: number, works: number): [number, number] | null {
    const r = REL[kind]
    if (kind === 'genre' && works > BIG_TERM) return null
    const sql = r
      ? `SELECT MIN(w.date) a, MAX(w.date) b FROM ${r[0]} x JOIN work w ON w.id = x.work_id WHERE x.${r[1]} = ? AND w.date <= ?`
      : `SELECT MIN(date) a, MAX(date) b FROM work WHERE ${kind}_id = ? AND date <= ?`
    const row = this.db.prepare(sql).get(id, jpToday()) as { a: string | null; b: string | null }
    if (!row?.a || !row.b) return null
    return [Number(row.a.slice(0, 4)), Number(row.b.slice(0, 4))]
  }

  entity(kind: TermKind, id: number): EntityInfo | null {
    switch (kind) {
      case 'actress': {
        const r = this.db.prepare('SELECT * FROM actress WHERE id = ?').get(id) as Row | undefined
        if (!r) return null
        const sub = [r.kana, r.romaji].filter(Boolean).join(' · ')
        return {
          kind,
          id,
          name: personName(r),
          sub: sub || null,
          ko: this.names.personKo(kind, r),
          image: actressImage(r.image as string | null),
          ...this.counts(kind, id, Number(r.works)),
          years: this.activeYears(kind, id, Number(r.works)),
        }
      }
      case 'actor':
      case 'director': {
        const r = this.db.prepare(`SELECT * FROM ${kind} WHERE id = ?`).get(id) as Row | undefined
        if (!r) return null
        const sub = [r.kana, r.romaji].filter(Boolean).join(' · ')
        return {
          kind,
          id,
          name: personName(r),
          sub: sub || null,
          ko: this.names.personKo(kind, r),
          image: null,
          ...this.counts(kind, id, Number(r.works)),
          years: this.activeYears(kind, id, Number(r.works)),
        }
      }
      case 'maker':
      case 'label':
      case 'series':
      case 'genre': {
        const r = this.db.prepare(`SELECT * FROM ${kind} WHERE id = ?`).get(id) as Row | undefined
        if (!r) return null
        const ja = r.ja as string | null
        const en = r.en as string | null
        return {
          kind,
          id,
          name: ja ?? en ?? `#${id}`,
          sub: ja && en && ja !== en ? en : null,
          ko: kind === 'series' ? this.works.seriesKo(id, ja) : null,
          image: null,
          ...this.counts(kind, id, Number(r.works)),
          years: this.activeYears(kind, id, Number(r.works)),
        }
      }
      // 종류는 SQL 표 이름이 되므로 모르는 종류는 쿼리 없이 없는 것으로 답한다 (타입을 벗어난 값이 올 때만)
      default:
        return null
    }
  }

  detail(id: number): Paged<WorkDetail> | null {
    const r = this.db.prepare('SELECT * FROM work WHERE id = ?').get(id) as Row | undefined
    if (!r) return null
    const named = (table: 'maker' | 'label' | 'series', v: unknown): Named | null => {
      if (v === null || v === undefined) return null
      const n = this.db.prepare(`SELECT id, ja, en FROM ${table} WHERE id = ?`).get(Number(v)) as Row | undefined
      if (!n) return null
      const ja = n.ja as string | null
      const en = n.en as string | null
      return {
        id: Number(n.id),
        name: ja ?? en ?? `#${n.id}`,
        sub: ja && en && ja !== en ? en : null,
        ...(table === 'series' ? { ko: this.works.seriesKo(Number(n.id), ja) } : {}),
      }
    }
    const people = (this.db.prepare('SELECT a.* FROM work_actress wa JOIN actress a ON a.id = wa.actress_id WHERE wa.work_id = ? ORDER BY wa.ord, a.id').all(id) as Row[]).map(
      (a): PersonInfo => ({
        id: Number(a.id),
        name: personName(a),
        ko: this.names.personKo('actress', a),
        kana: a.kana as string | null,
        romaji: a.romaji as string | null,
        image: actressImage(a.image as string | null),
      }),
    )
    const actors = (this.db.prepare('SELECT a.* FROM work_actor wa JOIN actor a ON a.id = wa.actor_id WHERE wa.work_id = ? ORDER BY wa.ord, a.id').all(id) as Row[]).map(
      (a): Named => ({ id: Number(a.id), name: personName(a), sub: a.kana as string | null, ko: this.names.personKo('actor', a) }),
    )
    const directors = (this.db.prepare('SELECT d.* FROM work_director wd JOIN director d ON d.id = wd.director_id WHERE wd.work_id = ?').all(id) as Row[]).map((d): Named => ({
      id: Number(d.id),
      name: personName(d),
      sub: (d.kana as string | null) ?? null,
      ko: this.names.personKo('director', d),
    }))
    const genres = (this.db.prepare('SELECT g.* FROM work_genre wg JOIN genre g ON g.id = wg.genre_id WHERE wg.work_id = ? ORDER BY g.works DESC').all(id) as Row[]).map(
      (g): GenreInfo => {
        const name = String(g.ja ?? g.en ?? `#${g.id}`)
        return { id: Number(g.id), name, sub: genreKo(name) ?? (g.en as string | null), hidden: isHiddenGenre(name) }
      },
    )
    const summary = this.works.summaries([id])
    const editions = this.works.editionSummaries(id)
    const detail: WorkDetail = {
      ...summary.value[0],
      titleEnMachine: Number(r.title_en_mt) === 1,
      comment: r.comment as string | null,
      runtime: r.runtime as number | null,
      maker: named('maker', r.maker_id),
      label: named('label', r.label_id),
      series: named('series', r.series_id),
      people,
      actors,
      directors,
      genres,
      gallery: parseGallery(r.gallery as string | null),
      trailer: r.trailer as string | null,
      services: String(r.services).split(','),
      cids: String(r.cids).split(','),
      cover: r.jacket as string | null,
      editionList: editions.value,
    }
    return { value: detail, covers: [...summary.covers, ...editions.covers] }
  }
}
