// 내 취향 추천·다시 볼 것: 무게 계산, 입력 만들기, 한정판 알아보기, 작은 가짜 작품 데이터로 고르기.
// 실제 데이터로 고르는 결과는 tests/live/taste.live.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FAVORITE_WEIGHT, rewatchScore, seedWeight } from '@shared/taste'
import type { HistoryEntry, LibraryEntry } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import type { CatalogQueries } from '../../src/main/catalog/queries'
import { isLimitedEdition } from '../../src/main/catalog/query/taste'
import { defaultSettings, isTasteKey, sanitizeSettings } from '../../src/main/settings'
import { cleanPicksState, cleanTasteOptions, tasteRequest } from '../../src/main/taste'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

const DAY = 24 * 3600_000

const file = (code: string | null, name: string, extra: Partial<VideoFile> = {}): VideoFile => ({
  id: name,
  root: 'r',
  rel: name,
  name,
  dir: '',
  size: 1,
  mtime: 0,
  kind: code ? 'catalog' : 'none',
  code,
  how: 'name',
  part: null,
  subs: 0,
  dvd: false,
  review: null,
  ...extra,
})

const lib = (code: string, patch: Partial<LibraryEntry>): LibraryEntry => ({
  code,
  favorite: false,
  checked: false,
  note: '',
  title: null,
  page: null,
  addedAt: 0,
  updatedAt: 0,
  ...patch,
})

describe('취향 무게', () => {
  it('평점이 높을수록, 재생이 많을수록, 즐겨찾기면 무겁다', () => {
    expect(seedWeight(0, 0, false)).toBe(1)
    expect(seedWeight(4, 0, false)).toBe(9)
    expect(seedWeight(2, 3, false)).toBeGreaterThan(seedWeight(2, 0, false))
    expect(seedWeight(0, 0, true)).toBe(1 + FAVORITE_WEIGHT)
  })

  it('다시 볼 만한 정도: 좋아한다는 표시가 없으면 0, 최근에 본 것은 거의 0, 평점이 높을수록 크다', () => {
    const now = 1_000 * DAY
    expect(rewatchScore(0, 1, null, now)).toBe(0)
    expect(rewatchScore(0, 2, null, now)).toBeGreaterThan(0)
    expect(rewatchScore(3, 0, now - 3 * DAY, now)).toBeLessThan(rewatchScore(3, 0, null, now) * 0.05)
    expect(rewatchScore(4, 0, null, now)).toBeGreaterThan(rewatchScore(2, 0, null, now))
    // 오래 안 본 것일수록 크다 (넉 달 넘게 지나면 다 찬다)
    expect(rewatchScore(3, 0, now - 60 * DAY, now)).toBeLessThan(rewatchScore(3, 0, now - 200 * DAY, now))
    expect(rewatchScore(3, 0, now - 200 * DAY, now)).toBe(rewatchScore(3, 0, null, now))
  })
})

describe('취향 추천 입력', () => {
  const files = [file('ABC-001', 'ABC-001ㅁㅁㅁ.mp4'), file('ABC-001', 'ABC-001.mkv'), file('ABC-002', 'ABC-002.mp4'), file(null, '이름만ㅁㅁ.mp4')]
  const library = [lib('FAV-001', { favorite: true }), lib('ABC-002', { favorite: true }), lib('CHK-001', { checked: true })]
  const history: HistoryEntry[] = [{ code: 'SEE-001', at: 1, title: null }]

  it('품번마다 가장 높은 평점·재생 횟수·즐겨찾기로 무게를 매기고, 가지지 않은 즐겨찾기도 넣는다', () => {
    const r = tasteRequest(files, { 'ABC-002': { at: 1, count: 3 } }, library, history, { mode: 'all', period: 'all', upcoming: false, showViewed: false }, ['actress:1'])
    const w = new Map(r.seeds.map((s) => [s.code, s.weight]))
    expect(w.get('ABC-001')).toBe(seedWeight(3, 0, false))
    expect(w.get('ABC-002')).toBe(seedWeight(0, 3, true))
    expect(w.get('FAV-001')).toBe(FAVORITE_WEIGHT)
    expect(r.seeds).toHaveLength(3)
    expect(r.counts).toEqual({ rated: 1, played: 1, favorites: 2 })
    // 확인 완료·즐겨찾기·본 작품은 추천하지 않는다
    expect(new Set(r.exclude)).toEqual(new Set(['FAV-001', 'ABC-002', 'CHK-001', 'SEE-001']))
    expect(r.muted).toEqual(['actress:1'])
    expect(r.since).toBeNull()
  })

  it('본 작품도 보기, 기간', () => {
    const r = tasteRequest(files, {}, library, history, { mode: 'all', period: '1y', upcoming: true, showViewed: true }, [])
    expect(r.exclude).not.toContain('SEE-001')
    expect(r.upcoming).toBe(true)
    expect(r.since).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(Date.now() - Date.parse(r.since!)).toBeGreaterThan(360 * DAY)
  })

  it('뺀 것의 열쇠만 설정에 남긴다', () => {
    expect(isTasteKey('actress:12')).toBe(true)
    expect(isTasteKey('title:同窓会')).toBe(true)
    expect(isTasteKey('title:a b')).toBe(false)
    expect(isTasteKey('code:1')).toBe(false)
    const s = sanitizeSettings({ tasteMuted: ['genre:3', 'genre:3', 'bad', 7, 'series:9'] }, defaultSettings('x'))
    expect(s.tasteMuted).toEqual(['genre:3', 'series:9'])
  })

  it('한정판·특전판을 알아본다', () => {
    expect(isLimitedEdition('MXGS-1450D', '【FANZA限定】性生活に満足できない若妻')).toBe(true)
    expect(isLimitedEdition('START-498V', '【特典版】ハプバーで')).toBe(true)
    expect(isLimitedEdition('D7YMDD502', 'シロウト観察')).toBe(true)
    expect(isLimitedEdition('DKMIMK-267', '【数量限定】カラミざかり')).toBe(true)
    expect(isLimitedEdition('SSIS-001', '【VR】禁欲の果てに')).toBe(false)
    expect(isLimitedEdition('SSIS-001', '禁欲の果てに')).toBe(false)
  })
})

