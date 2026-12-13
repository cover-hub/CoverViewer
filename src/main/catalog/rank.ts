// 대작순 점수: 덤프에는 판매량·인기 자료가 없어서, 제작사가 얼마나 공들여 냈는지의 신호로 작품마다 정수 점수를 매긴다 (인기 아님).
//  + 단체작품(単体作品) 장르 3, 유통 경로(배포·DVD·렌탈)가 하나 더 있을 때마다 1 (2까지)
//  + 같은 작품의 다른 판(계열 앞 표시가 붙은 판, 렌탈 R은 빼고) 중 대표보다 90일 이상 늦게 나온 판이 있으면 다시 낸 판 3,
//    90일 안(또는 날짜를 모름)에 나온 판이 있으면 한정판·특전판 1 (판 수와 상관없이 종류마다 한 번).
//    표시로 가르지 않는다: 실제 데이터에서 DK는 대표와 4일 차이(한정판과 같음), UT1 같은 숫자 표시는 150일 뒤에 나왔다.
//    렌탈판 R과 번호 뒤 접미사 판(MXGS-1450D)은 더하지 않는다.
//  − 총집편 장르 5, 아울렛 장르 3, 출연 10명 이상 5, 출연 없음 1, 4시간 이상 2
// 판 점수는 묶음의 모든 작품(대표와 판)에 같이 붙는다. 검색 카드는 대표 작품이므로 대표의 점수로 정렬된다.
// 가져올 때 work_rank 표로 남긴다. 표가 없는 예전 데이터는 검색 워커가 열 때 임시 표로 만든다 (실제 데이터 2초 안팎, 가장 긴 단계는 정렬 색인 0.4~0.7초).
// 정렬 색인(점수, 발매일)을 함께 만들어 넓은 검색은 색인 순서로 훑기만 한다. 발매일은 그래서 work에서 옮겨 둔다.
// 뷰어의 점수 내역은 같은 규칙을 작품 하나에 적용하는 rankParts가 만든다 (합 = 표의 점수, 화면은 다시 계산하지 않는다).
import type { DatabaseSync } from 'node:sqlite'
import { parseCode } from '@shared/codes'
import type { RankPart, RankRule } from '@shared/types'
import { EDITION_LEAD } from './editions'
import { WORK_RANK_COLUMNS } from './schema'

/** 점수 규칙 (장르는 이름으로 이 데이터의 번호를 찾는다. 번호는 덤프마다 바뀔 수 있다) */
export const RANK_RULES = {
  /** 단체작품 */
  single: { genres: ['単体作品'], points: 3 },
  /** 총집편 */
  best: { genres: ['ベスト・総集編', '女優ベスト・総集編'], points: -5 },
  /** 아울렛 (재고 처분) */
  outlet: { genres: ['アウトレット'], points: -3 },
  /** 유통 경로 하나 더마다 (첫 경로는 빼고 이만큼까지) */
  service: { points: 1, max: 2 },
  /** 다시 낸 판이 있는 묶음: 대표 발매일에서 이만큼(일) 이상 늦게 나온 판 */
  reissue: { days: 90, points: 3 },
  /** FANZA 한정판·특전판이 있는 묶음: 그보다 일찍(또는 날짜를 모름) 나온 판 */
  limited: { points: 1 },
  /** 출연 수가 이 이상이면 */
  crowd: { cast: 10, points: -5 },
  /** 출연 정보가 없으면 */
  noCast: { points: -1 },
  /** 수록 시간(분)이 이 이상이면 */
  long: { minutes: 240, points: -2 },
} as const satisfies Record<RankRule, unknown>

/** 유통 경로 (work.services에 쉼표로 이어 적힌 이름) */
export const RANK_SERVICES = ['digital', 'mono', 'rental'] as const

/** 첫 단계에서 한 번에 넣는 작품 번호 범위 (실제 데이터 25만 개에 0.2초 남짓) */
const CHUNK = 250_000

/**
 * 판 하나의 종류: 다시 낸 판 / 한정판·특전판 / 점수 없음(null: 렌탈판 R, 계열 앞 표시가 없는 접미사 판 등).
 * days: 대표 발매일에서 판 발매일까지의 날 수 (둘 중 하나라도 모르면 null → 한정판·특전판).
 */
