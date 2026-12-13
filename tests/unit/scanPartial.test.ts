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