describe('취향 추천 고르기 (가짜 작품 데이터)', () => {
  let q: CatalogQueries
  let close: () => void

  beforeAll(() => {
    ;({ q, close } = openFakeCatalog(tmpDir('taste-')))
  })

  afterAll(() => {
    close?.()
    cleanTmp()
  })

  const req = (patch: Partial<Parameters<CatalogQueries['taste']>[0]> = {}) => ({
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

  it('좋아하는 배우·시리즈 작품을 먼저, 가진 작품과 그 한정판은 빼고, 다른 판끼리는 하나만', () => {
    q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
    const r = q.taste(req()).value
    const codes = r.picks.map((p) => p.work.code)
    expect(codes[0]).toBe('ABC-004')
    expect(codes).toContain('XYZ-005')
    expect(codes).not.toContain('ABC-001')
    expect(codes).not.toContain('ABC-001D')
    expect(codes).not.toContain('TKABC-004')
    // 아무것도 겹치지 않는 작품은 나오지 않는다
    expect(codes).not.toContain('QQQ-006')
    // 까닭: 배우·시리즈
    expect(r.picks[0].reasons.map((e) => e.kind)).toEqual(expect.arrayContaining(['actress', 'series']))
    // 취향 요약
    expect(r.profile.find((e) => e.kind === 'actress')).toMatchObject({ id: 1, works: 2, weight: 1 })
    expect(r.seeds).toEqual({ works: 3, rated: 1, played: 0, favorites: 0 })
  })

  it('뺀 것·뺄 품번·기간', () => {
    const muted = q.taste(req({ muted: ['actress:1', 'series:10'] })).value
    expect(muted.profile.some((e) => e.kind === 'actress' && e.id === 1)).toBe(false)
    expect(muted.picks.find((p) => p.work.code === 'ABC-004')?.reasons.some((e) => e.kind === 'actress' || e.kind === 'series') ?? false).toBe(false)
    const excluded = q.taste(req({ exclude: ['ABC-004'] })).value
    // 뺀 작품의 한정판이 대신 나오지 않는다
    expect(excluded.picks.map((p) => p.work.code)).not.toContain('ABC-004')
    expect(excluded.picks.map((p) => p.work.code)).not.toContain('TKABC-004')
    expect(excluded.picks.map((p) => p.work.code)).toContain('XYZ-005')
    const recent = q.taste(req({ since: '2025-01-01' })).value
    expect(recent.picks.every((p) => (p.work.date ?? '') >= '2025-01-01')).toBe(true)
    expect(recent.picks.map((p) => p.work.code)).not.toContain('ABC-010')
  })

  it('새 작품: 기간 안의 작품을 모두 채점하고(겹치는 것이 없어도 맨 뒤에), 마지막으로 본 뒤 들어온 것에 표시', () => {
    const all = q.taste(req({ since: '2025-01-01', scoreAll: true })).value
    const codes = all.picks.map((p) => p.work.code)
    // 취향 위쪽에서 모으면 빠지는 작품(겹치는 것 없음)도 맨 뒤에 나온다
    expect(codes[codes.length - 1]).toBe('QQQ-006')
    expect(codes[0]).toBe('ABC-004')
    expect(all.picks.some((p) => p.fresh)).toBe(false)
    const seen = q.taste(req({ since: '2025-01-01', scoreAll: true, seen: { seenDate: '2025-01-15', seenCodes: ['QQQ-006'] } })).value
    expect(seen.picks.filter((p) => p.fresh).map((p) => p.work.code)).toEqual(['XYZ-005'])
    expect(q.upcomingCodes('2025-01-15').sort()).toEqual(['QQQ-006', 'XYZ-005'])
  })
})

describe('새 작품 조건', () => {
  it('새 작품은 2주·1개월·3개월만, 나머지는 1개월로', () => {
    expect(cleanTasteOptions({ mode: 'fresh', period: 'all', upcoming: true })).toEqual({ mode: 'fresh', period: '1m', upcoming: true, showViewed: false })
    expect(cleanTasteOptions({ mode: 'fresh', period: '2w' }).period).toBe('2w')
    expect(cleanTasteOptions({ mode: 'all', period: '2w' }).period).toBe('all')
    expect(cleanTasteOptions(null)).toEqual({ mode: 'all', period: 'all', upcoming: false, showViewed: false })
    const r = tasteRequest([], {}, [], [], { mode: 'fresh', period: '2w', upcoming: true, showViewed: false }, [], { seenDate: '2025-01-01', seenCodes: [] })
    expect(r.scoreAll).toBe(true)
    expect(r.seen?.seenDate).toBe('2025-01-01')
    expect(Date.now() - Date.parse(r.since!)).toBeLessThan(16 * DAY)
  })

  it('본 상태 파일은 모양이 틀리면 안 본 것으로', () => {
    expect(cleanPicksState({ seen: { seenDate: '2025-01-01', seenCodes: ['A-1', 3] } })).toEqual({ seen: { seenDate: '2025-01-01', seenCodes: ['A-1'] } })
    expect(cleanPicksState({ seen: { seenDate: 'yesterday' } })).toEqual({ seen: null })
    expect(cleanPicksState(null)).toEqual({ seen: null })
  })
})
