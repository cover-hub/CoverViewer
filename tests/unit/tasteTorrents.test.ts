// 받은 토렌트 필터는 후보 제한 전에 적용하고, 토렌트만으로 넣은 씨앗은 받은 것 보기에 남긴다.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { CREATE_FTS, CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

const input = (patch: Partial<TasteRequest> = {}): TasteRequest => ({
  seeds: [
    { code: 'ABC-001', weight: 6 },
    { code: 'ABC-002', weight: 4 },
    { code: 'XYZ-003', weight: 5 },
  ],
  exclude: [],
  muted: [],
  since: null,
  upcoming: false,
  counts: { rated: 1, played: 0, favorites: 0 },
  ...patch,
})
const codes = (q: CatalogQueries, patch: Partial<TasteRequest> = {}) => q.taste(input(patch)).value.picks.map((p) => p.work.code)

describe('받은 토렌트 추천 후보 (가짜 작품 데이터)', () => {
  let q: CatalogQueries
  let db: DatabaseSync
  beforeAll(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-14T00:00:00Z'))
    const dir = tmpDir('taste-torrents-')
    const fake = openFakeCatalog(dir)
    fake.close()
    const file = path.join(dir, 'catalog.db')
    const write = new DatabaseSync(file)
    write.exec('INSERT INTO work_edition VALUES (7, 1), (8, 4)')
    write.close()
    ;({ db } = openCatalogDb(file))
    q = new CatalogQueries(db)
    q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
  })
  afterAll(() => {
    vi.restoreAllMocks()
    db.close()
    cleanTmp()
  })

  it('생략과 전체는 기존 결과를 유지하고 숨김은 받은 작품과 그 다른 판을 뺀다', () => {
    const original = codes(q)
    expect(original).toContain('ABC-004')
    expect(codes(q, { downloaded: { codes: ['ABC-004'], filter: 'all' } })).toEqual(original)
    expect(codes(q, { downloaded: { codes: [], filter: 'hide' } })).toEqual(original)
    for (const received of ['ABC-004', 'TKABC-004']) {
      const hidden = codes(q, { downloaded: { codes: [received], filter: 'hide' } })
      expect(hidden).not.toContain('ABC-004')
      expect(hidden).not.toContain('TKABC-004')
      expect(hidden).toContain('XYZ-005')
    }
  })

  it('받은 것만은 취향 위쪽과 관계없이 전체 후보에서 모아 0점도 남긴다', () => {
    const result = q.taste(input({ downloaded: { codes: ['QQQ-006'], filter: 'only' }, limit: 1 })).value
    expect(result.picks).toHaveLength(1)
    expect(result.picks[0]).toMatchObject({ work: { code: 'QQQ-006' }, score: 0, reasons: [] })
    expect(codes(q, { downloaded: { codes: [], filter: 'only' } })).toEqual([])
    expect(codes(q, { downloaded: { codes: ['MISSING-001'], filter: 'only' } })).toEqual([])
    expect(codes(q, { downloaded: { codes: ['TKABC-004'], filter: 'only' } })).toEqual(['ABC-004'])
  })

  it('기간·취향 조건·작품 숨김·기존 제외는 받은 것만에도 함께 적용한다', () => {
    const downloaded = { codes: ['ABC-004', 'QQQ-006'], filter: 'only' as const }
    expect(codes(q, { downloaded, only: [{ kind: 'actress', id: 1, name: 'あい' }] })).toEqual(['ABC-004'])
    expect(codes(q, { downloaded, hidden: [{ kind: 'actress', id: 1, name: 'あい' }] })).toEqual(['QQQ-006'])
    expect(codes(q, { downloaded, since: '2026-01-01' })).toEqual([])
    expect(codes(q, { downloaded, exclude: ['ABC-004'] })).toEqual(['QQQ-006'])
  })

  it('보유 후보도 받은 조건을 지키며 없는 것만에서는 실제 보유를 계속 뺀다', () => {
    q.setOwned(['ABC-001', 'ABC-004', 'QQQ-006'])
    try {
      const downloaded = { codes: ['QQQ-006'], filter: 'only' as const }
      expect(codes(q, { owned: 'have', downloaded })).toEqual(['QQQ-006'])
      expect(codes(q, { owned: 'all', downloaded })).toEqual(['QQQ-006'])
      expect(codes(q, { owned: 'lack', downloaded })).toEqual([])
      expect(codes(q, { owned: 'have', downloaded: { codes: ['TKABC-004', 'QQQ-006'], filter: 'hide' } })).toEqual(['ABC-001'])
    } finally {
      q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
    }
  })

  it('토렌트 전용 씨앗 자체와 다른 판은 전체·받은 것만에서 남기고 즐겨찾기 씨앗은 계속 뺀다', () => {
    const seeds = [...input().seeds, { code: 'TKABC-004', weight: 0.25 }, { code: 'XYZ-005', weight: 4 }]
    for (const filter of ['all', 'only'] as const) {
      const picks = codes(q, { seeds, torrentSeeds: ['TKABC-004'], downloaded: { codes: ['TKABC-004', 'XYZ-005'], filter } })
      expect(picks).toContain('ABC-004')
      expect(picks).not.toContain('TKABC-004')
      expect(picks).not.toContain('XYZ-005')
      expect(codes(q, { seeds, downloaded: { codes: ['TKABC-004', 'XYZ-005'], filter } })).not.toContain('ABC-004')
    }
    expect(codes(q, { seeds, torrentSeeds: ['TKABC-004'], downloaded: { codes: ['ABC-004'], filter: 'hide' } })).not.toContain('ABC-004')
    expect(codes(q, { seeds, torrentSeeds: ['TKABC-004'], exclude: ['TKABC-004'], downloaded: { codes: ['ABC-004'], filter: 'only' } })).toEqual([])
  })

  it('보유·즐겨찾기 씨앗의 받은 다른 판은 취향 무게와 표시 개수를 늘리지 않는다', () => {
    const baseline = q.taste(input()).value
    const request = input({
      seeds: [...input().seeds, { code: 'ABC-001D', weight: 0.25 }],
      torrentSeeds: ['ABC-001D'],
      counts: { ...input().counts, torrents: 1 },
    })
    expect(q.taste(request).value).toEqual(baseline)
    expect(q.tasteScore(request, 4)).toEqual(q.tasteScore(input(), 4))
    q.setOwned([])
    try {
      // 보유가 아닌 즐겨찾기의 다른 판도 기존 씨앗 제외를 뚫지 않는다.
      const favorite = input({
        seeds: [
          { code: 'ABC-001', weight: 4 },
          { code: 'ABC-001D', weight: 0.25 },
        ],
        torrentSeeds: ['ABC-001D'],
        downloaded: { codes: ['ABC-001D'], filter: 'only' },
        counts: { rated: 0, played: 0, favorites: 1, torrents: 1 },
      })
      expect(q.taste(favorite).value).toMatchObject({ picks: [], seeds: { works: 1, favorites: 1 } })
      expect(q.taste(favorite).value.seeds.torrents ?? 0).toBe(0)
    } finally {
      q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
    }
  })

  it('토렌트끼리 같은 작품은 0.25 한 번만 더하고 작품 데이터에 없는 품번은 세지 않는다', () => {
    const baseline = input({
      seeds: [
        { code: 'ABC-004', weight: 0.25 },
        { code: 'QQQ-006', weight: 0.25 },
      ],
      torrentSeeds: ['ABC-004', 'QQQ-006'],
      downloaded: { codes: ['ABC-004', 'TKABC-004', 'QQQ-006'], filter: 'only' },
      counts: { rated: 0, played: 0, favorites: 0, torrents: 2 },
    })
    const doubled = {
      ...baseline,
      seeds: [...baseline.seeds, { code: 'TKABC-004', weight: 0.25 }, { code: 'MISSING-001', weight: 0.25 }],
      torrentSeeds: [...baseline.torrentSeeds!, 'TKABC-004', 'MISSING-001'],
      counts: { ...baseline.counts, torrents: 4 },
    }
    const actual = q.taste(doubled).value
    expect(actual).toEqual(q.taste(baseline).value)
    expect(actual.seeds).toMatchObject({ works: 2, torrents: 2 })
    expect(actual.picks.map((p) => p.work.code)).toEqual(expect.arrayContaining(['ABC-004', 'QQQ-006']))
    expect(q.tasteScore(doubled, 4)).toEqual(q.tasteScore(baseline, 4))
    const unknown = q.taste(
      input({ seeds: [{ code: 'MISSING-001', weight: 0.25 }], torrentSeeds: ['MISSING-001'], counts: { rated: 0, played: 0, favorites: 0, torrents: 1 } }),
    ).value
    expect(unknown.seeds.works).toBe(0)
    expect(unknown.seeds.torrents ?? 0).toBe(0)
  })

  it('기존 씨앗의 다른 판끼리 합산은 유지하고 보유 작품마다 판 번호를 다시 읽지 않는다', () => {
    const baseline = input({
      seeds: [
        { code: 'ABC-001', weight: 6 },
        { code: 'ABC-001D', weight: 9 },
        { code: 'ABC-004', weight: 4 },
      ],
      owned: 'have',
    })
    const expected = q.taste(baseline).value
    expect(expected.seeds.works).toBe(3)
    const read = vi.spyOn(db, 'prepare')
    try {
      const actual = q.taste({
        ...baseline,
        seeds: [...baseline.seeds, { code: 'TKABC-004', weight: 0.25 }],
        torrentSeeds: ['TKABC-004'],
        counts: { ...baseline.counts, torrents: 1 },
      }).value
      expect(actual).toEqual(expected)
      expect(read.mock.calls.filter(([sql]) => sql.includes('COALESCE(e.base_id, j.value) base'))).toHaveLength(1)
    } finally {
      read.mockRestore()
    }
  })
})

