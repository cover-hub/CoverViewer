// 비슷한 작품·취향 추천 고르기 전체 (작은 가짜 작품 데이터, catalogFixture). 지금 고르는 결과를 그대로 적어 둔다.
//  - 비슷한 작품: 원래 작품의 다른 판은 빼고, 추천끼리의 다른 판은 원래 품번 하나로, 종합은 다른 시리즈를 한 시리즈에서 2편까지
//  - 취향 추천: 취향 요약·점수·까닭·새 작품 표시 (점수의 "새 작품 조금 앞으로"가 오늘에 따라 달라서 시각을 고정한다)
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SimilarMode } from '@shared/types'
import type { CatalogQueries } from '../../src/main/catalog/queries'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

let q: CatalogQueries
let close: () => void

beforeAll(() => {
  ;({ q, close } = openFakeCatalog(tmpDir('picks-')))
})

afterAll(() => {
  close?.()
  cleanTmp()
})

describe('비슷한 작품 고르기 (가짜 작품 데이터)', () => {
  const codes = (id: number, mode: SimilarMode) => q.similar(id, mode).value.map((v) => v.work.code)

  it('기준마다 고른 품번 (한정판·앞 글자 붙은 판은 원래 품번으로 묶는다)', () => {
    // [작품 번호, 기준, 고른 품번]
    const table: [number, SimilarMode, string[]][] = [
      [1, 'all', ['ABC-002', 'ABC-004', 'ABC-010']],
      [1, 'actress', ['ABC-002', 'ABC-004', 'ABC-010']],
      [1, 'series', ['ABC-004', 'ABC-002']],
      [1, 'title', ['ABC-002', 'ABC-004', 'DEF-009']],
      [1, 'label', ['ABC-002', 'ABC-004', 'ABC-010']],
      [1, 'director', []],
      [3, 'all', ['XYZ-005']],
      [3, 'series', []],
      [3, 'title', []],
      // 한정판(ABC-001D)에서 보면 원래 품번 ABC-001은 자기 판이라 뺀다
      [7, 'all', ['ABC-002', 'ABC-004', 'ABC-010']],
      [7, 'series', ['ABC-004', 'ABC-002']],
      // 앞 글자 붙은 판(TKABC-004)에서도 ABC-004를 뺀다
      [8, 'all', ['ABC-002', 'ABC-001', 'ABC-010']],
      // 다른 배우의 같은 소재: 종합 점수는 모자라고 제목 기준에서만 나온다
      [9, 'all', []],
      [9, 'title', ['ABC-001', 'ABC-002', 'ABC-004']],
      // 종합은 다른 시리즈(10)에서 2편까지, 배우 기준은 다 보인다
      [10, 'all', ['ABC-001', 'ABC-002']],
      [10, 'actress', ['ABC-001', 'ABC-002', 'ABC-004']],
      [10, 'series', []],
    ]
    expect(table.map(([id, mode]) => [id, mode, codes(id, mode)])).toEqual(table)
  })

  it('까닭은 점수가 큰 것부터, 주제어는 처음 겹친 낱말, 표지 주소를 함께 보낸다', () => {
    const r = q.similar(1, 'all')
    expect(r.value.map((v) => [v.work.code, v.reasons, v.theme])).toEqual([
      ['ABC-002', ['series', 'actress', 'number', 'label', 'title', 'maker'], '同窓会'],
      ['ABC-004', ['series', 'actress', 'label', 'title', 'number', 'maker'], '同窓会'],
      ['ABC-010', ['actress', 'label', 'maker'], null],
    ])
    expect(r.covers.map((c) => c[1])).toEqual(['ABC-002', 'ABC-004', 'ABC-010'])
    // 한정판이 같이 걸린 ABC-004는 원래 품번이 남는다
    expect(q.similar(8, 'title').value.map((v) => [v.work.code, v.reasons])).toEqual([
      ['ABC-002', ['series', 'actress', 'label', 'title', 'maker']],
      ['ABC-001', ['series', 'actress', 'label', 'title', 'maker']],
      ['DEF-009', ['title']],
    ])
    expect(q.similar(9, 'title').value.every((v) => v.reasons.join() === 'title' && v.theme === '同窓会')).toBe(true)
  })

  it('없는 작품은 빈 목록', () => {
    expect(q.similar(999)).toEqual({ value: [], covers: [] })
  })
})

