// 옮기기 두 번째 검토에서 나온 문제들 (번호는 검토 항목). 모두 tests/.tmp의 가짜 파일과 가짜 파일 작업으로 확인한다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { MoveEntry, PendingMove } from '@shared/videoTypes'
import { JsonStore } from '../../src/main/jsonStore'
import { sameInode } from '../../src/main/videos/fileOps'
import { holdOpen, ls, MTIME, R, reopen, setup, touch, videosLog } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const UNIT = path.resolve('tests/.tmp/unit')

const pending = (step: PendingMove['step'], entry: Partial<MoveEntry>, temp: string | null, subs: PendingMove['subs'] = []): PendingMove => ({
  step,
  entry: {
    id: 'e1',
    batch: 'b1',
    at: 1,
    code: 'SSIS-001',
    from: ['r1', R('a/SSIS-001.mp4')],
    to: ['r2', R('x/SSIS-001.mp4')],
    subs: [],
    copied: true,
    size: 8,
    mtime: MTIME.getTime(),
    undone: false,
    ...entry,
  },
  temp,
  subs,
  undo: null,
  at: 1,
})

/** 다른 파일인데도 파일 번호(ino)·드라이브 번호가 겹치는 드라이브처럼 (ReFS·일부 NAS) */
function spoofIno() {
  const real = fs.statSync
  return vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: { bigint?: boolean }) => {
    const st = real(p, o as fs.StatSyncOptions)
    if (o?.bigint && st && path.resolve(String(p)).startsWith(UNIT)) return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ino: 4242n, dev: 7n })
    return st
  }) as unknown as typeof fs.statSync)
}

describe('검토2 1: 큰 폴더의 계획', () => {
  it('1. 영상 1000개 폴더의 계획이 1초 안에 끝나고, 확장자만 다른 영상이 함께 쓰는 자막을 바르게 센다', async () => {
    const t = await setup('r2-1-perf', (lib) => {
      for (let i = 0; i < 1000; i++) {
        const n = `clip ${String(i).padStart(4, '0')}`
        touch(lib, `a/${n}.mp4`, 4)
        if (i % 5 === 0) touch(lib, `a/${n}.srt`, 2)
        // 열에 하나는 확장자만 다른 영상이 있다: 그 자막은 함께 쓴다
        if (i % 10 === 0) touch(lib, `a/${n}.mkv`, 4)
      }
    })
    try {
      const ids = t
        .files()
        .filter((f) => f.dir === 'a' && f.name.endsWith('.mp4'))
        .map((f) => f.id)
      expect(ids).toHaveLength(1000)
      const started = performance.now()
      const plan = t.svc.movePlan({ ids, root: 'r1', dir: 'b' })
      const ms = performance.now() - started
      expect(plan.count).toBe(1000)
      expect(plan.items.filter((i) => i.subs === 1)).toHaveLength(200)
      expect(plan.items.filter((i) => i.sharedSubs === 1)).toHaveLength(100)
      expect(ms).toBeLessThan(1000)
    } finally {
      await t.close()
    }
  }, 600_000)
})

