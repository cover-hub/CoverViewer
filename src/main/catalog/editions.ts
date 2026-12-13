// 같은 작품의 다른 판 찾기. 검색에서 한 작품을 카드 하나로 보이게 할 때 쓴다.
//  - FANZA 한정판: 계열 앞 표시(D1YMDD-509, K9SNOS-355, TKSNOS-392), 번호 뒤 접미사(MXGS-1450D·DP)
//  - 렌탈판(RBKD-058), 다시 낸 판(GKADVO-008, PBAARM-001, TMRD-1000), AI 리마스터(AGEMIX-019AI) …
// 품번 모양으로 후보를 모으고(색인만 읽는다), 대표 작품과 제목이 이어지는지 SQL 안에서 확인한다.
// 대표는 표시를 뗀 원래 품번이고, 원래 품번이 데이터에 없으면 그 판들 중 품번이 가장 앞선 것이다.
// 가져올 때 work_edition 표로 남긴다. 표가 없는 예전 데이터는 검색 워커가 열 때 찾는다 (실제 데이터로 1초 남짓).
import type { DatabaseSync } from 'node:sqlite'
import { parseCode } from '@shared/codes'

/**
 * 계열 앞의 판 표시: 한정판 D1~D9·K9·KA9·C9·E1 …(글자+숫자), 특전판 TK, 렌탈 R, 다시 낸 판 GK·DK·PB·TM.
 * 뒤에 계열이 두 글자 이상 남아야 한다. 같은 모양의 다른 계열(S4DW-001 ↔ DW-001)은 제목 확인에서 걸러진다.
 */
export const EDITION_LEAD = /^(?:[A-Z]{1,2}\d{1,2}|TK|GK|DK|PB|TM|R)(?=[A-Z]{2})/

/** 제목 확인용: 【FANZA限定】 같은 꼬리표, 띄어쓰기를 빼고 물결표를 하나로 */
export function editionTitle(title: unknown): string {
  return typeof title === 'string'
    ? title
        .replace(/【[^】]*】/g, '')
        .replace(/[〜～]/g, '~')
        .replace(/\s+/g, '')
    : ''
}

/** 제목 확인을 한 번에 넘기는 짝 수 (그 사이에 다른 요청이 끼어들 수 있게) */
const VERIFY_CHUNK = 10_000

const pad = (n: number) => String(n).padStart(3, '0')

/**
 * 다른 판 → 대표 작품 짝을 찾는다. 단계마다 한 번씩 멈추는 generator라서
 * 워커는 사이사이 다른 요청을 받고, 가져오기는 한 번에 끝까지 돌린다.
 */
export function* scanEditions(db: DatabaseSync): Generator<void, [number, number][]> {
  db.function('edition_title', { deterministic: true }, editionTitle)
  // 1. 판 표시가 붙은 계열: 표시를 뗀 계열이 데이터에 있거나, 숫자 표시(같은 작품의 한정판끼리 묶는다)
  const prefixes = (db.prepare('SELECT DISTINCT prefix FROM work').all() as { prefix: string }[]).map((r) => r.prefix)
  const known = new Set(prefixes)
  const leadOf = new Map<string, string>()
  for (const p of prefixes) {
    const m = EDITION_LEAD.exec(p)
    if (m && (known.has(p.slice(m[0].length)) || /\d/.test(m[0]))) leadOf.set(p, p.slice(m[0].length))
  }
  /** 원래 품번 → 그 판들 */
  const groups = new Map<string, { id: number; code: string }[]>()
  const add = (key: string, id: number, code: string) => {
    if (key === code) return
    const list = groups.get(key)
    if (list) list.push({ id, code })
    else groups.set(key, [{ id, code }])
  }
  yield
  // (계열, 번호) 색인만 읽는다
  const leadRows = db.prepare('SELECT id, prefix, num FROM work WHERE prefix IN (SELECT value FROM json_each(?)) AND num > 0').all(JSON.stringify([...leadOf.keys()])) as {
    id: number
    prefix: string
    num: number
  }[]
  for (const r of leadRows) add(`${leadOf.get(r.prefix)}-${pad(r.num)}`, r.id, `${r.prefix}-${pad(r.num)}`)
  yield
  // 2. 번호 뒤 접미사(MXGS-1450D, STARS-685H2)와 예전 가져오기의 하이픈 없는 품번(D7YMDD502, 1ANG014TK1): 품번 색인만 읽는다
  const tailRows = db.prepare("SELECT id, code FROM work INDEXED BY work_code WHERE substr(code, -1) >= 'A' OR substr(code, -2, 1) >= 'A' OR instr(code, '-') = 0").all() as {
    id: number
    code: string
  }[]
  for (const r of tailRows) {
    const p = parseCode(r.code)
    if (!p || p.num <= 0) continue
    const m = EDITION_LEAD.exec(p.prefix)
    add(`${m ? p.prefix.slice(m[0].length) : p.prefix}-${pad(p.num)}`, r.id, r.code)
  }
  yield
  // 3. 대표: 원래 품번이 있으면 그것, 없으면 판들 중 품번이 가장 앞선 것 (D1YMDD-509)
  const base = new Map(
    (db.prepare('SELECT id, code FROM work WHERE code IN (SELECT value FROM json_each(?))').all(JSON.stringify([...groups.keys()])) as { id: number; code: string }[]).map((r) => [
      r.code,
      r.id,
    ]),
  )
  const pairs: [number, number][] = []
  for (const [key, list] of groups) {
    const seen = new Set<number>()
    const members = list.filter((m) => !seen.has(m.id) && seen.add(m.id)).sort((a, b) => a.code.localeCompare(b.code))
    const head = base.get(key) ?? members[0].id
    for (const m of members) if (m.id !== head) pairs.push([m.id, head])
  }
  yield
  // 4. 제목 확인: 한쪽 제목(꼬리표 뺀 것)의 앞 15자가 다른 쪽에 들어 있다. 4자 미만인 제목은 묶지 않는다
  const verify = db.prepare(
    `SELECT a.id e, b.id b FROM json_each(?) j JOIN work a ON a.id = j.value ->> 0 JOIN work b ON b.id = j.value ->> 1
     WHERE length(edition_title(a.title_ja)) >= 4 AND length(edition_title(b.title_ja)) >= 4
       AND (instr(edition_title(a.title_ja), substr(edition_title(b.title_ja), 1, 15)) > 0
         OR instr(edition_title(b.title_ja), substr(edition_title(a.title_ja), 1, 15)) > 0)`,
  )
  const found = new Map<number, number>()
  for (let i = 0; i < pairs.length; i += VERIFY_CHUNK) {
    for (const r of verify.all(JSON.stringify(pairs.slice(i, i + VERIFY_CHUNK))) as { e: number; b: number }[]) found.set(Number(r.e), Number(r.b))
    yield
  }
  // 대표가 다른 묶음의 판이면 그 대표로 잇는다 (드물다)
  const root = (id: number) => {
    let r = id
    for (let n = 0; n < 8 && found.has(r); n++) r = found.get(r)!
    return r
  }
  const out: [number, number][] = []
  for (const e of found.keys()) {
    const b = root(e)
    if (b !== e) out.push([e, b])
  }
  return out
}

/** 끝까지 한 번에 돌린다 (가져오기·시험) */
export function findEditions(db: DatabaseSync): [number, number][] {
  const it = scanEditions(db)
  for (;;) {
    const r = it.next()
    if (r.done) return r.value
  }
}
