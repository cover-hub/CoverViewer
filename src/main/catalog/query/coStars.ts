// 같이 나온 배우 (배우 검색 머리말의 "함께 출연"): 그 배우의 작품에 함께 이름이 오른 다른 배우와 공동 작품 수, 그중 내 보유 수.
//  - work_actress(작품 데이터의 배우)만 쓴다. 남배우 자료는 덤프에 FANZA 몫이 없어 쓰지 않는다
//  - 단체작·총집편은 늘 세지 않는다 (@shared/hideRules: 출연 수는 설정의 가리기 기준, 기본 10명). 세트·이미지 비디오는 설정의 가리기대로
//  - 발매 예정은 세지 않는다 (검색 기본처럼). 같은 작품의 다른 판은 한 편으로 센다 (대표 작품으로 묶는다)
//  - 보유는 내 영상에 있는 품번(연결 안 된 폴더 포함)이 그 작품의 어느 판이든 있으면 한 편
// 그 배우의 작품 번호를 먼저 모으고(배우 색인) 그 작품들의 출연 표만 읽는다 (실제 데이터에서 작품이 가장 많은 배우도 수십 ms).
import type { DatabaseSync } from 'node:sqlite'
import { GROUP_CAST } from '@shared/hideRules'
import type { CoStars } from '@shared/types'
import type { Editions } from './editions'
import type { HideIndex } from './hide'
import type { PersonNames } from './names'
import type { OwnedWorks } from './owned'
import { jpToday, personName, type Row } from './sql'

/** 머리말에 보일 상대 배우 수 */
export const CO_STAR_LIMIT = 30

export class CoStarQueries {
  constructor(
    private db: DatabaseSync,
    private names: PersonNames,
    private editions: Editions,
    private hide: HideIndex,
    private owned: OwnedWorks,
  ) {}

  coStars(actressId: number, limit = CO_STAR_LIMIT): CoStars {
    // 단체작·총집편은 늘 빼고(추천의 "단체작·총집편 포함 안 함"과 같은 선택), 나머지 가리기는 설정대로
    const o = this.hide.recommendation(false)
    const cast = o?.groupCast ?? GROUP_CAST.default
    const skip = o
      ? { sql: this.hide.hidden('w'), params: this.hide.params(o) as (number | string)[] }
      : { sql: '(SELECT COUNT(*) FROM work_actress z WHERE z.work_id = w.id) >= ?', params: [cast] as (number | string)[] }
    const rows = this.db
      .prepare(
        `SELECT w.id, (w.date IS NOT NULL AND w.date > ?) OR ${skip.sql} AS skip
         FROM work_actress x CROSS JOIN work w ON w.id = x.work_id WHERE x.actress_id = ?`,
      )
      .all(jpToday(), ...skip.params, actressId) as Row[]
    const base = (id: number) => this.editions.group(id)[0]
    /** 세지 않는 작품 (단체작·총집편·가리기·발매 예정) */
    const left = new Set(rows.filter((r) => Number(r.skip)).map((r) => Number(r.id)))
    /**
     * 검색의 판 묶기와 같이 센다: 대표가 같은 조건(두 배우 모두 나옴)이면 대표 하나만 보고(대표가 빠지면 그 판도 빠진다),
     * 대표가 조건에 안 맞으면 그 판들로 본다. works: 조건에 맞는 작품 번호들 → 센 작품(대표 번호)들
     */
    const groupsOf = (works: Set<number>): Set<number> => {
      const out = new Set<number>()
      for (const w of works) {
        const g = base(w)
        if (!left.has(w) && (w === g || !works.has(g))) out.add(g)
      }
      return out
    }
    const mine = new Set(rows.map((r) => Number(r.id)))
    const counted = groupsOf(mine).size
    const all = new Set([...mine].map(base)).size
    const ownedBases = new Set((JSON.parse(this.owned.ids) as number[]).map(base))
    // 상대 배우 → 함께 나온 작품 번호 (뺀 작품도 읽어 대표가 빠졌는지 본다)
    const pairs = this.db
      .prepare('SELECT y.work_id w, y.actress_id a FROM json_each(?) j CROSS JOIN work_actress y ON y.work_id = j.value WHERE y.actress_id <> ?')
      .all(JSON.stringify([...mine]), actressId) as Row[]
    const byStar = new Map<number, Set<number>>()
    for (const p of pairs) {
      const a = Number(p.a)
      const set = byStar.get(a) ?? new Set<number>()
      set.add(Number(p.w))
      byStar.set(a, set)
    }
    const together = new Map<number, Set<number>>()
    for (const [a, works] of byStar) {
      const groups = groupsOf(works)
      if (groups.size) together.set(a, groups)
    }
    const top = [...together].sort((x, y) => y[1].size - x[1].size || x[0] - y[0]).slice(0, limit)
    const people = new Map(
      (this.db.prepare('SELECT * FROM actress WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(top.map(([id]) => id))) as Row[]).map((r) => [Number(r.id), r]),
    )
    return {
      actressId,
      counted,
      skipped: all - counted,
      cast,
      total: together.size,
      items: top.map(([id, works]) => {
        const r = people.get(id)
        return {
          id,
          name: r ? personName(r) : `#${id}`,
          ko: r ? this.names.personKo('actress', r) : null,
          works: works.size,
          owned: [...works].filter((w) => ownedBases.has(w)).length,
        }
      }),
    }
  }
}