it('3만 편·배우별 후보 제한 전에 받은 작품을 빼므로 오래된 미수신 작품을 남긴다', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(CREATE_TABLES)
    for (const sql of CREATE_FTS) db.exec(sql)
    db.exec(`INSERT INTO actress (id, kanji, works) VALUES (1, '試験', 30002);
      WITH RECURSIVE n(id) AS (SELECT 1 UNION ALL SELECT id+1 FROM n WHERE id < 30001)
      INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date)
      SELECT id, 'FAKE-' || id, 'FAKE', id, 'fake' || id, '', '', '試験', CASE WHEN id = 1 THEN '2020-01-01' ELSE '2025-01-01' END FROM n;
      INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date) VALUES (40000, 'SEED-001', 'SEED', 1, 'seed', '', '', '試験種', '2019-01-01');
      INSERT INTO work_actress SELECT id, 1, 0 FROM work;`)
    for (const [, sql] of CREATE_INDEXES) db.exec(sql)
    const q = new CatalogQueries(db)
    q.setOwned(['SEED-001'])
    const received = Array.from({ length: 30000 }, (_, i) => `FAKE-${i + 2}`)
    const downloaded = { codes: received, filter: 'hide' as const }
    for (const scope of [
      { scoreAll: true, since: '2020-01-01' },
      { scoreAll: false, since: null },
    ]) {
      expect(codes(q, { seeds: [{ code: 'SEED-001', weight: 6 }], downloaded, ...scope })).toEqual(['FAKE-1'])
    }
    // 받은 것만도 후보 상한 앞에서 모으므로 최근 3만 편 바깥의 작품과 0점이 살아 있다.
    expect(codes(q, { seeds: [], downloaded: { codes: ['FAKE-1'], filter: 'only' }, scoreAll: true, since: '2020-01-01', limit: 1 })).toEqual(['FAKE-1'])
  } finally {
    db.close()
  }
})

