// 기록 따라가기 안전망: 평점·검수 승인 이름 바꾸기(하위 폴더)·옮기기·중복 정리가 정한 품번·이름 바꾼 기록·목록을 새 자리에 맞추는지.
// 다시 훑기(carryAssigned·markMovedRenames)가 같은 일을 뒤에서 고쳐 주기도 하므로, 작업이 끝난 바로 그때(훑기 결과가 오기 전)의 기록을 본다.
// 가짜 영상(몇 바이트)을 tests/.tmp에 만들고, 휴지통은 가짜(trash 폴더로 옮겨 둔다)를 쓴다. 끝에는 carry.ts의 기록 함수를 직접 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { DedupeEntry, MoveEntry, RenameEntry, VideoFile } from '@shared/videoTypes'
import { dedupedState, movedState, relocatedFile } from '../../src/main/videos/carry'
import { fileId, fileKey, relDir } from '../../src/main/videos/scan'
import type { VideoState } from '../../src/main/videos/store'
import { exdev, ls, MTIME, R, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)

/** 지금 기록 (디스크에 쓰기 전 것도) */
const state = (t: Setup) => t.svc['store'].state.get()
const key = (root: string, rel: string) => fileKey(root, R(rel))
/** 이름 바꾼 기록 하나 (videos.json에 미리 넣는다) */
const ren = (id: string, from: string, to: string, root = 'r1'): RenameEntry => ({ id, root, from: R(from), to: R(to), subs: [], at: 1, undone: false })
const renameOf = (t: Setup, id: string) => state(t).renames.find((r) => r.id === id)

/** 수정 시각을 MTIME에서 ms만큼 옮긴다 (크기는 그대로) */
const shiftMtime = (file: string, ms: number) => fs.utimesSync(file, MTIME, new Date(MTIME.getTime() + ms))

