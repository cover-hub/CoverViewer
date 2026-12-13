// 옮기기: 같은 드라이브(이름 바꾸기)·다른 드라이브(복사·비교·원본 지우기)·진행 기록과 되찾기·취소·되돌리기·기록 따라가기.
// 가짜 영상(몇 바이트)을 tests/.tmp에 만들어 확인한다. 다른 드라이브는 EXDEV를 던지는 이름 바꾸기로, 잠긴 파일·비교 실패는 가짜 지우기·복사로 흉내 낸다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { MoveEntry, PendingMove } from '@shared/videoTypes'
import { copyVerifiedWatched, sameContent, type CopyWatch } from '../../src/main/videos/fileOps'
import { cancelMove, cleanDir } from '../../src/main/videos/move'
import { fileId } from '../../src/main/videos/scan'
import { VideoService } from '../../src/main/videos/service'
import { exdev, inlineWorker, ls, MTIME, R, setup, touch } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

describe('옮기기 도구 (fileOps)', () => {
  it('조각으로 복사해 끝까지 비교하고 수정 시각을 원본 것으로, 다르면 복사본을 지운다, 있던 이름은 지우지 않는다', async () => {
    const dir = tmpDir('move-fileops-')
    const src = touch(dir, 'a/src.mp4', 64, 7)
    const seen: string[] = []
    await copyVerifiedWatched(src, path.join(dir, 'b.tmp'), { chunk: 16, onBytes: (phase, n) => seen.push(`${phase}:${n}`) })
    expect(fs.readFileSync(path.join(dir, 'b.tmp'))).toEqual(fs.readFileSync(src))
    expect(Math.round(fs.statSync(path.join(dir, 'b.tmp')).mtimeMs)).toBe(MTIME.getTime())
    expect(seen).toEqual(['copy:16', 'copy:32', 'copy:48', 'copy:64', 'verify:16', 'verify:32', 'verify:48', 'verify:64'])
    expect(await sameContent(src, path.join(dir, 'b.tmp'))).toBe(true)

    // 복사가 끝난 뒤 복사본이 달라지면 (디스크 오류를 흉내) 비교에서 걸러 복사본을 지운다
    const bad = path.join(dir, 'c.tmp')
    const corrupt: CopyWatch = { chunk: 16, onBytes: (phase, n) => phase === 'copy' && n === 64 && fs.writeFileSync(bad, Buffer.alloc(64, 9)) }
    await expect(copyVerifiedWatched(src, bad, corrupt)).rejects.toThrow(/다릅니다/)
    expect(fs.existsSync(bad)).toBe(false)

    // 그 이름이 이미 있으면 덮어쓰지도 지우지도 않는다
    const other = touch(dir, 'd.tmp', 3, 2)
    await expect(copyVerifiedWatched(src, other)).rejects.toThrow()
    expect(fs.readFileSync(other)).toEqual(Buffer.alloc(3, 2))

    // 취소하면 복사본을 지운다
    const ac = new AbortController()
    await expect(copyVerifiedWatched(src, path.join(dir, 'e.tmp'), { chunk: 16, signal: ac.signal, onBytes: () => ac.abort() })).rejects.toThrow(/취소/)
    expect(fs.existsSync(path.join(dir, 'e.tmp'))).toBe(false)
    expect(fs.readFileSync(src)).toEqual(Buffer.alloc(64, 7))
  })

  it('폴더 경로는 영상 폴더 밖이나 쓸 수 없는 이름을 받지 않는다', () => {
    expect(cleanDir('배우/미카미 유아\\')).toBe(R('배우/미카미 유아'))
    expect(cleanDir('')).toBe('')
    for (const bad of ['..', 'a/../b', 'C:', 'a:b', 'con', 'x.', 'a/ ', 'a|b']) expect(() => cleanDir(bad)).toThrow()
  })
})

