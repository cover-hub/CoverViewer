// 내 영상 › 한 편 뽑기의 계산 (pickOneView.ts): 조건 되살리기, 후보 모으기(연결됨·재생 안 함·길이·평점), 길이 모름 따로 세기, 다시 뽑기.
import { describe, expect, it } from 'vitest'
import { playKey, type PlayEntry, type VideoFile } from '@shared/videoTypes'
import type { Owned } from '../../src/renderer/src/videoFormat'
import { DEFAULT_PICK, pickFilePool, pickOne, pickPool, poolText, rateRangeText, restoredPickConditions, type PickConditions } from '../../src/renderer/src/pickOneView'
import { file } from './viewFixture'

const owned = (code: string, files: Partial<VideoFile>[], online = true): [string, Owned] => [
  code,
  { files: files.map((p, i) => file(`${code}-${i}.mp4`, { code, ...p })), online },
]
const map = new Map<string, Owned>([
  owned('SHORT-001', [{ duration: 40 * 60 }]),
  owned('LONG-002', [{ duration: 150 * 60, name: 'LONG-002ㅁㅁ.mp4' }]),
  owned('NOLEN-003', [{}]),
  owned('OFF-004', [{ duration: 30 * 60 }], false),
  owned('RATED-005', [{ duration: 50 * 60, name: 'RATED-005ㅁㅁㅁㅁ.mp4' }]),
  // 분할: 부마다 더한다 (30+35분)
  owned('PARTS-006', [
    { part: 1, duration: 30 * 60 },
    { part: 2, duration: 35 * 60 },
  ]),
])
const codes = [...map.keys()]
const played = new Map<string, PlayEntry>([['SHORT-001', { at: 1, count: 1 }]])
const online = () => true
const pool = (c: Partial<PickConditions>) => pickPool(codes, map, played, { ...DEFAULT_PICK, ...c }, online)

describe('조건 되살리기', () => {
  it('모르는 값은 기본값, 길이는 고르는 값만, 평점 범위가 뒤집혔으면 바로잡는다', () => {
    expect(restoredPickConditions(null)).toBe(DEFAULT_PICK)
    expect(restoredPickConditions({ online: false, unplayed: 'x', maxMinutes: 60, unknownLength: 'include', rateMin: 3, rateMax: 1 })).toStrictEqual({
      online: false,
      unplayed: true,
      maxMinutes: 60,
      unknownLength: 'include',
      rateMin: 1,
      rateMax: 3,
    })
    expect(restoredPickConditions({ maxMinutes: 61, rateMin: 7 }).maxMinutes).toBeNull()
    expect(restoredPickConditions({ maxMinutes: null }, { ...DEFAULT_PICK, maxMinutes: 60 }).maxMinutes).toBeNull()
  })
})

describe('후보 모으기', () => {
  it('연결된 것만·재생 안 한 것만 (기본)', () => {
    expect(pool({}).candidates).toStrictEqual(['LONG-002', 'NOLEN-003', 'RATED-005', 'PARTS-006'])
    expect(pool({ online: false, unplayed: false }).candidates).toHaveLength(6)
  })

  it('길이 n분 이하: 분할은 더하고, 길이를 모르는 작품은 따로 세어 빼거나 넣는다', () => {
    const skip = pool({ maxMinutes: 60, online: false, unplayed: false })
    expect(skip.candidates).toStrictEqual(['SHORT-001', 'OFF-004', 'RATED-005'])
    expect(skip.unknownLength).toBe(1)
    const include = pool({ maxMinutes: 90, unknownLength: 'include' })
    expect(include.candidates).toStrictEqual(['NOLEN-003', 'RATED-005', 'PARTS-006'])
    expect(include.unknownLength).toBe(1)
    // 길이 조건이 없으면 길이 모름은 세지 않는다
    expect(pool({}).unknownLength).toBe(0)
  })

  it('연결된 것만 볼 때 길이는 연결된 파일로 (빠진 드라이브의 완본은 쓰지 않는다)', () => {
    const mixed = new Map<string, Owned>([
      owned('MIX-007', [
        { root: 'off', duration: 200 * 60 },
        { part: 1, duration: 20 * 60 },
      ]),
    ])
    const isOnline = (f: VideoFile) => f.root !== 'off'
    expect(pickPool(['MIX-007'], mixed, new Map(), { ...DEFAULT_PICK, maxMinutes: 30 }, isOnline).candidates).toStrictEqual(['MIX-007'])
    expect(pickPool(['MIX-007'], mixed, new Map(), { ...DEFAULT_PICK, online: false, maxMinutes: 30 }, isOnline).candidates).toStrictEqual([])
  })

  it('평점 범위 (0 = 평점 없음)', () => {
    expect(pool({ rateMin: 2 }).candidates).toStrictEqual(['LONG-002', 'RATED-005'])
    expect(pool({ rateMin: 0, rateMax: 0 }).candidates).toStrictEqual(['NOLEN-003', 'PARTS-006'])
    expect(pool({ rateMin: 4, rateMax: 4 }).candidates).toStrictEqual(['RATED-005'])
  })
})

