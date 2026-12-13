import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoCtx } from '../../src/main/videos/context'
import { reviveStranded } from '../../src/main/videos/move'
import { reopen, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())
const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
const TEMP = 'SSIS-001.mp4.cv-abc123.tmp'
const SUB = 'SSIS-001.srt'
const SUB_TEMP = `${SUB}.cv-abc123.tmp`
const VISIBLE = 'SSIS-001 (되찾음 abc123).mp4'
function deny(...files: string[]) {
  const real = fs.lstatSync
  const blocked = new Set(files)
  let reads = 0
  const spy = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, opts?: unknown) => {
    if (blocked.has(String(p))) {
      reads++
      throw Object.assign(new Error('자막 접근 거부'), { code: 'EACCES' })
    }
    return real(p, opts as undefined)
  }) as typeof fs.lstatSync)
  return { release: (file?: string) => (file ? blocked.delete(file) : spy.mockRestore()), reads: () => reads }
}

describe('이름을 붙인 moveStranded의 해결 저장', () => {
  it('다음 자막의 접근이 실패할 때 이미 끝난 자막은 디스크의 남은 목록에서도 빠져 있다', async () => {
    const second = 'SSIS-001.en.srt',
      secondTemp = `${second}.cv-abc123.tmp`
    let t = await setup('stranded-sub-checkpoint', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP)
      touch(b, secondTemp)
    })
    try {
      const state = ctxOf(t).store.state
      state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveStranded: [
          {
            root: 'r2',
            dir: '',
            name: 'SSIS-001.mp4',
            temp: TEMP,
            subs: [
              [SUB, SUB_TEMP],
              [second, secondTemp],
            ],
            at: 1,
          },
        ],
      }))
      state.flush()
      const real = fs.lstatSync
      let savedAtFailure: unknown
      const spy = vi.spyOn(fs, 'lstatSync').mockImplementation(((file: fs.PathLike, options?: unknown) => {
        if (String(file) === path.join(t.lib2, secondTemp)) {
          savedAtFailure = t.saved().moveStranded[0].subs
          throw Object.assign(new Error('두 번째 자막 접근 실패'), { code: 'EACCES' })
        }
        return real(file, options as undefined)
      }) as typeof fs.lstatSync)
      reviveStranded(ctxOf(t))
      expect(savedAtFailure).toEqual([[second, secondTemp]])
      touch(t.lib2, SUB_TEMP, 16, 7)
      await t.close()
      spy.mockRestore()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().moveStranded).toEqual([])
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(16, 7))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('자막의 새 이름이 다른 파일이면 임시 파일과 추적 목록을 재시작 뒤에도 그대로 둔다', async () => {
    let t = await setup('stranded-sub-name-conflict', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP)
      touch(b, 'SSIS-001 (되찾음 abc123).srt', 16, 7)
    })
    try {
      ctxOf(t).store.state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveStranded: [{ root: 'r2', dir: '', name: 'SSIS-001.mp4', temp: TEMP, subs: [[SUB, SUB_TEMP]], at: 1 }],
      }))
      reviveStranded(ctxOf(t))
      expect(t.saved().moveStranded[0]).toMatchObject({ visible: VISIBLE, subs: [[SUB, SUB_TEMP]] })
      await t.close()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().moveStranded).toHaveLength(1)
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(8, 1))
      expect(fs.readFileSync(path.join(t.lib2, 'SSIS-001 (되찾음 abc123).srt'))).toEqual(Buffer.alloc(16, 7))
    } finally {
      await t.close()
    }
  })

  it('보이는 이름 예정과 남은 자막을 저장하지 못하면 파일은 바꾸지 않는다', async () => {
    const t = await setup('stranded-intent-save', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP)
    })
    try {
      const state = ctxOf(t).store.state
      state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveStranded: [{ root: 'r2', dir: '', name: 'SSIS-001.mp4', temp: TEMP, subs: [[SUB, SUB_TEMP]], at: 1 }],
      }))
      state.flush()
      const spy = vi.spyOn(state, 'flush').mockReturnValue(false)
      expect(() => reviveStranded(ctxOf(t))).not.toThrow()
      expect(fs.readdirSync(t.lib2).sort()).toEqual([TEMP, SUB_TEMP].sort())
      expect(t.saved().moveStranded[0].visible).toBeUndefined()
      spy.mockRestore()
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('예정 이름의 하드 링크만 만들고 끊겨도 재시작에서 새 이름을 또 만들지 않는다', async () => {
    let t = await setup('stranded-intent-link', (_a, b) => {
      touch(b, TEMP)
    })
    try {
      const state = ctxOf(t).store.state
      state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveStranded: [{ root: 'r2', dir: '', name: 'SSIS-001.mp4', temp: TEMP, subs: [], at: 1 }],
      }))
      state.flush()
      const real = fs.linkSync
      const spy = vi.spyOn(fs, 'linkSync').mockImplementation((src, dest) => {
        real(src, dest)
        if (String(src) === path.join(t.lib2, TEMP)) throw Object.assign(new Error('링크 뒤 읽기 실패'), { code: 'EIO' })
      })
      reviveStranded(ctxOf(t))
      expect(t.saved().moveStranded[0]).toMatchObject({ visible: VISIBLE, subs: [] })
      await t.close()
      spy.mockRestore()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().moveStranded).toEqual([])
      expect(fs.readdirSync(t.lib2)).toEqual([VISIBLE])
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE))).toEqual(Buffer.alloc(8, 1))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each([false, true])('접근 오류 뒤 실제로 없어진 자막도 목록에서 빼서 저장한다 (다른 자막 오류 유지=%s)', async (mixed) => {
    let t = await setup('visible-missing-sub', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP, 12, 9)
      if (mixed) touch(b, 'SSIS-001.en.srt.cv-abc123.tmp')
    })
    try {
      const others: [string, string][] = mixed ? [['SSIS-001.en.srt', 'SSIS-001.en.srt.cv-abc123.tmp']] : []
      ctxOf(t).store.state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveStranded: [{ root: 'r2', dir: '', name: 'SSIS-001.mp4', temp: TEMP, subs: [[SUB, SUB_TEMP], ...others], at: 1 }],
      }))
      const blocked = deny(path.join(t.lib2, SUB_TEMP), ...others.map(([, temp]) => path.join(t.lib2, temp)))
      reviveStranded(ctxOf(t))
      expect(blocked.reads()).toBeGreaterThan(0)
      expect(t.saved().moveStranded[0].visible).toBe(VISIBLE)
      await t.close()
      t = await reopen(t)
      blocked.release(path.join(t.lib2, SUB_TEMP))
      fs.unlinkSync(path.join(t.lib2, SUB_TEMP))
      reviveStranded(ctxOf(t))
      expect(t.saved().moveStranded).toEqual(mixed ? [expect.objectContaining({ visible: VISIBLE, subs: others })] : [])
      expect(t.svc.restoreBlock() === null).toBe(!mixed)
      await t.close()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().moveStranded).toEqual(mixed ? [expect.objectContaining({ subs: others })] : [])
      if (mixed) {
        blocked.release()
        fs.unlinkSync(path.join(t.lib2, others[0][1]))
        reviveStranded(ctxOf(t))
      }
      expect(ctxOf(t).store.state.get().moveStranded).toEqual([])
      expect(t.svc.restoreBlock()).toBeNull()
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE))).toEqual(Buffer.alloc(8, 1))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })
})
