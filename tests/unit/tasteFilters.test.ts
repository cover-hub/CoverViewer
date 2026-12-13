// 추천의 종류 필터는 후보 제한 전에 적용하며, 총집편은 기존 가리기 규칙을 함께 쓴다.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_HIDE, isVrGenre, NEWCOMER_GENRES, recommendationHide } from '@shared/hideRules'
import { cleanTasteFilters } from '@shared/taste'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import { CREATE_FTS, CREATE_INDEXES, CREATE_TABLES } from '../../src/main/catalog/schema'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { cleanTasteOptions, tasteRequest } from '../../src/main/taste'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

const input = (patch: Partial<TasteRequest> = {}): TasteRequest => ({
  seeds: [
    { code: 'ABC-001', weight: 6 },
    { code: 'ABC-002', weight: 1 },
    { code: 'XYZ-003', weight: 1 },
  ],
  exclude: [],
  muted: [],
  since: '2010-01-01',
  upcoming: false,
  counts: { rated: 1, played: 0, favorites: 0 },
  scoreAll: true,
  ...patch,
})
const ids = (q: CatalogQueries, patch: Partial<TasteRequest> = {}) => q.taste(input(patch)).value.picks.map((p) => p.work.id)

describe('추천 세부 필터의 계약', () => {
  it('참·거짓과 아는 선택만 받아 main에서 워커 입력까지 유지한다', () => {
    expect(cleanTasteFilters({ rookie: 'only', vr: false, omnibus: true })).toEqual({ rookie: 'only', vr: false, omnibus: true })
    expect(cleanTasteFilters({ rookie: 'unknown', vr: 'false', omnibus: 1 })).toEqual({})
    const opts = cleanTasteOptions({ rookie: 'hide', vr: false, omnibus: false })
    expect(tasteRequest([], {}, [], [], opts, [])).toMatchObject({ rookie: 'hide', vr: false, omnibus: false })
    expect(cleanTasteOptions(null)).not.toHaveProperty('omnibus')
  })

  it('총집편만 이번 추천에서 바꾸고 다른 가리기와 출연 수는 유지한다', () => {
    expect(recommendationHide(DEFAULT_HIDE)).toBe(DEFAULT_HIDE)
    expect(recommendationHide(DEFAULT_HIDE, true)).toEqual({ ...DEFAULT_HIDE, group: false })
    expect(recommendationHide({ ...DEFAULT_HIDE, group: false, groupCast: 12 }, false)).toEqual({ ...DEFAULT_HIDE, group: true, groupCast: 12 })
    expect(isVrGenre('8KVR')).toBe(true)
    expect(isVrGenre('ハイクオリティVR')).toBe(true)
    expect(isVrGenre('デビュー作品')).toBe(false)
    expect(NEWCOMER_GENRES).toContain('デビュー作品')
  })
})