describe('옮기기', () => {
  it('같은 드라이브: 이름 바꾸기로 옮기고 자막·정한 품번·영상 정보·썸네일·처음 본 때가 따라간다, 되돌리기', async () => {
    const coded = fileId('r1', R('down/SSIS-001ㅁㅁ.mp4'))
    const t = await setup(
      'same',
      (lib) => {
        touch(lib, 'down/SSIS-001ㅁㅁ.mp4', 8)
        touch(lib, 'down/SSIS-001ㅁㅁ.ko.srt', 2)
        touch(lib, 'down/SSIS-001ㅁㅁ.srt', 2)
        touch(lib, 'down/random clip.mp4', 9)
        touch(lib, 'down/SSIS-002/video.mp4', 10)
        touch(lib, '배우/아오이/other.mp4', 4)
      },
      {
        state: { assigned: { [`r1|${R('down/random clip.mp4')}`]: { code: 'IPX-997', name: 'random clip.mp4', size: 9 } } },
        media: { [coded]: { d: 100, w: 1920, h: 1080, v: 'h264', size: 8, mtime: MTIME.getTime() } },
        thumbs: { [coded]: { d: 100, ok: true, at: 1 } },
      },
    )
    try {
      const a = t.at('down/SSIS-001ㅁㅁ.mp4')
      const b = t.at('down/random clip.mp4')
      const c = t.at('down/SSIS-002/video.mp4')
      expect(b).toMatchObject({ code: 'IPX-997', how: 'assigned' })
      expect(c).toMatchObject({ code: 'SSIS-002', how: 'folder' })
      const req = { ids: [a.id, b.id, c.id], root: 'r1', dir: R('배우/아오이') }
      const plan = t.svc.movePlan(req)
      expect(plan).toMatchObject({ count: 3, copyBytes: 0, create: false, short: false })
      expect(plan.items.map((i) => [i.name, i.subs, i.cross, i.skip])).toEqual([
        ['SSIS-001ㅁㅁ.mp4', 2, false, null],
        ['random clip.mp4', 0, false, null],
        ['video.mp4', 0, false, null],
      ])

      const r = await t.svc.move(req)
      expect(r).toMatchObject({ moved: 3, copied: 0, failed: [], cancelled: 0, warnings: [] })
      expect(ls(path.join(t.lib, '배우', '아오이'))).toEqual(['other.mp4', 'random clip.mp4', 'SSIS-001ㅁㅁ.ko.srt', 'SSIS-001ㅁㅁ.mp4', 'SSIS-001ㅁㅁ.srt', 'video.mp4'].sort())
      expect(ls(path.join(t.lib, 'down'))).toEqual(['SSIS-002'])
      // 기록이 바로 따라간다 (다시 훑기 전에): 새 번호로 영상 정보·썸네일, 정한 품번은 새 경로로, 위 폴더로 정한 품번은 고정
      const moved = t.at('배우/아오이/SSIS-001ㅁㅁ.mp4')
      expect(moved).toMatchObject({ code: 'SSIS-001', width: 1920, thumb: true, subs: 2, firstSeen: a.firstSeen })
      expect(fs.existsSync(path.join(t.videosDir, 'thumbs', `${moved.id}.jpg`))).toBe(true)
      expect(fs.existsSync(path.join(t.videosDir, 'thumbs', `${a.id}.jpg`))).toBe(false)
      const assigned = t.svc['store'].state.get().assigned
      expect(assigned[`r1|${R('배우/아오이/random clip.mp4')}`]).toMatchObject({ code: 'IPX-997' })
      expect(assigned[`r1|${R('down/random clip.mp4')}`]).toBeUndefined()
      expect(assigned[`r1|${R('배우/아오이/video.mp4')}`]).toMatchObject({ code: 'SSIS-002' })
      // 다시 훑어도 품번이 그대로이고 "새 영상"이 아니다
      await t.svc.scan()
      expect(t.at('배우/아오이/random clip.mp4')).toMatchObject({ code: 'IPX-997' })
      expect(t.at('배우/아오이/video.mp4')).toMatchObject({ code: 'SSIS-002' })
      expect(t.at('배우/아오이/SSIS-001ㅁㅁ.mp4')).toMatchObject({ width: 1920, firstSeen: a.firstSeen })
      expect(t.added).toEqual([])
      // 기록: 묶음 하나, 파일마다, 같은 드라이브
      const log = t.svc.moves()
      expect(log).toHaveLength(3)
      expect(new Set(log.map((e) => e.batch))).toEqual(new Set([r.batch]))
      expect(log.find((e) => e.code === 'SSIS-001')).toMatchObject({
        from: ['r1', R('down/SSIS-001ㅁㅁ.mp4')],
        to: ['r1', R('배우/아오이/SSIS-001ㅁㅁ.mp4')],
        copied: false,
        subs: ['SSIS-001ㅁㅁ.ko.srt', 'SSIS-001ㅁㅁ.srt'],
      })
      expect(t.saved().pendingMove).toBeNull()

      // 되돌리기: 같은 길로 원래 폴더에 (자막도)
      const u = await t.svc.undoMove(r.batch!)
      expect(u).toMatchObject({ moved: 3, failed: [], batch: null })
      expect(ls(path.join(t.lib, 'down'))).toEqual(['random clip.mp4', 'SSIS-001ㅁㅁ.ko.srt', 'SSIS-001ㅁㅁ.mp4', 'SSIS-001ㅁㅁ.srt', 'SSIS-002'].sort())
      expect(ls(path.join(t.lib, '배우', '아오이'))).toEqual(['other.mp4'])
      expect(t.svc.moves().every((e) => e.undone)).toBe(true)
      expect(t.at('down/SSIS-001ㅁㅁ.mp4')).toMatchObject({ width: 1920, thumb: true })
      expect(t.svc['store'].state.get().assigned[`r1|${R('down/random clip.mp4')}`]).toMatchObject({ code: 'IPX-997' })
      await expect(t.svc.undoMove(r.batch!)).rejects.toThrow(/되돌릴 기록이 없습니다/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('다른 드라이브: 임시 이름으로 복사해 끝까지 비교 → 원본 지우기 → 최종 이름, 진행 기록은 파일에 손대기 전에 저장', async () => {
    const steps: string[] = []
    // 파일 작업이 불릴 때 디스크의 진행 기록 (videos.json)
    const box = { videosDir: '' }
    const journal = () => (JSON.parse(fs.readFileSync(path.join(box.videosDir, 'videos.json'), 'utf8')).pendingMove as PendingMove | null)?.step ?? 'none'
    const t = await setup(
      'cross',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        fs.writeFileSync(path.join(lib, 'SSIS-001 FHD.mp4'), Buffer.from('a real video body 0123456789'))
        fs.utimesSync(path.join(lib, 'SSIS-001 FHD.mp4'), MTIME, MTIME)
        touch(lib, 'SSIS-001 FHD.srt', 3)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          copy: async (src, dest, w) => {
            steps.push(`copy:${journal()}:${path.extname(dest)}`)
            await copyVerifiedWatched(src, dest, { ...w, chunk: 8 })
          },
          remove: (f) => {
            steps.push(`remove:${journal()}:${path.basename(f)}`)
            fs.unlinkSync(f)
          },
        },
      },
    )
    box.videosDir = t.videosDir
    try {
      const a = t.at('SSIS-001 FHD.mp4')
      const req = { ids: [a.id], root: 'r2', dir: 'SSIS' }
      const plan = t.svc.movePlan(req)
      expect(plan).toMatchObject({ count: 1, create: true, copyBytes: 28 + 3, free: 1e12, short: false })
      expect(plan.items[0]).toMatchObject({ cross: true, subs: 1 })
      expect(plan.notes.join()).toMatch(/새 폴더/)

      // 다른 드라이브(원본을 지우는) 옮기기는 화면에서 확인한 계획(cross)에 있는 것만 한다
      const r = await t.svc.move({ ...req, cross: [a.id] })
      expect(r).toMatchObject({ moved: 1, copied: 1, failed: [], warnings: [] })
      // 파일에 손대기 전에 진행 기록이 디스크에 있다: 복사는 copy, 원본 지우기는 delete
      expect(steps).toEqual(['copy:copy:.tmp', 'copy:copy:.tmp', 'remove:delete:SSIS-001 FHD.mp4', 'remove:delete:SSIS-001 FHD.srt'])
      expect(ls(t.lib)).toEqual([])
      expect(ls(path.join(t.lib2, 'SSIS'))).toEqual(['SSIS-001 FHD.mp4', 'SSIS-001 FHD.srt'])
      expect(fs.readFileSync(path.join(t.lib2, 'SSIS', 'SSIS-001 FHD.mp4'), 'utf8')).toBe('a real video body 0123456789')
      expect(Math.round(fs.statSync(path.join(t.lib2, 'SSIS', 'SSIS-001 FHD.mp4')).mtimeMs)).toBe(MTIME.getTime())
      expect(t.saved().pendingMove).toBeNull()
      expect(t.svc.moves()[0]).toMatchObject({ copied: true, from: ['r1', 'SSIS-001 FHD.mp4'], to: ['r2', R('SSIS/SSIS-001 FHD.mp4')] })
      // 진행: 복사·비교 바이트 (전체는 영상 크기의 두 배)
      expect(t.progress.some((p) => p.phase === 'copy')).toBe(true)
      expect(t.progress.every((p) => p.total === 56 && p.done <= 56)).toBe(true)
      expect(fs.readFileSync(path.join(t.dir, 'data', 'logs', 'videos.log'), 'utf8')).toMatch(/원본 지움/)
      await t.svc.scan()
      expect(t.files().map((f) => [f.root, f.rel])).toEqual([['r2', R('SSIS/SSIS-001 FHD.mp4')]])
      expect(t.added).toEqual([])

      // 되돌리기도 같은 길 (복사·비교·원본 지우기)
      const u = await t.svc.undoMove(r.batch!)
      expect(u).toMatchObject({ moved: 1, copied: 1, failed: [] })
      expect(ls(t.lib)).toEqual(['SSIS-001 FHD.mp4', 'SSIS-001 FHD.srt'])
      expect(ls(path.join(t.lib2, 'SSIS'))).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('다른 드라이브: 비교가 틀리면 복사본만 지우고 원본은 그대로, 다시 하면 된다', async () => {
    let corrupt = true
    const t = await setup(
      'mismatch',
      (lib) => {
        touch(lib, 'a/IPX-997.mp4', 40, 3)
        touch(lib, 'a/IPX-997.srt', 2)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          copy: (src, dest, w) =>
            copyVerifiedWatched(src, dest, {
              ...w,
              chunk: 8,
              // 영상 복사가 끝난 순간 복사본을 망가뜨린다 (USB 쓰기 오류를 흉내)
              onBytes: (phase, n) => {
                if (corrupt && phase === 'copy' && n === 40) fs.writeFileSync(dest, Buffer.alloc(40, 9))
                w.onBytes?.(phase, n)
              },
            }),
        },
      },
    )
    try {
      const a = t.at('a/IPX-997.mp4')
      expect(t.svc.movePlan({ ids: [a.id], root: 'r1', dir: 'b' }).items[0].cross).toBe(true)
      const r = await t.svc.move({ ids: [a.id], root: 'r1', dir: 'b', cross: [a.id] })
      expect(r).toMatchObject({ moved: 0, failed: [{ name: 'IPX-997.mp4', reason: expect.stringMatching(/다릅니다/) }] })
      expect(ls(path.join(t.lib, 'a'))).toEqual(['IPX-997.mp4', 'IPX-997.srt'])
      expect(fs.readFileSync(path.join(t.lib, 'a', 'IPX-997.mp4'))).toEqual(Buffer.alloc(40, 3))
      // 만든 폴더도 비어 있으니 지운다, 진행 기록도 비운다
      expect(fs.existsSync(path.join(t.lib, 'b'))).toBe(false)
      expect(t.saved().pendingMove).toBeNull()
      expect(t.svc.moves()).toEqual([])
      // 다시 하면 된다
      corrupt = false
      expect(await t.svc.move({ ids: [a.id], root: 'r1', dir: 'b', cross: [a.id] })).toMatchObject({ moved: 1, copied: 1 })
      expect(ls(path.join(t.lib, 'b'))).toEqual(['IPX-997.mp4', 'IPX-997.srt'])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('새 자리에 같은 이름(영상·자막)이 있으면 건너뛰고 덮어쓰지 않는다, 같은 폴더·DVD·연결 안 됨·같은 이름 둘', async () => {
    const t = await setup(
      'exists',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
        touch(lib, 'a/SSIS-002.mp4', 8)
        touch(lib, 'a/SSIS-002.srt', 2)
        touch(lib, 'a/ABP-721.mp4', 8)
        touch(lib, 'c/ABP-721.mp4', 6)
        touch(lib, 'b/SSIS-001.mp4', 3, 5)
        touch(lib, 'b/SSIS-002.srt', 1, 5)
        touch(lib, 'a/DVD1/VIDEO_TS/VIDEO_TS.IFO', 2)
        touch(lib, 'a/DVD1/VIDEO_TS/VTS_01_1.VOB', 20)
      },
      { lib2Offline: true },
    )
    try {
      const ids = ['a/SSIS-001.mp4', 'a/SSIS-002.mp4', 'a/ABP-721.mp4', 'c/ABP-721.mp4', 'b/SSIS-001.mp4'].map((r) => t.at(r).id)
      const dvd = t.files().find((f) => f.dvd)!
      const plan = t.svc.movePlan({ ids: [...ids, dvd.id], root: 'r1', dir: 'b' })
      expect(plan.items.map((i) => i.skip)).toEqual([
        expect.stringMatching(/^옮길 곳에 같은 이름의 파일이/),
        expect.stringMatching(/^옮길 곳에 같은 이름의 자막\(SSIS-002.srt\)/),
        null,
        expect.stringMatching(/^같은 이름의 파일을 함께/),
        expect.stringMatching(/^이미 이 폴더에/),
        expect.stringMatching(/^DVD 폴더는/),
      ])
      const r = await t.svc.move({ ids: [...ids, dvd.id], root: 'r1', dir: 'b' })
      expect(r).toMatchObject({ moved: 1 })
      expect(r.failed).toHaveLength(5)
      expect(fs.readFileSync(path.join(t.lib, 'b', 'SSIS-001.mp4'))).toEqual(Buffer.alloc(3, 5))
      expect(fs.readFileSync(path.join(t.lib, 'b', 'SSIS-002.srt'))).toEqual(Buffer.alloc(1, 5))
      expect(ls(path.join(t.lib, 'a'))).toEqual(['DVD1', 'SSIS-001.mp4', 'SSIS-002.mp4', 'SSIS-002.srt'])
      expect(ls(path.join(t.lib, 'c'))).toEqual(['ABP-721.mp4'])
      // 연결 안 된 영상 폴더로는 계획도 만들지 않는다
      expect(() => t.svc.movePlan({ ids, root: 'r2', dir: '' })).toThrow(/연결돼 있지 않습니다/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('옮길 곳은 등록한 영상 폴더 안의 훑는 폴더만, 하위 폴더 목록, 빈 공간이 모자라면 시작하지 않는다', async () => {
    let free = 1e12
    const t = await setup(
      'target',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
        fs.mkdirSync(path.join(lib, '안 훑음', '속'), { recursive: true })
        fs.mkdirSync(path.join(lib, '배우'), { recursive: true })
        fs.mkdirSync(path.join(lib, '$RECYCLE.BIN'), { recursive: true })
        touch(lib, 'dvd/VTS_01_1.VOB', 4)
      },
      { rules: { r1: { '안 훑음': 'skip', 노코드: 'nocode' } }, moveFs: { sameDrive: () => false, freeSpace: () => free } },
    )
    try {
      const id = t.at('a/SSIS-001.mp4').id
      expect(() => t.svc.movePlan({ ids: [id], root: 'nope', dir: '' })).toThrow(/등록하지 않은/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: '..\\x' })).toThrow(/쓸 수 없습니다/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: R('안 훑음/속') })).toThrow(/훑지 않음/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: '$RECYCLE.BIN' })).toThrow(/훑지 않는/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: 'dvd' })).toThrow(/DVD/)
      expect(t.svc.movePlan({ ids: [id], root: 'r1', dir: '노코드' }).notes.join()).toMatch(/품번 없는 폴더/)
      // 폴더별 보기와 같은 이름순 (한글 먼저)
      expect(t.svc.moveDirs('r1', '')).toEqual([
        { name: '배우', rel: '배우', blocked: null },
        { name: '안 훑음', rel: '안 훑음', blocked: expect.stringMatching(/훑지 않음/) },
        { name: 'a', rel: 'a', blocked: null },
        { name: 'dvd', rel: 'dvd', blocked: null },
      ])
      expect(t.svc.moveDirs('r1', '안 훑음')).toEqual([{ name: '속', rel: R('안 훑음/속'), blocked: expect.stringMatching(/훑지 않음/) }])
      // 빈 공간: 복사할 크기 + 여유(10GB)보다 적으면 계획에 표시하고 옮기지 않는다
      free = 100 * 1024 * 1024
      expect(t.svc.movePlan({ ids: [id], root: 'r1', dir: '배우' })).toMatchObject({ short: true, copyBytes: 8 })
      await expect(t.svc.move({ ids: [id], root: 'r1', dir: '배우', cross: [id] })).rejects.toThrow(/빈 공간이 모자랍니다/)
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('qBittorrent 저장 폴더의 파일은 한 번 더 물은 뒤에만, 방금 바뀐 파일(받는 중일 수 있음)은 옮기지 않는다', async () => {
    const t = await setup(
      'torrent',
      (lib) => {
        touch(lib, 'qb/SSIS-001.mp4', 8)
        touch(lib, 'qb/SSIS-002.mp4', 8)
        fs.utimesSync(path.join(lib, 'qb', 'SSIS-002.mp4'), new Date(), new Date())
      },
      { qbit: { save: path.join(tmpDir('move-qb-ref-'), 'x'), temp: null } },
    )
    await t.close()
    // 저장 폴더를 lib\qb로 두고 다시 켠다
    const qb = path.join(t.lib, 'qb')
    const svc = new VideoService({
      dir: t.videosDir,
      toolsDir: path.join(t.dir, 'tools'),
      catalog: { isReady: true, busy: false, dbFile: path.join(t.dir, 'catalog.db') },
      createWorker: inlineWorker,
      emitListing: () => {},
      emitStatus: () => {},
      emitThumb: () => {},
      ffmpeg: () => null,
      qbit: () => ({ save: qb, temp: null }),
      moveFs: { freeSpace: () => 1e12 },
    })
    try {
      svc.init()
      await svc.scan()
      const [a, b] = ['SSIS-001.mp4', 'SSIS-002.mp4'].map((n) => svc.listing().files.find((f) => f.name === n)!)
      expect(a.torrent).toBe(true)
      const plan = svc.movePlan({ ids: [a.id, b.id], root: 'r1', dir: 'done' })
      expect(plan.items.map((i) => [i.torrent, i.skip?.slice(0, 6) ?? null])).toEqual([
        [true, null],
        [true, '방금 바뀐 '],
      ])
      const no = await svc.move({ ids: [a.id], root: 'r1', dir: 'done' })
      expect(no).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/공유가 끊깁니다/) }] })
      expect(ls(qb)).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      const yes = await svc.move({ ids: [a.id], root: 'r1', dir: 'done', torrentOk: true })
      expect(yes).toMatchObject({ moved: 1 })
      expect(ls(path.join(t.lib, 'done'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await svc.scan().catch(() => 0)
      await svc.close()
    }
  }, 30_000)

  it('원본을 지울 수 없으면 (재생 중) 복사본을 지우고 원본은 그대로, 취소하면 복사하던 것도 원본 그대로', async () => {
    let cancelAt = -1
    const t = await setup(
      'locked',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 64, 1)
        touch(lib, 'SSIS-002.mp4', 64, 2)
        touch(lib, 'SSIS-002.ko.srt', 2)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          copy: (src, dest, w) =>
            copyVerifiedWatched(src, dest, {
              ...w,
              chunk: 16,
              onBytes: (phase, n) => {
                w.onBytes?.(phase, n)
                if (phase === 'copy' && n === cancelAt) cancelMove()
              },
            }),
          // 재생 중인 파일은 지울 수 없다 (윈도우는 EBUSY. 여기서는 기다리지 않게 다른 코드로)
          remove: (f) => {
            if (f.endsWith('SSIS-001.mp4')) throw Object.assign(new Error('in use'), { code: 'ESHARING' })
            fs.unlinkSync(f)
          },
        },
      },
    )
    try {
      const a = t.at('SSIS-001.mp4')
      const b = t.at('SSIS-002.mp4')
      const r = await t.svc.move({ ids: [a.id], root: 'r2', dir: '', cross: [a.id] })
      expect(r).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/원본을 지우지 못해/) }] })
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-002.ko.srt', 'SSIS-002.mp4'])
      expect(ls(t.lib2)).toEqual([])
      expect(t.saved().pendingMove).toBeNull()

      // 취소: 두 번째 파일을 복사하는 도중에 누른다 → 그 파일은 복사본만 지우고, 앞의 파일은 옮긴 채로
      cancelAt = 32
      const c = await t.svc.move({ ids: [b.id, a.id], root: 'r2', dir: '', cross: [b.id, a.id] })
      expect(c).toMatchObject({ moved: 0, cancelled: 2, failed: [] })
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-002.ko.srt', 'SSIS-002.mp4'])
      expect(ls(t.lib2)).toEqual([])
      expect(t.saved().pendingMove).toBeNull()
      expect(t.svc.moves()).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('옮기는 동안', () => {
  it('비교가 끝난 뒤 원본이 그새 없어졌으면 (ENOENT) 복사본을 지우지 않고 새 이름을 붙인다', async () => {
    const t = await setup(
      'vanish',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 16, 4)
        touch(lib, 'SSIS-001.srt', 2)
      },
      {
        moveFs: {
          sameDrive: () => false,
          // 다른 프로그램이 먼저 지운 것처럼: 파일은 없어지고 지우기는 ENOENT
          remove: (f) => {
            fs.unlinkSync(f)
            throw Object.assign(new Error('gone'), { code: 'ENOENT' })
          },
        },
      },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      const r = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      expect(r).toMatchObject({ moved: 1, copied: 1, failed: [], warnings: [] })
      expect(ls(t.lib2)).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      expect(fs.readFileSync(path.join(t.lib2, 'SSIS-001.mp4'))).toEqual(Buffer.alloc(16, 4))
      expect(ls(t.lib)).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('평점·이름 바꾸기·중복 정리·다른 옮기기를 막고, 앱 끄기는 기다린다 (그때 취소하면 원본 그대로)', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const t = await setup(
      'busy',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 8)
        touch(lib, 'SSIS-002.mp4', 8)
      },
      {
        moveFs: {
          sameDrive: () => false,
          copy: async (src, dest, w) => {
            await gate
            await copyVerifiedWatched(src, dest, w)
          },
        },
      },
    )
    // 실패해도 옮기기가 멈춰 있지 않게 (문을 열고 끝나기를 기다린 뒤 닫는다)
    let running: Promise<unknown> | null = null
    try {
      const a = t.at('SSIS-001.mp4')
      const b = t.at('SSIS-002.mp4')
      running = t.svc.move({ ids: [a.id], root: 'r2', dir: '', cross: [a.id] })
      for (let i = 0; i < 200 && t.saved().pendingMove?.step !== 'copy'; i++) await new Promise((r) => setTimeout(r, 10))
      expect(t.saved().pendingMove).toMatchObject({ step: 'copy' })
      expect(t.svc.cleaning()).toBe(true)
      expect(() => t.svc.setRating([b.id], 2)).toThrow(/옮기는 중/)
      expect(() => t.svc.undoRename('x')).toThrow(/옮기는 중/)
      await expect(t.svc.dedupe({ files: [a.id, b.id], keep: a.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false }, async () => {})).rejects.toThrow(/옮기는 중/)
      await expect(t.svc.move({ ids: [b.id], root: 'r2', dir: '' })).rejects.toThrow(/다른 파일을 옮기는 중/)
      // 앱을 끌 때처럼 취소하고 끝나기를 기다린다
      t.svc.cancelMove()
      open()
      expect(await running).toMatchObject({ moved: 0, cancelled: 1, failed: [] })
      expect(t.svc.cleaning()).toBe(false)
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      expect(ls(t.lib2)).toEqual([])
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      t.svc.cancelMove()
      open()
      await running?.catch(() => 0)
      await t.close()
    }
  }, 30_000)
})

