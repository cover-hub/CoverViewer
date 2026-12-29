// 평점 예약은 tests/.tmp의 가짜 영상만 쓴다. 재생 잠금은 holdOpen, 시간은 가짜 타이머로 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VIDEO_FILES } from '../../src/main/dataFiles'
import { JsonStore } from '../../src/main/jsonStore'
import { VideoMedia } from '../../src/main/videos/media'
import type { QbitPaths } from '../../src/main/videos/qbit'
import type { RatingOperation } from '../../src/main/videos/ratingQueue'
import { fileId } from '../../src/main/videos/scan'
import type { VideoService } from '../../src/main/videos/service'
import { VideoStore } from '../../src/main/videos/store'
import { holdOpen, touch } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'
import { makeService } from './videoFixture'

const services: VideoService[] = []
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(async () => {
  vi.restoreAllMocks()
  for (const service of services.splice(0)) await service.close()
  vi.useRealTimers()
})
afterAll(cleanTmp)

async function start(dir: string, qbit: () => QbitPaths = () => ({ save: null, temp: null }), qbitConfirm = () => true) {
  const reports: RatingOperation[] = []
  const svc = makeService(dir, {
    catalog: { isReady: false, busy: false, dbFile: '' },
    qbit,
    qbitConfirm,
    reportOperation: (entry) => reports.push(entry),
  })
  services.push(svc)
  svc.init()
  await svc.scan()
  return { svc, reports }
}

async function fixture(name = 'clipㅁ.mp4', qbit?: () => QbitPaths, qbitConfirm?: () => boolean) {
  const dir = tmpDir('rating-queue-')
  const lib = path.join(dir, 'lib')
  const abs = touch(lib, name)
  const videos = path.join(dir, 'data', 'videos')
  fs.mkdirSync(videos, { recursive: true })
  const stateFile = path.join(videos, VIDEO_FILES.state)
  fs.writeFileSync(
    stateFile,
    JSON.stringify({
      roots: [{ id: 'r1', path: lib, volume: fs.statSync(lib).dev, label: '시험 영상', rules: {}, addedAt: 1, lastScan: null, error: null }],
    }),
  )
  const running = await start(dir, qbit, qbitConfirm)
  const file = running.svc.listing().files.find((f) => f.name === path.basename(name))!
  const saved = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  return { ...running, dir, lib, abs, videos, stateFile, file, saved }
}

const tick = () => vi.advanceTimersByTime(5000)

