// 시리즈·감독·레이블 팔로우: 새 작품 세기(판 묶기대로 다른 판은 따로 세지 않음)와 follows.json 옛 모양(배우만) 읽기.
// 작품 데이터와 같은 표 구조의 작은 가짜 작품 데이터를 만들고, 다른 판 짝(work_edition)은 직접 넣는다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FollowStatus } from '@shared/types'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import type { FollowTarget } from '../../src/main/catalog/query/followTargets'
import { CREATE_FTS, CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import { FollowService } from '../../src/main/follows'
import { cleanTmp, tmpDir } from './tmp'

const SERIES = 10
const LABEL = 5
const DIRECTOR = 7
const ACTRESS = 1

// [번호, 품번, 발매일, 시리즈, 레이블, 감독, 배우, 이 판의 대표 작품 번호]
const WORKS: [number, string, string, number | null, number | null, number | null, number | null, number | null][] = [
  [1, 'SER-001', '2024-01-01', SERIES, LABEL, DIRECTOR, null, null],
  [2, 'SER-002', '2025-03-01', SERIES, LABEL, DIRECTOR, ACTRESS, null],
  // SER-002의 한정판: 대표가 같은 시리즈·레이블·감독이라 따로 세지 않는다
  [3, 'SER-002D', '2025-03-01', SERIES, LABEL, DIRECTOR, null, 2],
  // 이미 확인한 SER-001의 나중에 나온 판: 대표를 확인했으니 새 작품이 아니다
  [4, 'TKSER-001', '2025-04-01', SERIES, null, DIRECTOR, null, 1],
  [5, 'OTH-005', '2025-05-01', null, LABEL, null, null, null],
  [6, 'SER-006', '2099-01-01', SERIES, null, null, null, null],
  // 대표(SER-007)는 시리즈가 아니고 판만 시리즈에 든다: 검색처럼 판을 그대로 보인다
  [7, 'SER-007', '2025-02-01', null, null, null, null, null],
  [8, 'SER-007D', '2025-02-01', SERIES, null, null, null, 7],
  [9, 'DIR-009', '2025-06-01', null, null, DIRECTOR, null, null],
]
/** 두 번째 배우(제목 미리 번역할 작품):SER-001과 그 판 TKSER-001에 함께 나온다 */
const ACTRESS2 = 2
const ACTRESS2_WORKS = [1, 4, 5, 9]

function makeCatalog(dir: string): { q: CatalogQueries; close: () => void } {
  const file = path.join(dir, 'catalog.db')
  const db = new DatabaseSync(file)
  db.exec(CREATE_TABLES)
  const work = db.prepare("INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date, series_id, label_id) VALUES (?, ?, ?, ?, ?, '', '', ?, ?, ?, ?)")
  for (const [id, code, date, series, label, director, actress, base] of WORKS) {
    const [prefix, num] = code.split('-')
    work.run(id, code, prefix, parseInt(num), code.toLowerCase(), `作品 ${code}`, date, series, label)
    if (director) db.prepare('INSERT INTO work_director (work_id, director_id) VALUES (?, ?)').run(id, director)
    if (actress) db.prepare('INSERT INTO work_actress (work_id, actress_id, ord) VALUES (?, ?, 0)').run(id, actress)
    if (base) db.prepare('INSERT INTO work_edition (work_id, base_id) VALUES (?, ?)').run(id, base)
  }
  db.prepare("INSERT INTO series (id, ja, en, works) VALUES (?, 'テストシリーズ', 'Test Series', 7)").run(SERIES)
  db.prepare("INSERT INTO label (id, ja, works) VALUES (?, 'テストレーベル', 4)").run(LABEL)
  db.prepare("INSERT INTO director (id, kanji, kana, works) VALUES (?, '監督', 'かんとく', 5)").run(DIRECTOR)
  db.prepare("INSERT INTO actress (id, kanji, kana, works) VALUES (?, 'あい', 'あい', 1)").run(ACTRESS)
  db.prepare("INSERT INTO actress (id, kanji, kana, works) VALUES (?, 'びい', 'びい', 4)").run(ACTRESS2)
  for (const id of ACTRESS2_WORKS) db.prepare('INSERT INTO work_actress (work_id, actress_id, ord) VALUES (?, ?, 1)').run(id, ACTRESS2)
  db.exec("INSERT INTO meta (key, value) VALUES ('schema', '1')")
  for (const [, sql] of CREATE_INDEXES) db.exec(sql)
  for (const sql of CREATE_FTS) db.exec(sql)
  db.close()
  const opened = openCatalogDb(file)
  const q = new CatalogQueries(opened.db, false)
  // 데이터에 짝 표가 있으면 바로 읽는다 (null)
  expect(q.openEditions()).toBeNull()
  return { q, close: () => opened.db.close() }
}

let q: CatalogQueries
let close: () => void

beforeAll(() => {
  ;({ q, close } = makeCatalog(tmpDir('follow-kinds-')))
})

afterAll(() => {
  close()
  cleanTmp()
})

const since = (kind: FollowTarget['kind'], id: number, seenDate = '2025-01-01', seenCodes: string[] = []): FollowTarget => ({ kind, id, seenDate, seenCodes })

describe('시리즈·감독·레이블 팔로우 조회', () => {
  it('확인한 뒤로 들어온 작품을 발매일 최신 순으로, 같은 작품의 다른 판은 따로 세지 않는다', () => {
    const rows = q.followState([since('series', SERIES), since('label', LABEL), since('director', DIRECTOR)])
    expect(rows.map((r) => [r.kind, r.id, r.name, r.fresh])).toEqual([
      // SER-002D(대표 SER-002와 함께)·TKSER-001(대표 SER-001을 이미 확인)은 빠지고, 대표가 시리즈가 아닌 SER-007D는 남는다
      ['series', SERIES, 'テストシリーズ', ['SER-006', 'SER-002', 'SER-007D']],
      ['label', LABEL, 'テストレーベル', ['OTH-005', 'SER-002']],
      ['director', DIRECTOR, '監督', ['DIR-009', 'SER-002']],
    ])
    // 작품 수도 검색의 판 묶기처럼: 표의 7편에서 대표도 이 시리즈인 판 둘(SER-002D·TKSER-001)을 뺀 5편
    expect(rows[0]).toMatchObject({ works: 5, image: null })
    // 감독은 한글 이름을 붙인다
    expect(rows[2].ko).toBeTruthy()
  })

  it('배우 팔로우(종류 없음 포함)는 예전 조회 그대로이고, 같은 번호라도 종류가 다르면 다른 팔로우다', () => {
    const rows = q.followState([{ id: ACTRESS, seenDate: '2025-01-01', seenCodes: [] }, since('series', ACTRESS)])
    expect(rows.map((r) => [r.kind, r.id, r.name])).toEqual([
      ['actress', ACTRESS, 'あい'],
      // 시리즈 1번은 없다
      ['series', ACTRESS, null],
    ])
    expect(rows[0].fresh).toEqual(['SER-002'])
    expect(rows[1].fresh).toEqual([])
  })

  it('지금 확인: 이미 있는 발매 예정 작품은 품번으로 기억해서 새 작품이 아니다', () => {
    const [seen] = q.followSeen([SERIES], '2025-01-01', 'series')
    expect(seen).toMatchObject({ kind: 'series', id: SERIES, seenDate: '2025-01-01' })
    expect(seen.seenCodes.sort()).toEqual(['SER-002', 'SER-002D', 'SER-006', 'SER-007D', 'TKSER-001'])
    expect(q.followState([seen])[0].fresh).toEqual([])
    // 종류를 주지 않으면 배우 (처음 판과 같은 답)
    expect(q.followSeen([ACTRESS], '2025-01-01')).toEqual([{ id: ACTRESS, seenDate: '2025-01-01', seenCodes: ['SER-002'] }])
  })

  it('새 작품 묶음: 종류와 함께, 작품 요약과 표지 주소', () => {
    const news = q.followNews([since(undefined, ACTRESS), since('label', LABEL), since('director', 424242)])
    expect(news.value.map((g) => [g.kind, g.id, g.items.map((i) => i.code)])).toEqual([
      ['actress', ACTRESS, ['SER-002']],
      ['label', LABEL, ['OTH-005', 'SER-002']],
    ])
    expect(news.covers.map((c) => c[1])).toEqual(expect.arrayContaining(['OTH-005', 'SER-002']))
  })
})

describe('팔로우한 배우의 작품 (제목 미리 번역)', () => {
  it('작품 모두를 발매일 최신 순으로, 대표 작품에도 나오는 다른 판은 뺀다', () => {
    // TKSER-001은 SER-001의 판이라 빠진다
    expect(q.followActressCodes([ACTRESS2])).toEqual(['DIR-009', 'OTH-005', 'SER-001'])
    // 여러 배우는 섞어서 발매일 순으로 한 번씩, 없는 배우는 건너뛴다
    expect(q.followActressCodes([ACTRESS, ACTRESS2, 424242])).toEqual(['DIR-009', 'OTH-005', 'SER-002', 'SER-001'])
    expect(q.followActressCodes([])).toEqual([])
  })
})

describe('팔로우 기록 (follows.json)', () => {
  const adapter = {
    followState: async (l: FollowTarget[]) => q.followState(l),
    followNews: async (l: FollowTarget[]) => q.followNews(l).value,
    followSeen: async (ids: number[], today: string, kind?: FollowTarget['kind']) => q.followSeen(ids, today, kind),
  }
  const OLD = {
    actresses: [
      { id: ACTRESS, name: '아이', followedAt: 1_700_000_000_000, seenDate: '2025-01-01', seenCodes: ['SER-099'] },
      { id: 424242, name: '빠진 배우', followedAt: 1_600_000_000_000, seenDate: '2020-05-05', seenCodes: [] },
    ],
  }

  it('처음 판의 모양(배우만)을 그대로 읽고, 새 모양으로 저장해도 배우 항목은 그대로 남는다', async () => {
    const file = path.join(tmpDir('follows-old-'), 'follows.json')
    fs.writeFileSync(file, JSON.stringify(OLD))
    const emitted: FollowStatus[] = []
    const svc = new FollowService(
      file,
      adapter,
      (s) => emitted.push(s),
      () => '2025-01-01',
    )
    expect(svc.entries().map((e) => [e.kind, e.id, e.name])).toEqual([
      ['actress', ACTRESS, '아이'],
      ['actress', 424242, '빠진 배우'],
    ])
    let st = await svc.status()
    expect(st.list.map((p) => [p.kind, p.id, p.fresh, p.missing])).toEqual([
      ['actress', ACTRESS, 1, false],
      ['actress', 424242, 0, true],
    ])

    // 시리즈를 팔로우하면 지금 있는 작품은 확인한 것으로 둔다
    st = await svc.follow(SERIES, '테스트 시리즈', 'series')
    expect(svc.isFollowing(SERIES, 'series')).toBe(true)
    // 같은 번호의 배우를 팔로우한 것은 아니다
    expect(svc.isFollowing(SERIES)).toBe(false)
    expect(st.list.find((p) => p.kind === 'series')).toMatchObject({ id: SERIES, name: 'テストシリーズ', fresh: 0 })
    svc.flush()
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    expect(saved.actresses).toEqual(OLD.actresses)
    expect(saved.series).toEqual([expect.objectContaining({ id: SERIES, name: '테스트 시리즈', seenDate: '2025-01-01' })])
    expect(saved.series[0].kind).toBeUndefined()
    expect(saved.directors).toEqual([])
    expect(saved.labels).toEqual([])

    // 다시 열어도 같다
    const again = new FollowService(
      file,
      adapter,
      () => {},
      () => '2025-01-01',
    )
    expect(again.entries().map((e) => `${e.kind}:${e.id}`)).toEqual([`actress:${ACTRESS}`, 'actress:424242', `series:${SERIES}`])
  })

  it('새 작품 수는 두 팔로우에 함께 걸린 작품을 한 번만 세고, 확인·끊기는 고른 종류만', async () => {
    const file = path.join(tmpDir('follows-mix-'), 'follows.json')
    fs.writeFileSync(file, JSON.stringify({ actresses: [{ ...OLD.actresses[0], seenCodes: [] }] }))
    const svc = new FollowService(
      file,
      adapter,
      () => {},
      () => '2025-01-01',
    )
    await svc.follow(LABEL, 'レーベル', 'label')
    await svc.follow(DIRECTOR, '監督', 'director')
    // 팔로우할 때 지금 있는 작품은 확인한 것이라, 확인한 날을 되돌려 새 작품을 만든다
    svc.flush()
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const e of [...raw.labels, ...raw.directors]) Object.assign(e, { seenDate: '2025-01-01', seenCodes: [] })
    fs.writeFileSync(file, JSON.stringify(raw))
    const svc2 = new FollowService(
      file,
      adapter,
      () => {},
      () => '2025-01-01',
    )
    let st = await svc2.status()
    // 배우: SER-002, 레이블: OTH-005·SER-002, 감독: DIR-009·SER-002 → 겹치는 SER-002는 한 번
    expect(st.fresh).toBe(3)
    expect(st.list.map((p) => [p.kind, p.fresh])).toEqual(
      expect.arrayContaining([
        ['label', 2],
        ['director', 2],
        ['actress', 1],
      ]),
    )
    expect((await svc2.news([{ kind: 'label', id: LABEL }])).map((g) => [g.kind, g.id])).toEqual([['label', LABEL]])

    st = await svc2.markSeen([{ kind: 'label', id: LABEL }])
    expect(st.list.find((p) => p.kind === 'label')?.fresh).toBe(0)
    expect(st.list.find((p) => p.kind === 'director')?.fresh).toBe(2)
    expect(st.fresh).toBe(2)

    await svc2.unfollow(DIRECTOR, 'director')
    expect(svc2.entries().map((e) => e.kind)).toEqual(['actress', 'label'])
    await expect(svc2.follow(Number.NaN, 'x', 'series')).rejects.toThrow(/번호가 아닙니다/)
    st = await svc2.markSeen()
    expect(st.fresh).toBe(0)
    svc2.flush()
  })
})
