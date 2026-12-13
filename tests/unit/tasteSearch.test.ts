// 취향순은 검색 조건·쪽 나누기·0점 작품을 유지하고 추천과 같은 점수를 쓴다.
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SearchRequest } from '@shared/types'
import { CatalogQueries } from '../../src/main/catalog/queries'
import { CREATE_FTS, CREATE_TABLES } from '../../src/main/catalog/schema'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { hashToRoute, routeToHash } from '../../src/renderer/src/router'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

const input: TasteRequest = {
  seeds: [
    { code: 'ABC-001', weight: 6 },
    { code: 'ABC-002', weight: 1 },
  ],
  exclude: [],
  muted: [],
  since: null,
  upcoming: false,
  counts: { rated: 1, played: 0, favorites: 0 },
}
const search = (patch: Partial<SearchRequest> = {}): SearchRequest => ({
  text: '',
  terms: [],
  sort: 'taste',
  page: 1,
  perPage: 2,
  filters: { yearFrom: null, yearTo: null, upcoming: false, hideChecked: false, hideViewed: false },
  ...patch,
})

describe('검색 취향순', () => {
  let q: CatalogQueries
  let close: () => void
  beforeAll(() => {
    ;({ q, close } = openFakeCatalog(tmpDir('taste-search-')))
    q.setOwned(['ABC-001', 'ABC-002'])
    const step = q.openEditions()
    if (step) while (!step());
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-13'))
  })
  afterAll(() => {
    vi.restoreAllMocks()
    close()
    cleanTmp()
  })

  it('추천 첫 작품과 같고 0점 작품도 남으며 쪽 사이에 중복이 없다', () => {
    const first = q.search(search(), [], null, input).value
    expect(first.items[0].code).toBe(q.taste(input).value.picks[0].work.code)
    const all = q.search(search({ perPage: 200 }), [], null, input).value
    expect(all.items.map((w) => w.code)).toContain('QQQ-006')
    expect(q.search(search({ page: 2 }), [], null, input).value.items).toEqual(all.items.slice(2, 4))
    expect(first.items).toEqual(all.items.slice(0, 2))
    expect(new Set(all.items.map((w) => w.code))).toEqual(new Set(q.search(search({ sort: 'date', perPage: 200 })).value.items.map((w) => w.code)))
  })

  it('검색 조건과 제외 품번·보유 필터를 지키고 취향 입력이 없으면 최신순', () => {
    const r = q.search(search({ filters: { ...search().filters, owned: 'have' } }), ['ABC-002'], null, input).value
    expect(r.items.map((w) => w.code)).toEqual(['ABC-001'])
    const term = q.search(search({ terms: [{ kind: 'actress', id: 2, name: 'びい' }] }), [], null, input).value
    expect(new Set(term.items.map((w) => w.code))).toEqual(new Set(['XYZ-003', 'XYZ-005']))
    expect(q.search(search({ perPage: 200 })).value.items).toEqual(q.search(search({ sort: 'date', perPage: 200 })).value.items)
  })

  it('품번 목록은 없는 품번도 남기고 주소 해시가 취향순을 기억한다', () => {
    const r = q.search(search({ text: 'QQQ-006 ABC-004 MISSING-999', perPage: 200 }), [], null, input).value
    expect(r.items.map((w) => w.code)).toEqual(['ABC-004', 'QQQ-006', 'MISSING-999'])
    expect(q.search(search({ text: 'QQQ-006 ABC-004' })).value.items.map((w) => w.code)).toEqual(['QQQ-006', 'ABC-004'])
    const route = { name: 'search' as const, ...search() }
    expect(hashToRoute(routeToHash(route))).toMatchObject({ sort: 'taste' })
  })

  it('숫자 검색은 취향 점수보다 정확한 번호가 먼저다', () => {
    const r = q.search(search({ text: '1', perPage: 200 }), [], null, input).value
    expect(r.items.findIndex((w) => w.code === 'ABC-001')).toBeLessThan(r.items.findIndex((w) => w.code === 'ABC-010'))
  })

  it('아주 많은 결과는 최근 3만 편만 채점하고 실제 상한으로 쪽을 센다', () => {
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(CREATE_TABLES)
      for (const sql of CREATE_FTS) db.exec(sql)
      db.exec(`WITH RECURSIVE n(id) AS (SELECT 1 UNION ALL SELECT id+1 FROM n WHERE id < 30001)
        INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date)
        SELECT id, 'FAKE-' || id, 'FAKE', id, 'fake' || id, '', '', '試験', '2025-01-01' FROM n`)
      const many = new CatalogQueries(db)
      const r = many.search(search({ page: 15000 })).value
      expect(r.total).toBe(30000)
      expect(r.notice).toContain('30,001편 중 최근 30,000편')
      expect(r.items.map((w) => w.id)).toEqual([3, 2])
      expect(many.search(search({ page: 15001 })).value.items).toEqual([])
      // 두 글자 제목의 전체 훑기 분기도 같은 상한을 따른다.
      expect(many.search(search({ text: '試験', page: 15000 })).value.items.map((w) => w.id)).toEqual([3, 2])
    } finally {
      db.close()
    }
  })
})