export function editionKind(code: string, days: number | null): 'reissue' | 'limited' | null {
  const p = parseCode(code)
  const lead = p ? EDITION_LEAD.exec(p.prefix)?.[0] : undefined
  if (!lead || lead === 'R') return null
  return days !== null && days >= RANK_RULES.reissue.days ? 'reissue' : 'limited'
}

/** 묶음의 판 점수: 다시 낸 판·한정판이 있는지 종류마다 한 번 (판 수와 상관없이). 점수 표 만들기와 내역이 같이 쓴다 */
export function editionPoints(reissue: boolean, limited: boolean): number {
  return (reissue ? RANK_RULES.reissue.points : 0) + (limited ? RANK_RULES.limited.points : 0)
}

/** 작품 하나의 점수 재료 (rankParts가 내역을 만든다) */
export interface RankFacts {
  /** work.services 그대로 (digital,mono …) */
  services: string
  runtime: number | null
  /** 장르 이름 (일본어) */
  genres: readonly string[]
  /** 출연 배우 수 */
  cast: number
  /** 대표 말고 같은 작품의 다른 판: 저장된 품번과 대표 발매일에서의 날 수 */
  editions: readonly { code: string; days: number | null }[]
}

/**
 * 작품 하나의 점수 내역: 점수 표(scanRank의 SQL)와 같은 규칙을 한 작품에 적용한다. 합이 그 작품의 점수다
 * (`rank.test.ts`가 모든 작품에서 표와 같은지 본다). 유통 경로는 0점이어도 넣고, 나머지는 걸린 규칙만.
 */
export function rankParts(f: RankFacts): RankPart[] {
  const parts: RankPart[] = []
  const has = (rule: { genres: readonly string[] }) => f.genres.some((g) => rule.genres.includes(g))
  if (has(RANK_RULES.single)) parts.push({ rule: 'single', points: RANK_RULES.single.points })
  // SQL은 instr(services, 'digital') > 0 …의 합에서 1을 빼고 상한을 씌운다
  const services = RANK_SERVICES.filter((s) => f.services.includes(s))
  const s = RANK_RULES.service
  parts.push({ rule: 'service', points: Math.min(s.max, services.length - 1) * s.points, count: services.length, limit: s.max, items: [...services] })
  const kinds = f.editions.map((e) => ({ code: e.code, kind: editionKind(e.code, e.days) }))
  const reissue = kinds.filter((k) => k.kind === 'reissue').map((k) => k.code)
  const limited = kinds.filter((k) => k.kind === 'limited').map((k) => k.code)
  if (reissue.length) parts.push({ rule: 'reissue', points: editionPoints(true, false), limit: RANK_RULES.reissue.days, items: reissue })
  if (limited.length) parts.push({ rule: 'limited', points: editionPoints(false, true), limit: RANK_RULES.reissue.days, items: limited })
  if (has(RANK_RULES.best)) parts.push({ rule: 'best', points: RANK_RULES.best.points })
  if (has(RANK_RULES.outlet)) parts.push({ rule: 'outlet', points: RANK_RULES.outlet.points })
  if (f.cast >= RANK_RULES.crowd.cast) parts.push({ rule: 'crowd', points: RANK_RULES.crowd.points, count: f.cast, limit: RANK_RULES.crowd.cast })
  if (f.cast === 0) parts.push({ rule: 'noCast', points: RANK_RULES.noCast.points })
  if ((f.runtime ?? 0) >= RANK_RULES.long.minutes) parts.push({ rule: 'long', points: RANK_RULES.long.points, count: f.runtime ?? 0, limit: RANK_RULES.long.minutes })
  return parts
}

/**
 * 점수 표(schema 이름의 work_rank)를 채운다. 단계마다 한 번씩 멈추는 generator라서
 * 워커는 사이사이 다른 요청을 받고, 가져오기는 한 번에 끝까지 돌린다.
 * schema: 'main'(가져오기, 표는 CREATE_TABLES가 만든다) 또는 'temp'(예전 데이터, 여기서 만든다).
 * editions: 다른 판 짝 표 이름 (work_edition·temp.work_edition). null이면 판 점수를 더하지 않는다.
 */
