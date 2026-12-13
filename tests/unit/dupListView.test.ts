// 중복 탭에 보일 묶음 (dups.ts의 dupListView): 보기 거르기와 순서.
import { describe, expect, it } from 'vitest'
import type { VideoFile } from '@shared/videoTypes'
import { dupListView, type DupGroup } from '../../src/renderer/src/dups'
import { file } from './viewFixture'

const group = (key: string, code: string, sizes: number[], p: Partial<DupGroup> = {}, f: Partial<VideoFile> = {}): DupGroup => ({
  key,
  code,
  part: null,
  files: sizes.map((size, i) => file(`${key}-${i}.mp4`, { size, root: 'on', ...f })),
  signature: key,
  editions: false,
  sameSize: false,
  ...p,
})

// 확보 용량 = 크기 합 - 가장 큰 파일
const b2 = group('b2', 'ABC-2', [10, 4]) // 4
const b10 = group('b10', 'ABC-10', [5, 5, 6]) // 10
const same = group('same', '', [7, 7], { nocode: 'same' }) // 7
const similar = group('similar', '', [9, 3], { nocode: 'similar', noDefault: true }) // 3
const ed = group('ed', 'ABC-1', [3, 2], { editions: true }) // 2
const dvd = group('dvd', 'XYZ-1', [20, 1], {}, { dvd: true }) // 1
const off = group('off', 'XYZ-2', [50, 5], {}, { root: 'off' }) // 5
const all = [b2, b10, same, similar, ed, dvd, off]
const isOnline = (f: VideoFile) => f.root === 'on'
const keys = (list: DupGroup[]) => list.map((g) => g.key)

describe('중복 탭의 묶음', () => {
  it('확보 용량 순 (큰 것 먼저)', () => {
    expect(keys(dupListView(all, 'all', 'spare', isOnline))).toEqual(['b10', 'same', 'off', 'b2', 'similar', 'ed', 'dvd'])
  })

  it('품번순: 숫자는 크기대로, 품번 없는 영상은 뒤로(그 안에서는 확보 용량 순)', () => {
    expect(keys(dupListView(all, 'all', 'code', isOnline))).toEqual(['ed', 'b2', 'b10', 'dvd', 'off', 'same', 'similar'])
    // 품번이 같으면 확보 용량 순
    const b2big = group('b2big', 'ABC-2', [10, 9])
    expect(keys(dupListView([b2, b2big], 'all', 'code', isOnline))).toEqual(['b2big', 'b2'])
  })

  it('바로 정리할 수 있는 것: 모두 연결돼 있고 DVD가 없고 남길 파일을 고를 필요가 없는 묶음', () => {
    expect(keys(dupListView(all, 'ready', 'spare', isOnline))).toEqual(['b10', 'same', 'b2'])
  })

  it('판 다름 · 품번 없는 영상', () => {
    expect(keys(dupListView(all, 'editions', 'spare', isOnline))).toEqual(['ed'])
    expect(keys(dupListView(all, 'nocode', 'code', isOnline))).toEqual(['same', 'similar'])
  })

  it('받은 목록은 그대로 두고 새 배열을 준다', () => {
    const before = [...all]
    const out = dupListView(all, 'all', 'spare', isOnline)
    expect(out).not.toBe(all)
    expect(all).toEqual(before)
  })
})
