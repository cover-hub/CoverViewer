import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoCtx } from '../../src/main/videos/context'
import { dedupeDiscardConfirmText } from '../../src/renderer/src/dupPlan'
import { reopen, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())
const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
function addPending(t: Setup) {
  const p = { keep: path.join(t.lib, 'SSIS-001.mp4'), staged: touch(t.lib, 'SSIS-001.cv-abc123.tmp', 12, 9), copied: false, at: 1 }
  ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p }))
  return p
}

describe('확인한 중복 정리 진행 기록만 버리기', () => {
  it('하나뿐인 임시 파일도 그대로 두고 위치·원문을 보관한 뒤 차단을 해제한다', async () => {
    let t = await setup('dedupe-discard', (a) => {
      touch(a, 'other/SSIS-001.mp4')
    })
    try {
      const p = addPending(t)
      const text = dedupeDiscardConfirmText(p)
      expect(text).toContain(p.staged)
      expect(text).toContain('이름을 바꾸지 않습니다')
      const note = t.svc.discardDedupeJournal(t.svc.listing().dedupeToken!)
      expect(note).toContain(p.staged)
      expect(fs.readFileSync(p.staged)).toEqual(Buffer.alloc(12, 9))
      expect(fs.existsSync(p.keep)).toBe(false)
      expect(t.svc.listing().pendingDedupe).toBeNull()
      await t.close()
      t = await reopen(t)
      expect(t.svc.listing().pendingDedupe).toBeNull()
      expect(t.saved().dedupeArchives).toEqual([expect.objectContaining({ kind: 'discarded', record: p, note: expect.stringContaining(p.staged) })])
      expect(() => t.svc.removeRoot('r1')).not.toThrow()
      expect(fs.readFileSync(p.staged)).toEqual(Buffer.alloc(12, 9))
    } finally {
      await t.close()
    }
  })

  it('확인 뒤 대상 기록이 바뀌면 이전 token으로 버리지 않는다', async () => {
    const t = await setup('dedupe-discard-stale', (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    try {
      addPending(t)
      const token = t.svc.listing().dedupeToken!
      ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: { ...s.pendingDedupe!, at: 2 } }))
      expect(() => t.svc.discardDedupeJournal(token)).toThrow('바뀌')
      expect(ctxOf(t).store.state.get().pendingDedupe?.at).toBe(2)
      expect(ctxOf(t).store.state.get().dedupeArchives ?? []).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('보관 저장에 실패하면 진행 기록을 유지하고 파일도 그대로 둔다', async () => {
    const t = await setup('dedupe-discard-save', (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    try {
      const p = addPending(t)
      const spy = vi.spyOn(ctxOf(t).store.state, 'flush').mockReturnValue(false)
      expect(() => t.svc.discardDedupeJournal(t.svc.listing().dedupeToken!)).toThrow('보관하지 못해')
      expect(ctxOf(t).store.state.get().pendingDedupe).toEqual(p)
      expect(ctxOf(t).store.state.get().dedupeArchives ?? []).toEqual([])
      expect(fs.readFileSync(p.staged)).toEqual(Buffer.alloc(12, 9))
      spy.mockRestore()
    } finally {
      await t.close()
    }
  })

  it('보관 뒤 pending 지우기 저장이 실패해도 재시작에서 파일을 건드리지 않고 해제를 마친다', async () => {
    let t = await setup('dedupe-discard-clear', (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    try {
      const p = addPending(t)
      const store = ctxOf(t).store.state
      const real = store.flush.bind(store)
      const spy = vi.spyOn(store, 'flush').mockImplementation(() => (store.get().pendingDedupe ? real() : false))
      t.svc.discardDedupeJournal(t.svc.listing().dedupeToken!)
      expect(t.saved().pendingDedupe).toEqual(p)
      expect(t.saved().dedupeArchives).toHaveLength(1)
      await t.close()
      spy.mockRestore()
      t = await reopen(t)
      expect(t.svc.listing().pendingDedupe).toBeNull()
      expect(t.saved().dedupeArchives).toHaveLength(1)
      expect(fs.readFileSync(p.staged)).toEqual(Buffer.alloc(12, 9))
    } finally {
      await t.close()
    }
  })
})
