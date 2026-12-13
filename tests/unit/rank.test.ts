// 대작순 (제작 규모 점수): 점수 규칙, 다른 판 묶음의 판 점수, 검색 정렬(넓은 검색·좁은 검색·짧은 낱말·품번 목록), 표가 없는 예전 데이터.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SearchRequest } from '@shared/types'
import { editionKind } from '../../src/main/catalog/rank'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { createCatalogMethods } from '../../src/main/catalog/workerMethods'
import { RANK_NOTE, rankEditionText, rankRows, rankScoreText } from '../../src/renderer/src/rankView'
import { copy, importFixture, row, video, VIDEO_COLS } from './importFixture'
import { cleanTmp } from './tmp'

// 제목은 모두 "作品"(두 글자)을 넣어 짧은 낱말 검색(모아서 정렬하는 길)도 같은 작품이 걸리게 한다
const T = {
  abp: '大作の作品 あい',
  bbb: '単体の作品 あい',
  ccc: '総集編の作品 みんな',
  ddd: 'アウトレットの作品',
  eee: '普通の作品 新しい',
  fff: '普通の作品 古い',
}
const DUMP =
  copy(
    'derived_actress',
    ['id', 'name_romaji', 'image_url', 'name_kanji', 'name_kana'],
    Array.from({ length: 12 }, (_, i) => row(i + 1, `Actress ${i + 1}`, null, `女優${i + 1}`, `じょゆう${i + 1}`)),
  ) +
  copy('derived_category', ['id', 'name_en', 'name_ja'], [row(4025, 'Solo', '単体作品'), row(6003, 'Best', 'ベスト・総集編'), row(6147, 'Outlet', 'アウトレット')]) +
  copy('derived_video', VIDEO_COLS, [
    // ABP-001: 배포·DVD·렌탈(+2), 단체작품(+3), 90일 넘어 다시 낸 판 GKABP-001이 있음(+3) = 8
    video('abp00001', 'ABP-001', T.abp, '2024-05-01', 2, 'digital'),
    video('abp001', 'ABP-001', T.abp, '2024-05-01', 2, 'mono'),
    video('4abp001', '4ABP001', T.abp, '2024-06-01', 2, 'rental'),
    video('gkabp001', null, `${T.abp} 再販`, '2026-01-01', 2, 'mono'),
    // BBB-002: 배포만, 단체작품(+3), 다음 날 나온 한정판 D1BBB-002가 있음(+1) = 4. 렌탈판 RBBB-002는 더하지 않는다
    video('bbb00002', 'BBB-002', T.bbb, '2025-01-01', 2, 'digital'),
    video('d1bbb002', null, `【FANZA限定】${T.bbb} チェキ付き`, '2025-01-02', 2, 'mono'),
    video('rbbb002', null, T.bbb, '2025-02-01', 2, 'rental'),
    // CCC-003: 총집편(-5), 출연 12명(-5), 300분(-2) = -12
    video('ccc00003', 'CCC-003', T.ccc, '2025-03-01', 2, 'digital', { runtime_mins: 300 }),
    // DDD-004: 아울렛(-3), 출연 없음(-1) = -4
    video('ddd00004', 'DDD-004', T.ddd, '2025-04-01', 2, 'digital'),
    // EEE-005: 0점
    video('eee00005', 'EEE-005', T.eee, '2025-06-01', 2, 'digital'),
    // FFF-006: GK 표시라도 19일 뒤에 나온 판은 한정판·특전판(+1) = 1. GKFFF-006 자신은 출연 없음(-1) + 1 = 0
    video('fff00006', 'FFF-006', T.fff, '2023-01-01', 2, 'digital'),
    video('gkfff006', null, `${T.fff} 特典付き`, '2023-01-20', 2, 'digital'),
  ]) +
  copy(
    'derived_video_actress',
    ['content_id', 'actress_id', 'ordinality', 'release_date'],
    [
      row('abp00001', 1, 1, null),
      row('gkabp001', 1, 1, null),
      row('bbb00002', 2, 1, null),
      row('d1bbb002', 2, 1, null),
      row('rbbb002', 2, 1, null),
      ...Array.from({ length: 12 }, (_, i) => row('ccc00003', i + 1, i + 1, null)),
      row('eee00005', 1, 1, null),
      row('fff00006', 1, 1, null),
    ],
  ) +
  copy(
    'derived_video_category',
    ['content_id', 'category_id', 'release_date'],
    [row('abp00001', 4025, null), row('gkabp001', 4025, null), row('bbb00002', 4025, null), row('ccc00003', 6003, null), row('ddd00004', 6147, null)],
  )

