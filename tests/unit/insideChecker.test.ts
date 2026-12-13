// "이 파일이 그 폴더 안에 있는가" (qbit.ts의 isInside·insideChecker): 대소문자·구분자 처리가 옛 구현과 똑같은지, 폴더를 한 번만 resolve하는지.
// 경로 모듈을 넣을 수 있어서(path.win32) 리눅스에서도 Windows 경로 규칙을 시험한다. 파일은 만들지 않는다 (경로 계산만).
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { insideChecker, isInside } from '../../src/main/videos/qbit'
import { cleanTmp, tmpDir } from './tmp'
import { makeCatalog, makeService, touch } from './videoFixture'

afterEach(() => vi.restoreAllMocks())
afterAll(cleanTmp)

/** 고치기 전 isInside를 그대로 옮긴 기준 (파일마다 폴더도 resolve한다). 경로 모듈만 고를 수 있게 했다 */
function oldInside(p: typeof path, file: string, dir: string | null): boolean {
  if (!dir) return false
  const rel = p.relative(p.resolve(dir).toLowerCase(), p.resolve(file).toLowerCase())
  return !!rel && !rel.startsWith('..') && !p.isAbsolute(rel)
}

describe('isInside: 지금 동작', () => {
  it('이 시스템의 경로 규칙으로: 안, 같은 폴더, 이름만 비슷한 옆 폴더, 대소문자, 구분자, .. 이름', () => {
    const root = path.resolve('tests', '.tmp', 'inside-root')
    const j = (...s: string[]) => path.join(root, ...s)
    expect(isInside(j('a.mp4'), root)).toBe(true)
    expect(isInside(j('sub', 'b', 'c.mp4'), root)).toBe(true)
    expect(isInside(j('sub', '..', 'a.mp4'), root)).toBe(true)
    // 폴더 자신·위·이름만 비슷한 옆 폴더·다른 곳은 아니다
    expect(isInside(root, root)).toBe(false)
    expect(isInside(path.dirname(root), root)).toBe(false)
    expect(isInside(`${root}x`, root)).toBe(false)
    expect(isInside(path.join(`${root}x`, 'a.mp4'), root)).toBe(false)
    expect(isInside(j('..', 'a.mp4'), root)).toBe(false)
    expect(isInside(path.resolve('somewhere-else', 'a.mp4'), root)).toBe(false)
    // 폴더가 없으면 아니다
    expect(isInside(j('a.mp4'), null)).toBe(false)
    expect(isInside(j('a.mp4'), '')).toBe(false)
    // 대소문자는 무시한다 (두 쪽을 소문자로 바꿔 견준다)
    expect(isInside(j('SUB', 'A.MP4'), root.toUpperCase())).toBe(true)
    expect(isInside(j('sub', 'a.mp4'), root.toUpperCase())).toBe(true)
    // 끝의 구분자는 있어도 없어도 같다
    expect(isInside(j('a.mp4'), root + path.sep)).toBe(true)
    // 옛 구현의 버릇: 폴더 안 이름이 ..로 시작하면 안으로 보지 않는다
    expect(isInside(j('..hidden', 'a.mp4'), root)).toBe(false)
    expect(isInside(j('sub', '..hidden.mp4'), root)).toBe(true)
  })

  it('옛 구현과 견준다 (이 시스템의 경로 규칙, 기본 인수)', () => {
    for (const [file, dir] of pairs(path)) expect(isInside(file, dir), `${file} in ${dir}`).toBe(oldInside(path, file, dir))
  })
})

// ---------------------------------------------------------------------------------------------
// 고친 것: 경로 모듈 넣기, 폴더 한 번만 resolve
// ---------------------------------------------------------------------------------------------

