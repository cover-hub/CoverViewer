// 옮기기 검토에서 나온 문제들 (번호는 검토 항목). 모두 tests/.tmp의 가짜 파일과 가짜 파일 작업으로 확인한다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { MoveEntry, PendingMove } from '@shared/videoTypes'
import { JsonStore } from '../../src/main/jsonStore'
import { copyVerifiedWatched, renameNoReplace, sameContent } from '../../src/main/videos/fileOps'
import { moveRequestFrom } from '../../src/main/videos/move'
import { exdev, holdOpen, ls, MTIME, R, setup, touch, videosLog } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const busy = () => Object.assign(new Error('busy'), { code: 'EBUSY' })

/** 대소문자를 무시하는 드라이브(NTFS)처럼: 그 폴더에 대소문자만 다른 이름이 있으면 하드 링크가 EEXIST다 (리눅스에서도 윈도우와 같게) */
function caseInsensitiveLinks(): void {
  const real = fs.linkSync
  vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => {
    const name = path.basename(String(to)).toLowerCase()
    if (fs.readdirSync(path.dirname(String(to))).some((n) => n.toLowerCase() === name)) {
      throw Object.assign(new Error(`EEXIST: file already exists, link '${String(from)}' -> '${String(to)}'`), { code: 'EEXIST' })
    }
    return real(from, to)
  })
}

