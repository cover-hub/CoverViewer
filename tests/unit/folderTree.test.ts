// 폴더별 보기의 폴더 나무 (folderTree.ts)와 폴더 안인지 (actressFolders.ts의 withinDir).
import { describe, expect, it } from 'vitest'
import { withinDir } from '../../src/renderer/src/actressFolders'
import { buildTree } from '../../src/renderer/src/folderTree'
import { file, root } from './viewFixture'

describe('폴더 나무', () => {
  it('영상 폴더마다 맨 위 마디 (영상이 없어도, 넣은 순서대로)', () => {
    const { tops, byKey } = buildTree([], [root('r2', { label: 'F' }), root('r1', { label: 'E' })])
    expect(tops.map((n) => [n.key, n.name, n.depth, n.count, n.bytes, n.children.length, n.parent])).toEqual([
      ['r2|', 'F', 0, 0, 0, 0, null],
      ['r1|', 'E', 0, 0, 0, 0, null],
    ])
    expect([...byKey.keys()]).toEqual(['r2|', 'r1|'])
  })

  it('폴더마다 하위 폴더까지 센 영상 수·크기, 이름순(숫자는 크기대로)', () => {
    const files = [
      file('top.mp4', { root: 'r1', dir: '', size: 1 }),
      file('x.mp4', { root: 'r1', dir: 'b\\x', size: 2 }),
      file('a.mp4', { root: 'r1', dir: 'a', size: 4 }),
      file('y.mp4', { root: 'r1', dir: 'a\\y', size: 8 }),
      file('10.mp4', { root: 'r1', dir: 'a\\10', size: 16 }),
      file('9.mp4', { root: 'r1', dir: 'a\\9', size: 32 }),
      // 빈 조각은 건너뛴다
      file('z.mp4', { root: 'r1', dir: 'a\\\\9\\', size: 64 }),
      // 목록에 없는 영상 폴더의 파일은 넣지 않는다
      file('gone.mp4', { root: 'gone', dir: 'a', size: 128 }),
    ]
    const { tops, byKey } = buildTree(files, [root('r1', { label: 'E' })])
    const top = tops[0]
    expect([top.count, top.bytes]).toEqual([7, 127])
    expect(top.children.map((n) => n.name)).toEqual(['a', 'b'])
    const a = byKey.get('r1|a')!
    expect([a.rel, a.depth, a.count, a.bytes, a.parent]).toEqual(['a', 1, 5, 124, top])
    expect(a.children.map((n) => n.name)).toEqual(['9', '10', 'y'])
    const nine = byKey.get('r1|a\\9')!
    expect([nine.rel, nine.depth, nine.count, nine.bytes, nine.parent]).toEqual(['a\\9', 2, 2, 96, a])
    expect(byKey.get('r1|b\\x')!.parent).toBe(byKey.get('r1|b'))
    expect(byKey.has('gone|')).toBe(false)
    expect(byKey.has('gone|a')).toBe(false)
    expect([...byKey.keys()].sort()).toEqual(['r1|', 'r1|a', 'r1|a\\10', 'r1|a\\9', 'r1|a\\y', 'r1|b', 'r1|b\\x'])
  })

  it('DVD는 그 DVD 폴더가 있는 폴더에 센다', () => {
    const { byKey } = buildTree([file('DVD1', { root: 'r1', dir: '모음\\DVD1\\VIDEO_TS', dvd: true, size: 5 })], [root('r1')])
    expect([...byKey.keys()]).toEqual(['r1|', 'r1|모음'])
    expect(byKey.get('r1|모음')!.count).toBe(1)
  })
})

describe('폴더 안인지', () => {
  it('그 폴더이거나 하위 폴더 (대소문자 구별, 이름이 이어지는 다른 폴더는 아님)', () => {
    expect(withinDir('배우\\A', '배우\\A')).toBe(true)
    expect(withinDir('배우\\A\\2024', '배우\\A')).toBe(true)
    expect(withinDir('배우\\AB', '배우\\A')).toBe(false)
    expect(withinDir('배우', '배우\\A')).toBe(false)
    expect(withinDir('배우\\a', '배우\\A')).toBe(false)
    // 맨 위('')는 맨 위 그 자체만 (하위 폴더 경로는 \로 시작하지 않는다)
    expect(withinDir('', '')).toBe(true)
    expect(withinDir('a', '')).toBe(false)
  })
})