/** 경로 모양이 다양한 폴더·파일 짝 (모든 폴더 × 모든 파일) */
function pairs(p: typeof path): [string, string | null][] {
  const w = p === path.win32
  const sep = w ? '\\' : '/'
  const base = w
    ? [
        'C:\\Users\\me\\Down',
        'c:\\users\\ME\\down\\',
        'C:\\',
        'C:',
        'D:\\영상',
        '\\\\nas\\share\\영상',
        '\\\\NAS\\Share',
        'C:\\Users\\me\\Down\\..\\Down',
        'C:/Users/me/Down',
        'C:\\Users\\me\\Down\\.',
        'C:\\한글 폴더 (2)',
      ]
    : ['/lib', '/LIB/', '/', '/lib/../lib', '/lib/.', '/한글 폴더 (2)', '/mnt/D/영상', '/lib/sub']
  const roots: (string | null)[] = [...base, null, '']
  const files = new Set<string>()
  for (const r of base) {
    const d = r.replace(/[\\/]+$/, '')
    for (const tail of [
      'a.mp4',
      'A.MP4',
      'sub/b.mp4',
      'sub\\b.mp4',
      '..\\x.mp4',
      '../x.mp4',
      '..hidden/a.mp4',
      'sub/..hidden.mp4',
      '.',
      '',
      'x',
      'sub/../a.mp4',
      '한글/영상.mp4',
      'a:b',
      'a.mp4/',
    ])
      files.add(`${d}${sep}${tail}`)
    files.add(r)
    files.add(r.toUpperCase())
    files.add(r.toLowerCase())
    files.add(`${d}x${sep}a.mp4`)
    files.add(`${d}${sep}`)
  }
  for (const f of w
    ? [
        'E:\\a.mp4',
        'e:a.mp4',
        '\\a.mp4',
        'a.mp4',
        'relative\\path.mp4',
        '\\\\other\\share\\a.mp4',
        '\\\\nas\\share\\영상\\z.mp4',
        'D:\\영상x\\a',
        'D:\\영상\\sub\\..\\a.mp4',
        '',
        'C:',
      ]
    : ['/other/a.mp4', 'relative/path.mp4', 'a.mp4', '', '/lib2/a.mp4'])
    files.add(f)
  const out: [string, string | null][] = []
  for (const r of roots) for (const f of files) out.push([f, r])
  return out
}

/** 시험마다 같은 난수 */
function lcg(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** 마음대로 이어 붙인 경로 (구분자·대소문자·..·.·빈 칸·드라이브가 섞인다) */
function fuzzPaths(p: typeof path, n: number, seed: number, heads?: string[]): string[] {
  const rnd = lcg(seed)
  const w = p === path.win32
  heads ??= w ? ['C:', 'c:', 'D:', '\\\\srv\\sh', '\\\\SRV\\SH', '', 'C:\\', '\\'] : ['', '/', '/a', '/A', '//x']
  const parts = ['a', 'A', 'b', 'ab', '..', '.', '', 'x y', '..x', '영상', '영상 (2)']
  const seps = w ? ['\\', '/', '\\\\'] : ['/', '//']
  const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]
  return Array.from({ length: n }, () => {
    const k = 1 + Math.floor(rnd() * 4)
    let s = pick(heads)
    for (let i = 0; i < k; i++) s += pick(seps) + pick(parts)
    return s
  })
}