it('예전 데이터에 다른 판 표가 아직 없으면 직접 품번은 계속 거른다', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(CREATE_TABLES)
    for (const sql of CREATE_FTS) db.exec(sql)
    db.exec(`DROP TABLE work_edition;
      INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date) VALUES (1, 'FAKE-001', 'FAKE', 1, 'fake', '', '', '試験', '2025-01-01');`)
    const q = new CatalogQueries(db)
    expect(codes(q, { seeds: [], downloaded: { codes: ['FAKE-001'], filter: 'only' } })).toEqual(['FAKE-001'])
    expect(codes(q, { seeds: [], downloaded: { codes: ['FAKE-001'], filter: 'hide' }, scoreAll: true, since: '2020-01-01' })).toEqual([])
    db.exec(`CREATE TEMP TABLE work_edition (work_id INTEGER PRIMARY KEY, base_id INTEGER NOT NULL);
      INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date) VALUES (2, 'TKFAKE-001', 'TKFAKE', 1, 'fake2', '', '', '【限定】試験', '2025-01-01');
      INSERT INTO work_edition VALUES (2, 1);`)
    expect(codes(q, { seeds: [], downloaded: { codes: ['TKFAKE-001'], filter: 'only' }, limit: 1 })).toEqual(['FAKE-001'])
    expect(codes(q, { seeds: [], downloaded: { codes: ['TKFAKE-001'], filter: 'hide' }, scoreAll: true, since: '2020-01-01' })).toEqual([])
  } finally {
    db.close()
  }
})
