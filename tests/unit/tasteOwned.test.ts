import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { seedWeight } from '@shared/taste'
import type { LibraryEntry, TasteOptions } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { cleanTasteOptions, tasteRequest } from '../../src/main/taste'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

const req = (patch: Partial<TasteRequest> = {}): TasteRequest => ({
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
const file: VideoFile = {
  id: 'a',
  root: 'r',
  name: 'ABC-001ㅁㅁㅁ.mp4',
  rel: 'ABC-001ㅁㅁㅁ.mp4',
  dir: '',
  size: 1,
  mtime: 1,
  kind: 'catalog',
  code: 'ABC-001',
  how: 'name',
  part: null,
  subs: 0,
  dvd: false,
  review: null,
}
const entry = (code: string): LibraryEntry => ({ code, favorite: true, checked: true, note: '', title: null, page: null, addedAt: 1, updatedAt: 1 })

describe('보유 추천 입력', () => {
  it('가진 작품은 확인·즐겨찾기·뷰어 기록 때문에 빠지지 않고, 없는 작품의 제외는 유지한다', () => {
    for (const owned of ['have', 'all'] as const) {
      const opts: TasteOptions = { mode: 'all', period: 'all', upcoming: false, showViewed: false, owned }
      const r = tasteRequest([file], {}, [entry('ABC-001'), entry('ABC-001D'), entry('QQQ-006')], [{ code: 'ABC-001', at: 1, title: null }], opts, [])
      expect(r.owned).toBe(owned)
      expect(r.exclude).toEqual(['ABC-001D', 'QQQ-006'])
    }
    expect(cleanTasteOptions({ owned: 'unknown' }).owned).toBeUndefined()
    expect(cleanTasteOptions({ owned: 'have' }).owned).toBe('have')
    expect(tasteRequest([file], {}, [], [], cleanTasteOptions({}), []).owned).toBe('lack')
  })
})

describe('가진 작품은 자신을 빼고 채점한다', () => {
  let fixture: ReturnType<typeof openFakeCatalog>
  beforeAll(() => {
    const dir = tmpDir('taste-owned-')
    fixture = openFakeCatalog(dir)
    const db = new DatabaseSync(path.join(dir, 'catalog.db'))
    db.exec(
      "INSERT INTO genre (id, ja, works) VALUES (2, 'テストジャンル', 2), (3, 'ベスト・総集編', 1); INSERT INTO work_genre VALUES (1, 2), (2, 2), (3, 2), (6, 2), (1, 1), (1, 3); INSERT INTO director (id, kanji, works) VALUES (1, '監督', 2); INSERT INTO work_director VALUES (1, 1), (2, 1)",
    )
    db.close()
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-13T00:00:00Z'))
  })
  afterAll(() => {
    vi.restoreAllMocks()
    fixture?.close()
    cleanTmp()
  })

  it('없는 것만은 기존대로, 가진 것만과 전체는 실제 보유를 포함하고 보유 아닌 다른 판은 빼준다', () => {
    fixture.q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
    const have = fixture.q.taste(req({ owned: 'have', exclude: ['ABC-001D'] })).value
    expect(have.picks.map((p) => p.work.code).sort()).toEqual(['ABC-001', 'ABC-002', 'XYZ-003'])
    const all = fixture.q.taste(req({ owned: 'all' })).value.picks.map((p) => p.work.code)
    expect(all).toEqual(expect.arrayContaining(['ABC-001', 'ABC-002', 'XYZ-003', 'ABC-004']))
    expect(all).not.toContain('ABC-001D')
    expect(fixture.q.taste(req()).value.picks.map((p) => p.work.code)).not.toContain('ABC-001')
  })

  it('자신의 평점 무게는 자신의 점수에 보탬이 되지 않고, 씨앗을 정말 빼서 만든 결과와 같다', () => {
    const original = req({ owned: 'have', boosted: ['actress:1', 'genre:2', 'title:同窓会'] })
    fixture.q.setOwned(original.seeds.map((s) => s.code))
    const score = fixture.q.taste(original).value.picks.find((p) => p.work.code === 'ABC-001')!
    const heavier = fixture.q
      .taste({ ...original, seeds: original.seeds.map((s) => (s.code === 'ABC-001' ? { ...s, weight: 100 } : s)) })
      .value.picks.find((p) => p.work.code === 'ABC-001')!
    expect(heavier).toEqual(score)
    fixture.q.setOwned([])
    const explicit = fixture.q
      .taste({ ...original, owned: 'lack', seeds: original.seeds.filter((s) => s.code !== 'ABC-001'), only: [{ kind: 'title', id: null, name: '同窓会で再会した人妻' }] })
      .value.picks.find((p) => p.work.code === 'ABC-001')!
    expect(score.score).toBe(explicit.score)
    expect(score.reasons).toEqual(explicit.reasons)
    // 제목 주제어는 자기 것을 빼면 1편뿐이라 이유에서 사라지고, 장르/VR/총집편 비율도 다시 계산한다
    expect(score.reasons.some((e) => e.kind === 'title')).toBe(false)
  })

  it('보유한 다른 판·즐겨찾기한 다른 판도 자기 기여이므로 함께 뺀다', () => {
    fixture.q.setOwned(['ABC-001', 'ABC-001D', 'ABC-002'])
    const seeds = [
      { code: 'ABC-001', weight: 6 },
      { code: 'ABC-001D', weight: 9 },
      { code: 'ABC-002', weight: 4 },
    ]
    const actual = fixture.q.taste(req({ owned: 'have', seeds })).value.picks.find((p) => p.work.code === 'ABC-001')!
    fixture.q.setOwned([])
    const explicit = fixture.q
      .taste(req({ seeds: [seeds[2]], only: [{ kind: 'title', id: null, name: '同窓会で再会した人妻' }] }))
      .value.picks.find((p) => p.work.code === 'ABC-001')!
    expect(actual.score).toBe(explicit.score)
    expect(actual.reasons).toEqual(explicit.reasons)
    fixture.q.setOwned(['ABC-001'])
    const favoriteEdition = fixture.q.taste(req({ owned: 'have', seeds, exclude: ['ABC-001D'] })).value.picks.find((p) => p.work.code === 'ABC-001')!
    expect(favoriteEdition.score).toBe(explicit.score)
  })

  it('재생 무게의 소수를 빼도 장르 합이 정확히 3인 경계를 떨어뜨리지 않는다', () => {
    const seeds = [{ code: 'ABC-001', weight: seedWeight(0, 4, false) }, ...['ABC-002', 'XYZ-003', 'QQQ-006'].map((code) => ({ code, weight: 1 }))]
    fixture.q.setOwned(seeds.map((s) => s.code))
    const actual = fixture.q.taste(req({ owned: 'have', seeds, boosted: ['genre:2'] })).value.picks.find((p) => p.work.code === 'ABC-001')!
    fixture.q.setOwned([])
    const explicit = fixture.q
      .taste(req({ seeds: seeds.slice(1), boosted: ['genre:2'], only: [{ kind: 'title', id: null, name: '同窓会で再会した人妻' }] }))
      .value.picks.find((p) => p.work.code === 'ABC-001')!
    expect(actual.score).toBe(explicit.score)
  })

  it('씨앗이 자기 하나뿐이면 0점으로 남기고, 보유 조건에도 기간·숨기기를 적용한다', () => {
    fixture.q.setOwned(['XYZ-003'])
    const single = fixture.q.taste(req({ owned: 'have', seeds: [{ code: 'XYZ-003', weight: 100 }] })).value
    expect(single.picks).toHaveLength(1)
    expect(single.picks[0]).toMatchObject({ score: 0, reasons: [] })
    expect(single.seeds.works).toBe(1)
    expect(fixture.q.taste(req({ owned: 'have', since: '2025-01-01' })).value.picks).toEqual([])
    expect(fixture.q.taste(req({ owned: 'have', hidden: [{ kind: 'label', id: 2, name: 'label' }] })).value.picks).toEqual([])
    expect(fixture.q.taste(req({ owned: 'have', only: [{ kind: 'actress', id: 1, name: 'a' }] })).value.picks).toEqual([])
  })
})