describe('insideChecker', () => {
  for (const [name, p] of [
    ['posix', path.posix],
    ['win32', path.win32],
  ] as const) {
    it(`${name} 경로 규칙: 옛 구현과 모든 폴더 × 파일 짝에서 같은 답`, () => {
      const all = pairs(p)
      expect(all.length).toBeGreaterThan(1000)
      let inside = 0
      for (const [file, dir] of all) {
        const want = oldInside(p, file, dir)
        expect(insideChecker(dir, p)(file), `insideChecker ${file} in ${dir}`).toBe(want)
        expect(isInside(file, dir, p), `isInside ${file} in ${dir}`).toBe(want)
        if (want) inside++
      }
      // 시험이 한쪽 답만 만들지 않았다
      expect(inside).toBeGreaterThan(50)
      expect(inside).toBeLessThan(all.length - 50)
    })

    it(`${name} 경로 규칙: 마음대로 이어 붙인 경로 4000 × 40 짝도 같은 답`, () => {
      const files = fuzzPaths(p, 4000, 11)
      const roots = fuzzPaths(p, 40, 12)
      let inside = 0
      for (const root of roots) {
        const check = insideChecker(root, p)
        // root 아래로 이어 붙인 것도 섞는다 (안인 것이 나오게)
        const under = fuzzPaths(p, 200, 13, [root]).concat(fuzzPaths(p, 100, 14, [root.toUpperCase()]))
        for (const f of [...files, ...under]) {
          const want = oldInside(p, f, root)
          if (check(f) !== want) throw new Error(`${f} in ${root}: ${check(f)} (옛 구현 ${want})`)
          if (want) inside++
        }
      }
      expect(inside).toBeGreaterThan(300)
    })
  }

  it('win32: 대소문자·구분자·드라이브 (리눅스에서도 Windows 규칙으로)', () => {
    const w = path.win32
    const save = 'C:\\Users\\me\\OneDrive\\바탕 화면\\새 폴더 (2)'
    const inside = insideChecker(save, w)
    expect(inside('C:\\Users\\me\\OneDrive\\바탕 화면\\새 폴더 (2)\\a\\b.mp4')).toBe(true)
    expect(inside('c:/users/ME/onedrive/바탕 화면/새 폴더 (2)/a/b.mp4')).toBe(true)
    expect(inside('C:\\Users\\me\\OneDrive\\바탕 화면\\새 폴더 (2)')).toBe(false)
    expect(inside('C:\\Users\\me\\OneDrive\\바탕 화면\\새 폴더 (2)x\\b.mp4')).toBe(false)
    expect(inside('E:\\a.mp4')).toBe(false)
    expect(inside('C:\\x')).toBe(false)
    expect(insideChecker(null, w)('C:\\x')).toBe(false)
    expect(isInside('C:\\Users\\me\\OneDrive\\바탕 화면\\새 폴더 (2)\\a\\b.mp4', save, w)).toBe(true)
    expect(isInside('E:\\a.mp4', save, w)).toBe(false)
    // 드라이브 루트·UNC
    expect(insideChecker('D:\\', w)('d:\\영상\\a.mp4')).toBe(true)
    expect(insideChecker('\\\\nas\\share', w)('\\\\NAS\\SHARE\\영상\\a.mp4')).toBe(true)
    expect(insideChecker('\\\\nas\\share', w)('\\\\nas\\other\\a.mp4')).toBe(false)
  })

  it('폴더는 한 번만 resolve하고, 폴더 밖 파일은 파일마다 한 번만 resolve한다 (옛 구현은 파일마다 넷)', () => {
    for (const p of [path, path.win32]) {
      const w = p === path.win32
      const dir = w ? 'C:\\lib' : path.resolve('lib')
      const at = (root: string, i: number) => (w ? `${root}\\f${i}.mp4` : path.join(root, `f${i}.mp4`))
      const spy = vi.spyOn(p, 'resolve')
      // 만들 때 한 번 (없으면 resolve하지 않는다)
      const check = insideChecker(dir, p)
      expect(spy).toHaveBeenCalledTimes(1)
      spy.mockClear()
      insideChecker(null, p)
      expect(spy).not.toHaveBeenCalled()

      const outside = Array.from({ length: 500 }, (_, i) => at(w ? 'C:\\other' : path.resolve('other'), i))
      const inside = Array.from({ length: 500 }, (_, i) => at(dir, i))
      spy.mockClear()
      expect(outside.map((f) => check(f)).some(Boolean)).toBe(false)
      expect(spy).toHaveBeenCalledTimes(500)
      spy.mockClear()
      expect(inside.map((f) => check(f)).every(Boolean)).toBe(true)
      const insideCalls = spy.mock.calls.length
      spy.mockClear()
      inside.forEach((f) => oldInside(p, f, dir))
      const oldCalls = spy.mock.calls.length
      expect(oldCalls).toBe(4 * 500)
      // 안인 파일은 path.relative가 안에서 또 resolve한다. 그래도 옛 구현보다 적다
      expect(insideCalls).toBeLessThan(oldCalls)
      spy.mockRestore()
    }
  })
})

describe('listing의 torrent 표시', () => {
  it('qBittorrent 저장 폴더 안의 파일만 torrent다 (이름만 비슷한 옆 폴더·바깥은 아니다)', async () => {
    const dir = tmpDir('inside-listing-')
    const lib = path.join(dir, 'lib')
    for (const rel of ['dl/a.mp4', 'dl/sub/b.mp4', 'dl2/c.mp4', 'd.mp4', 'other/e.mp4']) touch(lib, rel)
    const svc = makeService(dir, {
      catalog: { isReady: true, busy: false, dbFile: makeCatalog(dir) },
      qbit: () => ({ save: path.join(lib, 'dl'), temp: null }),
    })
    try {
      await svc.addRoot(lib)
      await svc.scan()
      const torrent = Object.fromEntries(svc.listing().files.map((f) => [f.rel.split(path.sep).join('/'), f.torrent]))
      expect(torrent).toEqual({ 'dl/a.mp4': true, 'dl/sub/b.mp4': true, 'dl2/c.mp4': false, 'd.mp4': false, 'other/e.mp4': false })
    } finally {
      await svc.close()
    }
    // 저장 폴더를 모르면 모두 아니다
    const svc2 = makeService(dir, { catalog: { isReady: true, busy: false, dbFile: path.join(dir, 'catalog.db') }, qbit: () => ({ save: null, temp: null }) })
    try {
      expect(svc2.listing().files.some((f) => f.torrent)).toBe(false)
      expect(svc2.listing().files.length).toBe(5)
    } finally {
      await svc2.close()
    }
  })
})