describe('검토2 2·4: 같은 파일 확인과 끊긴 하드 링크', () => {
  it('2. sameInode는 번호(ino)만 보지 않는다: 하드 링크 두 이름만 같은 파일이고, 번호가 겹친 다른 파일·자기 자신 하나는 아니다', () => {
    const dir = tmpDir('move-r2-2-ino-')
    const a = touch(dir, 'a.mp4', 4)
    const b = touch(dir, 'b.mp4', 6)
    fs.linkSync(a, path.join(dir, 'a-link.mp4'))
    expect(sameInode(a, path.join(dir, 'a-link.mp4'))).toBe(true)
    expect(sameInode(b, b)).toBe(false)
    spoofIno()
    expect(sameInode(a, b)).toBe(false)
  })

  it('2. 번호가 겹친 다른 파일을 같은 파일로 보고 원본을 지우지 않는다 (옮기기·중복 정리 되찾기)', async () => {
    spoofIno()
    // 옮기기: 같은 드라이브에서 이름 바꾸는 중에 끊겼는데 원래 자리·새 자리에 다른 두 파일이 있다 (번호만 겹친다)
    const t = await setup(
      'r2-2-recover',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8, 1)
        touch(lib, 'b/SSIS-001.mp4', 5, 2)
      },
      { state: { pendingMove: pending('rename', { to: ['r1', R('b/SSIS-001.mp4')], copied: false }, null) } },
    )
    try {
      expect(fs.readFileSync(path.join(t.lib, 'a', 'SSIS-001.mp4'))).toEqual(Buffer.alloc(8, 1))
      expect(fs.readFileSync(path.join(t.lib, 'b', 'SSIS-001.mp4'))).toEqual(Buffer.alloc(5, 2))
    } finally {
      await t.close()
    }
    // 중복 정리: 남길 파일 자리에 다른 파일이 있고 임시 이름의 남길 파일이 따로 있다 (번호만 겹친다)
    const d = await setup(
      'r2-2-dedupe',
      (lib) => {
        touch(lib, 'A/ABP-721.mp4', 8, 3)
        touch(lib, 'A/ABP-721.cv-0a0b0c.tmp', 12, 4)
      },
      { state: {} },
    )
    await d.close()
    const videosJson = path.join(d.videosDir, 'videos.json')
    const s = JSON.parse(fs.readFileSync(videosJson, 'utf8'))
    s.pendingDedupe = { keep: path.join(d.lib, 'A', 'ABP-721.mp4'), staged: path.join(d.lib, 'A', 'ABP-721.cv-0a0b0c.tmp'), copied: false, at: 1 }
    fs.writeFileSync(videosJson, JSON.stringify(s))
    const again = await reopen(d)
    try {
      expect(ls(path.join(d.lib, 'A'))).toEqual(['ABP-721.cv-0a0b0c.tmp', 'ABP-721.mp4'])
      expect(fs.readFileSync(path.join(d.lib, 'A', 'ABP-721.cv-0a0b0c.tmp'))).toEqual(Buffer.alloc(12, 4))
    } finally {
      await again.close()
    }
  }, 30_000)

  it('4. 되찾기: 하드 링크를 만들고 원래 이름을 지우기 전에 끊겼으면 임시 이름만 지우고 마저 옮긴 것으로 기록한다 (영상·자막)', async () => {
    const t = await setup(
      'r2-4-delete',
      (lib, lib2) => {
        fs.mkdirSync(path.join(lib, 'a'), { recursive: true })
        touch(lib, 'a/SSIS-001.srt', 2, 5)
        const temp = touch(lib2, 'x/SSIS-001.mp4.cv-abc123.tmp', 8, 7)
        fs.linkSync(temp, path.join(lib2, 'x', 'SSIS-001.mp4'))
        touch(lib2, 'x/SSIS-001.srt.cv-abc123.tmp', 2, 5)
        touch(lib2, 'x/SSIS-001.ko.srt.cv-abc123.tmp', 3, 6)
        fs.linkSync(path.join(lib2, 'x', 'SSIS-001.ko.srt.cv-abc123.tmp'), path.join(lib2, 'x', 'SSIS-001.ko.srt'))
      },
      {
        state: {
          pendingMove: pending('delete', { subs: ['SSIS-001.srt', 'SSIS-001.ko.srt'] }, 'SSIS-001.mp4.cv-abc123.tmp', [
            ['SSIS-001.srt', 'SSIS-001.srt.cv-abc123.tmp', false],
            ['SSIS-001.ko.srt', 'SSIS-001.ko.srt.cv-abc123.tmp', false],
          ]),
        },
      },
    )
    try {
      expect(ls(path.join(t.lib2, 'x'))).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mp4', 'SSIS-001.srt'])
      expect(fs.readFileSync(path.join(t.lib2, 'x', 'SSIS-001.mp4'))).toEqual(Buffer.alloc(8, 7))
      expect(ls(path.join(t.lib, 'a'))).toEqual([])
      expect(t.svc.moves()).toEqual([expect.objectContaining({ id: 'e1', copied: true })])
      expect(t.saved().pendingMove).toBeNull()
      expect(videosLog(t)).toMatch(/마저 옮겼습니다/)
    } finally {
      await t.close()
    }

    // 같은 드라이브: 영상은 옮겨졌고 자막은 링크까지 만든 채 끊김
    const r = await setup(
      'r2-4-rename',
      (lib) => {
        touch(lib, 'b/SSIS-001.mp4', 8)
        const sub = touch(lib, 'a/SSIS-001.srt', 2)
        fs.linkSync(sub, path.join(lib, 'b', 'SSIS-001.srt'))
      },
      { state: { pendingMove: pending('rename', { to: ['r1', R('b/SSIS-001.mp4')], copied: false }, null, [['SSIS-001.srt', null, false]]) } },
    )
    try {
      expect(ls(path.join(r.lib, 'a'))).toEqual([])
      expect(ls(path.join(r.lib, 'b'))).toEqual(['SSIS-001.mp4', 'SSIS-001.srt'])
      expect(r.svc.moves()).toEqual([expect.objectContaining({ id: 'e1', copied: false, subs: ['SSIS-001.srt'] })])
    } finally {
      await r.close()
    }
  }, 30_000)

  it('4. 중복 정리 되찾기: 최종 이름의 링크까지 만들고 끊겼으면 임시 이름만 지운다 (남길 파일을 원래 자리에 다시 만들지 않는다)', async () => {
    const d = await setup('r2-4-dedupe', (lib) => {
      touch(lib, 'B/abp-721 hd.mp4', 4)
    })
    await d.close()
    const staged = touch(d.lib, 'A/ABP-721.cv-0a0b0c.tmp', 12, 4)
    fs.linkSync(staged, path.join(d.lib, 'A', 'ABP-721.mp4'))
    const videosJson = path.join(d.videosDir, 'videos.json')
    const s = JSON.parse(fs.readFileSync(videosJson, 'utf8'))
    s.pendingDedupe = { keep: path.join(d.lib, 'B', 'abp-721 hd.mp4'), staged, copied: false, at: 1, target: path.join(d.lib, 'A', 'ABP-721.mp4') }
    s.roots[0].volume = fs.statSync(d.lib).dev
    fs.renameSync(path.join(d.lib, 'B', 'abp-721 hd.mp4'), path.join(d.dir, 'moved-away.mp4'))
    fs.writeFileSync(videosJson, JSON.stringify(s))
    const again = await reopen(d)
    try {
      expect(ls(path.join(d.lib, 'A'))).toEqual(['ABP-721.mp4'])
      expect(ls(path.join(d.lib, 'B'))).toEqual([])
      expect(fs.readFileSync(path.join(d.lib, 'A', 'ABP-721.mp4'))).toEqual(Buffer.alloc(12, 4))
    } finally {
      await again.close()
    }
  }, 30_000)
})

