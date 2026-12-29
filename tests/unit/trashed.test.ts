// 보고 버림 기억 (main의 videos/trashed.ts, 소유자 요청 2026-12-25): 휴지통으로 보낸 작품을 남기고, 추천에서 빼고,
// 보고 평점 없이 버린 작품의 배우·시리즈는 취향에서 조금만 깎는다. 휴지통은 가짜이고 가짜 파일은 tests/.tmp에만 만든다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { DISLIKE_MAX, DISLIKE_WEIGHT, FAVORITE_WEIGHT } from '@shared/taste'
import type { LibraryEntry, TasteOptions } from '@shared/types'
import type { TrashedEntry, VideoFile } from '@shared/videoTypes'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'
import { tasteRequest } from '../../src/main/taste'
import { cleanTrashed, trashedWorks } from '../../src/main/videos/trashed'
import { trashedBadge } from '../../src/renderer/src/videoFormat'
import { openFakeCatalog } from './catalogFixture'
import { setup, touch } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const saved = (videosDir: string): Record<string, TrashedEntry> => {
  const file = path.join(videosDir, 'trashed.json')
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, TrashedEntry>) : {}
}

describe('버린 작품을 남긴다', () => {
  it('그 작품의 파일이 모두 휴지통으로 간 때만, 그때 가장 높은 평점과 함께 남긴다', async () => {
    const t = await setup('trashed-keep', (lib) => {
      touch(lib, 'A/SSIS-001ㅁㅁ.mp4', 8)
      touch(lib, 'B/SSIS-001.mkv', 9)
      touch(lib, 'A/SSIS-002.mp4', 9)
      touch(lib, '이름만.mp4', 7)
    })
    try {
      const bin = fakeTrash(t.dir)
      // 사본 하나만 보내면 아직 가지고 있다
      await t.svc.trash({ ids: [t.at('B/SSIS-001.mkv').id] }, bin.trashItem)
      expect(t.svc.listing().trashed).toEqual({})
      const before = Date.now()
      await t.svc.trash({ ids: [t.at('A/SSIS-001ㅁㅁ.mp4').id, t.at('이름만.mp4').id] }, bin.trashItem)
      const now = t.svc.listing().trashed!
      expect(Object.keys(now)).toEqual(['SSIS-001'])
      expect(now['SSIS-001'].rating).toBe(2)
      expect(now['SSIS-001'].at).toBeGreaterThanOrEqual(before)
      t.svc.flush()
      expect(saved(t.videosDir)).toEqual(now)
    } finally {
      await t.svc.close()
    }
  })

  it('휴지통에 넣지 못한 작품은 남기지 않고, 다시 가진 작품은 버린 것으로 보이지 않는다 (기록은 그대로)', async () => {
    const t = await setup('trashed-back', (lib) => {
      touch(lib, 'A/SSIS-001.mp4', 8)
      touch(lib, 'A/SSIS-002.mp4', 9)
    })
    try {
      const fail = fakeTrash(t.dir, (p) => p.includes('SSIS-002'))
      await t.svc.trash({ ids: [t.at('A/SSIS-001.mp4').id, t.at('A/SSIS-002.mp4').id] }, fail.trashItem)
      expect(Object.keys(t.svc.listing().trashed!)).toEqual(['SSIS-001'])
      // 되살림
      touch(t.lib, 'A/SSIS-001.mp4', 8)
      await t.svc.scan()
      expect(t.svc.listing().trashed).toEqual({})
      t.svc.flush()
      expect(Object.keys(saved(t.videosDir))).toEqual(['SSIS-001'])
    } finally {
      await t.svc.close()
    }
  })

  it('손으로 고친 기록은 모양이 맞는 것만 읽는다', () => {
    expect(cleanTrashed({ 'A-1': { at: 5, rating: 3 }, 'A-2': { at: 5, rating: 9 }, 'A-3': { at: 'x' }, 'A-4': null, 'A-5': { at: 7 } })).toEqual({
      'A-1': { at: 5, rating: 3 },
      'A-2': { at: 5, rating: 0 },
      'A-5': { at: 7, rating: 0 },
    })
    for (const bad of [null, [], 'x', undefined]) expect(cleanTrashed(bad)).toEqual({})
    expect(trashedWorks([{ kind: 'none', code: null } as VideoFile], { 'A-1': { at: 5, rating: 0 } })).toEqual({ 'A-1': { at: 5, rating: 0 } })
  })
})

