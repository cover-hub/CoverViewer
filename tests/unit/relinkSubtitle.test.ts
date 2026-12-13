import fs from 'node:fs'
import { afterAll, afterEach, expect, it, vi } from 'vitest'
import { setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'

afterEach(() => vi.restoreAllMocks())
afterAll(cleanTmp)

it.each(['assign', 'accept'] as const)('%s에서 영상만 바뀌면 자막 실패 수와 실제 바꾼 기록을 알린다', async (method) => {
  const t = await setup('relink-subtitle', (lib) => {
    touch(lib, 'ssis001.mp4')
    touch(lib, 'ssis001.ko.srt')
    touch(lib, 'ssis001.en.srt')
  })
  try {
    const real = fs.linkSync
    const locked = vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
      if (String(to).endsWith('.srt')) throw Object.assign(Error('합성 자막 잠금'), { code: 'EEXIST' })
      return real(from, to)
    })
    const file = t.at('ssis001.mp4')
    const result = method === 'assign' ? t.svc.assign([file.id], 'SSIS-001', true) : t.svc.accept([file.id], true)
    locked.mockRestore()
    expect(result.renamed).toBe(1)
    expect(result.linked).toBe(1)
    expect(result.failed).toEqual([{ name: 'ssis001.mp4', reason: '이름은 바꿨지만 자막 2개를 바꾸지 못했습니다' }])
    expect(fs.readdirSync(t.lib).sort()).toEqual(['ssis-001.mp4', 'ssis001.en.srt', 'ssis001.ko.srt'])
    expect(t.svc.renames()[0].subs).toEqual([])
  } finally {
    vi.restoreAllMocks()
    await t.close()
  }
})