describe('검토2 3: 기록만 버리기', () => {
  it('3. 원본을 지운 뒤(delete)의 기록은 하나뿐인 복사본을 보이는 이름으로 두고 버리며, 그 드라이브가 없으면 버리지 않는다', async () => {
    // 원래 자리의 영상 폴더 등록이 빠졌다 (원본을 지웠는지 알 수 없다): 복사본을 보이는 이름으로
    const t = await setup(
      'r2-3-visible',
      (lib) => {
        touch(lib, 'x/SSIS-001.mp4.cv-abc123.tmp', 8, 7)
        touch(lib, 'x/SSIS-001.srt.cv-abc123.tmp', 2, 5)
      },
      {
        state: {
          pendingMove: pending('delete', { from: ['gone', R('a/SSIS-001.mp4')], to: ['r1', R('x/SSIS-001.mp4')] }, 'SSIS-001.mp4.cv-abc123.tmp', [
            ['SSIS-001.srt', 'SSIS-001.srt.cv-abc123.tmp', false],
          ]),
        },
      },
    )
    try {
      expect(t.svc.moveJournal()).toMatchObject({ canDiscard: true, onlyOffline: false, discardNote: expect.stringMatching(/되찾음/) })
      t.svc.discardMoveJournal()
      expect(ls(path.join(t.lib, 'x'))).toEqual(['SSIS-001 (되찾음 abc123).mp4', 'SSIS-001 (되찾음 abc123).srt'])
      expect(fs.readFileSync(path.join(t.lib, 'x', 'SSIS-001 (되찾음 abc123).mp4'))).toEqual(Buffer.alloc(8, 7))
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      await t.close()
    }

    // 옮길 곳 드라이브가 빠졌다: 하나뿐인 복사본이 거기 있으니 그냥은 버리지 않는다
    // (소유자 결정 2026-10-11: 두 번 확인받은 뒤에는 기록만 버린다. 그 흐름은 moveStranded.test.ts)
    const off = await setup(
      'r2-3-offline',
      (lib) => {
        fs.mkdirSync(path.join(lib, 'a'), { recursive: true })
      },
      { lib2Offline: true, state: { pendingMove: pending('delete', {}, 'SSIS-001.mp4.cv-abc123.tmp') } },
    )
    try {
      expect(off.svc.moveJournal()).toMatchObject({ canDiscard: true, stranded: true, onlyOffline: true, discardNote: expect.stringMatching(/하나뿐인/) })
      expect(() => off.svc.discardMoveJournal()).toThrow(/두 번 확인한 뒤에만/)
      expect(off.saved().pendingMove).toMatchObject({ step: 'delete' })
    } finally {
      await off.close()
    }
  }, 30_000)

  it('3. 복사 중(copy) 기록은 버릴 때 임시 복사본을 지우고, 드라이브가 빠져 있으면 다시 연결될 때 지운다 (숨은 임시 파일을 남기지 않는다)', async () => {
    // 원래 자리의 영상 폴더 등록이 빠졌다: 옮길 곳의 임시 복사본은 지울 수 있다
    const t = await setup(
      'r2-3-copy',
      (lib) => {
        touch(lib, 'x/SSIS-001.mp4.cv-abc123.tmp', 3)
      },
      { state: { pendingMove: pending('copy', { from: ['gone', R('a/SSIS-001.mp4')], to: ['r1', R('x/SSIS-001.mp4')] }, 'SSIS-001.mp4.cv-abc123.tmp') } },
    )
    try {
      expect(t.svc.moveJournal()).toMatchObject({ canDiscard: true, onlyOffline: false })
      t.svc.discardMoveJournal()
      expect(ls(path.join(t.lib, 'x'))).toEqual([])
    } finally {
      await t.close()
    }

    // 옮길 곳 드라이브만 기다린다 (다시 연결하면 알아서 정리된다): 화면은 버튼을 숨긴다. 그래도 버리면 다시 연결될 때 임시 복사본을 지운다
    const off = await setup(
      'r2-3-copy-offline',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
      },
      { lib2Offline: true, state: { pendingMove: pending('copy', {}, 'SSIS-001.mp4.cv-abc123.tmp') } },
    )
    try {
      expect(off.svc.moveJournal()).toMatchObject({ canDiscard: true, onlyOffline: true })
      off.svc.discardMoveJournal()
      expect(off.saved().pendingMove).toBeNull()
      // 드라이브가 다시 연결됐다 (임시 복사본이 남아 있다)
      touch(path.join(off.dir, 'gone'), 'x/SSIS-001.mp4.cv-abc123.tmp', 3)
      await off.svc.checkDrives(false)
      await off.svc.scan()
      expect(await off.svc.move({ ids: [off.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })).toMatchObject({ moved: 1 })
      expect(ls(path.join(off.dir, 'gone', 'x'))).toEqual([])
    } finally {
      await off.close()
    }
  }, 30_000)
})