const pending = (step: PendingMove['step'], entry: Partial<MoveEntry>, temp: string | null, subs: PendingMove['subs'] = []): PendingMove => ({
  step,
  entry: {
    id: 'e1',
    batch: 'b1',
    at: 1,
    code: 'SSIS-001',
    from: ['r1', 'a.mp4'],
    to: ['r2', 'a.mp4'],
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

describe('검토 1: 원본을 지우기 직전 복사본 확인', () => {
  it('1. 비교가 끝난 복사본(영상·자막)이 원본을 지우기 전에 없어지거나 크기가 바뀌면 원본을 지우지 않고 멈춘다', async () => {
    let spoil: 'video' | 'sub' | null = 'video'
    const t = await setup(
      'r1-temp-gone',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 32, 3)
        touch(lib, 'SSIS-001.srt', 4)
        touch(lib, 'SSIS-002.mp4', 32, 4)
      },
      {
        moveFs: {
          sameDrive: () => false,
          // 비교가 끝난 뒤 복사본이 사라지거나(백신 격리 등) 잘린 것처럼
          copy: async (src, dest, w) => {
            await copyVerifiedWatched(src, dest, w)
            if (spoil === 'video' && src.endsWith('.mp4')) fs.unlinkSync(dest)
            if (spoil === 'sub' && src.endsWith('.srt')) fs.truncateSync(dest, 1)
          },
        },
      },
    )
    try {
      const a = t.at('SSIS-001.mp4')
      const b = t.at('SSIS-002.mp4')
      const r = await t.svc.move({ ids: [a.id, b.id], root: 'r2', dir: '', cross: [a.id, b.id] })
      expect(r).toMatchObject({ moved: 0, failed: [{ name: 'SSIS-001.mp4', reason: expect.stringMatching(/복사본/) }], cancelled: 1 })
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-001.srt', 'SSIS-002.mp4'])
      expect(fs.readFileSync(path.join(t.lib, 'SSIS-001.mp4'))).toEqual(Buffer.alloc(32, 3))
      expect(ls(t.lib2)).toEqual([])
      expect(t.saved().pendingMove).toBeNull()

      spoil = 'sub'
      const s = await t.svc.move({ ids: [a.id], root: 'r2', dir: '', cross: [a.id] })
      expect(s).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/복사본/) }] })
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-001.srt', 'SSIS-002.mp4'])
      expect(ls(t.lib2)).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('검토 2: 덮어쓰지 않는 이름 바꾸기', () => {
  it('2. renameNoReplace: 있는 이름은 덮어쓰지 않고(EEXIST), 다른 프로그램이 연 파일은 손대지 않는다(EBUSY), 대소문자만 바꾸기는 된다', () => {
    const dir = tmpDir('move-r2-prim-')
    const a = touch(dir, 'a.mp4', 4, 1)
    const b = touch(dir, 'b.mp4', 3, 2)
    expect(() => renameNoReplace(a, b)).toThrow(expect.objectContaining({ code: 'EEXIST' }))
    expect(fs.readFileSync(a)).toEqual(Buffer.alloc(4, 1))
    expect(fs.readFileSync(b)).toEqual(Buffer.alloc(3, 2))
    // 재생 중처럼 다른 프로그램이 연 파일 (가짜 잠금. 진짜로 열어 둔 파일은 아래 윈도우 전용 시험)
    const release = holdOpen(a)
    expect(() => renameNoReplace(a, path.join(dir, 'c.mp4'))).toThrow(expect.objectContaining({ code: 'EBUSY', message: expect.stringMatching(/다른 프로그램이 쓰고 있습니다/) }))
    expect(fs.existsSync(path.join(dir, 'c.mp4'))).toBe(false)
    release()
    renameNoReplace(a, path.join(dir, 'sub', '..', 'c.mp4'))
    expect(ls(dir)).toEqual(['b.mp4', 'c.mp4'])
    // 대소문자를 무시하는 드라이브(NTFS)처럼: 대소문자만 바꾸기는 하드 링크로 하면 EEXIST라 그대로 이름을 바꿔야 한다
    caseInsensitiveLinks()
    renameNoReplace(path.join(dir, 'c.mp4'), path.join(dir, 'C.mp4'))
    expect(ls(dir)).toEqual(['C.mp4', 'b.mp4'])
    // 대소문자만 다른 이름의 다른 파일은 있는 이름이다 (덮어쓰지 않는다)
    expect(() => renameNoReplace(b, path.join(dir, 'c.MP4'))).toThrow(expect.objectContaining({ code: 'EEXIST' }))
    expect(ls(dir)).toEqual(['C.mp4', 'b.mp4'])
  })

  // 윈도우에서만 볼 수 있는 것: 진짜로 열어 둔 파일은 공유 없이 열 수 없고(EBUSY), NTFS는 대소문자를 무시해 c.mp4 → C.mp4가 같은 파일이다.
  // 리눅스는 열어 둔 파일도 혼자 열 수 있고 대소문자가 다른 이름은 다른 파일이라 볼 수 없다 (위 시험이 가짜로 같은 판단을 본다)
  it.skipIf(process.platform !== 'win32')('2. renameNoReplace (윈도우): 진짜로 열어 둔 파일은 손대지 않고(EBUSY), 대소문자만 바꾸기는 된다', () => {
    const dir = tmpDir('move-r2-prim-win-')
    const a = touch(dir, 'a.mp4', 4, 1)
    const fd = fs.openSync(a, 'r')
    try {
      expect(() => renameNoReplace(a, path.join(dir, 'c.mp4'))).toThrow(expect.objectContaining({ code: 'EBUSY' }))
      expect(fs.existsSync(path.join(dir, 'c.mp4'))).toBe(false)
    } finally {
      fs.closeSync(fd)
    }
    renameNoReplace(a, path.join(dir, 'c.mp4'))
    renameNoReplace(path.join(dir, 'c.mp4'), path.join(dir, 'C.mp4'))
    expect(ls(dir)).toEqual(['C.mp4'])
  })

  it('2. 옮기기: 바쁜 파일이라 다시 시도하는 사이 새 자리에 생긴 파일을 덮어쓰지 않는다 (같은 드라이브·자막)', async () => {
    /** 첫 시도에 바쁘다며 실패하고, 그사이 다른 프로그램이 그 이름을 만드는 파일 이름 */
    const sabotage = new Set(['SSIS-001.mp4'])
    const t = await setup(
      'r2-move',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8, 1)
        touch(lib, 'a/SSIS-002.mp4', 8, 2)
        touch(lib, 'a/SSIS-002.srt', 2, 2)
        fs.mkdirSync(path.join(lib, 'b'), { recursive: true })
      },
      {
        moveFs: {
          // 다음 시도는 덮어쓰는 이름 바꾸기 (예전 길): 시도마다 대상이 비었는지 다시 봐야 막힌다
          rename: (from, to) => {
            if (sabotage.delete(path.basename(to))) {
              fs.writeFileSync(to, 'someone else')
              throw busy()
            }
            fs.renameSync(from, to)
          },
        },
      },
    )
    try {
      const r = await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })
      expect(r).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/이미 있습니다/) }] })
      expect(fs.readFileSync(path.join(t.lib, 'b', 'SSIS-001.mp4'), 'utf8')).toBe('someone else')
      expect(fs.readFileSync(path.join(t.lib, 'a', 'SSIS-001.mp4'))).toEqual(Buffer.alloc(8, 1))
      expect(t.saved().pendingMove).toBeNull()
      // 영상은 옮기고, 자막 자리에 그새 생긴 파일은 덮어쓰지 않는다 (자막은 원래 자리에 남기고 알린다)
      sabotage.add('SSIS-002.srt')
      const s = await t.svc.move({ ids: [t.at('a/SSIS-002.mp4').id], root: 'r1', dir: 'b' })
      expect(s).toMatchObject({ moved: 1, warnings: [expect.stringMatching(/SSIS-002.srt/)] })
      expect(fs.readFileSync(path.join(t.lib, 'b', 'SSIS-002.srt'), 'utf8')).toBe('someone else')
      expect(fs.readFileSync(path.join(t.lib, 'a', 'SSIS-002.srt'))).toEqual(Buffer.alloc(2, 2))
      expect(fs.readFileSync(path.join(t.lib, 'b', 'SSIS-002.mp4'))).toEqual(Buffer.alloc(8, 2))
    } finally {
      await t.close()
    }
  }, 30_000)

  it('2. 중복 정리: 남길 파일을 옮기다 바빠서 다시 시도하는 사이 생긴 같은 이름 파일을 덮어쓰지 않는다', async () => {
    const t = await setup('r2-dedupe', (lib) => {
      touch(lib, 'A/ABP-721.mp4', 8, 1)
      touch(lib, 'B/abp-721 hd.mp4', 12, 2)
    })
    try {
      const a = t.at('A/ABP-721.mp4')
      const b = t.at('B/abp-721 hd.mp4')
      let first = true
      let competing = ''
      const rename = (from: string, to: string) => {
        if (first) {
          first = false
          competing = to
          fs.writeFileSync(to, 'someone else')
          throw busy()
        }
        fs.renameSync(from, to)
      }
      const trash = async () => {}
      await expect(t.svc.dedupe({ files: [a.id, b.id], keep: b.id, place: a.id, name: 'keep', rating: 0, adoptSubs: false }, trash, rename)).rejects.toThrow(/이미 있습니다/)
      expect(fs.readFileSync(competing, 'utf8')).toBe('someone else')
      expect(fs.readFileSync(path.join(t.lib, 'B', 'abp-721 hd.mp4'))).toEqual(Buffer.alloc(12, 2))
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('검토 3: 되찾을 때 새 자리가 다른 파일이면', () => {
  it('3. 원본을 지운 뒤 끊겼는데 새 자리에 다른 파일이 있으면 기록하지 않고 복사본을 보이는 이름으로 두며, 켤 때 알림을 화면에도 보낸다', async () => {
    const t = await setup(
      'r3',
      (lib, lib2) => {
        fs.mkdirSync(path.join(lib, 'a'), { recursive: true })
        touch(lib2, 'x/SSIS-001.mp4.cv-abc123.tmp', 8, 7)
        touch(lib2, 'x/SSIS-001.mp4', 5, 9)
      },
      { state: { pendingMove: pending('delete', { from: ['r1', R('a/SSIS-001.mp4')], to: ['r2', R('x/SSIS-001.mp4')] }, 'SSIS-001.mp4.cv-abc123.tmp') } },
    )
    try {
      const names = ls(path.join(t.lib2, 'x'))
      expect(names).toHaveLength(2)
      expect(fs.readFileSync(path.join(t.lib2, 'x', 'SSIS-001.mp4'))).toEqual(Buffer.alloc(5, 9))
      const kept = names.find((n) => n !== 'SSIS-001.mp4')!
      expect(kept).toMatch(/^SSIS-001 \(되찾음 abc123\)\.mp4$/)
      expect(fs.readFileSync(path.join(t.lib2, 'x', kept))).toEqual(Buffer.alloc(8, 7))
      expect(t.svc.moves()).toEqual([])
      expect(t.saved().pendingMove).toBeNull()
      const notes = t.svc.takeNotices()
      expect(notes.join('\n')).toMatch(/되찾음/)
      expect(t.svc.takeNotices()).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('검토 4: 기록 저장', () => {
  it('4. 기록 파일은 임시 파일에 쓰고 디스크에 내린(fsync) 뒤 이름을 바꾼다', () => {
    const dir = tmpDir('move-r4-store-')
    const sync = vi.spyOn(fs, 'fsyncSync')
    const store = new JsonStore<{ n: number }>(path.join(dir, 's.json'), { n: 0 })
    store.set({ n: 1 })
    expect(store.flush()).toBe(true)
    expect(sync).toHaveBeenCalled()
    expect(JSON.parse(fs.readFileSync(path.join(dir, 's.json'), 'utf8'))).toEqual({ n: 1 })
    expect(fs.existsSync(path.join(dir, 's.json.tmp'))).toBe(false)
  })

  it('4. 진행 기록 저장이 한 번 실패해도 잠깐 뒤 다시 해 본다', async () => {
    const t = await setup('r4-retry', (lib) => {
      touch(lib, 'a/SSIS-001.mp4', 8)
    })
    try {
      t.svc.flush()
      const real = fs.renameSync
      let failed = 0
      vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (String(to).endsWith('videos.json') && failed++ === 0) throw Object.assign(new Error('locked'), { code: 'EPERM' })
        return real(from, to)
      })
      const r = await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })
      expect(failed).toBeGreaterThan(1)
      expect(r).toMatchObject({ moved: 1, failed: [] })
      expect(ls(path.join(t.lib, 'b'))).toEqual(['SSIS-001.mp4'])
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  }, 30_000)
})

describe('검토 5·6: 옮길 곳 규칙', () => {
  it('5. 폴더 규칙(훑지 않음·품번 없는 폴더)은 대소문자를 가리지 않고 맞춘다', async () => {
    const t = await setup(
      'r5',
      (lib) => {
        touch(lib, 'a/SSIS-001.mp4', 8)
        fs.mkdirSync(path.join(lib, 'Skip', 'In'), { recursive: true })
        fs.mkdirSync(path.join(lib, 'NoCode'), { recursive: true })
      },
      { rules: { r1: { Skip: 'skip', NoCode: 'nocode' } } },
    )
    try {
      const id = t.at('a/SSIS-001.mp4').id
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: 'skip' })).toThrow(/훑지 않음/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: R('SKIP/in') })).toThrow(/훑지 않음/)
      expect(t.svc.movePlan({ ids: [id], root: 'r1', dir: R('nocode/x') }).notes.join()).toMatch(/품번 없는 폴더/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('6. 옮길 곳 경로에 연결(junction)이 있거나 위 폴더가 DVD 폴더면 옮기지 않는다 (영상 폴더 밖으로 새거나 목록에서 사라진다)', async () => {
    const outside = tmpDir('move-r6-outside-')
    const t = await setup('r6', (lib) => {
      touch(lib, 'a/SSIS-001.mp4', 8)
      fs.symlinkSync(outside, path.join(lib, 'link'), 'junction')
      touch(lib, 'dvd/VTS_01_1.VOB', 4)
      fs.mkdirSync(path.join(lib, 'dvd', 'sub'), { recursive: true })
    })
    try {
      const id = t.at('a/SSIS-001.mp4').id
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: 'link' })).toThrow(/연결/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: R('link/new') })).toThrow(/연결/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: R('dvd/sub') })).toThrow(/DVD/)
      expect(() => t.svc.movePlan({ ids: [id], root: 'r1', dir: R('dvd/new') })).toThrow(/DVD/)
      const r = await t.svc.move({ ids: [id], root: 'r1', dir: 'link' }).catch((e) => e)
      expect(String(r)).toMatch(/연결/)
      expect(ls(outside)).toEqual([])
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4'])
    } finally {
      fs.unlinkSync(path.join(t.lib, 'link'))
      await t.close()
    }
  }, 30_000)
})