const req: SearchRequest = {
  text: '',
  terms: [],
  sort: 'scale',
  page: 1,
  perPage: 20,
  filters: { yearFrom: null, yearTo: null, hideChecked: false, hideViewed: false, upcoming: false },
}
const codes = (r: { items: { code: string }[] }) => r.items.map((i) => i.code)
const GROUPED = ['ABP-001', 'BBB-002', 'FFF-006', 'EEE-005', 'DDD-004', 'CCC-003']

describe('대작순', () => {
  let target: string
  let db: DatabaseSync
  let q: CatalogQueries

  beforeAll(async () => {
    target = (await importFixture(DUMP, { prefix: 'rank-' })).target
    db = openCatalogDb(target).db
    q = new CatalogQueries(db)
    expect(q.openEditions()).toBeNull()
    expect(q.openRank()).toBeNull() // 가져올 때 만든 표를 읽는다
  })

  afterAll(() => {
    db.close()
    cleanTmp()
  })

  const scores = (d: DatabaseSync, table: string) =>
    Object.fromEntries(
      (d.prepare(`SELECT w.code, r.score FROM ${table} r JOIN work w ON w.id = r.work_id ORDER BY w.code`).all() as { code: string; score: number }[]).map((r) => [
        r.code,
        Number(r.score),
      ]),
    )

  it('판의 종류는 표시가 아니라 대표와의 발매일 차이로 (90일 이상이면 다시 낸 판), 렌탈판·접미사 판은 없음', () => {
    expect(editionKind('GKABP-001', 400)).toBe('reissue')
    expect(editionKind('UT1ABC-001', 150)).toBe('reissue')
    expect(editionKind('D1YMDD-509', 90)).toBe('reissue')
    expect(editionKind('D1YMDD-509', 89)).toBe('limited')
    expect(editionKind('DKXVSR-900', 4)).toBe('limited')
    expect(editionKind('TKSNOS-392', -3)).toBe('limited')
    // 날짜를 모르면 한정판·특전판
    expect(editionKind('GKABP-001', null)).toBe('limited')
    expect(editionKind('RBKD-058', 400)).toBeNull()
    expect(editionKind('MXGS-1450D', 400)).toBeNull()
  })

  it('가져올 때 작품마다 점수를 매긴다 (판 점수는 묶음의 모든 작품에)', () => {
    expect(scores(db, 'work_rank')).toEqual({
      'ABP-001': 8,
      // 배포 하나(0) + 단체작품 3 + 묶음의 다시 낸 판 3
      'GKABP-001': 6,
      'BBB-002': 4,
      // DVD 하나(0) + 묶음의 한정판 1 (단체작품 장르가 없다)
      'D1BBB-002': 1,
      'RBBB-002': 1,
      'CCC-003': -12,
      'DDD-004': -4,
      'EEE-005': 0,
      'FFF-006': 1,
      'GKFFF-006': 0,
    })
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'work_rank_order'").get()).toBeTruthy()
  })

  it('점수 내역: 모든 작품에서 내역의 합 = 점수 표의 점수 (같은 규칙 함수)', () => {
    const table = scores(db, 'work_rank')
    const ids = db.prepare('SELECT id, code FROM work').all() as { id: number; code: string }[]
    expect(ids.length).toBe(Object.keys(table).length)
    for (const { id, code } of ids) {
      const d = q.rankDetail(Number(id))!
      expect([code, d.score]).toEqual([code, table[code]])
      expect(d.parts.reduce((s, p) => s + p.points, 0)).toBe(d.score)
    }
    expect(q.rankDetail(999_999)).toBeNull()
  })

  it('점수 내역: 가산·감점마다 근거와 판의 발매일 차이', () => {
    const id = (code: string) => q.idsByCodes([code]).get(code)!
    const abp = q.rankDetail(id('ABP-001'))!
    expect(abp.parts).toEqual([
      { rule: 'single', points: 3 },
      { rule: 'service', points: 2, count: 3, limit: 2, items: ['digital', 'mono', 'rental'] },
      { rule: 'reissue', points: 3, limit: 90, items: ['GKABP-001'] },
    ])
    expect(abp.base).toEqual({ code: 'ABP-001', date: '2024-05-01' })
    expect(abp.editions).toEqual([{ code: 'GKABP-001', date: '2026-01-01', days: 610, kind: 'reissue' }])
    // 판에서 보아도 묶음의 판 점수는 같고, 대표가 base
    const gk = q.rankDetail(id('GKABP-001'))!
    expect(gk.score).toBe(6)
    expect(gk.base.code).toBe('ABP-001')
    // 렌탈판은 점수 없는 판으로 보이고 한정판만 +1
    const bbb = q.rankDetail(id('BBB-002'))!
    expect(bbb.parts.find((p) => p.rule === 'limited')).toEqual({ rule: 'limited', points: 1, limit: 90, items: ['D1BBB-002'] })
    expect(bbb.editions.map((e) => [e.code, e.days, e.kind])).toEqual([
      ['D1BBB-002', 1, 'limited'],
      ['RBBB-002', 31, null],
    ])
    expect(q.rankDetail(id('CCC-003'))!.parts).toEqual([
      { rule: 'service', points: 0, count: 1, limit: 2, items: ['digital'] },
      { rule: 'best', points: -5 },
      { rule: 'crowd', points: -5, count: 12, limit: 10 },
      { rule: 'long', points: -2, count: 300, limit: 240 },
    ])
    expect(q.rankDetail(id('DDD-004'))!.parts.map((p) => [p.rule, p.points])).toEqual([
      ['service', 0],
      ['outlet', -3],
      ['noCast', -1],
    ])
  })

  it('화면 글: 받은 점수·기준값 그대로 (다시 계산하지 않는다)', () => {
    const id = (code: string) => q.idsByCodes([code]).get(code)!
    const abp = q.rankDetail(id('ABP-001'))!
    expect(rankRows(abp)).toEqual([
      { label: '단체작품(単体作品) 장르', value: '+3' },
      { label: '유통 경로 3개 (배포·DVD·렌탈) · 하나 더마다 더함, 2까지', value: '+2' },
      { label: '다시 낸 판 (대표보다 90일 이상 늦게): GKABP-001', value: '+3' },
    ])
    expect(abp.editions.map(rankEditionText)).toEqual(['GKABP-001 · 2026-01-01 · 대표보다 610일 뒤 · 다시 낸 판'])
    expect(rankRows(q.rankDetail(id('CCC-003'))!).map((r) => r.value)).toEqual(['0', '−5', '−5', '−2'])
    expect(rankRows(q.rankDetail(id('CCC-003'))!)[2].label).toBe('출연 12명 (10명 이상)')
    expect(q.rankDetail(id('BBB-002'))!.editions.map(rankEditionText)[1]).toBe('RBBB-002 · 2025-02-01 · 대표보다 31일 뒤 · 판 점수 없음 (렌탈판·번호 뒤 접미사 판)')
    expect(rankEditionText({ code: 'X', date: null, days: null, kind: 'limited' })).toBe('X · 날짜 모름 · 날짜 차이 모름 · 한정판·특전판')
    expect(RANK_NOTE).toContain('판매량·인기 자료가 아닙니다')
    expect([rankScoreText(8), rankScoreText(0), rankScoreText(-12)]).toEqual(['규모 8', '규모 0', '규모 −12'])
  })

  it('검색은 대표 작품의 점수로, 같으면 발매일 최신 순 (판은 한 장으로 묶는다)', () => {
    const r = q.search(req).value
    expect(codes(r)).toEqual(GROUPED)
    expect(r.total).toBe(6)
    // 쪽을 나눠도 같은 순서
    const pages = [1, 2, 3].map((page) => codes(q.search({ ...req, perPage: 2, page }).value))
    expect(pages.flat()).toEqual(GROUPED)
    // 모든 판을 보이면 판도 제 점수로 (같은 점수는 발매일 최신 먼저)
    expect(codes(q.search({ ...req, filters: { ...req.filters, allEditions: true } }).value)).toEqual([
      'ABP-001',
      'GKABP-001',
      'BBB-002',
      'RBBB-002',
      'D1BBB-002',
      'FFF-006',
      'EEE-005',
      'GKFFF-006',
      'DDD-004',
      'CCC-003',
    ])
  })

  it('작품이 적은 조건·짧은 낱말·제목·연도 검색도 같은 순서', () => {
    const actress = { kind: 'actress' as const, id: 1, name: '女優1' }
    expect(codes(q.search({ ...req, terms: [actress] }).value)).toEqual(['ABP-001', 'FFF-006', 'EEE-005', 'CCC-003'])
    // 두 글자 낱말은 모아서 정렬한다
    expect(codes(q.search({ ...req, text: '作品' }).value)).toEqual(GROUPED)
    expect(codes(q.search({ ...req, text: '普通の作品' }).value)).toEqual(['FFF-006', 'EEE-005'])
    expect(codes(q.search({ ...req, filters: { ...req.filters, yearFrom: 2024 } }).value)).toEqual(['ABP-001', 'BBB-002', 'EEE-005', 'DDD-004', 'CCC-003'])
    // 제외 칩: 대표(FFF-006)가 빠지면 판 GKFFF-006이 제 점수로 보인다
    expect(codes(q.search({ ...req, terms: [{ ...actress, exclude: true }] }).value)).toEqual(['BBB-002', 'GKFFF-006', 'DDD-004'])
  })

  it('품번 목록은 데이터에 있는 품번을 점수 순으로, 없는 품번은 뒤에', () => {
    expect(codes(q.search({ ...req, text: 'EEE-005 CCC-003 ZZZ-999 ABP-001 FFF-006' }).value)).toEqual(['ABP-001', 'FFF-006', 'EEE-005', 'CCC-003', 'ZZZ-999'])
    // 다른 정렬은 그대로
    expect(codes(q.search({ ...req, sort: 'date', text: 'FFF-006 CCC-003 ABP-001' }).value)).toEqual(['FFF-006', 'CCC-003', 'ABP-001'])
  })

  it('표가 없는 예전 데이터는 다른 판을 찾은 뒤 임시 표로 만들어 같은 점수·순서를 낸다', () => {
    const old = `${target}.old.db`
    fs.copyFileSync(target, old)
    const w = new DatabaseSync(old)
    // 전체 작품 수를 크게 적어 두면 걸리는 작품이 적은 검색이 된다: 점수 표를 훑지 않고 모아서 정렬하는 길도 같은 순서인지 본다
    w.exec("DROP TABLE work_rank; DROP TABLE work_edition; UPDATE meta SET value = '1000000' WHERE key = 'works'")
    w.close()
    const o = openCatalogDb(old).db
    const oq = new CatalogQueries(o)
    const editions = oq.openEditions()!
    while (!editions());
    const step = oq.openRank()!
    expect(step).toBeTypeOf('function')
    // 다 만들기 전에는 최신순과 같다
    expect(codes(oq.search(req).value)).toEqual(codes(oq.search({ ...req, sort: 'date' }).value))
    // 내역은 점수 표를 기다리지 않는다 (예전 데이터도 같은 점수)
    const abp = oq.idsByCodes(['ABP-001']).get('ABP-001')!
    expect(oq.rankDetail(abp)!.score).toBe(8)
    while (!step());
    expect(scores(o, 'temp.work_rank')).toEqual(scores(db, 'work_rank'))
    expect(codes(oq.search(req).value)).toEqual(GROUPED)
    expect(codes(oq.search({ ...req, perPage: 4, page: 2 }).value)).toEqual(GROUPED.slice(4))
    expect(codes(oq.search({ ...req, terms: [{ kind: 'actress', id: 1, name: '女優1' }] }).value)).toEqual(['ABP-001', 'FFF-006', 'EEE-005', 'CCC-003'])
    o.close()
  })

  it('워커: 예전 데이터를 열자마자 대작순으로 찾아도 다른 판·점수를 마저 만들고 찾는다', () => {
    const old = `${target}.old2.db`
    fs.copyFileSync(target, old)
    const w = new DatabaseSync(old)
    w.exec('DROP TABLE work_rank; DROP TABLE work_edition')
    w.close()
    const m = createCatalogMethods(() => {})
    m.open(old)
    expect(codes(m.search(req, []).value)).toEqual(GROUPED)
    // 다른 정렬은 점수 표를 기다리지 않는다
    expect(m.search({ ...req, sort: 'date' }, []).value.total).toBe(6)
    m.close()
  })
})
