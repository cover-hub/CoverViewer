import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { setup, touch } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)

describe('중복 정리의 공유 자막', () => {
  it.each(['failed', 'outside', 'all'] as const)('%s: 실제로 모든 사용 영상이 사라졌을 때만 한 번 보낸다', async (mode) => {
    const t = await setup(`shared-${mode}`, (a) => {
      touch(a, 'a/SSIS-001.mp4')
      touch(a, 'b/SSIS-001.mp4')
      touch(a, 'b/SSIS-001.mkv')
      touch(a, 'b/SSIS-001.ko.srt')
    })
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        other = t.at('b/SSIS-001.mp4'),
        twin = t.at('b/SSIS-001.mkv')
      const bin = fakeTrash(t.dir, (p) => mode === 'failed' && p.endsWith('.mkv'))
      const r = await t.svc.dedupe(
        { files: [keep.id, other.id, ...(mode === 'outside' ? [] : [twin.id])], keep: keep.id, place: keep.id, name: 'keep', rating: 0, adoptSubs: false },
        bin.trashItem,
      )
      const sub = path.join(t.lib, 'b/SSIS-001.ko.srt')
      expect(fs.existsSync(sub)).toBe(mode !== 'all')
      expect(bin.sent.filter((p) => p === sub)).toHaveLength(mode === 'all' ? 1 : 0)
      if (mode !== 'all') expect(r.warnings.join(' ')).toContain('자막')
    } finally {
      await t.close()
    }
  })

  it.each(['adopt', 'keep'] as const)('%s 자막을 다른 영상도 쓰면 원본을 남기고 복사한다', async (mode) => {
    const t = await setup(`shared-transfer-${mode}`, (a) => {
      touch(a, 'a/SSIS-001.mp4')
      touch(a, 'b/SSIS-001.mkv')
      const dir = mode === 'adopt' ? 'b' : 'a'
      touch(a, `${dir}/SSIS-001.avi`)
      touch(a, `${dir}/SSIS-001.ko.srt`)
    })
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        place = t.at('b/SSIS-001.mkv')
      const bin = fakeTrash(t.dir)
      const r = await t.svc.dedupe({ files: [keep.id, place.id], keep: keep.id, place: place.id, name: 'keep', rating: 1, adoptSubs: mode === 'adopt' }, bin.trashItem)
      expect(fs.existsSync(path.join(t.lib, mode === 'adopt' ? 'b/SSIS-001.ko.srt' : 'a/SSIS-001.ko.srt'))).toBe(true)
      expect(fs.existsSync(path.join(t.lib, 'b/SSIS-001ㅁ.ko.srt'))).toBe(true)
      expect(r.warnings.join(' ')).toContain('자막')
    } finally {
      await t.close()
    }
  })

  it('영상 전송을 기다리는 동안 바뀐 자막은 남긴다', async () => {
    const t = await setup('changed-subtitle', (a) => {
      touch(a, 'a/SSIS-001.mp4')
      touch(a, 'b/SSIS-001.mp4')
      touch(a, 'b/SSIS-001.ko.srt')
    })
    try {
      const keep = t.at('a/SSIS-001.mp4'),
        other = t.at('b/SSIS-001.mp4')
      const sub = path.join(t.lib, 'b/SSIS-001.ko.srt')
      const bin = fakeTrash(t.dir)
      const r = await t.svc.dedupe({ files: [keep.id, other.id], keep: keep.id, place: keep.id, name: 'keep', rating: 0, adoptSubs: false }, async (p) => {
        await bin.trashItem(p)
        if (p.endsWith('.mp4')) fs.utimesSync(sub, new Date(), new Date())
      })
      expect(fs.existsSync(sub)).toBe(true)
      expect(r.warnings.join(' ')).toContain('자막')
    } finally {
      await t.close()
    }
  })
})