describe('추천 세부 필터 (작은 작품 데이터)', () => {
  let q: CatalogQueries
  let db: DatabaseSync
  beforeAll(() => {
    const dir = tmpDir('taste-filters-')
    const fake = openFakeCatalog(dir)
    fake.close()
    const file = path.join(dir, 'catalog.db')
    const write = new DatabaseSync(file)
    write.exec(
      "INSERT INTO genre (id, ja, works) VALUES (2, 'デビュー作品', 1), (3, '新人ちゃん続々デビュー', 1), (4, 'ベスト・総集編', 1), (5, 'セット商品', 1), (6, 'イメージビデオ', 1); INSERT INTO work_genre VALUES (4, 1), (4, 2), (6, 3), (5, 4), (9, 5), (10, 6)",
    )
    const cast = write.prepare('INSERT INTO work_actress VALUES (3, ?, ?)')
    for (let i = 5; i <= 13; i++) cast.run(i, i)
    write.close()
    ;({ db } = openCatalogDb(file))
    q = new CatalogQueries(db)
    q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
    const step = q.openHide()
    while (!step());
    q.setHide(DEFAULT_HIDE)
  })
  afterAll(() => {
    db.close()
    cleanTmp()
  })

  it('신인·데뷔만은 두 표시 모두와 0점 작품을 넣고, 제외는 모두 뺀다', () => {
    expect(new Set(ids(q, { rookie: 'only' }))).toEqual(new Set([4, 6]))
    const hidden = ids(q, { rookie: 'hide' })
    expect(hidden).not.toContain(4)
    expect(hidden).not.toContain(6)
    // 취향 위쪽만 모으는 탭에서도 처음 보는 배우의 표시 작품은 빠지지 않는다.
    expect(ids(q, { rookie: 'only', scoreAll: false, since: null })).toContain(6)
    expect(ids(q, { rookie: 'only', vr: false })).toEqual([6])
  })

  it('VR 포함을 끄면 빼고, 총집편 포함은 패키지·이미지를 계속 가린다', () => {
    expect(ids(q)).toContain(4)
    expect(ids(q, { vr: false })).not.toContain(4)
    expect(ids(q)).not.toContain(5)
    const included = ids(q, { omnibus: true })
    expect(included).toContain(5)
    expect(included).not.toContain(9)
    expect(included).not.toContain(10)
    expect(ids(q, { omnibus: false })).not.toContain(5)
  })

  it('보유 작품에도 적용하며 가리기를 껐어도 제외 선택과 저장된 출연 수를 따른다', () => {
    q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003', 'ABC-004', 'XYZ-005', 'QQQ-006', 'TKABC-004'])
    try {
      expect(new Set(ids(q, { owned: 'have', rookie: 'only', vr: false }))).toEqual(new Set([6]))
      const have = ids(q, { owned: 'have', omnibus: true })
      expect(have).toContain(3)
      expect(ids(q, { owned: 'have', omnibus: false })).not.toContain(3)
      const disabled = { set: false, group: false, image: false, groupCast: 11 }
      q.setHide(disabled)
      expect(ids(q, { owned: 'have', omnibus: false })).toContain(3)
      q.setHide({ ...disabled, groupCast: 10 })
      expect(ids(q, { owned: 'have', omnibus: false })).not.toContain(3)
      expect(ids(q, { owned: 'have' })).toContain(5)
      expect(ids(q, { owned: 'have', omnibus: false })).not.toContain(5)
    } finally {
      q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
      q.setHide(DEFAULT_HIDE)
    }
  })
})

it('3만 편·배우별 후보 제한 전에 거르므로 최근의 제외 작품이 목록을 비우지 않는다', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(CREATE_TABLES)
    for (const sql of CREATE_FTS) db.exec(sql)
    db.exec(`INSERT INTO genre (id, ja, works) VALUES (1, 'VR専用', 30000), (2, 'ベスト・総集編', 30000), (3, 'デビュー作品', 1);
      INSERT INTO actress (id, kanji, works) VALUES (1, '試験', 30002);
      WITH RECURSIVE n(id) AS (SELECT 1 UNION ALL SELECT id+1 FROM n WHERE id < 30001)
      INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date)
      SELECT id, 'FAKE-' || id, 'FAKE', id, 'fake' || id, '', '', '試験', CASE WHEN id = 1 THEN '2020-01-01' ELSE '2025-01-01' END FROM n;
      INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date) VALUES (40000, 'SEED-001', 'SEED', 1, 'seed', '', '', '試験種', '2019-01-01');
      INSERT INTO work_actress SELECT id, 1, 0 FROM work;
      INSERT INTO work_genre SELECT id, 1 FROM work WHERE id BETWEEN 2 AND 30001;
      INSERT INTO work_genre SELECT id, 2 FROM work WHERE id BETWEEN 2 AND 30001;
      INSERT INTO work_genre VALUES (1, 3);`)
    for (const [, sql] of CREATE_INDEXES) db.exec(sql)
    const q = new CatalogQueries(db)
    const step = q.openHide()
    while (!step());
    q.setOwned(['SEED-001'])
    const req = { ...input(), seeds: [{ code: 'SEED-001', weight: 6 }] }
    for (const filter of [{ rookie: 'only' as const }, { vr: false }, { omnibus: false }]) {
      expect(q.taste({ ...req, ...filter }).value.picks.map((p) => p.work.id)).toEqual([1])
    }
    // 기간 전체·배우별 200개 제한도 마찬가지다.
    expect(q.taste({ ...req, scoreAll: false, since: null, vr: false }).value.picks.map((p) => p.work.id)).toEqual([1])
  } finally {
    db.close()
  }
})
