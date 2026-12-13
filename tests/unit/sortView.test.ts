// 내 영상 정렬 막대의 공용 도구 (sortView.ts): 오름/내림, 값 없는 것은 맨 끝, 화면마다 기억, 품번 없는 영상 순서.
import { describe, expect, it } from 'vitest'
import {
  byNumber,
  dirOfSort,
  flipDir,
  orderBy,
  parseSortPref,
  serializeSortPref,
  sortTiles,
  type SortPref,
  TILE_DEFAULT_DIR,
  TILE_SORTS,
  type TileSort,
} from '../../src/renderer/src/sortView'
import { file } from './viewFixture'

describe('orderBy', () => {
  const items = [
    { n: 'a', v: 3 as number | null },
    { n: 'b', v: null },
    { n: 'c', v: 1 },
    { n: 'd', v: null },
    { n: 'e', v: 2 },
  ]
  const names = (l: typeof items) => l.map((x) => x.n).join('')

  it('값 없는 것(null)은 오름이든 내림이든 맨 끝, 값 없는 것끼리는 들어온 순서', () => {
    expect(names(orderBy([...items], (x) => x.v, byNumber, 'asc'))).toBe('ceabd')
    expect(names(orderBy([...items], (x) => x.v, byNumber, 'desc'))).toBe('aecbd')
  })

  it('값이 같으면 두 번째 기준을 쓰고, 그것은 방향을 따르지 않는다', () => {
    const l = [
      { n: 'x', v: 1, t: 1 },
      { n: 'y', v: 1, t: 2 },
      { n: 'z', v: 0, t: 3 },
    ]
    const tie = (a: { t: number }, b: { t: number }) => b.t - a.t
    expect(orderBy([...l], (x) => x.v, byNumber, 'asc', tie).map((x) => x.n)).toEqual(['z', 'y', 'x'])
    expect(orderBy([...l], (x) => x.v, byNumber, 'desc', tie).map((x) => x.n)).toEqual(['y', 'x', 'z'])
  })

  it('받은 목록을 제자리에서 고치고 그 목록을 돌려준다', () => {
    const l = [2, 1]
    expect(orderBy(l, (x) => x, byNumber, 'asc')).toBe(l)
    expect(l).toEqual([1, 2])
  })
})

describe('화면마다 기억하는 순서와 방향', () => {
  const valid = ['a', 'b', 'c'] as const
  const defaults = { a: 'desc', b: 'asc', c: 'desc' } as const

  it('저장한 글을 읽고, 없거나 깨졌거나 모르는 값이면 기본값', () => {
    expect(parseSortPref(null, valid, 'a')).toEqual({ sort: 'a', dirs: {} })
    expect(parseSortPref('{깨짐', valid, 'b')).toEqual({ sort: 'b', dirs: {} })
    expect(parseSortPref(JSON.stringify({ sort: 'zzz', dirs: { a: 'up', q: 'asc', c: 'asc' } }), valid, 'a')).toEqual({ sort: 'a', dirs: { c: 'asc' } })
    expect(parseSortPref('5', valid, 'a')).toEqual({ sort: 'a', dirs: {} })
  })

  it('저장했다 읽으면 같고, 순서마다 방향은 따로 기억한다', () => {
    const p: SortPref<'a' | 'b' | 'c'> = { sort: 'c', dirs: { a: 'asc' } }
    expect(parseSortPref(serializeSortPref(p), valid, 'a')).toEqual(p)
    expect(dirOfSort(p, 'a', defaults)).toBe('asc')
    expect(dirOfSort(p, 'b', defaults)).toBe('asc')
    expect(dirOfSort(p, 'c', defaults)).toBe('desc')
    expect(flipDir('asc')).toBe('desc')
  })
})

describe('품번 없는 영상 순서', () => {
  const f = [
    file('b.mp4', { id: '1', code: null, mtime: 10, size: 5, kind: 'none' }),
    file('a.mp4', { id: '2', code: null, mtime: 30, size: 50, kind: 'none', name: 'aㅁㅁ.mp4' }),
    file('c.mp4', { id: '3', code: null, mtime: 20, size: 7, kind: 'none', name: 'cㅁ.mp4' }),
    file('d.mp4', { id: '4', code: null, mtime: 40, size: 1, kind: 'none' }),
  ]
  const ids = (sort: TileSort, dir = TILE_DEFAULT_DIR[sort]) =>
    sortTiles(
      [...f],
      sort,
      dir,
      () => '',
      () => false,
    )
      .map((x) => x.id)
      .join('')

  it('받은 순·큰 순·이름순', () => {
    expect(ids('added')).toBe('4231')
    expect(ids('added', 'asc')).toBe('1324')
    expect(ids('size')).toBe('2314')
    expect(ids('size', 'asc')).toBe('4132')
    expect(ids('name')).toBe('2134')
    expect(ids('name', 'desc')).toBe('4312')
  })

  it('평점순: 평점 없는 것은 어느 방향이든 맨 끝 (같으면 최근 것 먼저)', () => {
    expect(ids('rating')).toBe('2341')
    expect(ids('rating', 'asc')).toBe('3241')
  })

  it('폴더순: 데이터 밖 품번이 앞 (내림이면 뒤), 그다음 위치·이름', () => {
    const place = (x: { id: string }) => (x.id === '1' || x.id === '2' ? 'P1' : 'P2')
    const out = (x: { id: string }) => x.id === '4'
    const run = (dir: 'asc' | 'desc') =>
      sortTiles([...f], 'folder', dir, place, out)
        .map((x) => x.id)
        .join('')
    expect(run('asc')).toBe('4213')
    expect(run('desc')).toBe('3124')
  })

  it('길이순·최근 재생순: 모르는 것·안 본 것은 맨 끝, 무작위는 씨앗이 같으면 같은 순서', () => {
    const g = f.map((x, i) => ({ ...x, duration: [300, null, 100, 200][i] }))
    const run = (sort: TileSort, extra = {}) =>
      sortTiles(
        [...g],
        sort,
        TILE_DEFAULT_DIR[sort],
        () => '',
        () => false,
        extra,
      )
        .map((x) => x.id)
        .join('')
    expect(run('length')).toBe('143' + '2')
    const at: Record<string, number> = { '3': 5, '1': 9 }
    expect(run('recent', { lastPlayed: (x: { id: string }) => at[x.id] ?? null })).toBe('1342')
    expect(run('random', { seed: 7 })).toBe(run('random', { seed: 7 }))
    expect(new Set([1, 2, 3, 4, 5, 6].map((s) => run('random', { seed: s }))).size).toBeGreaterThan(1)
  })

  it('순서 목록과 처음 방향이 맞다', () => {
    expect([...TILE_SORTS].sort()).toEqual(Object.keys(TILE_DEFAULT_DIR).sort())
  })
})