describe('검토2 5·6: 저장과 알림', () => {
  it('5. 기록 파일은 한 번에 덜 써져도 끝까지 쓴 뒤 디스크에 내린다', () => {
    const dir = tmpDir('move-r2-5-')
    const real = fs.writeSync
    // 한 번에 7바이트까지만 써지는 드라이브처럼
    vi.spyOn(fs, 'writeSync').mockImplementation(((fd: number, data: string | NodeJS.ArrayBufferView, a?: unknown, b?: unknown, c?: unknown) => {
      if (typeof data === 'string') return real(fd, data.slice(0, 7))
      return real(fd, data, a as number, Math.min(Number(b ?? data.byteLength), 7), c as number)
    }) as unknown as typeof fs.writeSync)
    const value = { roots: ['가나다라마바사', 'abcdefghijklmnop'], n: 12345 }
    const store = new JsonStore<typeof value>(path.join(dir, 's.json'), value)
    store.set({ ...value, n: 678 })
    expect(store.flush()).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 's.json'), 'utf8'))).toEqual({ ...value, n: 678 })
  })

  it('6. 다른 프로그램이 연 파일은 "쓰고 있다"(PotPlayer·qBittorrent)고 알리고, 앞 시도의 링크가 남아도 "이미 있다"고 하지 않는다', async () => {
    const t = await setup('r2-6', (lib) => {
      touch(lib, 'a/SSIS-001.mp4', 8, 1)
      touch(lib, 'a/SSIS-002.mp4', 8, 2)
      fs.mkdirSync(path.join(lib, 'b'), { recursive: true })
    })
    try {
      // 재생 중처럼 다른 프로그램이 연 파일 (가짜 잠금. 진짜로 열어 둔 파일은 아래 윈도우 전용 시험)
      const release = holdOpen(path.join(t.lib, 'a', 'SSIS-001.mp4'))
      let r
      try {
        r = await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })
      } finally {
        release()
      }
      expect(r).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/쓰고 있습니다.*PotPlayer.*qBittorrent/) }] })
      expect(ls(path.join(t.lib, 'b'))).toEqual([])

      // 첫 시도: 링크는 만들었는데 원래 이름도 링크도 못 지움 (그 순간 다른 프로그램이 잡음). 다음 시도는 남은 자기 링크를 치우고 옮긴다
      const real = fs.unlinkSync
      let blocked = 2
      vi.spyOn(fs, 'unlinkSync').mockImplementation((p) => {
        if (String(p).includes('SSIS-002') && blocked-- > 0) throw Object.assign(new Error('locked'), { code: 'EPERM' })
        return real(p)
      })
      const s = await t.svc.move({ ids: [t.at('a/SSIS-002.mp4').id], root: 'r1', dir: 'b' })
      expect(s).toMatchObject({ moved: 1, failed: [] })
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4'])
      expect(ls(path.join(t.lib, 'b'))).toEqual(['SSIS-002.mp4'])
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  }, 30_000)

  // 윈도우에서만 볼 수 있는 것: 진짜로 열어 둔 파일은 공유 없이 열 수 없다 (공유 위반 → EBUSY).
  // 리눅스는 열어 둔 파일도 혼자 열고 옮길 수 있어 볼 수 없다 (위 시험이 가짜 잠금으로 같은 판단을 본다)
  it.skipIf(process.platform !== 'win32')(
    '6. (윈도우) 진짜로 열어 둔 파일은 옮기지 않고 "쓰고 있다"(PotPlayer·qBittorrent)고 알린다',
    async () => {
      const t = await setup('r2-6-win', (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8, 1)
        fs.mkdirSync(path.join(lib, 'b'), { recursive: true })
      })
      try {
        // 재생 중처럼 파일을 열어 둔다
        const fd = fs.openSync(path.join(t.lib, 'a', 'SSIS-001.mp4'), 'r')
        let r
        try {
          r = await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })
        } finally {
          fs.closeSync(fd)
        }
        expect(r).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/쓰고 있습니다.*PotPlayer.*qBittorrent/) }] })
        expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4'])
        expect(ls(path.join(t.lib, 'b'))).toEqual([])
      } finally {
        await t.close()
      }
    },
    30_000,
  )
})