describe('검토 7·8: 진행 기록이 막을 때', () => {
  it('7. 진행 기록이 가리키는 영상 폴더는 뺄 수 없고, 등록이 빠진 영상 폴더를 가리키는 기록은 "기록만 버리기"로 지운다 (파일은 그대로)', async () => {
    const journal = (toRoot: string) => ({ pendingMove: pending('copy', { from: ['r1', R('a/SSIS-001.mp4')], to: [toRoot, R('x/SSIS-001.mp4')] }, 'SSIS-001.mp4.cv-abc123.tmp') })
    const build = (lib: string) => {
      touch(lib, 'a/SSIS-001.mp4', 8)
      touch(lib, 'a/SSIS-001.mp4.cv-abc123.tmp', 3)
    }
    // 드라이브가 빠진 영상 폴더를 가리키는 기록: 그 폴더도 원래 폴더도 뺄 수 없다
    const off = await setup('r7-offline', build, { lib2Offline: true, state: journal('r2') })
    try {
      expect(() => off.svc.removeRoot('r2')).toThrow(/끝나지 않은 옮기기/)
      expect(() => off.svc.removeRoot('r1')).toThrow(/끝나지 않은 옮기기/)
      expect(off.svc.moveJournal()).toMatchObject({ step: 'copy', settled: false, problem: expect.stringMatching(/연결/) })
    } finally {
      await off.close()
    }
    // 등록이 빠진 영상 폴더를 가리키는 기록: 옮기기를 막고, 기록만 버리면 (파일은 그대로) 다시 옮길 수 있다
    const t = await setup('r7-unregistered', build, { state: journal('gone') })
    try {
      expect(t.svc.moveJournal()).toMatchObject({ step: 'copy', settled: false, problem: expect.stringMatching(/등록/) })
      await expect(t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })).rejects.toThrow(/기록만 버리기/)
      t.svc.discardMoveJournal()
      expect(t.svc.moveJournal()).toBeNull()
      expect(t.saved().pendingMove).toBeNull()
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4', 'SSIS-001.mp4.cv-abc123.tmp'])
      expect(videosLog(t)).toMatch(/진행 기록을 버렸습니다/)
      expect(await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })).toMatchObject({ moved: 1 })
    } finally {
      await t.close()
    }
  }, 30_000)

  it('7. 옮기는 동안에는 영상 폴더를 뺄 수 없다', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    const t = await setup(
      'r7-busy',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 8)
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
    let running: Promise<unknown> | null = null
    try {
      const id = t.at('SSIS-001.mp4').id
      running = t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      for (let i = 0; i < 200 && t.saved().pendingMove?.step !== 'copy'; i++) await new Promise((r) => setTimeout(r, 10))
      expect(() => t.svc.removeRoot('r2')).toThrow(/옮기는 중/)
      open()
      expect(await running).toMatchObject({ moved: 1 })
    } finally {
      // 실패해도 옮기기가 멈춰 있지 않게
      open()
      await running?.catch(() => 0)
      await t.close()
    }
  }, 30_000)

  it('8. 진행 기록이 이상하면(단계·빠진 값·폴더 밖 이름) 파일에 손대지 않고 켤 때 멈추지 않는다', async () => {
    const bad: unknown[] = [
      // 임시 이름이 옮길 곳 폴더 밖을 가리킨다 (지우면 안 되는 파일)
      pending('copy', { from: ['r1', R('a/SSIS-001.mp4')], to: ['r1', R('x/SSIS-001.mp4')] }, R('../a/victim.mp4')),
      pending('delete', { from: ['r1', R('a/SSIS-001.mp4')], to: ['r1', R('x/SSIS-001.mp4')] }, 'victim.mp4'),
      pending('copy', { from: ['r1', R('a/SSIS-001.mp4')], to: ['r1', R('../a/victim.mp4')] }, 'SSIS-001.mp4.cv-abc123.tmp'),
      { ...pending('copy', { from: ['r1', R('a/SSIS-001.mp4')] }, 'SSIS-001.mp4.cv-abc123.tmp'), step: 'bogus' },
      { step: 'copy', entry: { id: 'e', from: ['r1', 'a.mp4'] }, temp: null, subs: [] },
    ]
    for (const [i, p] of bad.entries()) {
      const t = await setup(
        `r8-${i}`,
        (lib) => {
          touch(lib, 'a/SSIS-001.mp4', 8)
          touch(lib, 'a/victim.mp4', 6)
          touch(lib, 'x/victim.mp4', 6)
        },
        { state: { pendingMove: p } },
      )
      try {
        expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.mp4', 'victim.mp4'])
        expect(ls(path.join(t.lib, 'x'))).toEqual(['victim.mp4'])
        const journal = t.svc.moveJournal()!
        expect(journal).toMatchObject({ settled: false, problem: expect.stringMatching(/기록이 올바르지 않/) })
        await expect(t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })).rejects.toThrow(journal.canDiscard ? /기록만 버리기/ : journal.discardNote)
      } finally {
        await t.close()
      }
    }
  }, 60_000)
})

