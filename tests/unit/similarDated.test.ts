// 비슷한 작품 › 발매일순: 한 기준의 작품 모두를 발매일순으로, 판 묶기대로 한 편, 보는 작품이 몇 번째인지 (작은 가짜 작품 데이터)
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { SimilarDated } from '@shared/types'
import type { CatalogQueries } from '../../src/main/catalog/queries'
import { datedLine, datedNotes } from '../../src/renderer/src/similarView'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

let q: CatalogQueries
let close: () => void

beforeAll(() => {
  const dir = tmpDir('dated-')
  ;({ q, close } = openFakeCatalog(dir))
  // 같은 작품의 다른 판(ABC-001D → ABC-001, TKABC-004 → ABC-004)을 가져올 때처럼 표에 넣고 다시 읽는다
  const w = new DatabaseSync(path.join(dir, 'catalog.db'))
  w.exec('INSERT INTO work_edition (work_id, base_id) VALUES (7, 1), (8, 4)')
  w.close()
  expect(q.openEditions()).toBeNull()
})

afterAll(() => {
  close?.()
  cleanTmp()
})

const view = (r: { value: SimilarDated }) => ({ ...r.value, items: r.value.items.map((w) => w.code) })

describe('비슷한 작품 › 발매일순 (조회)', () => {
  it('같은 시리즈: 새것부터·옛것부터, 다른 판은 원래 품번 한 편으로, 보는 작품이 몇 번째인지', () => {
    expect(view(q.similarDated(1, 'series', 'new'))).toEqual({ total: 3, index: 2, offset: 0, items: ['ABC-004', 'ABC-002', 'ABC-001'] })
    expect(view(q.similarDated(1, 'series', 'old'))).toEqual({ total: 3, index: 0, offset: 0, items: ['ABC-001', 'ABC-002', 'ABC-004'] })
    // 판(ABC-001D)을 보고 있으면 그 판도 넣는다 (같은 날이면 번호가 큰 것 먼저)
    expect(view(q.similarDated(7, 'series', 'new'))).toEqual({ total: 4, index: 2, offset: 0, items: ['ABC-004', 'ABC-002', 'ABC-001D', 'ABC-001'] })
  })

  it('배우·제목 주제어도 그 기준의 작품 모두 (비슷한 순처럼 점수로 자르지 않는다)', () => {
    expect(view(q.similarDated(10, 'actress', 'new')).items).toEqual(['ABC-004', 'ABC-002', 'ABC-001', 'ABC-010'])
    expect(view(q.similarDated(10, 'actress', 'new')).index).toBe(3)
    expect(view(q.similarDated(9, 'title', 'new'))).toEqual({ total: 4, index: 3, offset: 0, items: ['ABC-004', 'ABC-002', 'ABC-001', 'DEF-009'] })
  })

  it('기준이 없는 작품·종합·없는 작품은 빈 목록', () => {
    const none = { total: 0, index: -1, offset: 0, items: [] }
    expect(view(q.similarDated(1, 'director', 'new'))).toEqual(none)
    expect(view(q.similarDated(3, 'series', 'new'))).toEqual(none)
    expect(view(q.similarDated(1, 'all', 'new'))).toEqual(none)
    expect(view(q.similarDated(999, 'series', 'new'))).toEqual(none)
  })

  it('원래 기준 작품을 유지한 채 지정 구간을 읽고 끝을 넘으면 빈 목록을 보낸다', () => {
    expect(view(q.similarDated(1, 'series', 'new', 1))).toEqual({ total: 3, index: 2, offset: 1, items: ['ABC-002', 'ABC-001'] })
    expect(view(q.similarDated(1, 'series', 'old', 2))).toEqual({ total: 3, index: 0, offset: 2, items: ['ABC-004'] })
    expect(view(q.similarDated(1, 'series', 'new', 999))).toEqual({ total: 3, index: 2, offset: 3, items: [] })
  })

  it('표지 주소도 함께 보낸다', () => {
    expect(q.similarDated(1, 'series', 'new').covers.map((c) => c[1])).toEqual(['ABC-004', 'ABC-002', 'ABC-001'])
  })
})

describe('비슷한 작품 › 발매일순 (화면 글)', () => {
  const w = (id: number, code: string) => ({ id, code, cid: null, titleJa: null, titleEn: null, titleKo: null, date: null, actresses: [] })
  const d = (p: Partial<SimilarDated>): SimilarDated => ({ total: 3, index: 1, offset: 0, items: [w(4, 'A-4'), w(2, 'A-2'), w(1, 'A-1')], ...p })

  it('몇 번째인지와 둘레만 보일 때의 범위', () => {
    expect(datedLine(d({}), 'new', '같은 시리즈')).toBe('이 작품은 같은 시리즈 3편 중 2번째 (새것부터)')
    expect(datedLine(d({ total: 1200, index: 499, offset: 475 }), 'old', '같은 배우')).toBe('이 작품은 같은 배우 1,200편 중 500번째 (옛것부터) · 476~478번째를 보입니다')
    expect(datedLine(d({ total: 0, index: -1, items: [] }), 'new', '같은 감독')).toBe('같은 감독 작품이 없습니다')
  })

  it('카드 아래에 순번, 보는 작품에는 표시', () => {
    expect([...datedNotes(d({ offset: 9 }), 2)]).toEqual([
      ['A-4', '10번째'],
      ['A-2', '11번째 · 지금 보는 작품'],
      ['A-1', '12번째'],
    ])
  })
})

describe('비슷한 작품 › 48편을 넘는 목록', () => {
  it('중간 둘레부터 양끝까지 원래 순서와 판 묶기를 유지한다', () => {
    const dir = tmpDir('dated-pages-')
    const catalog = openFakeCatalog(dir)
    try {
      const db = new DatabaseSync(path.join(dir, 'catalog.db'))
      const add = db.prepare("INSERT INTO work (id, code, prefix, num, cid, cids, services, date, series_id) VALUES (?, ?, 'PAGE', ?, ?, '', '', '2025-01-01', 10)")
      db.exec('BEGIN')
      for (let i = 100; i < 230; i++) add.run(i, `PAGE-${i}`, i, `page${i}`)
      db.exec('COMMIT')
      db.close()
      for (const order of ['new', 'old'] as const) {
        const center = catalog.q.similarDated(165, 'series', order).value
        expect(center.items).toHaveLength(48)
        expect(center.offset).toBeGreaterThan(0)
        const found = []
        for (let offset = 0; offset < center.total; offset += 48) found.push(...catalog.q.similarDated(165, 'series', order, offset).value.items)
        expect(found).toHaveLength(center.total)
        expect(new Set(found.map((w) => w.code)).size).toBe(center.total)
        expect(found.slice(center.offset, center.offset + 48)).toEqual(center.items)
        expect(found[center.index].id).toBe(165)
      }
    } finally {
      catalog.close()
    }
  })
})