describe('끊긴 옮기기 되찾기 (켤 때)', () => {
  const entry = (from: string, to: string, extra: Partial<MoveEntry> = {}): MoveEntry => ({
    id: 'e1',
    batch: 'b1',
    at: 1,
    code: 'SSIS-001',
    from: ['r1', R(from)],
    to: ['r2', R(to)],
    subs: [],
    copied: true,
    size: 8,
    mtime: MTIME.getTime(),
    undone: false,
    ...extra,
  })
  const pending = (step: PendingMove['step'], e: MoveEntry, temp: string | null, subs: [string, string | null][] = []): PendingMove => ({
    step,
    entry: e,
    temp,
    subs,
    undo: null,
    at: 1,
  })
  const log = (t: { dir: string }) => fs.readFileSync(path.join(t.dir, 'data', 'logs', 'videos.log'), 'utf8')

  it('복사 중에 끊김: 앱이 만든 복사본만 지운다 (원본 그대로)', async () => {
    const t = await setup(
      'rec-copy',
      (lib, lib2) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
        touch(lib, 'a/SSIS-001.srt', 2)
        touch(lib2, 'x/SSIS-001.mp4.cv-abc123.tmp', 3)
        touch(lib2, 'x/SSIS-001.srt.cv-abc123.tmp', 1)
      },
      { state: { pendingMove: pending('copy', entry('a/SSIS-001.mp4', 'x/SSIS-001.mp4'), 'SSIS-001.mp4.cv-abc123.tmp', [['SSIS-001.srt', 'SSIS-001.srt.cv-abc123.tmp']]) } },
    )
    try {
      expect(ls(path.join(t.lib2, 'x'))).toEqual([])
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      expect(t.saved().pendingMove).toBeNull()
      expect(log(t)).toMatch(/복사본을 지웠습니다/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('원본을 지우기 직전에 끊김: 원본이 있으면 복사본을 지워 되돌린다', async () => {
    const t = await setup(
      'rec-delete-src',
      (lib, lib2) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
        touch(lib2, 'x/SSIS-001.mp4.cv-abc123.tmp', 8)
      },
      { state: { pendingMove: pending('delete', entry('a/SSIS-001.mp4', 'x/SSIS-001.mp4'), 'SSIS-001.mp4.cv-abc123.tmp') } },
    )
    try {
      expect(ls(path.join(t.lib2, 'x'))).toEqual([])
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4'])
      expect(t.svc.moves()).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('원본을 지운 뒤 끊김: 비교가 끝난 복사본에 최종 이름을 붙여 마저 옮기고 기록한다 (남은 자막 원본도)', async () => {
    const t = await setup(
      'rec-delete-done',
      (lib, lib2) => {
        fs.mkdirSync(path.join(lib, 'a'), { recursive: true })
        touch(lib, 'a/SSIS-001.srt', 2)
        touch(lib2, 'x/SSIS-001.mp4.cv-abc123.tmp', 8)
        touch(lib2, 'x/SSIS-001.srt.cv-abc123.tmp', 2)
      },
      {
        state: {
          pendingMove: pending('delete', entry('a/SSIS-001.mp4', 'x/SSIS-001.mp4', { subs: ['SSIS-001.srt'] }), 'SSIS-001.mp4.cv-abc123.tmp', [
            ['SSIS-001.srt', 'SSIS-001.srt.cv-abc123.tmp'],
          ]),
        },
      },
    )
    try {
      expect(ls(path.join(t.lib2, 'x'))).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      expect(ls(path.join(t.lib, 'a'))).toEqual([])
      expect(t.svc.moves()).toEqual([expect.objectContaining({ id: 'e1', copied: true, subs: ['SSIS-001.srt'] })])
      expect(t.at('x/SSIS-001.mp4', 'r2')).toMatchObject({ code: 'SSIS-001' })
      expect(log(t)).toMatch(/마저 옮겼습니다/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('같은 드라이브에서 영상만 옮겨지고 끊김: 남은 자막을 옮기고 기록한다, 드라이브가 빠져 있으면 기록을 남겨 두고 옮기기를 시작하지 않는다', async () => {
    const t = await setup(
      'rec-rename',
      (lib) => {
        touch(lib, 'b/SSIS-001.mp4', 8)
        touch(lib, 'a/SSIS-001.srt', 2)
      },
      { state: { pendingMove: pending('rename', entry('a/SSIS-001.mp4', 'b/SSIS-001.mp4', { to: ['r1', R('b/SSIS-001.mp4')], copied: false }), null, [['SSIS-001.srt', null]]) } },
    )
    try {
      expect(ls(path.join(t.lib, 'b'))).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      expect(t.svc.moves()).toEqual([expect.objectContaining({ id: 'e1', copied: false })])
    } finally {
      await t.close()
    }

    const off = await setup(
      'rec-offline',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
      },
      { lib2Offline: true, state: { pendingMove: pending('copy', entry('a/SSIS-001.mp4', 'x/SSIS-001.mp4'), 'SSIS-001.mp4.cv-abc123.tmp') } },
    )
    try {
      expect(off.saved().pendingMove).toMatchObject({ step: 'copy' })
      expect(log(off)).toMatch(/연결하면 다음 옮기기 전에 정리합니다/)
      await expect(off.svc.move({ ids: [off.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'c' })).rejects.toThrow(/연결하면 다음 옮기기 전에 정리합니다/)
      expect(ls(path.join(off.lib, 'a'))).toEqual(['SSIS-001.mp4'])
    } finally {
      await off.close()
    }
  }, 30_000)
})