describe('검토 9: 끝까지 비교', () => {
  it('9. 짧게 읽혀도 읽은 만큼만 나아가 건너뛰는 곳 없이 비교한다', async () => {
    const dir = tmpDir('move-r9-')
    const a = touch(dir, 'a.bin', 64, 1)
    const b = touch(dir, 'b.bin', 64, 1)
    const c = touch(dir, 'c.bin', 64, 1)
    const buf = fs.readFileSync(c)
    buf[12] = 9
    fs.writeFileSync(c, buf)
    const realOpen = fs.promises.open
    vi.spyOn(fs.promises, 'open').mockImplementation(async (...args: Parameters<typeof realOpen>) => {
      const fh = await realOpen(...args)
      // 한 번에 8바이트까지만 읽히는 드라이브처럼
      return { read: (bf: Buffer, off: number, len: number, pos: number) => fh.read(bf, off, Math.min(len, 8), pos), close: () => fh.close() } as unknown as fs.promises.FileHandle
    })
    expect(await sameContent(a, b, { chunk: 16 })).toBe(true)
    expect(await sameContent(a, c, { chunk: 16 })).toBe(false)
  })
})

describe('검토 10: 그 밖', () => {
  it('10. 옮기는 도중 영상 폴더의 드라이브가 바뀌면(일련번호) 남은 파일은 옮기지 않는다', async () => {
    let swapped = false
    const lib2Volume = { v: 0 }
    const t = await setup(
      'r10-volume',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        lib2Volume.v = fs.statSync(lib2).dev
        touch(lib, 'SSIS-001.mp4', 8)
        touch(lib, 'SSIS-002.mp4', 8)
      },
      {
        volumes: {},
        moveFs: {
          volume: (p) => (swapped ? 12345 : fs.statSync(p).dev),
          rename: (from, to) => {
            fs.renameSync(from, to)
            swapped = true
          },
        },
      },
    )
    // r2의 일련번호를 기록에 넣고 다시 켠 것처럼
    t.svc['store'].state.update((s) => ({ ...s, roots: s.roots.map((r) => (r.id === 'r2' ? { ...r, volume: lib2Volume.v } : r)) }))
    try {
      const r = await t.svc.move({ ids: [t.at('SSIS-001.mp4').id, t.at('SSIS-002.mp4').id], root: 'r2', dir: '' })
      expect(r).toMatchObject({ moved: 1, failed: [{ name: 'SSIS-002.mp4', reason: expect.stringMatching(/드라이브가 바뀌/) }] })
      expect(ls(t.lib)).toEqual(['SSIS-002.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('10. 계획에서 확인하지 않은 다른 드라이브 옮기기는 하지 않는다 (확인 목록에 없음·실행 때 EXDEV)', async () => {
    let cross = false
    const t = await setup(
      'r10-cross',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 8)
        touch(lib, 'SSIS-002.mp4', 8)
      },
      { moveFs: { sameDrive: () => !cross, rename: exdev } },
    )
    try {
      const a = t.at('SSIS-001.mp4').id
      // 같은 드라이브로 계획했는데 실행 때 EXDEV: 복사·원본 지우기로 넘어가지 않는다
      const r = await t.svc.move({ ids: [a], root: 'r2', dir: '' })
      expect(r).toMatchObject({ moved: 0, copied: 0, failed: [{ reason: expect.stringMatching(/계획/) }] })
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      expect(ls(t.lib2)).toEqual([])
      // 다른 드라이브로 계획했지만 화면에서 확인한 목록(cross)에 없으면 하지 않는다
      cross = true
      const s = await t.svc.move({ ids: [a], root: 'r2', dir: '' })
      expect(s).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/확인/) }] })
      expect(ls(t.lib2)).toEqual([])
      expect(await t.svc.move({ ids: [a], root: 'r2', dir: '', cross: [a] })).toMatchObject({ moved: 1, copied: 1 })
    } finally {
      await t.close()
    }
  }, 30_000)

  it('10. 화면이 보낸 너무 긴 폴더 경로·확인 목록은 자르지 않고 거절한다', () => {
    expect(() => moveRequestFrom({ ids: ['a'], root: 'r1', dir: 'x'.repeat(3000) })).toThrow(/너무 깁니다/)
    expect(moveRequestFrom({ ids: ['a', 3], root: 'r1', dir: 'b', cross: ['a'], torrentOk: true })).toEqual({
      ids: ['a', '3'],
      root: 'r1',
      dir: 'b',
      cross: ['a'],
      torrentOk: true,
    })
    expect(moveRequestFrom(null)).toEqual({ ids: [], root: '', dir: '', cross: [], torrentOk: false })
  })

  it('10. 되돌리기는 수정 시각뿐 아니라 크기도 본다 (그 자리의 다른 파일을 데려오지 않는다)', async () => {
    const t = await setup('r10-undo', (lib) => {
      touch(lib, 'a/SSIS-001.mp4', 8)
    })
    try {
      const r = await t.svc.move({ ids: [t.at('a/SSIS-001.mp4').id], root: 'r1', dir: 'b' })
      expect(r.moved).toBe(1)
      // 같은 이름·같은 수정 시각의 다른 파일로 바뀜
      const now = path.join(t.lib, 'b', 'SSIS-001.mp4')
      fs.writeFileSync(now, Buffer.alloc(20, 5))
      fs.utimesSync(now, MTIME, MTIME)
      await t.svc.scan()
      const u = await t.svc.undoMove(r.batch!)
      expect(u).toMatchObject({ moved: 0, failed: [{ reason: expect.stringMatching(/옮긴 파일이 아닙니다/) }] })
      expect(ls(path.join(t.lib, 'b'))).toEqual(['SSIS-001.mp4'])
      expect(ls(path.join(t.lib, 'a'))).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('10. 확장자만 다른 영상과 함께 쓰는 자막은 떼어 가지 않고 복사한다 (같은·다른 드라이브)', async () => {
    let cross = false
    const t = await setup(
      'r10-shared',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        for (const d of ['a', 'c']) {
          touch(lib, `${d}/SSIS-001.mp4`, 8, 1)
          touch(lib, `${d}/SSIS-001.mkv`, 9, 2)
          touch(lib, `${d}/SSIS-001.srt`, 3, 3)
          touch(lib, `${d}/SSIS-001.ko.srt`, 2, 4)
        }
      },
      { moveFs: { sameDrive: () => !cross } },
    )
    try {
      const mp4 = t.at('a/SSIS-001.mp4').id
      expect(t.svc.movePlan({ ids: [mp4], root: 'r1', dir: 'b' }).items[0]).toMatchObject({ subs: 2, sharedSubs: 2 })
      const r = await t.svc.move({ ids: [mp4], root: 'r1', dir: 'b' })
      expect(r).toMatchObject({ moved: 1, warnings: [expect.stringMatching(/복사/)] })
      expect(ls(path.join(t.lib, 'a'))).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mkv', 'SSIS-001.srt'])
      expect(ls(path.join(t.lib, 'b'))).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mp4', 'SSIS-001.srt'])
      // 다른 드라이브: 자막은 복사만 하고 원본 자막은 지우지 않는다
      cross = true
      const other = t.at('c/SSIS-001.mp4').id
      expect(await t.svc.move({ ids: [other], root: 'r2', dir: '', cross: [other] })).toMatchObject({ moved: 1, copied: 1, warnings: [expect.stringMatching(/복사/)] })
      expect(ls(path.join(t.lib, 'c'))).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mkv', 'SSIS-001.srt'])
      expect(ls(t.lib2)).toEqual(['SSIS-001.ko.srt', 'SSIS-001.mp4', 'SSIS-001.srt'])
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('검토 11: 빈 공간 여유', () => {
  it('11. 옮길 곳 드라이브에 10GB를 남긴다', async () => {
    const t = await setup(
      'r11',
      (lib, lib2) => {
        fs.mkdirSync(lib2, { recursive: true })
        touch(lib, 'SSIS-001.mp4', 8)
      },
      { moveFs: { sameDrive: () => false, freeSpace: () => 5 * 1024 ** 3 } },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      expect(t.svc.movePlan({ ids: [id], root: 'r2', dir: '' })).toMatchObject({ short: true, reserve: 10 * 1024 ** 3 })
      await expect(t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })).rejects.toThrow(/빈 공간이 모자랍니다/)
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4'])
    } finally {
      await t.close()
    }
  }, 30_000)
})
