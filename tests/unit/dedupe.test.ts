// 중복 정리 (videos.test.ts에서 나눔): 남길 파일을 고른 자리에 두고 나머지는 가짜 휴지통으로. 진행 기록·되돌리기·다른 드라이브·품번 없는 영상 묶음.
// 가짜 영상(몇 바이트)을 tests/.tmp에 만들어 확인한다. 휴지통은 가짜(trash 폴더로 옮겨 둔다), ffmpeg는 끈다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { dupSignature, playKey, type VideoFile, type VideosAdded } from '@shared/videoTypes'
import type { VideoService } from '../../src/main/videos/service'
import { identityOf } from '../../src/main/videos/dedupeSafety'
import { findNoCodeGroups } from '../../src/renderer/src/dups'
import { cleanTmp, tmpDir } from './tmp'
import { fakeTrash, makeCatalog, makeService, touch } from './videoFixture'

afterAll(cleanTmp)

describe('VideoService', () => {
  describe('중복 정리', () => {
    async function setup(name: string, build: (lib: string, lib2: string) => void) {
      const dir = tmpDir(`videos-dedupe-${name}-`)
      const lib = path.join(dir, 'lib')
      const lib2 = path.join(dir, 'lib2')
      build(lib, lib2)
      const added: VideosAdded[] = []
      const svc = makeService(dir, { catalog: { isReady: true, busy: false, dbFile: makeCatalog(dir) }, emitAdded: (a) => added.push(a) })
      const r1 = await svc.addRoot(lib)
      const r2 = fs.existsSync(lib2) ? await svc.addRoot(lib2) : null
      await svc.scan()
      const files = () => svc.listing().files
      const at = (rel: string) => {
        const f = files().find((x) => x.rel === rel.split('/').join(path.sep))
        if (!f) throw new Error(`목록에 없음: ${rel}`)
        return f
      }
      // 정리 뒤에 건 다시 훑기를 끝내고 닫는다 (안 그러면 폴더를 지운 뒤 훑기가 돈다)
      const close = async () => {
        await svc.scan().catch(() => 0)
        await svc.close()
      }
      return { dir, lib, lib2, svc, added, files, at, r1, r2, close }
    }

    it('더 좋은 B를 A 자리에 A 이름으로: A·나머지·A 자막은 휴지통, B 자막은 따라오고 평점은 고른 것, 되돌리기', async () => {
      const t = await setup('place', (lib) => {
        touch(lib, '배우/아오이/SSIS-001ㅁ.mp4', 8)
        touch(lib, '배우/아오이/SSIS-001ㅁ.srt', 2)
        touch(lib, '새 폴더/site800.com@SSIS-001ㅁㅁㅁ.mp4', 12)
        touch(lib, '새 폴더/site800.com@SSIS-001ㅁㅁㅁ.ko.srt', 3)
        touch(lib, '백업/SSIS-001.mp4', 5)
        touch(lib, '배우/아오이/other.mp4', 4)
      })
      try {
        const a = t.at('배우/아오이/SSIS-001ㅁ.mp4')
        const b = t.at('새 폴더/site800.com@SSIS-001ㅁㅁㅁ.mp4')
        const c = t.at('백업/SSIS-001.mp4')
        const bin = fakeTrash(t.dir)
        const r = await t.svc.dedupe({ files: [a.id, b.id, c.id], keep: b.id, place: a.id, name: 'place', rating: 3, adoptSubs: true }, bin.trashItem)
        expect(r).toMatchObject({ name: 'SSIS-001ㅁㅁㅁ.mp4', moved: true, copied: false, warnings: [] })
        // B의 내용이 A 자리에 A 이름(평점 3)으로, B 자막도 새 이름으로 (B에 자막이 있으니 A 자막은 데려오지 않는다)
        expect(fs.readdirSync(path.join(t.lib, '배우', '아오이')).sort()).toEqual(['SSIS-001ㅁㅁㅁ.ko.srt', 'SSIS-001ㅁㅁㅁ.mp4', 'other.mp4'])
        expect(fs.statSync(path.join(t.lib, '배우', '아오이', 'SSIS-001ㅁㅁㅁ.mp4')).size).toBe(12)
        expect(fs.readdirSync(path.join(t.lib, '새 폴더'))).toEqual([])
        expect(bin.sent.map((p) => path.basename(p)).sort()).toEqual(['SSIS-001.mp4', 'SSIS-001ㅁ.mp4', 'SSIS-001ㅁ.srt'])
        // 목록에는 하나만, 처음 본 때는 B의 것 그대로, 다시 훑어도 "새 영상"이 아니다
        await t.svc.scan()
        const left = t.files().filter((f) => f.code === 'SSIS-001')
        expect(left.map((f) => f.rel)).toEqual([path.join('배우', '아오이', 'SSIS-001ㅁㅁㅁ.mp4')])
        expect(left[0]).toMatchObject({ firstSeen: b.firstSeen, subs: 1 })
        expect(t.added).toEqual([])
        // 기록과 되돌리기 (같은 드라이브): B와 자막이 원래 자리·이름으로
        const [entry] = t.svc.dedupes()
        expect(entry).toMatchObject({ code: 'SSIS-001', copied: false, undone: false })
        expect(entry.trashed).toHaveLength(3)
        t.svc.undoDedupe(entry.id)
        expect(fs.readdirSync(path.join(t.lib, '새 폴더')).sort()).toEqual(['site800.com@SSIS-001ㅁㅁㅁ.ko.srt', 'site800.com@SSIS-001ㅁㅁㅁ.mp4'])
        expect(t.svc.dedupes()[0].undone).toBe(true)
        expect(() => t.svc.undoDedupe(entry.id)).toThrow()
      } finally {
        await t.close()
      }
    }, 30_000)

    it('다른 드라이브: 임시 이름으로 복사해 끝까지 비교한 뒤 원본을 휴지통으로 (되돌리기는 없다)', async () => {
      const t = await setup('copy', (lib, lib2) => {
        touch(lib, '배우/SSIS-002.mp4', 8)
        fs.mkdirSync(lib2, { recursive: true })
        fs.writeFileSync(path.join(lib2, 'SSIS-002 FHD.mp4'), Buffer.from('better file 1234'))
        touch(lib2, 'SSIS-002 FHD.srt', 2)
      })
      try {
        const a = t.at('배우/SSIS-002.mp4')
        const b = t.at('SSIS-002 FHD.mp4')
        const bin = fakeTrash(t.dir)
        const exdev = () => {
          throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
        }
        const r = await t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem, exdev)
        expect(r).toMatchObject({ name: 'SSIS-002 FHD.mp4', copied: true, warnings: [] })
        expect(fs.readFileSync(path.join(t.lib, '배우', 'SSIS-002 FHD.mp4'), 'utf8')).toBe('better file 1234')
        expect(fs.existsSync(path.join(t.lib, '배우', 'SSIS-002 FHD.srt'))).toBe(true)
        // 원본(영상·자막)과 A는 휴지통, 임시 파일은 남지 않는다
        expect(bin.sent.map((p) => path.basename(p)).sort()).toEqual(['SSIS-002 FHD.mp4', 'SSIS-002 FHD.srt', 'SSIS-002.mp4'])
        expect(fs.readdirSync(path.join(t.lib, '배우')).filter((n) => n.endsWith('.tmp'))).toEqual([])
        expect(
          t
            .files()
            .filter((f) => f.code === 'SSIS-002')
            .map((f) => f.root),
        ).toEqual([t.r1.id])
        expect(() => t.svc.undoDedupe(t.svc.dedupes()[0].id)).toThrow(/다른 드라이브/)
      } finally {
        await t.close()
      }
    }, 30_000)

    it('진행 기록을 저장하지 못하면 (다시 해 봐도) 파일에 손대지 않고 그만둔다', async () => {
      const t = await setup('flush-fail', (lib) => {
        touch(lib, 'A/SSIS-003.mp4', 8)
        touch(lib, 'B/SSIS-003 hd.mp4', 12)
        touch(lib, 'B/SSIS-003 hd.srt', 2)
      })
      try {
        const a = t.at('A/SSIS-003.mp4')
        const b = t.at('B/SSIS-003 hd.mp4')
        const state = t.svc['store'].state
        const flush = vi.spyOn(state, 'flush').mockReturnValue(false)
        const bin = fakeTrash(t.dir)
        const req = { files: [a.id, b.id], keep: b.id, place: a.id, name: 'place' as const, rating: 0, adoptSubs: false }
        await expect(t.svc.dedupe(req, bin.trashItem)).rejects.toThrow('진행 기록을 저장하지 못해 정리하지 않았습니다')
        // 5번 해 보고 그만둔다. 아무것도 옮기거나 휴지통으로 보내지 않았고, 기록도 앞 것(없음) 그대로
        expect(flush).toHaveBeenCalledTimes(5)
        expect(bin.sent).toEqual([])
        expect(fs.readdirSync(path.join(t.lib, 'A'))).toEqual(['SSIS-003.mp4'])
        expect(fs.readdirSync(path.join(t.lib, 'B')).sort()).toEqual(['SSIS-003 hd.mp4', 'SSIS-003 hd.srt'])
        expect(state.get().pendingDedupe).toBeNull()
        expect(t.svc.dedupes()).toEqual([])
        expect(t.svc.cleaning()).toBe(false)

        // 다른 드라이브: 복사로 바뀐다는 기록을 못 쓰면 복사하지 않고 그만둔다
        flush.mockReset()
        flush.mockImplementation(() => !state.get().pendingDedupe?.copied)
        const exdev = () => {
          throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
        }
        await expect(t.svc.dedupe(req, bin.trashItem, exdev)).rejects.toThrow('남길 파일을 옮기지 못했습니다: 진행 기록을 저장하지 못해 정리하지 않았습니다')
        expect(bin.sent).toEqual([])
        expect(fs.readdirSync(path.join(t.lib, 'A'))).toEqual(['SSIS-003.mp4'])
        expect(fs.readdirSync(path.join(t.lib, 'B')).sort()).toEqual(['SSIS-003 hd.mp4', 'SSIS-003 hd.srt'])
        expect(state.get().pendingDedupe).toBeNull()

        // 저장이 되면 그대로 정리한다
        flush.mockRestore()
        await t.svc.scan()
        const r = await t.svc.dedupe(
          { ...req, files: [t.at('A/SSIS-003.mp4').id, t.at('B/SSIS-003 hd.mp4').id], keep: t.at('B/SSIS-003 hd.mp4').id, place: t.at('A/SSIS-003.mp4').id },
          bin.trashItem,
        )
        expect(r).toMatchObject({ name: 'SSIS-003.mp4', moved: true, copied: false })
        expect(bin.sent.map((p) => path.basename(p))).toEqual(['SSIS-003.mp4'])
      } finally {
        vi.restoreAllMocks()
        await t.close()
      }
    }, 30_000)

    it('자리 파일을 휴지통으로 못 보내면 남길 파일을 되돌리고 그만둔다, 다른 파일이 그 이름을 쓰면 시작하지 않는다', async () => {
      const t = await setup('fail', (lib) => {
        touch(lib, 'A/ABP-721.mp4', 8)
        touch(lib, 'B/abp-721 hd.mp4', 12)
        touch(lib, 'B/ABP-721.mp4.txt', 1)
      })
      try {
        const a = t.at('A/ABP-721.mp4')
        const b = t.at('B/abp-721 hd.mp4')
        const bin = fakeTrash(t.dir, (p) => p.endsWith(path.join('A', 'ABP-721.mp4')))
        await expect(t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, bin.trashItem)).rejects.toThrow(/그만뒀습니다/)
        expect(fs.readdirSync(path.join(t.lib, 'B')).sort()).toEqual(['ABP-721.mp4.txt', 'abp-721 hd.mp4'])
        expect(fs.readdirSync(path.join(t.lib, 'A'))).toEqual(['ABP-721.mp4'])
        expect(bin.sent).toEqual([])
        expect(t.svc.dedupes()).toEqual([])

        // A 자리에 B 이름으로 두려는데 A 폴더에 그 이름을 정리에 들지 않은 파일이 쓰고 있으면 시작하지 않는다 (덮어쓰지 않는다)
        touch(t.lib, 'A/abp-721 hd.mp4', 3)
        const ok = fakeTrash(t.dir)
        await expect(t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false }, ok.trashItem)).rejects.toThrow(/이미 있습니다/)
        expect(ok.sent).toEqual([])
        expect(fs.statSync(path.join(t.lib, 'A', 'abp-721 hd.mp4')).size).toBe(3)
        expect(fs.statSync(path.join(t.lib, 'B', 'abp-721 hd.mp4')).size).toBe(12)

        // 훑은 뒤 파일이 바뀌었으면 (크기) 시작하지 않는다 (실패한 정리가 건 다시 훑기는 먼저 끝낸다)
        await t.svc.scan()
        fs.writeFileSync(path.join(t.lib, 'B', 'abp-721 hd.mp4'), Buffer.alloc(13, 1))
        await expect(t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, ok.trashItem)).rejects.toThrow(/바뀌었습니다/)
        expect(ok.sent).toEqual([])
      } finally {
        await t.close()
      }
    }, 30_000)

    it('최종 이름을 쓰는 묶음 파일을 휴지통으로 못 보내면 (재생 중) 남길 파일을 되돌리고 .tmp를 남기지 않는다', async () => {
      const t = await setup('blocking', (lib) => {
        touch(lib, 'A/SSIS-001.mp4', 8)
        touch(lib, 'A/SSIS-001ㅁㅁ.mp4', 9)
        touch(lib, 'B/SSIS-001 FHD.mp4', 12)
        touch(lib, 'C/X.mp4', 1)
        touch(lib, 'C/SSIS-002.mp4', 5)
        touch(lib, 'C/SSIS-002ㅁ.mp4', 6)
      })
      try {
        const a = t.at('A/SSIS-001.mp4')
        const a2 = t.at('A/SSIS-001ㅁㅁ.mp4')
        const b = t.at('B/SSIS-001 FHD.mp4')
        const playing = (p: string) => p.endsWith('SSIS-001ㅁㅁ.mp4') || p.endsWith('SSIS-002ㅁ.mp4')
        const bin = fakeTrash(t.dir, playing)
        // B를 A 자리에 A 이름·평점 2로: 최종 이름 SSIS-001ㅁㅁ.mp4를 쓰는 파일이 재생 중
        await expect(t.svc.dedupe({ files: [a.id, a2.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 2, adoptSubs: false }, bin.trashItem)).rejects.toThrow(/원래대로/)
        expect(fs.readdirSync(path.join(t.lib, 'B'))).toEqual(['SSIS-001 FHD.mp4'])
        expect(fs.readdirSync(path.join(t.lib, 'A')).filter((n) => n.endsWith('.tmp'))).toEqual([])
        expect(t.svc.dedupes()).toEqual([])
        // 남길 파일이 제자리인데 최종 이름(평점)을 같은 폴더의 다른 파일이 쓰는 경우도 같다
        const c = t.at('C/SSIS-002.mp4')
        const c2 = t.at('C/SSIS-002ㅁ.mp4')
        await expect(t.svc.dedupe({ files: [c.id, c2.id], keep: c.id, place: c.id, name: 'keep', rating: 1, adoptSubs: false }, bin.trashItem)).rejects.toThrow(/원래대로/)
        expect(fs.readdirSync(path.join(t.lib, 'C')).sort()).toEqual(['SSIS-002.mp4', 'SSIS-002ㅁ.mp4', 'X.mp4'])
      } finally {
        await t.close()
      }
    }, 30_000)

    it('남길 파일의 자막은 휴지통으로 보내지 않는다 (확장자만 다른 복사본, 이름이 더 긴 영상의 자막)', async () => {
      const t = await setup('subs', (lib) => {
        touch(lib, 'SSIS-001.mkv', 12)
        touch(lib, 'SSIS-001.mp4', 8)
        touch(lib, 'SSIS-001.srt', 2)
        touch(lib, 'x/IPX-997.FHD.mp4', 12)
        touch(lib, 'x/IPX-997.FHD.srt', 2)
        touch(lib, 'x/IPX-997.mp4', 8)
      })
      try {
        const bin = fakeTrash(t.dir)
        const mkv = t.at('SSIS-001.mkv')
        await t.svc.dedupe({ files: [mkv.id, t.at('SSIS-001.mp4').id], keep: mkv.id, place: mkv.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
        expect(fs.existsSync(path.join(t.lib, 'SSIS-001.srt'))).toBe(true)
        expect(bin.sent.map((p) => path.basename(p))).toEqual(['SSIS-001.mp4'])
        const fhd = t.at('x/IPX-997.FHD.mp4')
        await t.svc.dedupe({ files: [fhd.id, t.at('x/IPX-997.mp4').id], keep: fhd.id, place: fhd.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)
        expect(fs.readdirSync(path.join(t.lib, 'x')).sort()).toEqual(['IPX-997.FHD.mp4', 'IPX-997.FHD.srt'])
      } finally {
        await t.close()
      }
    }, 30_000)

    it('같은 폴더의 자리 파일 이름이 대소문자만 다르면 남길 파일(과 자막)의 대소문자만 바꾸고 되돌린다, 끝내 못 바꾸면 지금 이름으로 기록', async () => {
      // 리눅스는 대소문자를 가리므로 fs.renameSync가 그냥 이름을 바꾼다 (Windows에서는 같은 파일의 대소문자만 바뀐다). 결과·기록·폴더 목록으로 본다
      const t = await setup('recase', (lib) => {
        touch(lib, 'A/ssis-001.mp4', 12)
        touch(lib, 'A/ssis-001.ko.srt', 2)
        touch(lib, 'A/SSIS-001.mkv', 8)
        touch(lib, 'B/ssis-002.mp4', 12)
        touch(lib, 'B/SSIS-002.mkv', 8)
      })
      try {
        const keep = t.at('A/ssis-001.mp4')
        const mkv = t.at('A/SSIS-001.mkv')
        const bin = fakeTrash(t.dir)
        const r = await t.svc.dedupe({ files: [keep.id, mkv.id], keep: keep.id, place: mkv.id, name: 'place', rating: 0, adoptSubs: false }, bin.trashItem)
        expect(r).toMatchObject({ name: 'SSIS-001.mp4', moved: false, copied: false, warnings: [] })
        expect(fs.readdirSync(path.join(t.lib, 'A')).sort()).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mp4'])
        expect(bin.sent.map((p) => path.basename(p))).toEqual(['SSIS-001.mkv'])
        const [entry] = t.svc.dedupes()
        expect(entry.to[1]).toBe(path.join('A', 'SSIS-001.mp4'))
        // 목록의 이름도 같다 (파일 번호는 소문자 열쇠라 그대로)
        expect(t.at('A/SSIS-001.mp4').id).toBe(keep.id)
        t.svc.undoDedupe(entry.id)
        expect(fs.readdirSync(path.join(t.lib, 'A')).sort()).toEqual(['ssis-001.ko.srt', 'ssis-001.mp4'])

        // 다른 프로그램이 잡고 있어(EBUSY) 다시 시도해도 못 바꾸면: 정리는 끝났으니 되돌리지 않고 알리고, 결과·기록은 지금 이름
        const rename = fs.renameSync
        const busy = vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => {
          if (String(b).endsWith('SSIS-002.mp4')) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
          return rename(a, b)
        })
        const k2 = t.at('B/ssis-002.mp4')
        const r2 = await t.svc.dedupe(
          { files: [k2.id, t.at('B/SSIS-002.mkv').id], keep: k2.id, place: t.at('B/SSIS-002.mkv').id, name: 'place', rating: 0, adoptSubs: false },
          bin.trashItem,
        )
        expect(busy.mock.calls.filter(([, b]) => String(b).endsWith('SSIS-002.mp4'))).toHaveLength(5)
        busy.mockRestore()
        expect(r2).toMatchObject({ name: 'ssis-002.mp4', warnings: [expect.stringMatching(/^이름의 대소문자를 바꾸지 못했습니다: /)] })
        expect(fs.readdirSync(path.join(t.lib, 'B'))).toEqual(['ssis-002.mp4'])
        expect(t.svc.dedupes()[0].to[1]).toBe(path.join('B', 'ssis-002.mp4'))
      } finally {
        vi.restoreAllMocks()
        await t.close()
      }
    }, 30_000)

    it('되돌리기는 그 자리의 파일이 남긴 파일일 때만, 분할 번호가 다른 파일은 정리하지 않는다', async () => {
      const t = await setup('undo-check', (lib) => {
        touch(lib, 'A/ABP-721.mp4', 8)
        touch(lib, 'B/abp-721 hd.mp4', 12)
        touch(lib, 'C/abp-721cd1.mp4', 7)
        touch(lib, 'C/abp-721cd2.mp4', 9)
      })
      try {
        const bin = fakeTrash(t.dir)
        const cd1 = t.at('C/abp-721cd1.mp4')
        const cd2 = t.at('C/abp-721cd2.mp4')
        await expect(t.svc.dedupe({ files: [cd1.id, cd2.id], keep: cd1.id, place: cd1.id, name: 'keep', rating: 0, adoptSubs: false }, bin.trashItem)).rejects.toThrow(/분할/)
        const a = t.at('A/ABP-721.mp4')
        const b = t.at('B/abp-721 hd.mp4')
        await t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, bin.trashItem)
        // 휴지통에서 자리 파일을 먼저 "복원"해 덮어쓴 경우: 그 자리의 파일이 남긴 파일이 아니다
        fs.writeFileSync(path.join(t.lib, 'A', 'ABP-721.mp4'), Buffer.alloc(8, 2))
        expect(() => t.svc.undoDedupe(t.svc.dedupes()[0].id)).toThrow(/남긴 파일이 아닙니다/)
        expect(fs.existsSync(path.join(t.lib, 'B', 'abp-721 hd.mp4'))).toBe(false)
      } finally {
        await t.close()
      }
    }, 30_000)

    it('앱이 도중에 꺼졌으면 다음에 켤 때 남길 파일을 원래대로 돌린다', async () => {
      const dir = tmpDir('videos-recover-')
      const lib = path.join(dir, 'lib')
      touch(lib, 'A/staged.cv-abc123.tmp', 12)
      touch(lib, 'B/copy.cv-def123.tmp', 3)
      touch(lib, 'B/original.mp4', 3)
      const videosDir = path.join(dir, 'data', 'videos')
      fs.mkdirSync(videosDir, { recursive: true })
      const make = (pending: object) => {
        const root = { id: 'r1', path: lib, label: '시험 폴더', volume: fs.statSync(lib).dev, rules: {}, addedAt: 1, lastScan: null, error: null }
        fs.writeFileSync(path.join(videosDir, 'videos.json'), JSON.stringify({ roots: [root], pendingDedupe: pending }))
        // 기록 폴더는 dir\data\videos (videosDir)
        return makeService(dir, { catalog: { isReady: false, busy: false, dbFile: path.join(dir, 'none.db') } })
      }
      // 같은 드라이브에서 옮기던 중: 원래 자리로
      let svc = make({ keep: path.join(lib, 'B', 'moved.mp4'), staged: path.join(lib, 'A', 'staged.cv-abc123.tmp'), copied: false, at: 1 })
      svc.init()
      await svc.close()
      expect(fs.statSync(path.join(lib, 'B', 'moved.mp4')).size).toBe(12)
      expect(fs.existsSync(path.join(lib, 'A', 'staged.cv-abc123.tmp'))).toBe(false)
      // 다른 드라이브로 복사하던 중: 앱이 만든 복사본만 지운다 (원본은 그대로)
      svc = make({
        keep: path.join(lib, 'B', 'original.mp4'),
        staged: path.join(lib, 'B', 'copy.cv-def123.tmp'),
        copied: true,
        at: 1,
        source: { size: 3, identity: identityOf(fs.lstatSync(path.join(lib, 'B', 'original.mp4'), { bigint: true })) },
        stagedIdentity: identityOf(fs.lstatSync(path.join(lib, 'B', 'copy.cv-def123.tmp'), { bigint: true })),
      })
      svc.init()
      await svc.close()
      expect(fs.existsSync(path.join(lib, 'B', 'copy.cv-def123.tmp'))).toBe(false)
      expect(fs.existsSync(path.join(lib, 'B', 'original.mp4'))).toBe(true)
      expect(JSON.parse(fs.readFileSync(path.join(videosDir, 'videos.json'), 'utf8')).pendingDedupe).toBeNull()
      expect(fs.readFileSync(path.join(dir, 'data', 'logs', 'videos.log'), 'utf8')).toMatch(/되돌렸습니다/)
    }, 30_000)

    it('남길 파일에 자막이 없으면 자리 파일의 자막을 새 이름으로 데려온다, 중복 아님 표시', async () => {
      const t = await setup('adopt', (lib) => {
        touch(lib, '배우/IPX-997.mp4', 8)
        touch(lib, '배우/IPX-997.ko.srt', 2)
        touch(lib, 'down/IPX-997 1080p.mp4', 12)
      })
      try {
        const a = t.at('배우/IPX-997.mp4')
        const b = t.at('down/IPX-997 1080p.mp4')
        const sig = dupSignature([a, b])
        await t.svc.setNotDup(sig, true)
        expect(t.svc.listing().notDup).toEqual([sig])
        await t.svc.setNotDup(sig, false)
        expect(t.svc.listing().notDup).toEqual([])
        const bin = fakeTrash(t.dir)
        const r = await t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'keep', rating: 2, adoptSubs: true }, bin.trashItem)
        expect(r.name).toBe('IPX-997 1080pㅁㅁ.mp4')
        expect(fs.readdirSync(path.join(t.lib, '배우')).sort()).toEqual(['IPX-997 1080pㅁㅁ.ko.srt', 'IPX-997 1080pㅁㅁ.mp4'])
        expect(bin.sent.map((p) => path.basename(p))).toEqual(['IPX-997.mp4'])
      } finally {
        await t.close()
      }
    }, 30_000)

    // ---- 품번 없는 영상: 찾는 규칙만 다르고 옮기는 길(진행 기록·되돌리기·다른 드라이브·훑기 멈춤)은 위와 같다 ----
    const H = '0123456789abcdef'
    const near = (h: string, n: number) => [...h].map((c, i) => (i < n ? (parseInt(c, 16) ^ 1).toString(16) : c)).join('')
    const FAR = [...H].map((c) => (15 - parseInt(c, 16)).toString(16)).join('')

    /** ffmpeg 없이 썸네일·영상 정보 기록(길이·dHash)을 써 넣고 서비스를 다시 연다 (앱을 다시 켠 것과 같다) */
    async function reopen(t: Awaited<ReturnType<typeof setup>>, meta: Record<string, { d: number; h: string }>) {
      const files = t.files()
      await t.close()
      const videosDir = path.join(t.dir, 'data', 'videos')
      const thumbs: Record<string, object> = {}
      const media: Record<string, object> = {}
      for (const [rel, m] of Object.entries(meta)) {
        const f = files.find((x) => x.rel === rel.split('/').join(path.sep))!
        thumbs[f.id] = { d: m.d, ok: true, at: 1, h: m.h }
        media[f.id] = { d: m.d, w: 1920, h: 1080, v: 'h264', size: f.size, mtime: f.mtime }
      }
      fs.writeFileSync(path.join(videosDir, 'thumbs.json'), JSON.stringify(thumbs))
      fs.writeFileSync(path.join(videosDir, 'media.json'), JSON.stringify(media))
      // 기록 폴더는 t.dir\data\videos (videosDir)
      const svc = makeService(t.dir, { catalog: { isReady: true, busy: false, dbFile: path.join(t.dir, 'catalog.db') }, emitAdded: (a) => t.added.push(a) })
      await svc.scan()
      const at = (rel: string) => {
        const f = svc.listing().files.find((x) => x.rel === rel.split('/').join(path.sep))
        if (!f) throw new Error(`목록에 없음: ${rel}`)
        return f
      }
      const close = async () => {
        await svc.scan().catch(() => 0)
        await svc.close()
      }
      return { ...t, svc, files: () => svc.listing().files, at, close }
    }

    it('품번 없는 영상 (크기까지 같음): 진행 기록을 먼저 남기고, 3개를 다른 폴더 자리로, 같은 폴더 정리, 재생 기록을 모으고 되돌린다', async () => {
      const t = await setup('nocode', (lib) => {
        touch(lib, 'A/holiday clip.mp4', 8)
        touch(lib, 'A/holiday clip (1).mp4', 8)
        touch(lib, 'A/holiday clip.srt', 2)
        touch(lib, 'B/beach day.mp4', 8)
        touch(lib, 'C/party.mp4', 9)
        touch(lib, 'C/party copy.mp4', 9)
      })
      try {
        const a = t.at('A/holiday clip.mp4')
        const a1 = t.at('A/holiday clip (1).mp4')
        const b = t.at('B/beach day.mp4')
        expect([a, a1, b].map((f) => f.kind)).toEqual(['none', 'none', 'none'])
        // 화면이 찾는 묶음 (크기까지 같음, 미리 고름)
        expect(findNoCodeGroups(t.files(), new Set()).map((g) => [g.files.length, g.nocode, g.noDefault])).toEqual(
          expect.arrayContaining([
            [3, 'same', false],
            [2, 'same', false],
          ]),
        )
        t.svc.recordPlay(a1.id)
        t.svc.recordPlay(b.id)
        t.svc.recordPlay(b.id)
        const videosJson = path.join(t.dir, 'data', 'videos', 'videos.json')
        const journal: ({ keep: string; staged: string } | null)[] = []
        const bin = fakeTrash(t.dir)
        const trash = async (p: string) => {
          // 휴지통으로 보내기 전에 진행 기록이 디스크에 있다 (끊기면 다음에 켤 때 recoverDedupe가 되돌린다)
          journal.push(JSON.parse(fs.readFileSync(videosJson, 'utf8')).pendingDedupe)
          await bin.trashItem(p)
        }
        // 품번 없는 영상 표시 없이 보내면 품번 있는 묶음 길에서 막는다
        await expect(t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 0, adoptSubs: false }, trash)).rejects.toThrow(/품번이 다른/)
        await t.svc.scan()
        const r = await t.svc.dedupe({ files: [a.id, a1.id, b.id], keep: b.id, place: a.id, name: 'place', rating: 2, adoptSubs: true, nocode: true }, trash)
        expect(r).toMatchObject({ name: 'holiday clipㅁㅁ.mp4', moved: true, copied: false, warnings: [] })
        expect(journal).toHaveLength(2)
        expect(journal.every((p) => p?.keep === path.join(t.lib, 'B', 'beach day.mp4') && p.staged.endsWith('.tmp'))).toBe(true)
        expect(JSON.parse(fs.readFileSync(videosJson, 'utf8')).pendingDedupe).toBeNull()
        // B가 A 자리에 A 이름(평점 2)으로, A의 자막은 새 이름으로 데려오고, A 두 개는 휴지통
        expect(fs.readdirSync(path.join(t.lib, 'A')).sort()).toEqual(['holiday clipㅁㅁ.mp4', 'holiday clipㅁㅁ.srt'])
        expect(fs.readdirSync(path.join(t.lib, 'B'))).toEqual([])
        expect(bin.sent.map((p) => path.basename(p)).sort()).toEqual(['holiday clip (1).mp4', 'holiday clip.mp4'])
        // 재생 기록(품번 없는 파일은 이름·크기 열쇠)은 남은 이름으로 모인다
        const left = t.at('A/holiday clipㅁㅁ.mp4')
        expect(t.svc.playedMap()[playKey(left)]?.count).toBe(3)
        await t.svc.scan()
        expect(t.added).toEqual([])
        const [entry] = t.svc.dedupes()
        expect(entry).toMatchObject({ code: null, copied: false, undone: false })
        // 되돌리기 (같은 드라이브): B가 원래 자리·이름으로, 데려온 자막도 원래 이름으로
        t.svc.undoDedupe(entry.id)
        expect(fs.readdirSync(path.join(t.lib, 'B'))).toEqual(['beach day.mp4'])
        expect(fs.readdirSync(path.join(t.lib, 'A'))).toEqual(['holiday clip.srt'])

        // 같은 폴더: 남길 파일은 그대로, 나머지만 휴지통
        const c = t.at('C/party.mp4')
        const c2 = t.at('C/party copy.mp4')
        await t.svc.dedupe({ files: [c.id, c2.id], keep: c2.id, place: c2.id, name: 'keep', rating: 0, adoptSubs: false, nocode: true }, bin.trashItem)
        expect(fs.readdirSync(path.join(t.lib, 'C'))).toEqual(['party copy.mp4'])
      } finally {
        await t.close()
      }
    }, 30_000)

    it('품번 없는 영상: 다른 드라이브는 복사해 끝까지 비교, 자리 파일을 못 보내면 되돌린다', async () => {
      const t = await setup('nocode-copy', (lib, lib2) => {
        touch(lib, '배우/home video.mp4', 8)
        touch(lib, '배우/old take.mp4', 5)
        touch(lib, 'new/old take v2.mp4', 5)
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib2, 'home video final.mp4', 8)
      })
      try {
        const a = t.at('배우/home video.mp4')
        const b = t.at('home video final.mp4')
        const bin = fakeTrash(t.dir)
        const exdev = () => {
          throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
        }
        const r = await t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false, nocode: true }, bin.trashItem, exdev)
        expect(r).toMatchObject({ name: 'home video final.mp4', copied: true, warnings: [] })
        expect(fs.readdirSync(path.join(t.lib, '배우')).sort()).toEqual(['home video final.mp4', 'old take.mp4'])
        expect(bin.sent.map((p) => path.basename(p)).sort()).toEqual(['home video final.mp4', 'home video.mp4'])
        expect(() => t.svc.undoDedupe(t.svc.dedupes()[0].id)).toThrow(/다른 드라이브/)

        // 자리 파일을 휴지통으로 못 보내면 (재생 중) 남길 파일을 원래대로 두고 .tmp를 남기지 않는다
        const o = t.at('배우/old take.mp4')
        const v2 = t.at('new/old take v2.mp4')
        const busy = fakeTrash(t.dir, (p) => p.endsWith('old take.mp4'))
        await expect(t.svc.dedupe({ files: [o.id, v2.id], keep: v2.id, place: o.id, name: 'place', rating: 0, adoptSubs: false, nocode: true }, busy.trashItem)).rejects.toThrow(
          /그만뒀습니다/,
        )
        expect(fs.readdirSync(path.join(t.lib, 'new'))).toEqual(['old take v2.mp4'])
        expect(fs.readdirSync(path.join(t.lib, '배우')).filter((n) => n.endsWith('.tmp'))).toEqual([])
        expect(busy.sent).toEqual([])
      } finally {
        await t.close()
      }
    }, 30_000)

    it('품번 없는 영상 (비슷함): main이 길이·장면 썸네일로 다시 보고, 맞지 않거나 품번 있는 파일이 섞이면 막는다', async () => {
      const t0 = await setup('nocode-near', (lib) => {
        touch(lib, 'A/concert.mp4', 8)
        touch(lib, 'B/concert 1080p.mkv', 12)
        touch(lib, 'B/street.mp4', 10)
        touch(lib, 'SSIS-001.mp4', 8)
      })
      const t = await reopen(t0, { 'A/concert.mp4': { d: 600, h: H }, 'B/concert 1080p.mkv': { d: 600.1, h: near(H, 3) }, 'B/street.mp4': { d: 600.05, h: FAR } })
      try {
        const a = t.at('A/concert.mp4')
        const b = t.at('B/concert 1080p.mkv')
        const s = t.at('B/street.mp4')
        const coded = t.at('SSIS-001.mp4')
        expect(b.phash).toBe(near(H, 3))
        expect(findNoCodeGroups(t.files(), new Set())).toMatchObject([{ nocode: 'similar', noDefault: true }])
        const bin = fakeTrash(t.dir)
        const req = (files: VideoFile[], keep: VideoFile) => ({
          files: files.map((f) => f.id),
          keep: keep.id,
          place: files[0].id,
          name: 'place' as const,
          rating: 0,
          adoptSubs: false,
          nocode: true,
        })
        // 길이만 같고 장면이 다른 파일
        await expect(t.svc.dedupe(req([a, s], s), bin.trashItem)).rejects.toThrow(/맞지 않습니다/)
        // 품번 있는 파일 (크기까지 같아도)
        await expect(t.svc.dedupe(req([a, coded], coded), bin.trashItem)).rejects.toThrow(/품번 있는/)
        expect(bin.sent).toEqual([])
        await t.svc.scan()
        // 고른 대로: 1080p를 A 자리에 A 이름으로 (확장자는 남길 파일 것)
        const r = await t.svc.dedupe(req([a, b], b), bin.trashItem)
        expect(r.name).toBe('concert.mkv')
        expect(fs.readdirSync(path.join(t.lib, 'A'))).toEqual(['concert.mkv'])
        expect(bin.sent.map((p) => path.basename(p))).toEqual(['concert.mp4'])
        // 남은 파일의 장면 썸네일 기록(dHash)·영상 정보가 따라간다
        expect(t.at('A/concert.mkv')).toMatchObject({ phash: near(H, 3), width: 1920, duration: 600.1 })
      } finally {
        await t.close()
      }
    }, 30_000)

    it('품번 없는 영상의 중복 아님: 다시 훑어도·평점을 바꿔도·앱을 다시 켜도 남고, 같은 파일이 늘면 다시 보인다', async () => {
      const t0 = await setup('nocode-notdup', (lib) => {
        touch(lib, 'x/clip one.mp4', 8)
        touch(lib, 'y/clip two.mp4', 8)
      })
      const groups = (svc: VideoService) => findNoCodeGroups(svc.listing().files, new Set(svc.listing().notDup))
      const [g] = groups(t0.svc)
      t0.svc.setNotDup(g.signature, true)
      expect(groups(t0.svc)).toEqual([])
      await t0.svc.scan()
      expect(groups(t0.svc)).toEqual([])
      expect(t0.svc.setRating([t0.at('x/clip one.mp4').id], 2).changed).toBe(1)
      await t0.svc.scan()
      expect(groups(t0.svc)).toEqual([])
      const t = await reopen(t0, {})
      try {
        expect(t.svc.listing().notDup).toEqual([g.signature])
        expect(groups(t.svc)).toEqual([])
        touch(t.lib, 'z/clip three.mp4', 8)
        await t.svc.scan()
        expect(groups(t.svc).map((x) => x.files.length)).toEqual([3])
      } finally {
        await t.close()
      }
    }, 30_000)
  })
})
