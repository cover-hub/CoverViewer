// 가리기(@shared/hideRules)를 작품 데이터에 쓴다. 가릴 수 있는 작품의 종류 비트와 출연 수를 연결에만 있는 임시 표
// (temp.work_hide, 메모리)로 만들어 두고, 검색 조건·추천·비슷한 작품·팔로우 소식이 이 표를 본다.
// 장르는 이름으로 이 데이터의 번호를 찾는다 (번호는 덤프마다 바뀔 수 있다). 설정의 켬·끔·출연 수는 표를 다시 만들지 않고 조건의 매개변수로 넣는다.
// 실제 데이터(79만 편)로 표는 0.5초쯤 걸려 워커가 열 때 단계를 나눠 만든다 (그 전에 온 요청은 남은 단계를 마저 하고 처리).
import type { DatabaseSync } from 'node:sqlite'
import { GROUP_CAST, HIDE_BIT, HIDE_GENRES, HIDE_KINDS, hideMask, hidesAny, isSetTitle, recommendationHide, SET_TITLE_PROBES, type HideOptions } from '@shared/hideRules'
import { ftsPhrase, type Row } from './sql'

/** 출연 수 조건을 끈 것 (이보다 많은 출연은 없다) */
const NO_CAST = 1_000_000

export class HideIndex {
  /** 표를 다 만들었음 (그 전에는 가리지 않는다) */
  private built = false
  private opts: HideOptions | null = null

  constructor(private db: DatabaseSync) {}

  /** 표를 만드는 단계 함수: 끝까지 돌리면 true. 워커가 다른 요청 사이사이에 부른다 */
  open(): () => boolean {
    this.built = false
    const steps: (() => void)[] = [
      () => {
        // 출연 수: 단체작 설정의 가장 작은 값 이상인 작품만 (실제 데이터 10만 편 남짓)
        this.db.exec('DROP TABLE IF EXISTS temp.work_hide; CREATE TEMP TABLE work_hide (work_id INTEGER PRIMARY KEY, kinds INTEGER NOT NULL, people INTEGER NOT NULL)')
        this.db
          .prepare('INSERT INTO temp.work_hide(work_id, kinds, people) SELECT work_id, 0, COUNT(*) FROM work_actress GROUP BY work_id HAVING COUNT(*) >= ?')
          .run(GROUP_CAST.min)
      },
      () => {
        const upsert = this.db.prepare(
          'INSERT INTO temp.work_hide(work_id, kinds, people) SELECT work_id, ?, 0 FROM work_genre WHERE genre_id IN (SELECT value FROM json_each(?)) AND true ON CONFLICT(work_id) DO UPDATE SET kinds = kinds | excluded.kinds',
        )
        const named = this.db.prepare('SELECT id FROM genre WHERE ja IN (SELECT value FROM json_each(?))')
        for (const k of HIDE_KINDS) {
          const ids = (named.all(JSON.stringify(HIDE_GENRES[k])) as Row[]).map((r) => Number(r.id))
          if (ids.length) upsert.run(HIDE_BIT[k], JSON.stringify(ids))
        }
      },
      () => {
        // 제목: 색인으로 후보를 모으고(대소문자 무시) 규칙으로 다시 본다
        const rows = this.db
          .prepare('SELECT w.id, w.title_ja, w.runtime FROM work w WHERE w.id IN (SELECT rowid FROM work_fts WHERE work_fts MATCH ?)')
          .all(SET_TITLE_PROBES.map(ftsPhrase).join(' OR ')) as Row[]
        const ids = rows.filter((r) => isSetTitle(r.title_ja as string | null, r.runtime as number | null)).map((r) => Number(r.id))
        this.db
          .prepare(
            'INSERT INTO temp.work_hide(work_id, kinds, people) SELECT value, ?, 0 FROM json_each(?) WHERE true ON CONFLICT(work_id) DO UPDATE SET kinds = kinds | excluded.kinds',
          )
          .run(HIDE_BIT.set, JSON.stringify(ids))
        this.built = true
      },
    ]
    let i = 0
    return () => {
      if (i < steps.length) steps[i++]()
      return i >= steps.length
    }
  }

  /** 끝까지 한 번에 만든다 (시험) */
  build(): void {
    const step = this.open()
    while (!step());
  }

  /** 가리기 설정 (화면이 아니라 main이 설정에서 읽어 건다) */
  setOptions(o: HideOptions | null): void {
    this.opts = o
  }

  /** 지금 가리는 설정. 무엇도 가리지 않거나 표가 아직 없으면 null */
  get active(): HideOptions | null {
    return this.built && hidesAny(this.opts) ? this.opts : null
  }

  /** 추천의 이번 선택. 설정에서 끈 경우도 출연 수 기준은 저장된 값을 쓴다 */
  recommendation(includeOmnibus?: boolean): HideOptions | null {
    const o = recommendationHide(this.opts, includeOmnibus)
    return this.built && hidesAny(o) ? o : null
  }

  /** hidden·rows의 매개변수: 켠 종류의 비트, 단체작 출연 수 */
  params(o: HideOptions): [number, number] {
    return [hideMask(o), o.group ? o.groupCast : NO_CAST]
  }

  /** SQL: 작품(별칭 alias)이 가려짐. 매개변수는 params(o) */
  hidden(alias: string): string {
    return `EXISTS (SELECT 1 FROM temp.work_hide h WHERE h.work_id = ${alias}.id AND ((h.kinds & ?) <> 0 OR h.people >= ?))`
  }

  /**
   * 가려지는 작품 중 where(별칭 w)에 맞는 것을 세는 SQL. 표(가릴 수 있는 작품)에서 출발하므로 걸리는 작품이 아주 많은 검색에 쓴다.
   * 매개변수는 params(o), 그다음 where의 것.
   */
  countSql(where: string[]): string {
    return `SELECT COUNT(*) n FROM temp.work_hide h CROSS JOIN work w ON w.id = h.work_id WHERE ((h.kinds & ?) <> 0 OR h.people >= ?)${where.map((c) => ` AND ${c}`).join('')}`
  }

  /** 작품 번호들 중 이 설정에서 가려지는 것 */
  hiddenIds(ids: Iterable<number>, o: HideOptions): Set<number> {
    const list = [...ids]
    if (!list.length) return new Set()
    const rows = this.db
      .prepare('SELECT h.work_id id FROM json_each(?) j CROSS JOIN temp.work_hide h ON h.work_id = j.value WHERE (h.kinds & ?) <> 0 OR h.people >= ?')
      .all(JSON.stringify(list), ...this.params(o)) as Row[]
    return new Set(rows.map((r) => Number(r.id)))
  }

  /** 작품 하나의 종류 비트와 출연 수 (표에 없으면 0, 출연이 적으면 0) */
  facts(id: number): { kinds: number; people: number } {
    if (!this.built) return { kinds: 0, people: 0 }
    const r = this.db.prepare('SELECT kinds, people FROM temp.work_hide WHERE work_id = ?').get(id) as Row | undefined
    return { kinds: Number(r?.kinds ?? 0), people: Number(r?.people ?? 0) }
  }
}