export function* scanRank(db: DatabaseSync, schema: 'main' | 'temp', editions: () => string | null): Generator<void, void> {
  const table = `${schema}.work_rank`
  if (schema === 'temp') db.exec(`DROP TABLE IF EXISTS temp.work_rank; CREATE TEMP TABLE work_rank ${WORK_RANK_COLUMNS}`)
  const s = RANK_RULES.service
  // 1. 유통 경로·수록 시간 (작품 표를 번호 범위로 나눠 훑는다)
  const insert = db.prepare(
    `INSERT INTO ${table}(work_id, score, date) SELECT id,
       min(${s.max}, ${RANK_SERVICES.map((x) => `(instr(services, '${x}') > 0)`).join(' + ')} - 1) * ${s.points}
       + (coalesce(runtime, 0) >= ${RANK_RULES.long.minutes}) * ${RANK_RULES.long.points}, date
     FROM work WHERE id >= ? AND id < ?`,
  )
  const max = Number((db.prepare('SELECT MAX(id) m FROM work').get() as { m: number | null }).m ?? 0)
  for (let from = 0; from <= max; from += CHUNK) {
    insert.run(from, from + CHUNK)
    yield
  }
  // 2. 장르 (장르 색인으로 그 작품들만)
  const named = db.prepare('SELECT id FROM genre WHERE ja IN (SELECT value FROM json_each(?))')
  const add = db.prepare(`UPDATE ${table} SET score = score + ? WHERE work_id IN (SELECT work_id FROM work_genre WHERE genre_id IN (SELECT value FROM json_each(?)))`)
  for (const rule of [RANK_RULES.single, RANK_RULES.best, RANK_RULES.outlet]) {
    const ids = (named.all(JSON.stringify(rule.genres)) as { id: number }[]).map((r) => Number(r.id))
    if (ids.length) add.run(rule.points, JSON.stringify(ids))
  }
  yield
  // 3. 출연 수 (출연 표의 작품 번호 순서로 센다)
  db.prepare(`UPDATE ${table} SET score = score + ? WHERE work_id IN (SELECT work_id FROM work_actress GROUP BY work_id HAVING COUNT(*) >= ?)`).run(
    RANK_RULES.crowd.points,
    RANK_RULES.crowd.cast,
  )
  db.prepare(`UPDATE ${table} SET score = score + ? WHERE work_id NOT IN (SELECT work_id FROM work_actress)`).run(RANK_RULES.noCast.points)
  yield
  // 4. 판 점수: 판의 품번 표시와 대표와의 발매일 차이로 묶음마다 한 번씩, 대표와 판 모두에
  const source = editions()
  if (source) {
    const rows = db
      .prepare(
        `SELECT e.work_id e, e.base_id b, w.code, julianday(w.date) - julianday(b.date) days
         FROM ${source} e CROSS JOIN work w ON w.id = e.work_id CROSS JOIN work b ON b.id = e.base_id`,
      )
      .all() as { e: number; b: number; code: string; days: number | null }[]
    const groups = new Map<number, { ids: number[]; reissue: boolean; limited: boolean }>()
    for (const r of rows) {
      const b = Number(r.b)
      let g = groups.get(b)
      if (!g) groups.set(b, (g = { ids: [b], reissue: false, limited: false }))
      g.ids.push(Number(r.e))
      const kind = editionKind(String(r.code), r.days === null ? null : Number(r.days))
      g.reissue ||= kind === 'reissue'
      g.limited ||= kind === 'limited'
    }
    const bonus: [number, number][] = []
    for (const g of groups.values()) {
      const points = editionPoints(g.reissue, g.limited)
      if (points) for (const id of g.ids) bonus.push([id, points])
    }
    if (bonus.length) db.prepare(`UPDATE ${table} AS t SET score = t.score + (j.value ->> 1) FROM json_each(?) j WHERE t.work_id = (j.value ->> 0)`).run(JSON.stringify(bonus))
  }
  yield
  // 5. 정렬 색인: (점수, 발매일)에 작품 번호가 붙어 검색의 "점수 → 발매일 → 번호" 순서 그대로다
  db.exec(`CREATE INDEX ${schema}.work_rank_order ON work_rank(score, date)`)
}

/** 끝까지 한 번에 돌린다 (가져오기·시험) */
export function fillRank(db: DatabaseSync, schema: 'main' | 'temp', editions: string | null): void {
  const it = scanRank(db, schema, () => editions)
  while (!it.next().done);
}