describe('버린 작품과 추천', () => {
  const file = (code: string, name = `${code}.mp4`) => ({ kind: 'catalog', code, name }) as VideoFile
  const opts: TasteOptions = { mode: 'all', period: 'all', upcoming: false, showViewed: false }
  const works = { 'BAD-001': { at: 1, rating: 0 }, 'BAD-002': { at: 1, rating: 2 }, 'BAD-003': { at: 1, rating: 0 }, 'OWN-001': { at: 1, rating: 0 } }
  const played = { 'BAD-001': { at: 1, count: 1 }, 'BAD-002': { at: 1, count: 1 }, 'OWN-001': { at: 1, count: 1 } }
  const request = (o: Partial<TasteOptions> = {}, useTaste = true, library: LibraryEntry[] = []) =>
    tasteRequest([file('OWN-001')], played, library, [], { ...opts, ...o }, [], null, { trashed: { works, useTaste } })

  it('추천에서 빼고 "본 작품도"를 켜면 다시 넣는다. 다시 가진 작품은 버린 것이 아니다', () => {
    expect(request().exclude).toEqual(['BAD-001', 'BAD-002', 'BAD-003'])
    expect(request({ owned: 'all' }).exclude).toEqual(['BAD-001', 'BAD-002', 'BAD-003'])
    expect(request({ showViewed: true }).exclude).toEqual([])
  })

  it('보고 평점 없이 버린 것만 취향에서 깎고, 설정을 끄면 깎지 않는다', () => {
    expect(request().disliked).toEqual(['BAD-001'])
    expect(request({ showViewed: true }).disliked).toEqual(['BAD-001'])
    expect(request({}, false)).not.toHaveProperty('disliked')
    // 즐겨찾기한 작품은 싫어한 것이 아니다
    const fav = { code: 'BAD-001', favorite: true, checked: false } as LibraryEntry
    const r = request({}, true, [fav])
    expect(r).not.toHaveProperty('disliked')
    expect(r.seeds).toContainEqual({ code: 'BAD-001', weight: FAVORITE_WEIGHT })
    expect(defaultSettings('x').trashedTaste).toBe(true)
    expect(sanitizeSettings({ trashedTaste: false }, defaultSettings('x')).trashedTaste).toBe(false)
  })

  it('있는 취향의 무게를 절반까지만 깎고, 가지지 않은 배우의 점수를 새로 만들지 않는다', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-14'))
    const { q, close } = openFakeCatalog(tmpDir('trashed-taste-'))
    try {
      q.setOwned(['ABC-001', 'ABC-002'])
      const input = (disliked?: string[]): TasteRequest => ({
        seeds: [
          { code: 'ABC-001', weight: 1 },
          { code: 'ABC-002', weight: 1 },
        ],
        exclude: [],
        muted: [],
        since: null,
        upcoming: true,
        counts: { rated: 0, played: 0, favorites: 0 },
        owned: 'all',
        ...(disliked ? { disliked } : {}),
      })
      const part = (code: string, id: number, disliked?: string[]) => q.tasteScore(input(disliked), id)?.parts.find((p) => p.entries[0].kind === code)?.score ?? 0
      // 배우 1의 무게 합 2 → 버린 한 편마다 0.5, 여러 편이어도 절반까지
      const cap = (sum: number) => 40 * (1 - Math.exp(-sum / 15))
      expect(part('actress', 4)).toBeCloseTo(cap(2), 10)
      expect(part('actress', 4, ['ABC-010'])).toBeCloseTo(cap(2 - DISLIKE_WEIGHT), 10)
      expect(part('actress', 4, ['ABC-010', 'ABC-004', 'ABC-001D', 'TKABC-004', 'MISSING-1'])).toBeCloseTo(cap(2 * DISLIKE_MAX), 10)
      // 다른 배우를 버린 것은 이 배우와 상관없고, 취향에 없던 배우는 그대로 0
      expect(part('actress', 4, ['XYZ-005'])).toBeCloseTo(cap(2), 10)
      expect(part('actress', 5, ['XYZ-005'])).toBe(0)
      // 작품 수·주제어는 가진 작품만 센다
      const profile = (d?: string[]) => q.taste(input(d)).value.profile.map((e) => [e.kind, e.name, e.works])
      expect(profile(['ABC-010'])).toEqual(profile())
    } finally {
      close()
    }
  })
})

describe('카드 표시', () => {
  it('재생한 적이 있으면 "보고 버림", 없으면 "버림"', () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-25T12:00:00'))
    const at = Date.parse('2026-12-22T12:00:00')
    expect(trashedBadge(at, { at, count: 2 })).toEqual({ text: '보고 버림', title: '휴지통으로 보냄 3일 전 · 마지막 재생 3일 전 · 2번' })
    expect(trashedBadge(at, undefined)).toEqual({ text: '버림', title: '휴지통으로 보냄 3일 전 · 재생 기록 없음' })
  })
})
