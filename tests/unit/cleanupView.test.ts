// 내 영상 › 정리 후보의 계산 (cleanupView.ts, 소유자 요청 2026-12-25): 누가 후보인지, 취향 낮고 큰 순, 되살린 조건, 카드 글.
// 가진 작품의 취향 점수(TasteQueries.ownedScores)도 여기서 뷰어 점수와 같은지 본다.
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { PlayEntry, VideoFile } from '@shared/videoTypes'
import type { TasteRequest } from '../../src/main/catalog/query/taste'
import { arrivedAt, cleanupCodes, cleanupNote, DEFAULT_CLEANUP, monthsAgo, restoredCleanup, sortCleanup } from '../../src/renderer/src/cleanupView'
import type { Owned } from '../../src/renderer/src/videoFormat'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'
import { file } from './viewFixture'

afterAll(cleanTmp)

const GB = 1024 ** 3
const now = Date.parse('2026-12-25T12:00:00Z')
const ago = (days: number) => now - days * 86_400_000
const work = (code: string, files: Partial<VideoFile>[], online = true): [string, Owned] => [
  code,
  { files: files.map((p, i) => file(p.name ?? `${code}-${i}.mp4`, { code, mtime: ago(800), firstSeen: 0, ...p })), online },
]

describe('정리 후보 고르기', () => {
  const owned = new Map([
    work('OLD-001', [{}]),
    work('RATED-001', [{ name: 'RATED-001ㅁ.mp4' }, {}]),
    work('PLAYED-001', [{}]),
    work('FAV-001', [{}]),
    work('KEEP-001', [{}]),
    work('NEW-001', [{ mtime: ago(100) }]),
    // 오래된 파일이지만 얼마 전에 복사해 왔다
    work('COPY-001', [{ firstSeen: ago(3) }]),
    work('PART-001', [{}, { mtime: ago(10) }]),
    work('OFF-001', [{}], false),
  ])
  const played = new Map<string, PlayEntry>([['PLAYED-001', { at: 0, count: 1 }]])
  const library = new Map([
    ['FAV-001', { favorite: true, checked: false }],
    ['KEEP-001', { favorite: false, checked: true }],
    ['OLD-001', { favorite: false, checked: false }],
  ])

  it('평점·재생 기록·즐겨찾기·확인 완료가 없고 받은 지 오래된 것만', () => {
    expect(cleanupCodes(owned, played, library, { months: 12, online: true }, now)).toEqual(['OLD-001'])
    expect(cleanupCodes(owned, played, library, { months: 12, online: false }, now)).toEqual(['OLD-001', 'OFF-001'])
    expect(cleanupCodes(owned, played, library, { months: 3, online: true }, now)).toEqual(['OLD-001', 'NEW-001'])
    expect(cleanupCodes(owned, played, library, { months: 36, online: true }, now)).toEqual([])
    expect(arrivedAt(owned.get('COPY-001')!)).toBe(ago(3))
  })
})

describe('정리 후보 순서', () => {
  const owned = new Map([
    work('A-1', [{ size: 10 * GB, mtime: ago(500) }]),
    work('B-2', [{ size: 1 * GB, mtime: ago(900) }]),
    work('C-3', [{ size: 5 * GB }, { size: 5 * GB }]),
    work('D-4', [{ size: 2 * GB, mtime: ago(700) }]),
  ])
  const codes = [...owned.keys()]
  const scores = { 'A-1': 90, 'B-2': 5, 'C-3': 10 }

  it('취향이 낮고 큰 것부터, 점수를 모르면 가운데, 같으면 큰 것부터', () => {
    expect(sortCleanup(codes, owned, scores, 'mix')).toEqual(['C-3', 'A-1', 'D-4', 'B-2'])
    // 점수가 없으면(작품 데이터 없음) 큰 순과 같다
    expect(sortCleanup(codes, owned, null, 'mix')).toEqual(['A-1', 'C-3', 'D-4', 'B-2'])
  })

  it('취향 낮은 순(모르는 것은 끝), 큰 순, 오래된 순', () => {
    expect(sortCleanup(codes, owned, scores, 'taste')).toEqual(['B-2', 'C-3', 'A-1', 'D-4'])
    expect(sortCleanup(codes, owned, scores, 'size')).toEqual(['A-1', 'C-3', 'D-4', 'B-2'])
    expect(sortCleanup(codes, owned, scores, 'old')).toEqual(['B-2', 'C-3', 'D-4', 'A-1'])
    expect(sortCleanup([], owned, scores, 'mix')).toEqual([])
  })
})

describe('정리 후보 글과 기억', () => {
  it('받은 지 얼마나 됐는지와 점수·크기', () => {
    expect(monthsAgo(ago(10), now)).toBe('이번 달')
    expect(monthsAgo(ago(100), now)).toBe('3개월 전')
    expect(monthsAgo(ago(366), now)).toBe('1년 전')
    expect(monthsAgo(ago(900), now)).toBe('2년 5개월 전')
    const o = work('A-1', [{ size: 2 * GB, mtime: ago(900) }])[1]
    expect(cleanupNote(o, 12.4, now)).toBe('취향 12 · 2.00 GB · 2년 5개월 전에 받음')
    expect(cleanupNote(o, undefined, now)).toBe('2.00 GB · 2년 5개월 전에 받음')
  })

  it('모르는 값은 기본값으로 되살린다', () => {
    expect(restoredCleanup({ months: 24, online: false, sort: 'old' })).toEqual({ months: 24, online: false, sort: 'old' })
    expect(restoredCleanup({ months: 5, online: 'x', sort: 'bad' })).toEqual(DEFAULT_CLEANUP)
    for (const bad of [null, [], 'x', 3]) expect(restoredCleanup(bad)).toEqual(DEFAULT_CLEANUP)
  })
})

describe('가진 작품의 취향 점수', () => {
  it('뷰어 점수와 같고(자기 기여는 뺀다), 데이터에 없는 품번은 빠지며, 같은 입력이면 다시 계산하지 않는다', () => {
    const { q, close } = openFakeCatalog(tmpDir('owned-taste-'))
    try {
      q.setOwned(['ABC-001', 'ABC-002', 'XYZ-003'])
      const req: TasteRequest = {
        seeds: ['ABC-001', 'ABC-002', 'XYZ-003'].map((code) => ({ code, weight: 2 })),
        exclude: [],
        muted: [],
        since: null,
        upcoming: true,
        counts: { rated: 0, played: 0, favorites: 0 },
        owned: 'all',
      }
      const codes = ['ABC-001', 'XYZ-003', 'NONE-001']
      const scores = q.ownedTaste(req, codes)
      expect(Object.keys(scores).sort()).toEqual(['ABC-001', 'XYZ-003'])
      expect(scores['ABC-001']).toBeCloseTo(q.tasteScore(req, 1)!.score, 1)
      // 혼자뿐인 배우의 작품은 자기를 빼면 겹치는 것이 없다
      expect(scores['XYZ-003']).toBe(0)
      expect(q.ownedTaste(req, codes)).toBe(scores)
      expect(q.ownedTaste({ ...req, muted: ['actress:1'] }, codes)['ABC-001']).toBeLessThan(scores['ABC-001'])
    } finally {
      close()
      vi.restoreAllMocks()
    }
  })
})
