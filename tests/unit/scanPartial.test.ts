import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import { scanRoot } from '../../src/main/videos/scan'
import { setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'

afterEach(() => vi.restoreAllMocks())
afterAll(cleanTmp)

it('하위 폴더 읽기 실패를 결과에 남기고 정상 부분은 계속 훑는다', async () => {
  const t = await setup('partial-result', (lib) => {
    touch(lib, 'blocked/sub/SSIS-001.mp4')
    touch(lib, 'SSIS-002.mp4')
  })
  try {
    const real = fs.readdirSync
    vi.spyOn(fs, 'readdirSync').mockImplementation((p, options) => {
      if (String(p) === path.join(t.lib, 'blocked')) throw Error('합성 폴더 잠금')
      return real(p, options)
    })
    const result = scanRoot({ id: 'r1', path: t.lib, rules: {} }, null, { assigned: {} })
    expect(result.error).toContain('blocked')
    expect(result.failedDirs).toEqual(['blocked'])
    expect(result.files.map((f) => f.name)).toEqual(['SSIS-002.mp4'])
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})

it('못 읽은 하위 경로만 지난 목록을 유지하고 정상 완료로 알리지 않는다', async () => {
  const t = await setup('partial-index', (lib) => {
    touch(lib, 'blocked/sub/SSIS-001.mp4')
    touch(lib, 'blocked-other/SSIS-002.mp4')
    touch(lib, 'IPX-997.mp4')
  })
  try {
    const previous = t.at('blocked/sub/SSIS-001.mp4')
    const lastScan = t.svc.listing().roots[0].lastScan
    fs.unlinkSync(path.join(t.lib, 'blocked-other/SSIS-002.mp4'))
    fs.unlinkSync(path.join(t.lib, 'IPX-997.mp4'))
    touch(t.lib, 'ABP-721.mp4')
    const real = fs.readdirSync
    const blocked = vi.spyOn(fs, 'readdirSync').mockImplementation((p, options) => {
      if (String(p) === path.join(t.lib, 'blocked')) throw Error('합성 폴더 잠금')
      return real(p, options)
    })
    await t.svc.scan()
    expect(
      t
        .files()
        .map((f) => f.rel)
        .sort(),
    ).toEqual(['ABP-721.mp4', previous.rel].sort())
    expect(t.at('blocked/sub/SSIS-001.mp4')).toMatchObject({ id: previous.id, size: previous.size, mtime: previous.mtime })
    expect(t.svc.listing().roots[0]).toMatchObject({ lastScan, error: expect.stringContaining('blocked') })
    expect(t.svc.status().message).toContain('읽지 못')
    blocked.mockRestore()
    fs.unlinkSync(path.join(t.lib, previous.rel))
    await t.svc.scan()
    expect(t.files().map((f) => f.name)).toEqual(['ABP-721.mp4'])
    expect(t.svc.listing().roots[0].error).toBeNull()
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})

/** 그 경로의 statSync만 실패하게 한다 (목록 읽기는 된다) */
const failStat = (bad: (p: string) => boolean, code: string) => {
  const real = fs.statSync
  return vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
    if (bad(String(p))) throw Object.assign(new Error(`${code}: 합성 읽기 실패`), { code })
    return real(p, o)
  }) as typeof fs.statSync)
}

