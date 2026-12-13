import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingMove } from '@shared/videoTypes'
import type { VideoCtx } from '../../src/main/videos/context'
import { recoverMove } from '../../src/main/videos/move'
import { MTIME, reopen, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())
const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
const TEMP = 'SSIS-001.mp4.cv-abc123.tmp'
const SUB = 'SSIS-001.srt'
const SUB_TEMP = `${SUB}.cv-abc123.tmp`
const VISIBLE = 'SSIS-001 (되찾음 abc123).mp4'
const VISIBLE_SUB = 'SSIS-001 (되찾음 abc123).srt'
const pending = (): PendingMove => ({
  step: 'delete',
  entry: {
    id: 'partial',
    batch: 'partial',
    at: 1,
    code: 'SSIS-001',
    from: ['r1', 'SSIS-001.mp4'],
    to: ['r2', 'SSIS-001.mp4'],
    subs: [SUB],
    copied: true,
    size: 8,
    mtime: MTIME.getTime(),
    undone: false,
  },
  temp: TEMP,
  subs: [[SUB, SUB_TEMP, false]],
  undo: null,
  at: 1,
})

function deny(files: string[], when = () => true) {
  const real = fs.lstatSync
  const blocked = new Set(files)
  let reads = 0
  const spy = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, opts?: unknown) => {
    if (blocked.has(String(p)) && when()) {
      reads++
      throw Object.assign(new Error('자막 접근 거부'), { code: 'EACCES' })
    }
    return real(p, opts as undefined)
  }) as typeof fs.lstatSync)
  return { release: (file?: string) => (file ? blocked.delete(file) : spy.mockRestore()), reads: () => reads }
}

describe('구형 옮기기 기록의 부분 진행 보존', () => {
  it('영상의 보이는 이름을 모르는 기록 버리기는 자막만 새 이름으로 바꾸고 진행 기록을 비우지 않는다', async () => {
    let t = await setup('discard-only-sub', (_a, b) => {
      touch(b, SUB_TEMP, 12, 9)
    })
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: pending() }))
      expect(() => t.svc.discardMoveJournal()).toThrow('이름')
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(SUB_TEMP)
      expect(fs.readdirSync(t.lib2)).toEqual([SUB_TEMP])
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(12, 9))
    } finally {
      await t.close()
    }
  })

  it('구형 정상 최종 이름의 자막이 충돌하면 다른 이름을 추측하지 않고 원본·임시 파일·기록을 남긴다', async () => {
    let t = await setup('legacy-final-sub-collision', (_a, b) => {
      touch(b, 'SSIS-001.mp4')
      touch(b, SUB_TEMP, 12, 9)
      touch(b, SUB, 16, 7)
    })
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: pending() }))
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(SUB_TEMP)
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(12, 9))
      expect(fs.readFileSync(path.join(t.lib2, SUB))).toEqual(Buffer.alloc(16, 7))
    } finally {
      await t.close()
    }
  })

  it.each(['discard', 'recover'] as const)('%s: 영상 이름과 미완료 자막을 함께 저장해 오류가 계속되는 재시작과 오류 해제 뒤 모두 이어 한다', async (kind) => {
    let t = await setup('partial-visible', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP, 12, 9)
      if (kind === 'recover') touch(b, 'SSIS-001.mp4', 16, 7)
    })
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: pending() }))
      const blocked = deny([path.join(t.lib2, SUB_TEMP)], () => fs.existsSync(path.join(t.lib2, VISIBLE)))
      if (kind === 'discard') expect(() => t.svc.discardMoveJournal()).toThrow()
      else expect(recoverMove(ctxOf(t)).settled).toBe(false)
      expect(blocked.reads()).toBeGreaterThan(0)
      expect(t.saved().pendingMove).toMatchObject({ visible: VISIBLE, subs: [[SUB, SUB_TEMP, false]] })
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE))).toEqual(Buffer.alloc(8, 1))
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.to).toContain(VISIBLE)
      expect(t.svc.moveJournal()?.temps).toContain(SUB_TEMP)
      expect(t.svc.restoreBlock()).not.toBeNull()
      await t.close()
      blocked.release()
      t = await reopen(t)
      expect(t.svc.moveJournal()).toBeNull()
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE_SUB))).toEqual(Buffer.alloc(12, 9))
      expect(fs.existsSync(path.join(t.lib2, SUB_TEMP))).toBe(false)
      if (kind === 'recover') expect(fs.readFileSync(path.join(t.lib2, 'SSIS-001.mp4'))).toEqual(Buffer.alloc(16, 7))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('보이는 이름과 자막 목록을 저장하지 못하면 영상 이름도 바꾸지 않는다', async () => {
    const t = await setup('partial-save-failure', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP)
    })
    try {
      const state = ctxOf(t).store.state
      state.update((s) => ({ ...s, pendingMove: pending() }))
      state.flush()
      const spy = vi.spyOn(state, 'flush').mockReturnValue(false)
      expect(() => t.svc.discardMoveJournal()).toThrow('저장')
      expect(fs.readdirSync(t.lib2).sort()).toEqual([TEMP, SUB_TEMP].sort())
      expect(t.saved().pendingMove).toEqual(pending())
      spy.mockRestore()
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('자막의 보이는 이름이 다른 파일이면 남은 임시 자막을 건너뛰고 기록을 비우지 않는다', async () => {
    let t = await setup('partial-sub-collision', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP, 12, 9)
      touch(b, VISIBLE_SUB, 16, 7)
    })
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: pending() }))
      expect(() => t.svc.discardMoveJournal()).toThrow()
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(SUB_TEMP)
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(12, 9))
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE_SUB))).toEqual(Buffer.alloc(16, 7))
    } finally {
      await t.close()
    }
  })

  it('영상 임시 이름과 최종 이름이 모두 없어도 남은 자막 임시 파일을 재시작에서 잊지 않는다', async () => {
    let t = await setup('partial-only-sub', (_a, b) => {
      touch(b, SUB_TEMP, 12, 9)
    })
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: pending() }))
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(SUB_TEMP)
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(12, 9))
    } finally {
      await t.close()
    }
  })

  it('이미 이름을 붙인 자막은 남은 목록에서 빼서 같은 임시 이름에 새로 생긴 파일에 재시작을 이어 붙이지 않는다', async () => {
    const second = 'SSIS-001.en.srt',
      secondTemp = `${second}.cv-abc123.tmp`
    let t = await setup('partial-sub-list', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP)
      touch(b, secondTemp, 12, 9)
    })
    try {
      const p = pending()
      p.subs.push([second, secondTemp, false])
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: p }))
      const blocked = deny([path.join(t.lib2, secondTemp)], () => fs.existsSync(path.join(t.lib2, VISIBLE_SUB)))
      expect(() => t.svc.discardMoveJournal()).toThrow()
      expect(t.saved().pendingMove.subs).toEqual([[second, secondTemp, false]])
      touch(t.lib2, SUB_TEMP, 16, 7)
      await t.close()
      blocked.release()
      t = await reopen(t)
      expect(t.svc.moveJournal()).toBeNull()
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(16, 7))
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE_SUB))).toEqual(Buffer.alloc(8, 1))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })
})
