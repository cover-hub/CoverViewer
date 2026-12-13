import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoCtx } from '../../src/main/videos/context'
import { dedupe } from '../../src/main/videos/dedupe'
import { exdev, holdOpen, setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const request = (keep: string, other: string, place = keep) => ({ files: [keep, other], keep, place, name: 'keep' as const, rating: 0, adoptSubs: false })
const ctxOf = (svc: unknown) => (svc as { ctx: VideoCtx }).ctx
const build = (a: string) => {
  touch(a, 'a/SSIS-001.mp4')
  touch(a, 'b/SSIS-001.mp4')
}

describe('중복 정리 직전의 파일 확인', () => {
  it.each(['mtime', 'inode', 'volume', 'junction', 'open'] as const)('%s가 달라지면 하나도 보내지 않는다', async (change) => {
    const t = await setup(`dedupe-${change}`, build)
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        other = t.at('b/SSIS-001.mp4')
      const abs = path.join(t.lib, other.rel)
      if (change === 'mtime') fs.utimesSync(abs, new Date(), new Date())
      if (change === 'inode') {
        const replacement = touch(t.lib, 'replacement.mp4')
        fs.unlinkSync(abs)
        fs.renameSync(replacement, abs)
      }
      if (change === 'volume') ctxOf(t.svc).store.state.update((s) => ({ ...s, roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(t.lib).dev + 1 })) }))
      if (change === 'junction') {
        const real = fs.lstatSync
        vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, options?: unknown) => {
          const st = real(p, options as undefined)
          if (String(p) === path.dirname(abs)) return Object.assign(st, { isSymbolicLink: () => true })
          return st
        }) as typeof fs.lstatSync)
      }
      if (change === 'open') holdOpen(abs)
      const bin = fakeTrash(t.dir)
      await expect(t.svc.dedupe(request(keep.id, other.id), bin.trashItem)).rejects.toThrow()
      expect(bin.sent).toEqual([])
      expect(fs.existsSync(abs)).toBe(true)
    } finally {
      await t.close()
    }
  })

  it('복사를 기다리는 동안 바뀐 자리 파일은 보내지 않고 남길 원본도 보존한다', async () => {
    const t = await setup('dedupe-after-copy', build)
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        other = t.at('b/SSIS-001.mp4')
      const abs = path.join(t.lib, other.rel)
      const bin = fakeTrash(t.dir)
      const real = fs.promises.copyFile
      vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (...args) => {
        await real(...args)
        fs.utimesSync(abs, new Date(), new Date())
      })
      await expect(dedupe(ctxOf(t.svc), request(keep.id, other.id, other.id), bin.trashItem, exdev)).rejects.toThrow()
      expect(bin.sent).toEqual([])
      expect(fs.existsSync(path.join(t.lib, keep.rel))).toBe(true)
    } finally {
      await t.close()
    }
  })

  it('앞 파일의 휴지통 전송을 기다린 뒤 바뀐 다음 파일은 남긴다', async () => {
    const t = await setup('dedupe-between-trash', (a) => {
      build(a)
      touch(a, 'c/SSIS-001.mp4')
    })
    try {
      const [keep, first, next] = ['a', 'b', 'c'].map((d) => t.at(`${d}/SSIS-001.mp4`))
      const abs = path.join(t.lib, next.rel)
      const bin = fakeTrash(t.dir)
      const r = await t.svc.dedupe({ ...request(keep.id, first.id), files: [keep.id, first.id, next.id] }, async (p) => {
        await bin.trashItem(p)
        fs.utimesSync(abs, new Date(), new Date())
      })
      expect(bin.sent).toEqual([path.join(t.lib, first.rel)])
      expect(fs.existsSync(abs)).toBe(true)
      expect(r.warnings.join(' ')).toContain('바뀌')
    } finally {
      await t.close()
    }
  })

  it('다른 드라이브 복사 뒤 교체된 남길 원본도 휴지통으로 보내지 않는다', async () => {
    const t = await setup('dedupe-source-replaced', build)
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        other = t.at('b/SSIS-001.mp4')
      const bin = fakeTrash(t.dir)
      const real = fs.promises.copyFile
      vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (...args) => {
        await real(...args)
        fs.utimesSync(path.join(t.lib, keep.rel), new Date(), new Date())
      })
      await expect(dedupe(ctxOf(t.svc), request(keep.id, other.id, other.id), bin.trashItem, exdev)).rejects.toThrow()
      expect(bin.sent).toEqual([])
    } finally {
      await t.close()
    }
  })
})
