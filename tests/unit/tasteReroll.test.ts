import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { tasteJitter } from '@shared/taste'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { cleanTasteOptions, tasteRequest } from '../../src/main/taste'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

describe('추천 랜덤성', () => {
  it('시드는 32비트 정수만 받아 워커로 넘기고, 없으면 기존 입력을 유지한다', () => {
    for (const shuffleSeed of [0, 1, 0xffffffff]) {
      const opts = cleanTasteOptions({ shuffleSeed })
      expect(opts.shuffleSeed).toBe(shuffleSeed)
      expect(tasteRequest([], {}, [], [], opts, []).shuffleSeed).toBe(shuffleSeed)
    }
    for (const shuffleSeed of [undefined, null, '1', true, -1, 0.1, 0x100000000, NaN, Infinity]) {
      expect(cleanTasteOptions({ shuffleSeed })).not.toHaveProperty('shuffleSeed')
    }
    expect(tasteRequest([], {}, [], [], cleanTasteOptions({}), [])).not.toHaveProperty('shuffleSeed')
  })

  it('흔들림은 원래 점수의 ±10% 안이고 같은 시드·품번으로 재현한다', () => {
    expect(tasteJitter('ABC-001')).toBe(1)
    for (let i = 0; i < 1000; i++) {
      const factor = tasteJitter(`ABC-${i}`, i * 3456789)
      expect(factor).toBeGreaterThanOrEqual(0.9)
      expect(factor).toBeLessThanOrEqual(1.1)
      expect(factor).toBe(tasteJitter(`ABC-${i}`, i * 3456789))
    }
    expect(tasteJitter('ABC-001', 1)).not.toBe(tasteJitter('ABC-001', 2))
  })
})

describe('랜덤 추천도 기존 후보·점수·판 묶기를 유지한다', () => {
  let fixture: ReturnType<typeof openFakeCatalog>
  const request = (patch: Partial<TasteRequest> = {}): TasteRequest => ({
    seeds: [{ code: 'ABC-001', weight: 6 }],
    exclude: ['ABC-010'],
    muted: [],
    since: '2025-01-01',
    upcoming: false,
    counts: { rated: 1, played: 0, favorites: 0 },
    ...patch,
  })
  beforeAll(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-14T00:00:00Z'))
    const dir = tmpDir('taste-reroll-')
    fixture = openFakeCatalog(dir)
    const db = new DatabaseSync(path.join(dir, 'catalog.db'))
    try {
      const insert = db.prepare(
        "INSERT INTO work (id, code, prefix, num, cid, cids, services, title_ja, date, maker_id, label_id, series_id) VALUES (?, ?, 'RND', ?, '', '', '', ?, '2025-01-01', 1, 1, 10)",
      )
      for (let i = 100; i < 140; i++) {
        insert.run(i, `RND-${i}`, i, `추천 시험 ${i}`)
        db.prepare('INSERT INTO work_actress VALUES (?, 1, 0)').run(i)
      }
    } finally {
      db.close()
    }
    fixture.q.setOwned(['ABC-001'])
  })
  afterAll(() => {
    vi.restoreAllMocks()
    fixture?.close()
    cleanTmp()
  })

  it('시드가 다르면 비슷한 점수의 상위 작품이 바뀌며 같은 시드는 개수 제한 앞에서도 같다', () => {
    const first = fixture.q.taste(request({ shuffleSeed: 1234 })).value
    expect(fixture.q.taste(request({ shuffleSeed: 1234 })).value).toEqual(first)
    const limited = fixture.q.taste(request({ shuffleSeed: 1234, limit: 5 })).value.picks
    expect(limited).toEqual(first.picks.slice(0, 5))
    const heads = [1234, 900001, 0xffffffff].map((shuffleSeed) =>
      fixture.q
        .taste(request({ shuffleSeed, limit: 5 }))
        .value.picks.map((p) => p.work.code)
        .join(','),
    )
    expect(new Set(heads).size).toBe(3)
  })

  it('원점수·이유는 그대로이며 보유·제외·조건·판 묶기도 그대로다', () => {
    const base = fixture.q.taste(request()).value
    const shuffled = fixture.q.taste(request({ shuffleSeed: 1234 })).value
    expect([...shuffled.picks].sort((a, b) => a.work.code.localeCompare(b.work.code))).toEqual([...base.picks].sort((a, b) => a.work.code.localeCompare(b.work.code)))
    const codes = shuffled.picks.map((p) => p.work.code)
    expect(codes).not.toContain('ABC-001')
    expect(codes).not.toContain('ABC-001D')
    expect(codes).not.toContain('ABC-010')
    expect(codes).toContain('ABC-004')
    expect(codes).not.toContain('TKABC-004')
    const filtered = fixture.q.taste(request({ shuffleSeed: 1234, only: [{ kind: 'title', id: null, name: '추천 시험' }] })).value
    expect(filtered.picks).toHaveLength(40)
    expect(filtered.picks.every((p) => p.work.titleJa?.includes('추천 시험'))).toBe(true)
    expect(fixture.q.taste(request()).value).toEqual(base)
  })
})