describe('다른 프로그램이 놓으면 바꾸는 평점', () => {
  it('예약을 먼저 저장하고 5초마다 기다리다가 ㅁ·자막·되돌리기·영상 정보를 같은 길로 바꾼다', async () => {
    const t = await fixture('접두-clipㅁ.mp4')
    touch(t.lib, '접두-clipㅁ.ko.srt', 2)
    const mediaRename = vi.spyOn(VideoMedia.prototype, 'rename')
    const release = holdOpen(t.abs)
    expect(t.svc.setRating([t.file.id, t.file.id], 3)).toEqual({ changed: 0, queued: 1, failed: [] })
    expect(t.saved().ratingQueue).toMatchObject([{ id: t.file.id, rating: 3, size: t.file.size, mtime: t.file.mtime }])
    expect(fs.existsSync(t.abs)).toBe(true)
    vi.advanceTimersByTime(4999)
    expect(t.reports.filter((x) => x.message.includes('재시도'))).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(t.reports.some((x) => x.message.includes('재시도 1회째'))).toBe(true)
    expect(t.saved().ratingQueue).toHaveLength(1)
    release()
    tick()
    const next = '접두-clipㅁㅁㅁ.mp4'
    expect(fs.readdirSync(t.lib).sort()).toEqual(['접두-clipㅁㅁㅁ.ko.srt', next])
    expect(t.svc.renames()[0]).toMatchObject({ from: '접두-clipㅁ.mp4', to: next, kind: 'rating' })
    expect(mediaRename).toHaveBeenCalledWith(t.file.id, fileId('r1', next))
    expect(t.svc.listing().files[0]).toMatchObject({ name: next, firstSeen: t.file.firstSeen })
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.reports.some((x) => x.level === 'success' && x.message.includes('기다리던 평점'))).toBe(true)
    t.svc.undoRename(t.svc.renames()[0].id)
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(fs.existsSync(path.join(t.lib, '접두-clipㅁ.ko.srt'))).toBe(true)
  })

  it('오래 기다려도 기다림은 처음 한 번만 남기고, 그 뒤의 첫 저장 실패는 바로 알린다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    for (let i = 0; i < 60; i++) tick()
    expect(t.reports.filter((x) => x.message.includes('재시도'))).toHaveLength(1)
    release()
    const real = JsonStore.prototype.flush
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockImplementation(function (this: JsonStore<unknown>) {
      return this.path === t.stateFile ? false : real.call(this)
    })
    tick()
    expect(t.reports.filter((x) => x.message.includes('예약 정리를 저장하지 못했습니다'))).toHaveLength(1)
    flush.mockRestore()
    tick()
    t.svc.flush()
    expect(t.saved().ratingQueue).toEqual([])
  })

  it('종료는 즉시 자동 재시도를 멈추고 미완료 알림을 남기며, 다음 실행은 저장한 예약을 잇는다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    t.svc.stopRatingQueue()
    t.svc.stopRatingQueue()
    expect(t.reports.filter((x) => x.message.includes('앱을 닫을 때까지'))).toHaveLength(1)
    release()
    tick()
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.saved().ratingQueue).toHaveLength(1)
    expect(() => t.svc.setRating([t.file.id], 4)).toThrow('닫는 중')
    await t.svc.close()
    const next = await start(t.dir)
    expect(next.reports.some((x) => x.message.includes('지난번 평점 예약'))).toBe(true)
    tick()
    expect(next.svc.listing().files[0].name).toBe('clipㅁㅁ.mp4')
    expect(t.saved().ratingQueue).toEqual([])
  })

  it.each([0, 1, 4])('새 %i점 선택은 앞 예약을 취소하며 원래 평점·지우기도 옛 점수로 바뀌지 않는다', async (rating) => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    const result = t.svc.setRating([t.file.id], rating)
    expect(result.failed).toEqual([])
    expect(t.saved().ratingQueue).toMatchObject(rating === 1 ? [] : [{ rating }])
    expect(t.reports.some((x) => x.message.includes('이전 예약을 취소'))).toBe(true)
    release()
    tick()
    expect(t.svc.listing().files[0].name).toBe(`clip${'ㅁ'.repeat(rating)}.mp4`)
    expect(t.saved().ratingQueue).toEqual([])
  })

  it('예약 저장 실패는 예약을 거절하고, 뒤 자동 저장에도 거절한 예약이 남지 않는다', async () => {
    const t = await fixture()
    holdOpen(t.abs)
    const real = JsonStore.prototype.flush
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockImplementation(function (this: JsonStore<unknown>) {
      return this.path === t.stateFile ? false : real.call(this)
    })
    expect(t.svc.setRating([t.file.id], 2)).toMatchObject({ changed: 0, failed: [{ reason: expect.stringContaining('예약을 저장하지 못') }] })
    flush.mockRestore()
    tick()
    t.svc.flush()
    expect(t.saved().ratingQueue).toEqual([])
    expect(fs.existsSync(t.abs)).toBe(true)
  })

  it('이전 예약 취소를 저장하지 못하면 새 요청을 실행하지 않고 앞 예약을 유지한다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    const real = JsonStore.prototype.flush
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockImplementation(function (this: JsonStore<unknown>) {
      return this.path === t.stateFile ? false : real.call(this)
    })
    expect(t.svc.setRating([t.file.id], 0)).toMatchObject({ changed: 0, failed: [{ reason: expect.stringContaining('이전 예약은 유지') }] })
    expect(t.saved().ratingQueue[0].rating).toBe(2)
    flush.mockRestore()
    release()
    tick()
    expect(t.svc.listing().files[0].name).toBe('clipㅁㅁ.mp4')
  })

  it('성공 뒤 예약 삭제 저장이 실패해도 같은 실행에서 다시 이름을 바꾸지 않는다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const rename = vi.spyOn(VideoMedia.prototype, 'rename')
    const real = JsonStore.prototype.flush
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockImplementation(function (this: JsonStore<unknown>) {
      return this.path === t.stateFile ? false : real.call(this)
    })
    tick()
    tick()
    expect(rename).toHaveBeenCalledTimes(1)
    expect(t.svc.renames()).toHaveLength(1)
    expect(t.svc.listing().files[0].name).toBe('clipㅁㅁ.mp4')
    flush.mockRestore()
    tick()
    expect(t.saved().ratingQueue).toEqual([])
  })

  it.each(['크기 변경', '같은 이름으로 교체', '사라짐'])('%s 뒤에는 다른 파일로 다시 잇지 않고 포기한다', async (change) => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    if (change === '크기 변경') fs.appendFileSync(t.abs, '더해짐')
    if (change === '사라짐') fs.renameSync(t.abs, path.join(t.dir, 'removed.mp4'))
    if (change === '같은 이름으로 교체') {
      // 크기·수정 시각은 같아도 다른 파일 번호와 생성 시각이면 다른 파일이다.
      fs.renameSync(t.abs, path.join(t.dir, 'original.mp4'))
      touch(t.lib, 'clipㅁ.mp4', t.file.size, 2)
    }
    tick()
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.svc.renames()).toEqual([])
    expect(fs.existsSync(path.join(t.lib, 'clipㅁㅁ.mp4'))).toBe(false)
    expect(t.reports.some((x) => x.level === 'warning' && x.message.includes('포기'))).toBe(true)
  })

  it('새 자리에 다른 파일이 생기면 덮어쓰거나 다른 이름을 만들지 않는다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    const other = path.join(t.lib, 'clipㅁㅁ.mp4')
    fs.writeFileSync(other, '다른 파일')
    release()
    tick()
    expect(fs.readFileSync(other, 'utf8')).toBe('다른 파일')
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.svc.renames()).toEqual([])
  })

  it('빈 이름 확인 직후 다른 파일이 생겨도 planRename의 (2) 이름으로 평점을 바꾸지 않는다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const wanted = path.join(t.lib, 'clipㅁㅁ.mp4')
    const real = fs.existsSync
    let inserted = false
    const exists = vi.spyOn(fs, 'existsSync').mockImplementation((p) => {
      if (String(p) === wanted && !inserted) {
        inserted = true
        fs.writeFileSync(wanted, '그새 생긴 다른 파일')
        return false
      }
      return real(p)
    })
    tick()
    exists.mockRestore()
    expect(inserted).toBe(true)
    expect(fs.readFileSync(wanted, 'utf8')).toBe('그새 생긴 다른 파일')
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(fs.existsSync(path.join(t.lib, 'clipㅁㅁ (2).mp4'))).toBe(false)
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.svc.renames()).toEqual([])
  })

  it('기다리는 사이 영상 폴더가 junction으로 바뀌면 같은 파일도 건드리지 않는다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    // 실제 연결은 만들지 않고, 실행 직전 루트 폴더 확인에 연결인 표시만 준다.
    const st = fs.lstatSync(t.lib)
    const lstat = vi.spyOn(fs, 'lstatSync').mockReturnValueOnce({ ...st, isDirectory: () => true, isSymbolicLink: () => true })
    tick()
    lstat.mockRestore()
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.reports.some((x) => x.message.includes('junction'))).toBe(true)
  })

  it.each(['드라이브', '수정 시각'])('목록의 크기·ms가 같아도 %s 표시가 달라지면 포기한다', async (change) => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const st = fs.lstatSync(t.abs, { bigint: true })
    const real = fs.lstatSync
    const lstat = vi.spyOn(fs, 'lstatSync').mockImplementation((...args: Parameters<typeof fs.lstatSync>) => {
      if (String(args[0]) === t.abs)
        return {
          ...st,
          dev: st.dev + (change === '드라이브' ? 1n : 0n),
          mtimeNs: st.mtimeNs + (change === '수정 시각' ? 100n : 0n),
          isFile: () => true,
          isSymbolicLink: () => false,
        }
      return real(...args)
    })
    tick()
    lstat.mockRestore()
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.svc.renames()).toEqual([])
    expect(t.reports.some((x) => x.message.includes('포기'))).toBe(true)
  })

  it('드라이브 연결이 빠진 예약은 남겼다가 같은 드라이브가 돌아오면 이어 간다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const offline = path.join(t.dir, 'offline')
    fs.renameSync(t.lib, offline)
    await t.svc.checkDrives(false)
    tick()
    expect(t.saved().ratingQueue).toHaveLength(1)
    expect(t.reports.some((x) => x.message.includes('포기'))).toBe(false)
    fs.renameSync(offline, t.lib)
    await t.svc.checkDrives(false)
    await t.svc.scan()
    tick()
    expect(t.svc.listing().files[0].name).toBe('clipㅁㅁ.mp4')
    expect(t.saved().ratingQueue).toEqual([])
  })

  it('드라이브를 막 뽑아 목록에는 아직 연결된 것으로 보여도 예약을 남기고, 다시 꽂으면 이어 간다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    // 드라이브 확인(15초마다)이 돌기 전: 목록의 지금 경로는 그대로인데 폴더가 없다
    fs.renameSync(t.lib, `${t.lib}-gone`)
    for (let i = 0; i < 3; i++) tick()
    expect(t.saved().ratingQueue).toHaveLength(1)
    expect(t.reports.some((x) => x.message.includes('포기'))).toBe(false)
    fs.renameSync(`${t.lib}-gone`, t.lib)
    tick()
    expect(fs.readdirSync(t.lib)).toEqual(['clipㅁㅁ.mp4'])
    expect(t.saved().ratingQueue).toEqual([])
  })

  it('이름을 바꾸는 순간 드라이브가 빠져 실패해도 예약을 남긴다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const real = fs.readdirSync
    const read = vi.spyOn(fs, 'readdirSync').mockImplementation((...args: Parameters<typeof fs.readdirSync>) => {
      if (String(args[0]) === t.lib && fs.existsSync(t.lib)) fs.renameSync(t.lib, `${t.lib}-gone`)
      return real(...args)
    })
    tick()
    expect(read).toHaveBeenCalled()
    read.mockRestore()
    expect(t.saved().ratingQueue).toHaveLength(1)
    fs.renameSync(`${t.lib}-gone`, t.lib)
    tick()
    expect(fs.readdirSync(t.lib)).toEqual(['clipㅁㅁ.mp4'])
    expect(t.saved().ratingQueue).toEqual([])
  })

  it('파일을 확인하는 순간 드라이브가 빠져 없는 파일로 보여도 예약을 남긴다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const real = fs.lstatSync
    const stat = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
      if (String(p) === t.abs && fs.existsSync(t.lib)) fs.renameSync(t.lib, `${t.lib}-gone`)
      return real(p, o)
    }) as typeof fs.lstatSync)
    tick()
    stat.mockRestore()
    expect(fs.existsSync(t.lib)).toBe(false)
    expect(t.saved().ratingQueue).toHaveLength(1)
    fs.renameSync(`${t.lib}-gone`, t.lib)
    tick()
    expect(fs.readdirSync(t.lib)).toEqual(['clipㅁㅁ.mp4'])
  })

  it('잠깐의 접근 실패(EPERM)는 기다리고, 같은 자리에 다른 드라이브가 오면 손대지 않고 기다린다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    const real = fs.lstatSync
    const stat = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
      if (String(p) === t.lib) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
      return real(p, o)
    }) as typeof fs.lstatSync)
    tick()
    stat.mockRestore()
    expect(t.saved().ratingQueue).toHaveLength(1)
    const store = (t.svc as unknown as { store: VideoStore }).store
    const volume = store.state.get().roots[0].volume!
    const env = vi.spyOn(t.svc as unknown as { moveEnv(): { fs: { volume(dir: string): number | null } } }, 'moveEnv').mockReturnValue({ fs: { volume: () => volume + 1 } })
    tick()
    expect(env).toHaveBeenCalled()
    env.mockRestore()
    expect(t.saved().ratingQueue).toHaveLength(1)
    expect(t.reports.some((x) => x.message.includes('포기'))).toBe(false)
    tick()
    expect(fs.readdirSync(t.lib)).toEqual(['clipㅁㅁ.mp4'])
  })

  it('파일 번호를 확인할 수 없으면 자동 평점을 예약하지 않는다', async () => {
    const t = await fixture()
    holdOpen(t.abs)
    const st = fs.lstatSync(t.abs, { bigint: true })
    const lstat = vi.spyOn(fs, 'lstatSync').mockReturnValue({ ...st, ino: 0n, isFile: () => true, isSymbolicLink: () => false })
    expect(t.svc.setRating([t.file.id], 2)).toMatchObject({ changed: 0, failed: [{ reason: expect.stringContaining('파일 번호') }] })
    lstat.mockRestore()
    t.svc.flush()
    expect(t.saved().ratingQueue).toEqual([])
    expect(fs.existsSync(t.abs)).toBe(true)
  })

  it('qBittorrent 추가 확인 설정이 바뀌면 기존 확인을 재사용하지 않는다', async () => {
    let confirm = false
    const t = await fixture('clipㅁ.mp4', undefined, () => confirm)
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    confirm = true
    release()
    tick()
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.reports.some((x) => x.message.includes('보호 설정이 바뀌'))).toBe(true)
  })

  it.each(['temp', 'categories'] as const)('qBittorrent %s 폴더가 바뀌면 기존 확인을 재사용하지 않는다', async (kind) => {
    const paths: QbitPaths = { save: null, temp: null }
    const t = await fixture('clipㅁ.mp4', () => paths)
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    if (kind === 'temp') paths.temp = t.lib
    else paths.categories = [t.lib]
    release()
    tick()
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.reports.some((x) => x.message.includes('보호 설정이 바뀌'))).toBe(true)
  })

  it('등록한 폴더를 빼면 파일은 그대로 두고 예약을 포기한다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    t.svc.removeRoot('r1')
    release()
    tick()
    expect(t.saved().ratingQueue).toEqual([])
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(t.reports.some((x) => x.message.includes('등록한 영상 폴더'))).toBe(true)
  })

  it('휴지통 작업 중 자동 재시도도 FILE_LOCKS로 기다린 뒤 기존 평점 길을 쓴다', async () => {
    const t = await fixture()
    touch(t.lib, 'other.mp4')
    await t.svc.scan()
    const other = t.svc.listing().files.find((x) => x.name === 'other.mp4')!
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    release()
    let begin!: () => void
    const begun = new Promise<void>((r) => (begin = r))
    let end!: () => void
    const gate = new Promise<void>((r) => (end = r))
    const running = t.svc.trash({ ids: [other.id] }, async (abs) => {
      begin()
      await gate
      fs.renameSync(abs, path.join(t.dir, 'fake-trash.mp4'))
    })
    try {
      await begun
      tick()
      expect(fs.existsSync(t.abs)).toBe(true)
      expect(t.saved().ratingQueue).toHaveLength(1)
      end()
      expect(await running).toMatchObject({ trashed: 1, failed: [] })
      await t.svc.scan()
      tick()
      expect(t.svc.listing().files[0].name).toBe('clipㅁㅁ.mp4')
      expect(t.saved().ratingQueue).toEqual([])
    } finally {
      end()
      await running.catch(() => 0)
    }
  })

  it('처음부터 목록과 크기가 다르거나 파일이 없으면 대기에 넣지 않는다', async () => {
    const t = await fixture()
    holdOpen(t.abs)
    fs.appendFileSync(t.abs, '변경')
    expect(t.svc.setRating([t.file.id], 2)).toMatchObject({ changed: 0, failed: [{ reason: expect.stringContaining('파일이 바뀌') }] })
    t.svc.flush()
    expect(t.saved().ratingQueue).toEqual([])
  })

  it('잠금이 아닌 접근 실패는 자동 재시도하지 않는다', async () => {
    const t = await fixture()
    const real = fs.readdirSync
    const read = vi.spyOn(fs, 'readdirSync').mockImplementation((...args: Parameters<typeof fs.readdirSync>) => {
      if (String(args[0]) === t.lib) throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      return real(...args)
    })
    expect(t.svc.setRating([t.file.id], 2)).toMatchObject({ changed: 0, failed: [expect.anything()] })
    read.mockRestore()
    t.svc.flush()
    expect(t.saved().ratingQueue).toEqual([])
    expect(t.reports).toEqual([])
  })

  it('깨지거나 폴더 밖을 가리키는 저장 예약은 읽지 않는다', async () => {
    const t = await fixture()
    holdOpen(t.abs)
    t.svc.setRating([t.file.id], 2)
    const entry = t.saved().ratingQueue[0]
    await t.svc.close()
    fs.writeFileSync(
      t.stateFile,
      JSON.stringify({
        ...t.saved(),
        ratingQueue: [{ ...entry, rel: path.join('..', 'outside.mp4') }, { ...entry, ino: '0' }, { ...entry, rating: 9 }, { ...entry, qbitConfirm: null }, entry, entry],
      }),
    )
    const store = new VideoStore(t.videos)
    expect(store.state.get().ratingQueue).toEqual([entry])
    store.flush()
  })
})