describe('하위 폴더의 이름 바꾸기', () => {
  it('평점: 이름 바꾼 기록·정한 품번·목록이 하위 폴더 경로로 남고, 되돌리기도 그 폴더에서', async () => {
    const t = await setup(
      'rating-sub',
      (lib) => {
        touch(lib, 'sub/dir/SSIS-001ㅁ.mp4', 8)
        touch(lib, 'sub/dir/SSIS-001ㅁ.ko.srt', 2)
        touch(lib, 'sub/dir/random clip.mp4', 9)
      },
      { state: { assigned: { [key('r1', 'sub/dir/random clip.mp4')]: { code: 'SSIS-002', name: 'random clip.mp4', size: 9 } } } },
    )
    try {
      const a = t.at('sub/dir/SSIS-001ㅁ.mp4')
      expect(t.svc.setRating([a.id], 2)).toEqual({ changed: 1, failed: [] })
      expect(ls(path.join(t.lib, 'sub', 'dir'))).toEqual(['SSIS-001ㅁㅁ.ko.srt', 'SSIS-001ㅁㅁ.mp4', 'random clip.mp4'])
      expect(state(t).renames[0]).toMatchObject({ kind: 'rating', root: 'r1', from: R('sub/dir/SSIS-001ㅁ.mp4'), to: R('sub/dir/SSIS-001ㅁㅁ.mp4'), undone: false })
      expect(t.at('sub/dir/SSIS-001ㅁㅁ.mp4')).toMatchObject({ code: 'SSIS-001', firstSeen: a.firstSeen })

      // 정한 품번은 하위 폴더의 새 이름으로
      const clip = t.at('sub/dir/random clip.mp4')
      expect(clip).toMatchObject({ code: 'SSIS-002', how: 'assigned' })
      expect(t.svc.setRating([clip.id], 1).changed).toBe(1)
      expect(state(t).assigned[key('r1', 'sub/dir/random clipㅁ.mp4')]).toEqual({ code: 'SSIS-002', name: 'random clipㅁ.mp4', size: 9 })
      expect(state(t).assigned[key('r1', 'sub/dir/random clip.mp4')]).toBeUndefined()
      expect(state(t).renames[0]).toMatchObject({ from: R('sub/dir/random clip.mp4'), to: R('sub/dir/random clipㅁ.mp4') })

      // 되돌리기: 그 폴더 안에서 원래 이름으로, 정한 품번도 원래 경로로
      t.svc.undoRename(state(t).renames[0].id)
      expect(ls(path.join(t.lib, 'sub', 'dir'))).toEqual(['SSIS-001ㅁㅁ.ko.srt', 'SSIS-001ㅁㅁ.mp4', 'random clip.mp4'])
      expect(state(t).assigned[key('r1', 'sub/dir/random clip.mp4')]).toEqual({ code: 'SSIS-002', name: 'random clip.mp4', size: 9 })
      await t.svc.scan()
      expect(t.at('sub/dir/random clip.mp4')).toMatchObject({ code: 'SSIS-002', how: 'assigned' })
      expect(t.added).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('검수 승인 이름 바꾸기: 하위 폴더 경로로 기록하고 정한 품번도 그 경로로', async () => {
    const t = await setup('accept-sub', (lib) => {
      touch(lib, 'sub/ipx997.mp4', 8)
    })
    try {
      const f = t.at('sub/ipx997.mp4')
      expect(f.review).toMatchObject({ code: 'IPX-997' })
      expect(t.svc.accept([f.id], true)).toEqual({ linked: 1, renamed: 1, kept: 0, failed: [] })
      expect(ls(path.join(t.lib, 'sub'))).toEqual(['ipx-997.mp4'])
      expect(state(t).renames[0]).toMatchObject({ root: 'r1', from: R('sub/ipx997.mp4'), to: R('sub/ipx-997.mp4'), undone: false })
      expect(state(t).assigned[key('r1', 'sub/ipx-997.mp4')]).toEqual({ code: 'IPX-997', name: 'ipx-997.mp4', size: 8 })
      expect(state(t).assigned[key('r1', 'sub/ipx997.mp4')]).toBeUndefined()
      expect(t.at('sub/ipx-997.mp4')).toMatchObject({ code: 'IPX-997', how: 'assigned', review: null })

      t.svc.undoRename(state(t).renames[0].id)
      expect(ls(path.join(t.lib, 'sub'))).toEqual(['ipx997.mp4'])
      expect(state(t).assigned[key('r1', 'sub/ipx997.mp4')]).toEqual({ code: 'IPX-997', name: 'ipx997.mp4', size: 8 })
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('옮기기의 기록 따라가기', () => {
  it('옮긴 파일의 이름 바꾼 기록은 바로 "옮겨짐"이 된다 (대소문자 무시). 되돌린 기록·다른 파일의 기록은 그대로', async () => {
    const t = await setup(
      'move-renames',
      (lib) => {
        touch(lib, 'down/SSIS-001.mp4', 8)
        touch(lib, 'down/SSIS-002.mp4', 9)
      },
      {
        state: {
          renames: [
            ren('k1', 'down/old1.mp4', 'down/ssis-001.MP4'),
            ren('k2', 'down/old2.mp4', 'down/SSIS-002.mp4'),
            { ...ren('k3', 'down/older.mp4', 'down/SSIS-001.mp4'), undone: true },
          ],
        },
      },
    )
    try {
      expect(renameOf(t, 'k1')?.moved).toBeFalsy()
      const a = t.at('down/SSIS-001.mp4')
      const r = await t.svc.move({ ids: [a.id], root: 'r1', dir: R('x/y') })
      expect(r).toMatchObject({ moved: 1, failed: [] })
      // 훑기 결과가 오기 전에 이미 표시돼 있고, 목록도 새 폴더 경로다
      expect(renameOf(t, 'k1')).toMatchObject({ moved: true })
      expect(t.at('x/y/SSIS-001.mp4')).toMatchObject({ dir: R('x/y'), name: 'SSIS-001.mp4', code: 'SSIS-001', firstSeen: a.firstSeen })
      expect(renameOf(t, 'k2')?.moved).toBeFalsy()
      expect(renameOf(t, 'k3')).toEqual({ ...ren('k3', 'down/older.mp4', 'down/SSIS-001.mp4'), undone: true })
      expect(() => t.svc.undoRename('k1')).toThrow(/되돌릴 수 없습니다/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('되돌리기는 크기가 같아도 수정 시각이 2초 넘게 다르면 하지 않는다 (2초 안은 같은 파일로 본다)', async () => {
    const t = await setup('move-undo-mtime', (lib) => {
      touch(lib, 'a/SSIS-001.mp4', 8)
      touch(lib, 'a/SSIS-002.mp4', 8)
    })
    try {
      const r = await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id, t.at('a/SSIS-002.mp4').id], root: 'r1', dir: 'b' })
      expect(r.moved).toBe(2)
      shiftMtime(path.join(t.lib, 'b', 'SSIS-001.mp4'), 5000)
      shiftMtime(path.join(t.lib, 'b', 'SSIS-002.mp4'), 1500)
      const u = await t.svc.undoMove(r.batch!)
      expect(u).toMatchObject({ moved: 1, failed: [{ name: 'SSIS-001.mp4', reason: expect.stringMatching(/옮긴 파일이 아닙니다/) }] })
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-002.mp4'])
      expect(ls(path.join(t.lib, 'b'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('중복 정리의 기록 따라가기', () => {
  it('남길 파일의 정한 품번은 새 자리로, 휴지통으로 간 파일의 정한 품번은 지우고 이름 바꾼 기록은 "옮겨짐". 되돌리면 정한 품번도 원래 경로로', async () => {
    const t = await setup(
      'dedupe-had',
      (lib) => {
        touch(lib, 'A/SSIS-001.mp4', 8)
        touch(lib, 'B/my clip.mp4', 12)
        touch(lib, 'C/SSIS-001 old.mp4', 5)
        touch(lib, 'D/SSIS-001 other.mp4', 6)
      },
      {
        state: {
          assigned: {
            [key('r1', 'B/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 12 },
            [key('r1', 'C/SSIS-001 old.mp4')]: { code: 'SSIS-001', name: 'SSIS-001 old.mp4', size: 5 },
          },
          renames: [
            ren('kb', 'B/x.mp4', 'B/my clip.mp4'),
            ren('kc', 'C/y.mp4', 'C/SSIS-001 old.mp4'),
            ren('ka', 'A/z.mp4', 'A/SSIS-001.mp4'),
            ren('kd', 'D/w.mp4', 'D/SSIS-001 other.mp4'),
          ],
        },
      },
    )
    try {
      const a = t.at('A/SSIS-001.mp4')
      const b = t.at('B/my clip.mp4')
      const c = t.at('C/SSIS-001 old.mp4')
      expect(b).toMatchObject({ code: 'SSIS-001', how: 'assigned' })
      const bin = fakeTrash(t.dir)
      const r = await t.svc.dedupe({ files: [a.id, b.id, c.id], keep: b.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
      expect(r).toMatchObject({ name: 'my clip.mp4', moved: true, copied: false, warnings: [] })
      // 훑기 결과가 오기 전에 이미 맞춰져 있다
      const s = state(t)
      expect(s.assigned[key('r1', 'A/my clip.mp4')]).toEqual({ code: 'SSIS-001', name: 'my clip.mp4', size: 12 })
      expect(s.assigned[key('r1', 'B/my clip.mp4')]).toBeUndefined()
      expect(s.assigned[key('r1', 'C/SSIS-001 old.mp4')]).toBeUndefined()
      expect(renameOf(t, 'kb')).toMatchObject({ moved: true })
      expect(renameOf(t, 'kc')).toMatchObject({ moved: true })
      expect(renameOf(t, 'ka')).toMatchObject({ moved: true })
      expect(renameOf(t, 'kd')?.moved).toBeFalsy()
      expect(t.files().map((f) => f.rel)).toEqual(expect.arrayContaining([R('A/my clip.mp4'), R('D/SSIS-001 other.mp4')]))
      expect(t.files().map((f) => f.rel)).not.toEqual(expect.arrayContaining([R('B/my clip.mp4')]))
      expect(t.at('A/my clip.mp4')).toMatchObject({ code: 'SSIS-001', how: 'assigned', dir: 'A', firstSeen: b.firstSeen })

      // 되돌리기 (같은 드라이브): 남긴 파일이 원래 자리로, 정한 품번도 원래 경로·이름으로
      await t.svc.scan()
      t.svc.undoDedupe(t.svc.dedupes()[0].id)
      expect(ls(path.join(t.lib, 'B'))).toEqual(['my clip.mp4'])
      expect(state(t).assigned[key('r1', 'B/my clip.mp4')]).toEqual({ code: 'SSIS-001', name: 'my clip.mp4', size: 12 })
      expect(state(t).assigned[key('r1', 'A/my clip.mp4')]).toBeUndefined()
      expect(t.at('B/my clip.mp4')).toMatchObject({ code: 'SSIS-001', how: 'assigned', dir: 'B' })
    } finally {
      await t.close()
    }
  }, 30_000)

  it('위 폴더 이름으로 정한 품번은 새 자리에 고정한다 (옮기면 잃는다)', async () => {
    const t = await setup('dedupe-folder', (lib) => {
      touch(lib, 'SSIS-002/video.mp4', 12)
      touch(lib, 'B/SSIS-002.mp4', 8)
    })
    try {
      const v = t.at('SSIS-002/video.mp4')
      const p = t.at('B/SSIS-002.mp4')
      expect(v).toMatchObject({ code: 'SSIS-002', how: 'folder' })
      const bin = fakeTrash(t.dir)
      await t.svc.dedupe({ files: [v.id, p.id], keep: v.id, place: p.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
      expect(state(t).assigned[key('r1', 'B/video.mp4')]).toEqual({ code: 'SSIS-002', name: 'video.mp4', size: 12 })
      await t.svc.scan()
      expect(t.at('B/video.mp4')).toMatchObject({ code: 'SSIS-002', how: 'assigned' })
    } finally {
      await t.close()
    }
  }, 30_000)

  it('자리 파일 이름을 쓰면 자리 파일의 정한 품번을 새 이름에 고정하고, 남길 파일 이름을 쓰면 고정하지 않는다', async () => {
    const t = await setup(
      'dedupe-place',
      (lib) => {
        touch(lib, 'A/my clip.mp4', 8)
        touch(lib, 'B/SSIS-001 FHD.mkv', 12)
        touch(lib, 'C/home.mp4', 8)
        touch(lib, 'D/SSIS-002 FHD.mkv', 12)
      },
      {
        state: {
          assigned: {
            [key('r1', 'A/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 8 },
            [key('r1', 'C/home.mp4')]: { code: 'SSIS-002', name: 'home.mp4', size: 8 },
          },
        },
      },
    )
    try {
      const bin = fakeTrash(t.dir)
      const a = t.at('A/my clip.mp4')
      const b = t.at('B/SSIS-001 FHD.mkv')
      expect(a).toMatchObject({ code: 'SSIS-001', how: 'assigned' })
      expect(b).toMatchObject({ code: 'SSIS-001', how: 'name' })
      const r = await t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, bin.trashItem)
      expect(r.name).toBe('my clip.mkv')
      expect(state(t).assigned[key('r1', 'A/my clip.mkv')]).toEqual({ code: 'SSIS-001', name: 'my clip.mkv', size: 12 })
      expect(state(t).assigned[key('r1', 'A/my clip.mp4')]).toBeUndefined()

      await t.svc.scan()
      const c = t.at('C/home.mp4')
      const d = t.at('D/SSIS-002 FHD.mkv')
      const r2 = await t.svc.dedupe({ files: [c.id, d.id], keep: d.id, place: c.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
      expect(r2.name).toBe('SSIS-002 FHD.mkv')
      expect(state(t).assigned[key('r1', 'C/SSIS-002 FHD.mkv')]).toBeUndefined()
      expect(state(t).assigned[key('r1', 'C/home.mp4')]).toBeUndefined()
    } finally {
      await t.close()
    }
  }, 30_000)

  it('다른 드라이브에서 원본을 휴지통으로 못 보냈으면 원본의 정한 품번·목록·이름 바꾼 기록은 그대로 두고, 새 파일에도 정한 품번을 둔다', async () => {
    const t = await setup(
      'dedupe-left',
      (lib, lib2) => {
        touch(lib, 'A/SSIS-001.mp4', 8)
        touch(lib2, 'clip final.mp4', 12)
      },
      {
        state: {
          assigned: { [key('r2', 'clip final.mp4')]: { code: 'SSIS-001', name: 'clip final.mp4', size: 12 } },
          renames: [ren('k2', 'old final.mp4', 'clip final.mp4', 'r2'), ren('k1', 'A/x.mp4', 'A/SSIS-001.mp4')],
        },
      },
    )
    try {
      const place = t.at('A/SSIS-001.mp4')
      const keep = t.at('clip final.mp4', 'r2')
      const original = path.join(t.lib2, 'clip final.mp4')
      const bin = fakeTrash(t.dir, (p) => p === original)
      const r = await t.svc.dedupe({ files: [place.id, keep.id], keep: keep.id, place: place.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem, exdev)
      expect(r).toMatchObject({ name: 'clip final.mp4', copied: true, warnings: [expect.stringMatching(/원래 자리에 남아/)] })
      expect(fs.existsSync(original)).toBe(true)
      expect(fs.existsSync(path.join(t.lib, 'A', 'clip final.mp4'))).toBe(true)
      const s = state(t)
      expect(s.assigned[key('r2', 'clip final.mp4')]).toEqual({ code: 'SSIS-001', name: 'clip final.mp4', size: 12 })
      expect(s.assigned[key('r1', 'A/clip final.mp4')]).toEqual({ code: 'SSIS-001', name: 'clip final.mp4', size: 12 })
      expect(renameOf(t, 'k2')?.moved).toBeFalsy()
      expect(renameOf(t, 'k1')).toMatchObject({ moved: true })
      expect(t.at('clip final.mp4', 'r2')).toMatchObject({ id: keep.id, code: 'SSIS-001' })
      expect(t.at('A/clip final.mp4')).toMatchObject({ code: 'SSIS-001' })
      expect(t.files().some((f) => f.id === place.id)).toBe(false)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('되돌리기는 크기가 같아도 수정 시각이 2초 넘게 다르면 하지 않는다 (2초 안은 남긴 파일로 본다)', async () => {
    const t = await setup('dedupe-undo-mtime', (lib) => {
      touch(lib, 'A/SSIS-001.mp4', 8)
      touch(lib, 'B/SSIS-001 hd.mp4', 12)
    })
    try {
      const a = t.at('A/SSIS-001.mp4')
      const b = t.at('B/SSIS-001 hd.mp4')
      const bin = fakeTrash(t.dir)
      await t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, bin.trashItem)
      const now = path.join(t.lib, 'A', 'SSIS-001.mp4')
      expect(fs.statSync(now).size).toBe(12)
      const [entry] = t.svc.dedupes()
      shiftMtime(now, 5000)
      expect(() => t.svc.undoDedupe(entry.id)).toThrow(/남긴 파일이 아닙니다/)
      expect(ls(path.join(t.lib, 'B'))).toEqual([])
      shiftMtime(now, 1500)
      t.svc.undoDedupe(entry.id)
      expect(ls(path.join(t.lib, 'B'))).toEqual(['SSIS-001 hd.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('남길 파일이 제자리·같은 이름이면 정한 품번을 그대로 둔다 (지운 뒤 같은 열쇠로 다시 넣는다)', async () => {
    const t = await setup(
      'dedupe-stay',
      (lib) => {
        touch(lib, 'A/my clip.mp4', 12)
        touch(lib, 'B/SSIS-001.mp4', 8)
      },
      { state: { assigned: { [key('r1', 'A/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 12 } } } },
    )
    try {
      const keep = t.at('A/my clip.mp4')
      const other = t.at('B/SSIS-001.mp4')
      const bin = fakeTrash(t.dir)
      const r = await t.svc.dedupe({ files: [keep.id, other.id], keep: keep.id, place: keep.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
      expect(r).toMatchObject({ name: 'my clip.mp4', moved: false, copied: false })
      expect(state(t).assigned[key('r1', 'A/my clip.mp4')]).toEqual({ code: 'SSIS-001', name: 'my clip.mp4', size: 12 })
      expect(t.svc.dedupes()[0]).toMatchObject({ from: ['r1', R('A/my clip.mp4')], to: ['r1', R('A/my clip.mp4')] })
    } finally {
      await t.close()
    }
  }, 30_000)

  // 남길 파일이 제자리·같은 이름인 정리를 되돌리면 두 열쇠(새 자리·원래 자리)가 같다. 예전에는 새 열쇠에 쓴 뒤 옛 열쇠를 지워 정한 품번이 사라졌다
  it('제자리·같은 이름으로 남긴 정리를 되돌려도 정한 품번이 남는다', async () => {
    const t = await setup(
      'dedupe-stay-undo',
      (lib) => {
        touch(lib, 'A/my clip.mp4', 12)
        touch(lib, 'B/SSIS-001.mp4', 8)
      },
      { state: { assigned: { [key('r1', 'A/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 12 } } } },
    )
    try {
      const keep = t.at('A/my clip.mp4')
      const other = t.at('B/SSIS-001.mp4')
      const bin = fakeTrash(t.dir)
      await t.svc.dedupe({ files: [keep.id, other.id], keep: keep.id, place: keep.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
      await t.svc.scan()
      t.svc.undoDedupe(t.svc.dedupes()[0].id)
      expect(state(t).assigned[key('r1', 'A/my clip.mp4')]).toMatchObject({ code: 'SSIS-001' })
      await t.svc.scan()
      expect(t.at('A/my clip.mp4')).toMatchObject({ code: 'SSIS-001', how: 'assigned' })
    } finally {
      await t.close()
    }
  }, 30_000)
})

// ---- carry.ts의 기록 함수 (ctx 없이 기록만 받아 새 기록을 돌려준다) ----

const blankState = (over: Partial<VideoState> = {}): VideoState => ({
  roots: [],
  assigned: {},
  renames: [],
  thumbsPaused: false,
  options: { staleRescan: true, staleMinutes: 30 },
  dedupes: [],
  notDup: [],
  lengthOk: [],
  pendingDedupe: null,
  moves: [],
  pendingMove: null,
  moveLeftovers: [],
  moveStranded: [],
  ratingQueue: [],
  trashQueue: [],
  ...over,
})
/** 목록의 파일 하나 (기본: 이름으로 찾은 SSIS-001, 8바이트) */
const vf = (root: string, rel: string, over: Partial<VideoFile> = {}): VideoFile => ({
  id: fileId(root, R(rel)),
  root,
  rel: R(rel),
  name: path.basename(R(rel)),
  dir: relDir(R(rel)),
  size: 8,
  mtime: 1,
  kind: 'catalog',
  code: 'SSIS-001',
  how: 'name',
  part: null,
  subs: 0,
  dvd: false,
  review: null,
  ...over,
})
const moveEntry = (from: [string, string], to: [string, string], over: Partial<MoveEntry> = {}): MoveEntry => ({
  id: 'm1',
  batch: 'b1',
  at: 1,
  code: 'SSIS-001',
  from: [from[0], R(from[1])],
  to: [to[0], R(to[1])],
  subs: [],
  copied: false,
  size: 8,
  mtime: 1,
  undone: false,
  ...over,
})
const dedupeEntry: DedupeEntry = { id: 'd1', at: 1, code: 'SSIS-001', from: ['r1', 'x'], to: ['r1', 'y'], subs: [], trashed: [], copied: false, undone: false }

describe('carry.ts: 옮긴 파일의 기록 (movedState·relocatedFile)', () => {
  it('relocatedFile: 번호·영상 폴더·경로·이름·폴더만 새 경로를 따른다', () => {
    const f = vf('r1', 'a/x.mp4', { firstSeen: 5, subs: 2, how: 'assigned' })
    expect(relocatedFile(f, 'r2', R('b/c/x.mp4'))).toEqual({ ...f, id: fileId('r2', R('b/c/x.mp4')), root: 'r2', rel: R('b/c/x.mp4'), name: 'x.mp4', dir: R('b/c') })
    expect(relocatedFile(f, 'r1', 'y.mp4')).toMatchObject({ rel: 'y.mp4', name: 'y.mp4', dir: '' })
  })

  it('정한 품번은 옛 열쇠를 지우고 새 열쇠로 (이름·크기는 새 것), 다른 열쇠는 그대로. 받은 기록은 바꾸지 않는다', () => {
    const s = blankState({ assigned: { [key('r1', 'a/x.mp4')]: { code: 'IPX-997', name: 'x.mp4', size: 3 }, [key('r1', 'other.mp4')]: { code: null } } })
    const before = structuredClone(s)
    const next = movedState(s, moveEntry(['r1', 'a/x.mp4'], ['r2', 'b/x.mp4'], { size: 9 }), null, vf('r1', 'a/x.mp4', { how: 'assigned', code: 'IPX-997' }), 10)
    expect(next.assigned).toEqual({ [key('r2', 'b/x.mp4')]: { code: 'IPX-997', name: 'x.mp4', size: 9 }, [key('r1', 'other.mp4')]: { code: null } })
    expect(s).toEqual(before)
  })

  it('위 폴더 이름으로 정한 품번은 (품번이 있을 때만) 새 자리에 고정하고, 이름으로 찾은 품번은 고정하지 않는다', () => {
    const e = moveEntry(['r1', 'SSIS-002/video.mp4'], ['r1', 'b/video.mp4'], { size: 12 })
    const from = (over: Partial<VideoFile>) => vf('r1', 'SSIS-002/video.mp4', over)
    expect(movedState(blankState(), e, null, from({ how: 'folder', code: 'SSIS-002' }), 10).assigned).toEqual({
      [key('r1', 'b/video.mp4')]: { code: 'SSIS-002', name: 'video.mp4', size: 12 },
    })
    expect(movedState(blankState(), e, null, from({ how: 'folder', code: null }), 10).assigned).toEqual({})
    expect(movedState(blankState(), e, null, from({ how: 'name' }), 10).assigned).toEqual({})
    expect(movedState(blankState(), e, null, undefined, 10).assigned).toEqual({})
  })

  it('옛 열쇠와 새 열쇠가 같으면 (대소문자만 다른 경로) 지운 뒤 다시 써서 남는다', () => {
    const s = blankState({ assigned: { [key('r1', 'a/x.mp4')]: { code: 'IPX-997', name: 'x.mp4', size: 8 } } })
    expect(movedState(s, moveEntry(['r1', 'a/x.mp4'], ['r1', 'A/X.mp4']), null, undefined, 10).assigned).toEqual({
      [key('r1', 'a/x.mp4')]: { code: 'IPX-997', name: 'X.mp4', size: 8 },
    })
  })

  it('그 파일의 이름 바꾼 기록만 "옮겨짐"이 된다 (대소문자 무시). 되돌린 기록·다른 영상 폴더의 기록은 그대로', () => {
    const s = blankState({
      renames: [ren('k1', 'a/old.mp4', 'A/X.MP4'), ren('k2', 'a/y0.mp4', 'a/y.mp4'), { ...ren('k3', 'a/w.mp4', 'a/x.mp4'), undone: true }, ren('k4', 'a/old.mp4', 'a/x.mp4', 'r2')],
    })
    const next = movedState(s, moveEntry(['r1', 'a/x.mp4'], ['r1', 'b/x.mp4']), null, undefined, 10)
    expect(next.renames).toEqual([{ ...s.renames[0], moved: true }, s.renames[1], s.renames[2], s.renames[3]])
  })

  it('옮긴 기록: 새 기록은 앞에 (최근 maxLog개), 같은 기록이 이미 있으면 그대로, 되돌리기는 그 기록에 되돌림 표시', () => {
    const old = [moveEntry(['r1', 'p.mp4'], ['r1', 'q/p.mp4'], { id: 'o1' }), moveEntry(['r1', 'r.mp4'], ['r1', 'q/r.mp4'], { id: 'o2' })]
    const e = moveEntry(['r1', 'a/x.mp4'], ['r1', 'b/x.mp4'], { id: 'n1' })
    expect(movedState(blankState({ moves: old }), e, null, undefined, 2).moves).toEqual([e, old[0]])
    const same = blankState({ moves: [e, ...old] })
    expect(movedState(same, e, null, undefined, 10).moves).toBe(same.moves)
    expect(movedState(blankState({ moves: old }), e, 'o2', undefined, 10).moves).toEqual([old[0], { ...old[1], undone: true }])
  })
})

describe('carry.ts: 중복 정리의 기록 (dedupedState)', () => {
  it('남길 파일의 정한 품번을 지우고 새 자리에 고정한다 (품번·크기는 남길 파일 것), 휴지통으로 간 파일의 정한 품번은 지운다', () => {
    const keep = vf('r1', 'B/my clip.mp4', { how: 'assigned', size: 12 })
    const place = vf('r1', 'A/SSIS-001.mp4')
    const other = vf('r1', 'C/SSIS-001 old.mp4', { size: 5 })
    const s = blankState({
      assigned: {
        [key('r1', 'B/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 12 },
        [key('r1', 'C/SSIS-001 old.mp4')]: { code: 'SSIS-001' },
        [key('r1', 'D/z.mp4')]: { code: null },
      },
    })
    const before = structuredClone(s)
    const next = dedupedState(s, { keep, place, gone: [place, other], newRel: R('A/my clip.mp4'), name: 'keep', entry: dedupeEntry, originalLeft: false }, 10)
    expect(next.assigned).toEqual({ [key('r1', 'D/z.mp4')]: { code: null }, [key('r1', 'A/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 12 } })
    expect(s).toEqual(before)
  })

  it('정한 품번이 없으면 위 폴더 이름으로 정했거나, 자리 파일 이름을 쓰는데 자리 파일의 품번을 정해 둔 때만 고정한다', () => {
    const place = vf('r1', 'A/home.mp4', { how: 'assigned' })
    const run = (keep: VideoFile, name: 'keep' | 'place', pl = place) =>
      dedupedState(blankState(), { keep, place: pl, gone: [pl], newRel: R('A/new.mkv'), name, entry: dedupeEntry, originalLeft: false }, 10).assigned
    const pinned = { [key('r1', 'A/new.mkv')]: { code: 'SSIS-001', name: 'new.mkv', size: 12 } }
    expect(run(vf('r1', 'SSIS-001/v.mkv', { how: 'folder', size: 12 }), 'keep')).toEqual(pinned)
    expect(run(vf('r1', 'B/SSIS-001.mkv', { size: 12 }), 'place')).toEqual(pinned)
    expect(run(vf('r1', 'B/SSIS-001.mkv', { size: 12 }), 'keep')).toEqual({})
    expect(run(vf('r1', 'B/SSIS-001.mkv', { size: 12 }), 'place', vf('r1', 'A/SSIS-001.mp4'))).toEqual({})
  })

  it('남길 파일이 제자리·같은 이름이면 (열쇠가 같으면) 지운 뒤 다시 고정해서 남는다', () => {
    const keep = vf('r1', 'A/my clip.mp4', { how: 'assigned', size: 12 })
    const s = blankState({ assigned: { [key('r1', 'A/my clip.mp4')]: { code: 'SSIS-001', name: 'my clip.mp4', size: 12 } } })
    const next = dedupedState(s, { keep, place: keep, gone: [vf('r1', 'B/SSIS-001.mp4')], newRel: keep.rel, name: 'keep', entry: dedupeEntry, originalLeft: false }, 10)
    expect(next.assigned).toEqual(s.assigned)
  })

  it('이름 바꾼 기록은 남긴 파일·휴지통으로 간 파일 것만 "옮겨짐" (대소문자 무시). 원본이 남았으면 원본의 정한 품번·기록은 그대로', () => {
    const keep = vf('r2', 'clip final.mp4', { how: 'assigned', size: 12 })
    const place = vf('r1', 'A/SSIS-001.mp4')
    const kept = { code: 'SSIS-001', name: 'clip final.mp4', size: 12 }
    const s = blankState({
      assigned: { [key('r2', 'clip final.mp4')]: kept },
      renames: [
        ren('k2', 'old.mp4', 'clip final.mp4', 'r2'),
        ren('k1', 'A/x.mp4', 'a/ssis-001.MP4'),
        { ...ren('k3', 'A/y.mp4', 'A/SSIS-001.mp4'), undone: true },
        ren('k4', 'D/w.mp4', 'D/w2.mp4'),
      ],
    })
    const d = { keep, place, gone: [place], newRel: R('A/clip final.mp4'), name: 'keep' as const, entry: dedupeEntry }
    const left = dedupedState(s, { ...d, originalLeft: true }, 10)
    expect(left.assigned).toEqual({ [key('r2', 'clip final.mp4')]: kept, [key('r1', 'A/clip final.mp4')]: kept })
    expect(left.renames).toEqual([s.renames[0], { ...s.renames[1], moved: true }, s.renames[2], s.renames[3]])
    const done = dedupedState(s, { ...d, originalLeft: false }, 10)
    expect(done.assigned).toEqual({ [key('r1', 'A/clip final.mp4')]: kept })
    expect(done.renames).toEqual([{ ...s.renames[0], moved: true }, { ...s.renames[1], moved: true }, s.renames[2], s.renames[3]])
  })

  it('정리 기록은 앞에 더한다 (최근 maxLog개)', () => {
    const olds = [
      { ...dedupeEntry, id: 'o1' },
      { ...dedupeEntry, id: 'o2' },
    ]
    const keep = vf('r1', 'B/x.mp4')
    const next = dedupedState(blankState({ dedupes: olds }), { keep, place: keep, gone: [], newRel: keep.rel, name: 'keep', entry: dedupeEntry, originalLeft: false }, 2)
    expect(next.dedupes).toEqual([dedupeEntry, olds[0]])
  })
})
