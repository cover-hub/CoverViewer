import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { StartupNotices } from '../../src/main/startupNotices'
import type { VideoCtx } from '../../src/main/videos/context'
import { recoverDedupe } from '../../src/main/videos/dedupe'
import { reopen, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash, makeService } from './videoFixture'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())
const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx

describe('중복 정리 기록의 차단 해제', () => {
  it('검토 재현: 일련번호 없는 옛 기록도 임시 파일 없이 원상복구됐으면 재시작 후 정리와 폴더 빼기가 가능하다', async () => {
    let t = await setup('legacy-dedupe-exit', (a) => {
      touch(a, 'SSIS-001.mp4')
      touch(a, 'other/SSIS-001.mp4')
    })
    try {
      const p = { keep: path.join(t.lib, 'SSIS-001.mp4'), staged: touch(t.lib, 'SSIS-001.cv-abc123.tmp'), copied: true, at: 1 }
      ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p }))
      // 표시 없는 원본을 믿고 임시 복사본을 자동 삭제하지 않는다
      expect(recoverDedupe(ctxOf(t)).settled).toBe(false)
      expect(fs.existsSync(p.staged)).toBe(true)
      fs.unlinkSync(p.staged)
      expect(recoverDedupe(ctxOf(t)).settled).toBe(true)
      await t.close()
      t = await reopen(t)
      expect(t.svc.listing().pendingDedupe).toBeNull()
      const files = t.files(),
        bin = fakeTrash(t.dir)
      await t.svc.dedupe({ files: files.map((f) => f.id), keep: files[0].id, place: files[0].id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
      expect(bin.sent).toHaveLength(1)
      expect(() => t.svc.removeRoot('r1')).not.toThrow()
    } finally {
      await t.close()
    }
  })

  it('옛 기록에 최종 파일만 남아도 파일을 바꾸지 않고 해결로 본다', async () => {
    const t = await setup('legacy-dedupe-final', (a) => {
      touch(a, 'done/SSIS-001.mp4')
    })
    try {
      const p = {
        keep: path.join(t.lib, 'gone/SSIS-001.mp4'),
        staged: path.join(t.lib, 'done/SSIS-001.cv-abc123.tmp'),
        target: path.join(t.lib, 'done/SSIS-001.mp4'),
        copied: false,
        at: 1,
      }
      ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p }))
      expect(recoverDedupe(ctxOf(t))).toMatchObject({ settled: true })
      expect(fs.readFileSync(p.target)).toEqual(Buffer.alloc(8, 1))
    } finally {
      await t.close()
    }
  })

  it('검토 재현: 경로 없는 {}는 보관하고 StartupNotices로 알리며 어느 폴더의 제거도 막지 않는다', async () => {
    const t = await setup('malformed-dedupe-exit', (a, b) => {
      touch(a, 'SSIS-001.mp4')
      fs.mkdirSync(b)
    })
    await t.close()
    const saved = t.saved()
    saved.pendingDedupe = {}
    fs.writeFileSync(path.join(t.videosDir, 'videos.json'), JSON.stringify(saved))
    const notices = new StartupNotices()
    const svc = makeService(t.dir, { catalog: { isReady: false, busy: false, dbFile: '' }, startupNotices: notices })
    try {
      svc.init()
      await svc.scan()
      expect(svc.listing().pendingDedupe).toBeNull()
      expect(notices.take().join(' ')).toContain('별도 보관')
      expect(() => svc.removeRoot('r1')).not.toThrow()
      expect(() => svc.removeRoot('r2')).not.toThrow()
      await svc.close()
      expect(t.saved().dedupeArchives).toEqual([expect.objectContaining({ kind: 'invalid', record: {} })])
    } finally {
      await svc.close()
    }
  })
})
