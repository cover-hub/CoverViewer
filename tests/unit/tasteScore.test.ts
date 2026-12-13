// 표시 내역은 실제 점수 계산의 기여·배율이며, 보유 작품의 자기 기여도 같은 규칙으로 뺀다.
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CatalogQueries, openCatalogDb } from '../../src/main/catalog/queries'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { tasteScoreRows } from '../../src/renderer/src/picksView'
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
  owned: 'all',
}

describe('취향 점수 내역', () => {
  let q: CatalogQueries
  let db: DatabaseSync
  beforeAll(() => {
    const dir = tmpDir('taste-score-')
    const fake = openFakeCatalog(dir)
    fake.close()
    const file = path.join(dir, 'catalog.db')
    const write = new DatabaseSync(file)
    write.exec(
      "INSERT INTO genre (id, ja, works) VALUES (2, 'ベスト・総集編', 1), (3, '試験一', 1), (4, '試験二', 1), (5, '試験三', 1); INSERT INTO work_genre VALUES (4, 1), (4, 2), (1, 3), (2, 3), (4, 3), (1, 4), (2, 4), (4, 4), (1, 5), (2, 5), (4, 5)",
    )
    write.close()
    ;({ db } = openCatalogDb(file))
    q = new CatalogQueries(db)
    q.setOwned(['ABC-001', 'ABC-002'])
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-13'))
  })
  afterAll(() => {
    vi.restoreAllMocks()
    db.close()
    cleanTmp()
  })

  it('각 기여와 조정의 합이 추천에 쓰는 점수와 같다 (장르 상한·VR·총집편)', () => {
    const score = q.tasteScore(input, 4)!
    const sum = score.parts.reduce((n, p) => n + p.score, 0) + score.modifiers.reduce((n, m) => n + m.delta, 0)
    expect(sum).toBeCloseTo(score.score, 10)
    expect(score.modifiers.map((m) => m.kind)).toEqual(['vr', 'omnibus', 'recency'])
    const base = score.parts.reduce((n, p) => n + p.score, 0)
    expect(score.score).toBeCloseTo(base * 0.35 * 0.4 * score.modifiers[2].factor, 10)
    const genres = score.parts.find((p) => p.entries[0].kind === 'genre')!
    expect(genres.entries).toHaveLength(3)
    expect(genres.score).toBe(18)
    expect(q.taste(input).value.picks.find((p) => p.work.id === 4)!.score).toBe(Math.round(score.score * 10) / 10)
    const rows = tasteScoreRows(score, (e) => e.name)
    expect(rows.find((r) => r.label.includes('VR 감점'))?.value).toMatch(/^−/)
    expect(rows.find((r) => r.label.includes('최신작 가산'))?.value).toMatch(/^\+/)
    expect(rows.find((r) => r.label.includes('합계 최대 18'))?.label).toContain('試験三')
  })

  it('같은 판의 씨앗과 자기 기여를 빼고 올리기·취향에서 빼기를 함께 적용한다', () => {
    const own = { ...input, seeds: [...input.seeds, { code: 'ABC-001D', weight: 9 }] }
    const expected = q.tasteScore({ ...input, seeds: [input.seeds[1]] }, 1)!
    const actual = q.tasteScore(own, 1)!
    expect(actual.selfExcluded).toBe(true)
    expect(actual.score).toBeCloseTo(expected.score, 10)
    const doubled = q.tasteScore({ ...input, boosted: ['actress:1'] }, 4)!
    const plain = q.tasteScore(input, 4)!.parts.find((p) => p.entries[0].kind === 'actress')!.score
    expect(doubled.parts.find((p) => p.entries[0].kind === 'actress')!.score).toBe(plain * 2)
    // 고른 배율이 점수 내역의 기여에 그대로 들어가고, 화면 글에 배율을 적는다
    const fivefold = q.tasteScore({ ...input, boosted: ['actress:1'], boostFactors: { 'actress:1': 5 } }, 4)!
    expect(fivefold.parts.find((p) => p.entries[0].kind === 'actress')!.score).toBeCloseTo(plain * 5, 10)
    const sum = fivefold.parts.reduce((n, p) => n + p.score, 0) + fivefold.modifiers.reduce((n, m) => n + m.delta, 0)
    expect(sum).toBeCloseTo(fivefold.score, 10)
    const rows = tasteScoreRows(
      fivefold,
      (e) => e.name,
      (e) => (e.kind === 'actress' && e.id === 1 ? 5 : null),
    )
    expect(rows.find((r) => r.label.startsWith('배우'))!.label).toContain('(올림 5배)')
    expect(rows.filter((r) => r.label.includes('올림'))).toHaveLength(1)
    // 장르는 배율을 올려도 합계 상한(18)을 넘지 않는다
    const genreKey = `genre:${fivefold.parts.find((p) => p.entries[0].kind === 'genre')!.entries[0].id}`
    expect(q.tasteScore({ ...input, boosted: [genreKey], boostFactors: { [genreKey]: 10 } }, 4)!.parts.find((p) => p.entries[0].kind === 'genre')!.score).toBe(18)
    const boosted = q.tasteScore({ ...input, boosted: ['actress:1'] }, 5)!
    const normal = q.tasteScore(input, 5)!
    expect(boosted.score).toBe(normal.score)
    const muted = q.tasteScore({ ...input, muted: ['actress:1'], boosted: ['actress:1'] }, 4)!
    expect(muted.parts.some((p) => p.entries.some((e) => e.kind === 'actress'))).toBe(false)
    expect(muted.score).toBeLessThan(q.tasteScore(input, 4)!.score)
  })

  it('한정판 조정·0점·없는 작품을 설명하고 기본 점수는 바꾸지 않는다', () => {
    const limited = q.tasteScore(input, 8)!
    expect(limited.modifiers.at(-1)).toMatchObject({ kind: 'edition', factor: 0.97 })
    const zero = q.tasteScore({ ...input, seeds: [] }, 4)!
    expect(zero.score).toBe(0)
    expect(tasteScoreRows(zero, (e) => e.name)).toEqual([])
    expect(q.tasteScore(input, 99999)).toBeNull()
  })
})
