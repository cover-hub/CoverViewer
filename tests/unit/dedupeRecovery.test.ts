import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingDedupe } from '@shared/videoTypes'
import type { VideoCtx } from '../../src/main/videos/context'
import { recoverDedupe } from '../../src/main/videos/dedupe'
import { identityOf } from '../../src/main/videos/dedupeSafety'
import { dedupeRecoveryText } from '../../src/renderer/src/dupPlan'
import { reopen, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
function pending(t: Setup, copied = false): PendingDedupe {
  const p: PendingDedupe = { keep: path.join(t.lib, 'SSIS-001.mp4'), staged: touch(t.lib, 'SSIS-001.cv-abc123.tmp'), copied, at: 1 }
  if (copied) {
    p.source = { size: 8, identity: identityOf(fs.lstatSync(p.keep, { bigint: true })) }
    p.stagedIdentity = identityOf(fs.lstatSync(p.staged, { bigint: true }))
  }
  ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p, roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(t.lib).dev })) }))
  return p
}

describe('중복 정리의 미해결 진행 기록', () => {
  it('충돌 기록을 보존하고 새 정리·폴더 빼기를 막으며 재시작 뒤에도 대상을 보인다', async () => {
    let t = await setup('dedupe-unsettled', (a) => {
      touch(a, 'SSIS-001.mp4')
      touch(a, 'other/SSIS-001.mp4')
    })
    try {
      const p = pending(t)
      expect(dedupeRecoveryText(p)).toContain(p.staged)
      expect(recoverDedupe(ctxOf(t))).toMatchObject({ settled: false })
      expect(ctxOf(t).store.state.get().pendingDedupe).toEqual(p)
      const files = t.files(),
        bin = fakeTrash(t.dir)
      await expect(
        t.svc.dedupe({ files: files.map((f) => f.id), keep: files[0].id, place: files[0].id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem),
      ).rejects.toThrow('정리')
      expect(() => t.svc.removeRoot('r1')).toThrow('정리')
      expect(bin.sent).toEqual([])
      await t.close()
      t = await reopen(t)
      expect(t.svc.listing()).toMatchObject({ pendingDedupe: { keep: p.keep, staged: p.staged } })
      expect(t.svc.takeNotices().join(' ')).toContain(p.staged)
      expect(fs.existsSync(p.staged)).toBe(true)
    } finally {
      await t.close()
    }
  })

  it.each(['rename', 'copy'] as const)('%s 복구 실패는 다음 실행까지 남기고 다음에 성공하면 비운다', async (kind) => {
    let t = await setup(`dedupe-retry-${kind}`, (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    try {
      const p = pending(t, kind === 'copy')
      if (kind === 'rename') fs.unlinkSync(p.keep)
      const realRm = fs.rmSync,
        realLink = fs.linkSync
      vi.spyOn(fs, 'rmSync').mockImplementation((a, o) => {
        if (String(a) === p.staged) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        return realRm(a, o)
      })
      vi.spyOn(fs, 'linkSync').mockImplementation((a, b) => {
        if (String(a) === p.staged) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        return realLink(a, b)
      })
      expect(recoverDedupe(ctxOf(t))).toMatchObject({ settled: false })
      expect(ctxOf(t).store.state.get().pendingDedupe).not.toBeNull()
      expect(fs.existsSync(p.staged)).toBe(true)
      await t.close()
      vi.restoreAllMocks()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingDedupe).toBeNull()
      expect(fs.existsSync(p.keep)).toBe(true)
      expect(fs.existsSync(p.staged)).toBe(false)
    } finally {
      await t.close()
    }
  })

  it('실제 정리의 되돌리기 실패 기록에 파일 표시를 저장하고 재시작에서 복구한다', async () => {
    let t = await setup('dedupe-real-rollback', (a) => {
      touch(a, 'a/SSIS-001.mp4')
      touch(a, 'b/SSIS-001.mp4')
    })
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        place = t.at('b/SSIS-001.mp4')
      const original = path.join(t.lib, keep.rel)
      await expect(
        t.svc.dedupe({ files: [keep.id, place.id], keep: keep.id, place: place.id, name: 'keep', rating: 0, adoptSubs: false }, async () => {
          touch(t.lib, keep.rel, 5, 9)
          throw Object.assign(new Error('busy'), { code: 'EBUSY' })
        }),
      ).rejects.toThrow('남아 있습니다')
      await t.close()
      expect(t.saved().pendingDedupe).toMatchObject({ from: ['r1', keep.rel], source: { identity: keep.identity }, stagedIdentity: keep.identity })
      // 합성 충돌 파일만 치운 뒤 앱을 다시 켠다
      fs.unlinkSync(original)
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingDedupe).toBeNull()
      expect(fs.readFileSync(original)).toEqual(Buffer.alloc(8, 1))
    } finally {
      await t.close()
    }
  })

  it('경로가 빠진 깨진 기록은 원문을 별도 보관하고 폴더 등록을 막지 않는다', async () => {
    let t = await setup('dedupe-malformed', (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    try {
      await t.close()
      const saved = t.saved()
      saved.pendingDedupe = { copied: true, at: 1 }
      fs.writeFileSync(path.join(t.videosDir, 'videos.json'), JSON.stringify(saved))
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingDedupe).toBeNull()
      expect(ctxOf(t).store.state.get().dedupeArchives).toEqual([expect.objectContaining({ kind: 'invalid', record: saved.pendingDedupe })])
      expect(() => t.svc.removeRoot('r1')).not.toThrow()
      expect(t.svc.takeNotices().join(' ')).toContain('별도 보관')
    } finally {
      await t.close()
    }
  })

  it.each(['outside', 'volume', 'name', 'missing', 'pair'] as const)('%s 기록은 손대지 않고 보존한다', async (kind) => {
    const t = await setup(`dedupe-unsafe-${kind}`, (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    try {
      const p = pending(t, true)
      if (kind === 'outside') p.staged = touch(t.dir, 'outside.cv-abc123.tmp')
      if (kind === 'name') p.staged = touch(t.lib, 'owner-file.tmp')
      if (kind === 'pair') p.to = ['r1', path.basename(touch(t.lib, 'owner-file.mp4'))]
      if (kind === 'missing') {
        fs.unlinkSync(p.keep)
        fs.unlinkSync(p.staged)
      }
      ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p, roots: s.roots.map((r) => ({ ...r, volume: kind === 'volume' ? fs.statSync(t.lib).dev + 1 : r.volume })) }))
      expect(recoverDedupe(ctxOf(t))).toMatchObject({ settled: false })
      expect(ctxOf(t).store.state.get().pendingDedupe).not.toBeNull()
      if (kind !== 'missing') expect(fs.existsSync(p.staged)).toBe(true)
    } finally {
      await t.close()
    }
  })
})