it('폴더는 읽혔는데 파일 정보만 못 읽으면 지난 항목을 지키고 정한 품번을 백업본으로 옮기지 않는다', async () => {
  const t = await setup('partial-file', (lib) => {
    touch(lib, 'a/movie.mp4', 7)
    touch(lib, 'b/gone.mp4', 3)
  })
  try {
    t.svc.assign([t.at('a/movie.mp4').id], 'SSIS-001', false)
    const previous = t.at('a/movie.mp4')
    expect(previous.code).toBe('SSIS-001')
    // 이름·크기가 같은 백업본이 나중에 생겼다 (정한 품번이 옮겨 갈 수 있는 자리)
    touch(t.lib, 'backup/movie.mp4', 7)
    fs.unlinkSync(path.join(t.lib, 'b/gone.mp4'))
    const stat = failStat((p) => p === path.join(t.lib, 'a', 'movie.mp4'), 'EIO')
    await t.svc.scan()
    stat.mockRestore()
    expect(t.at('a/movie.mp4')).toMatchObject({ id: previous.id, code: 'SSIS-001', how: 'assigned', size: 7 })
    expect(t.at('backup/movie.mp4').code).toBeNull()
    expect(t.files().map((f) => f.name)).not.toContain('gone.mp4')
    expect(t.svc.listing().roots[0]).toMatchObject({ error: expect.stringContaining('파일 1개의 정보를 읽지 못했습니다') })
    // 다시 읽히면 그대로 이어지고 오류가 풀린다
    await t.svc.scan()
    expect(t.at('a/movie.mp4').code).toBe('SSIS-001')
    expect(t.at('backup/movie.mp4').code).toBeNull()
    expect(t.svc.listing().roots[0].error).toBeNull()
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})

it('파일 하나가 늘 안 읽혀도 훑은 때를 남기고, 옮긴 다른 파일의 정한 품번은 따라간다', async () => {
  const t = await setup('partial-stuck', (lib) => {
    touch(lib, 'a/broken.mp4', 7)
    touch(lib, 'a/moved.mp4', 3)
  })
  try {
    t.svc.assign([t.at('a/moved.mp4').id], 'SSIS-001', false)
    const lastScan = t.svc.listing().roots[0].lastScan!
    fs.mkdirSync(path.join(t.lib, 'b'))
    fs.renameSync(path.join(t.lib, 'a/moved.mp4'), path.join(t.lib, 'b/moved.mp4'))
    await new Promise((r) => setTimeout(r, 5))
    const stat = failStat((p) => p.endsWith('broken.mp4'), 'EIO')
    await t.svc.scan()
    stat.mockRestore()
    expect(t.at('b/moved.mp4')).toMatchObject({ code: 'SSIS-001', how: 'assigned' })
    expect(t.files().map((f) => f.name)).toContain('broken.mp4')
    expect(t.svc.listing().roots[0].lastScan).toBeGreaterThan(lastScan)
    expect(t.svc.listing().roots[0].error).toContain('파일 1개의 정보를 읽지 못했습니다')
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})

it('묶음 폴더를 훑는 도중 폴더가 사라지면 먼저 읽은 파일도 버린다 (폴더 이름의 품번이 붙지 않게)', async () => {
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const t = await setup('partial-vanish', (lib) => {
    names.forEach((n) => touch(lib, `SSIS-001/${n}.mp4`))
    touch(lib, 'SSIS-002.mp4')
  })
  try {
    const dir = path.join(t.lib, 'SSIS-001')
    const stat = failStat((p) => p === dir || /[fg]\.mp4$/.test(p), 'ENOENT')
    const lookup = { work: (code: string) => ({ id: 1, title: code }), actresses: () => [], hasPrefix: () => true } as never
    const r = scanRoot({ id: 'r1', path: t.lib, rules: {} }, lookup, { assigned: {} })
    stat.mockRestore()
    expect(r).toMatchObject({ ok: true, failedDirs: ['SSIS-001'] })
    expect(r.files.map((f) => [f.name, f.code])).toEqual([['SSIS-002.mp4', 'SSIS-002']])
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})

it('목록을 읽은 뒤 지워진 파일(ENOENT)은 빼고, 폴더째 안 보이면 폴더를 읽지 못한 것으로 한다', async () => {
  const t = await setup('partial-enoent', (lib) => {
    touch(lib, 'a/SSIS-001.mp4')
    touch(lib, 'a/SSIS-002.mp4')
  })
  const scan = () => scanRoot({ id: 'r1', path: t.lib, rules: {} }, null, { assigned: {} })
  try {
    let stat = failStat((p) => p === path.join(t.lib, 'a', 'SSIS-001.mp4'), 'ENOENT')
    expect(scan()).toMatchObject({ ok: true, error: null, failedDirs: [], failedFiles: [], files: [{ name: 'SSIS-002.mp4' }] })
    stat.mockRestore()
    // 훑는 도중 드라이브가 빠지면 파일도 폴더도 ENOENT다
    stat = failStat((p) => p.startsWith(path.join(t.lib, 'a')), 'ENOENT')
    expect(scan()).toMatchObject({ ok: true, failedDirs: ['a'], files: [] })
    stat.mockRestore()
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})

it('정보를 못 읽은 파일도 폴더의 영상 수에 넣는다 (묶음 폴더의 이름을 품번으로 쓰지 않게)', async () => {
  const names = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4']
  const t = await setup('partial-count', (lib) => names.forEach((n) => touch(lib, `SSIS-001/${n}`)))
  try {
    const stat = failStat((p) => p.endsWith('e.mp4'), 'EIO')
    const lookup = { work: (code: string) => (code === 'SSIS-001' ? { id: 1, title: '' } : null), actresses: () => [], hasPrefix: () => true } as never
    const r = scanRoot({ id: 'r1', path: t.lib, rules: {} }, lookup, { assigned: {} })
    stat.mockRestore()
    expect(r.files.map((f) => f.code)).toEqual([null, null, null, null])
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})