describe('한 편 뽑기', () => {
  it('무작위 값으로 하나, 없으면 null', () => {
    expect(pickOne([], 0.5)).toBeNull()
    expect(pickOne(['A', 'B', 'C'], 0)).toBe('A')
    expect(pickOne(['A', 'B', 'C'], 0.99)).toBe('C')
    expect(pickOne(['A', 'B', 'C'], 1)).toBe('C')
    expect(pickOne(['A', 'B', 'C'], Number.NaN)).toBe('A')
  })
  it('다시 뽑기는 방금 것을 빼고, 그것뿐이면 그대로', () => {
    for (let i = 0; i < 10; i++) expect(pickOne(['A', 'B'], i / 10, 'A')).toBe('B')
    expect(pickOne(['A'], 0.3, 'A')).toBe('A')
    expect(pickOne(['A', 'B'], 0, 'Z')).toBe('A')
  })
})

describe('안내 글', () => {
  it('후보 수와 길이 모름', () => {
    expect(poolText(pool({ maxMinutes: 60 }), { ...DEFAULT_PICK, maxMinutes: 60 })).toBe('조건에 맞는 작품 1편 (내 영상 6편 중) · 파일 길이를 아직 모르는 1편은 뺐습니다')
    expect(poolText(pool({}), DEFAULT_PICK)).toBe('조건에 맞는 작품 4편 (내 영상 6편 중)')
  })
  it('평점 범위', () => {
    expect(rateRangeText(0, 4)).toBe('평점 상관없음')
    expect(rateRangeText(0, 0)).toBe('평점 없음만')
    expect(rateRangeText(2, 4)).toBe('2점 이상')
    expect(rateRangeText(0, 2)).toBe('2점 이하 (평점 없음 포함)')
    expect(rateRangeText(3, 3)).toBe('3점만')
    expect(rateRangeText(1, 3)).toBe('1~3점')
  })
})

describe('품번 없는 영상에서 뽑기 (pickFilePool)', () => {
  const nc = (name: string, p: Partial<VideoFile> = {}) => file(name, { kind: 'none', code: null, ...p })
  const files = [nc('a.mp4', { duration: 600 }), nc('bㅁㅁ.mp4', { duration: 3600 }), nc('c.mp4', { duration: null }), nc('d.mp4', { root: 'off', duration: 60 })]
  const played = new Map<string, PlayEntry>([[playKey(files[0]), { at: 1, count: 1 }]])
  const online = (f: VideoFile) => f.root !== 'off'
  it('연결·안 봄·평점·길이를 파일마다 건다', () => {
    expect(pickFilePool(files, played, DEFAULT_PICK, online).candidates).toEqual([files[1].id, files[2].id])
    expect(pickFilePool(files, played, { ...DEFAULT_PICK, rateMin: 2 }, online).candidates).toEqual([files[1].id])
    const short = pickFilePool(files, new Map(), { ...DEFAULT_PICK, online: false, maxMinutes: 30 }, online)
    expect(short).toEqual({ candidates: [files[0].id, files[3].id], total: 4, unknownLength: 1 })
    expect(poolText(short, { ...DEFAULT_PICK, maxMinutes: 30 }, true)).toBe('조건에 맞는 영상 2개 (품번 없는 영상 4개 중) · 파일 길이를 아직 모르는 1개는 뺐습니다')
  })
})