describe('취향 추천 결과 (가짜 작품 데이터, 시각 고정)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-10-12T00:00:00Z'))
    q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
  })

  afterAll(() => {
    q.setOwned([])
    vi.useRealTimers()
  })

  const req = (patch: Partial<TasteRequest> = {}): TasteRequest => ({
    seeds: [
      { code: 'ABC-001', weight: 6 },
      { code: 'ABC-002', weight: 1 },
      { code: 'XYZ-003', weight: 1 },
    ],
    exclude: [],
    muted: [],
    since: null,
    upcoming: false,
    counts: { rated: 1, played: 0, favorites: 0 },
    ...patch,
  })
  /** [품번, 점수, 까닭("종류:번호"), 새 작품] */
  const picks = (patch: Partial<TasteRequest> = {}) =>
    q.taste(req(patch)).value.picks.map((p) => [p.work.code, p.score, p.reasons.map((e) => `${e.kind}:${e.id ?? e.name}`), p.fresh ?? false])

  it('취향 요약: 종류마다 무게 막대(가장 큰 것이 1)와 작품 수', () => {
    const r = q.taste(req()).value
    expect(r.profile.map((e) => [e.kind, e.id ?? e.name, Math.round(e.weight * 1000) / 1000, e.works])).toEqual([
      ['actress', 1, 1, 2],
      ['actress', 2, 0.143, 1],
      ['series', 10, 1, 2],
      ['label', 1, 1, 2],
      ['label', 2, 0.143, 1],
      ['maker', 1, 1, 2],
      ['maker', 2, 0.143, 1],
      ['title', '同窓会', 1, 2],
    ])
    expect(r.profile[0]).toMatchObject({ name: 'あい', ko: '아이' })
    expect(r.seeds).toEqual({ works: 3, rated: 1, played: 0, favorites: 0 })
  })

  it('점수·까닭: 기본, 뺀 배우, 새 작품(기간 안 모두·본 뒤 들어온 것 표시), 개수 한도', () => {
    expect(picks()).toEqual([
      ['ABC-004', 45.3, ['series:10', 'actress:1'], false],
      ['ABC-010', 17.2, ['actress:1'], false],
      ['XYZ-005', 3.1, [], false],
      ['DEF-009', 1.1, [], false],
    ])
    expect(picks({ muted: ['actress:1'] })).toEqual([
      ['ABC-004', 29.5, ['series:10'], false],
      ['XYZ-005', 3.1, [], false],
      ['ABC-010', 2.2, [], false],
      ['DEF-009', 1.1, [], false],
    ])
    expect(picks({ since: '2025-01-01', scoreAll: true, seen: { seenDate: '2025-01-15', seenCodes: ['QQQ-006'] } })).toEqual([
      ['ABC-004', 45.3, ['series:10', 'actress:1'], false],
      ['XYZ-005', 3.1, [], true],
      ['QQQ-006', 0, [], false],
    ])
    expect(picks({ upcoming: true, limit: 2 })).toEqual([
      ['ABC-004', 45.3, ['series:10', 'actress:1'], false],
      ['ABC-010', 17.2, ['actress:1'], false],
    ])
  })

  it('씨앗이 없으면 요약도 추천도 비었다', () => {
    expect(q.taste(req({ seeds: [] })).value).toEqual({ profile: [], picks: [], seeds: { works: 0, rated: 1, played: 0, favorites: 0 } })
  })
})
