// 다른 드라이브 옮기기에서 "원래 자리의 파일"이 정말 옮기던 원본인지: 같은 이름의 다른 파일을 지우지도, 그것을 원본으로 보고 하나뿐인 복사본을 지우지도 않는다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingMove } from '@shared/videoTypes'
import type { VideoCtx } from '../../src/main/videos/context'
import { fileMark } from '../../src/main/videos/rename'
import { exdev, ls, MTIME, reopen, setup, touch, videosLog, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
const read = (dir: string, name: string) => [...fs.readFileSync(path.join(dir, name))]
const fill = (size: number, value: number) => new Array<number>(size).fill(value)
const TEMP = 'SSIS-001.mp4.cv-abc123.tmp'
const SUB = 'SSIS-001.srt'
const SUB_TEMP = `${SUB}.cv-abc123.tmp`

describe('원본을 지우는 순간', () => {
  // 바쁜 파일을 기다리는 사이 바꿔 놓은 파일: 크기가 다른 것과, 크기·시각까지 같고 파일 번호만 다른 것
  it.each([
    ['크기가 다른 파일', 20],
    ['크기·수정 시각이 같은 다른 파일', 8],
  ])('기다리는 사이 %s로 바뀌면 지우지 않고, 복사본은 새 자리에 둔다', async (_name, size) => {
    const removed: string[] = []
    let first = true
    const t = await setup(
      'src-replaced',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 8, 1)
        touch(a, SUB, 3, 1)
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          remove: (f) => {
            if (first) {
              first = false
              // 다른 프로그램이 새로 쓴 파일로 바꿔 놓는다 (저장하고 이름 바꾸기). 원래 파일은 옆에 두어 파일 번호가 다시 쓰이지 않게 한다
              touch(path.dirname(f), 'new.bin', size, 9)
              fs.renameSync(f, path.join(path.dirname(f), 'old.bin'))
              fs.renameSync(path.join(path.dirname(f), 'new.bin'), f)
              throw Object.assign(new Error('busy'), { code: 'EBUSY' })
            }
            removed.push(path.basename(f))
            fs.unlinkSync(f)
          },
        },
      },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      const r = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      expect(removed).toEqual([SUB])
      expect(read(t.lib, 'SSIS-001.mp4')).toEqual(fill(size, 9))
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
      expect(r).toMatchObject({ moved: 1, failed: [], warnings: [expect.stringContaining('원래 자리의 파일이 바뀌어')] })
      expect(t.saved().pendingMove).toBeNull()
      expect(videosLog(t)).toContain('바뀌어 지우지 않음')
      expect(videosLog(t)).not.toContain('원본 지움')
    } finally {
      await t.close()
    }
  })

  it('지우고도 실패했다고 답하면(장치 오류) 원본이 없으므로 복사본을 지우지 않는다', async () => {
    const t = await setup(
      'src-gone-error',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 8, 1)
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          remove: (f) => {
            fs.unlinkSync(f)
            throw Object.assign(new Error('장치 오류'), { code: 'EIO' })
          },
        },
      },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      expect(await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })).toMatchObject({ moved: 1, failed: [], warnings: [] })
      expect(ls(t.lib)).toEqual([])
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
    } finally {
      await t.close()
    }
  })

  it('원본을 다시 확인하지 못하면 원본도 복사본도 지우지 않고 기록을 남겨, 다음에 켤 때 정리한다', async () => {
    let t = await setup(
      'src-unreadable',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 8, 1)
        fs.mkdirSync(b)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const src = path.join(t.lib, 'SSIS-001.mp4')
      const real = fs.lstatSync
      vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, opts?: unknown) => {
        if (String(p) === src && ctxOf(t).store.state.get().pendingMove?.step === 'delete') throw Object.assign(new Error('장치 오류'), { code: 'EIO' })
        return real(p, opts as undefined)
      }) as typeof fs.lstatSync)
      const id = t.at('SSIS-001.mp4').id
      const r = await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      expect(r.moved).toBe(0)
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4'])
      expect(ls(t.lib2)).toHaveLength(1)
      expect(ctxOf(t).store.state.get().pendingMove?.step).toBe('delete')
      vi.restoreAllMocks()
      await t.close()
      t = await reopen(t)
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4'])
      expect(ls(t.lib2)).toEqual([])
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      await t.close()
    }
  })
})

describe('비교가 끝난 뒤 원본이 없어짐', () => {
  /** 자막까지 복사한 바로 뒤에 원본을 바꾼다 (영상은 이미 비교가 끝났다) */
  const start = async (prefix: string, change: (src: string) => void) => {
    const { realMoveFs } = await import('../../src/main/videos/move/common')
    return setup(
      prefix,
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 8, 1)
        touch(a, SUB, 3, 1)
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          copy: async (src, dest, watch) => {
            await realMoveFs.copy(src, dest, watch)
            if (src.endsWith('.srt')) change(path.join(path.dirname(src), 'SSIS-001.mp4'))
          },
        },
      },
    )
  }
  const move = (t: Setup) => {
    const { id } = t.at('SSIS-001.mp4')
    return t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
  }

  it('지워졌으면 하나뿐인 복사본에 이름을 붙여 마저 옮긴다', async () => {
    const t = await start('lost-gone', (src) => fs.unlinkSync(src))
    try {
      expect(await move(t)).toMatchObject({ moved: 1, failed: [] })
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      await t.close()
    }
  })

  it('다른 파일로 바뀌었으면 둘 다 남긴다. 제자리에서 고쳐진 것이면 전처럼 복사본만 지운다', async () => {
    const t = await start('lost-other', (src) => {
      fs.renameSync(src, `${src}.old`)
      touch(path.dirname(src), 'SSIS-001.mp4', 20, 9)
      fs.unlinkSync(`${src}.old`)
    })
    try {
      expect(await move(t)).toMatchObject({ moved: 1 })
      expect(read(t.lib, 'SSIS-001.mp4')).toEqual(fill(20, 9))
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
    } finally {
      await t.close()
    }
    const e = await start('lost-edited', (src) => fs.appendFileSync(src, 'x'))
    try {
      expect(await move(e)).toMatchObject({ moved: 0, failed: [{ reason: expect.stringContaining('원본이 바뀌었습니다') }] })
      expect(ls(e.lib2)).toEqual([])
      expect(e.saved().pendingMove).toBeNull()
    } finally {
      await e.close()
    }
  })

  it('취소한 뒤 고친 원본 자막은 되찾을 때 지우지 않는다', async () => {
    let stop: () => void = () => {}
    let t = await start('lost-edited-sub', (src) => {
      fs.unlinkSync(src)
      stop()
    })
    try {
      stop = () => t.svc.cancelMove()
      expect((await move(t)).moved).toBe(0)
      await t.close()
      touch(t.lib, SUB, 6, 9)
      t = await reopen(t)
      expect(read(t.lib, SUB)).toEqual(fill(6, 9))
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
    } finally {
      await t.close()
    }
  })

  it('자막 원본만 없어져 그만두면 자막을 원래 자리에 되살린다. 그새 바뀐 자막은 그대로 두고 복사본만 지운다', async () => {
    const t = await start('lost-sub', (src) => fs.unlinkSync(path.join(path.dirname(src), SUB)))
    try {
      expect((await move(t)).moved).toBe(0)
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4', SUB])
      expect(read(t.lib, SUB)).toEqual(fill(3, 1))
      expect(ls(t.lib2)).toEqual([])
    } finally {
      await t.close()
    }
    const e = await start('lost-video-edited-sub', (src) => {
      fs.unlinkSync(src)
      touch(path.dirname(src), SUB, 6, 9)
    })
    try {
      expect((await move(e)).moved).toBe(0)
      expect(ls(e.lib2)).toHaveLength(1)
      expect(e.saved().pendingMove.subs).toEqual([])
      expect(read(e.lib, SUB)).toEqual(fill(6, 9))
    } finally {
      await e.close()
    }
  })

  it('원본을 지우는 순간 드라이브가 빠지면 마저 한 것으로 보지 않고, 다시 연결되면 되돌린다', async () => {
    let t = await setup(
      'lost-drive-delete',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 8, 1)
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          remove: (f) => {
            fs.renameSync(path.dirname(f), `${path.dirname(f)}-gone`)
            throw Object.assign(new Error('없음'), { code: 'ENOENT' })
          },
        },
      },
    )
    try {
      expect((await move(t)).moved).toBe(0)
      expect(t.saved().pendingMove).toMatchObject({ step: 'delete' })
      await t.close()
      fs.renameSync(`${t.lib}-gone`, t.lib)
      t = await reopen(t)
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4'])
      expect(ls(t.lib2)).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('그때 취소하거나 드라이브가 빠져도 복사본을 지우지 않고, 다음에 켤 때 맞춘다', async () => {
    let stop: () => void = () => {}
    let t = await start('lost-cancel', (src) => {
      fs.unlinkSync(src)
      stop()
    })
    try {
      stop = () => t.svc.cancelMove()
      expect((await move(t)).moved).toBe(0)
      expect(ls(t.lib2)).toHaveLength(2)
      expect(t.saved().pendingMove).toMatchObject({ step: 'delete' })
      await t.close()
      t = await reopen(t)
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      await t.close()
    }

    let u = await start('lost-drive', (src) => fs.renameSync(path.dirname(src), `${path.dirname(src)}-gone`))
    try {
      expect((await move(u)).moved).toBe(0)
      expect(ls(u.lib2).length).toBeGreaterThan(0)
      await u.close()
      fs.renameSync(`${u.lib}-gone`, u.lib)
      u = await reopen(u)
      // 원본이 그대로 있었으므로 복사본을 지워 되돌린다
      expect(ls(u.lib)).toEqual(['SSIS-001.mp4', SUB])
      expect(ls(u.lib2)).toEqual([])
      expect(u.saved().pendingMove).toBeNull()
    } finally {
      await u.close()
    }
  })
})

describe('원본을 지우던 중에 끊긴 기록 되찾기', () => {
  const pending = (over: Partial<PendingMove> = {}, ino?: string): PendingMove => ({
    step: 'delete',
    entry: {
      id: 'e1',
      batch: 'b1',
      at: 1,
      code: 'SSIS-001',
      from: ['r1', 'SSIS-001.mp4'],
      to: ['r2', 'SSIS-001.mp4'],
      subs: [SUB],
      copied: true,
      size: 8,
      mtime: MTIME.getTime(),
      undone: false,
      ...(ino ? { ino } : {}),
    },
    temp: TEMP,
    subs: [[SUB, SUB_TEMP, false]],
    undo: null,
    at: 1,
    ...over,
  })

  it('예전 기록: 원래 자리에 다른 파일이 생겼으면 하나뿐인 복사본을 지우지 않고 마저 옮긴다. 그 파일과 그 옆 자막은 그대로', async () => {
    const t = await setup(
      'rec-stranger',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 20, 9)
        touch(a, SUB, 5, 9)
        touch(b, TEMP, 8, 1)
        touch(b, SUB_TEMP, 3, 1)
      },
      { state: { pendingMove: pending() } },
    )
    try {
      expect(read(t.lib, 'SSIS-001.mp4')).toEqual(fill(20, 9))
      expect(read(t.lib, SUB)).toEqual(fill(5, 9))
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
      expect(read(t.lib2, SUB)).toEqual(fill(3, 1))
      expect(ls(t.lib2)).toEqual(['SSIS-001.mp4', SUB])
      expect(t.saved().pendingMove).toBeNull()
      expect(videosLog(t)).toContain('다른 파일은 그대로 두었습니다')
    } finally {
      await t.close()
    }
  })

  it('복사 중에 끊긴 기록: 원래 자리가 다른 파일이면 복사본을 지우지 않고 기록을 남긴다', async () => {
    const t = await setup(
      'rec-copy-stranger',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 20, 9)
        touch(b, TEMP, 8, 1)
      },
      { state: { pendingMove: pending({ step: 'copy', subs: [] }) } },
    )
    try {
      expect(read(t.lib2, TEMP)).toEqual(fill(8, 1))
      expect(t.saved().pendingMove).toMatchObject({ step: 'copy' })
      expect(videosLog(t)).not.toContain('원본은 그대로입니다')
      expect(t.svc.moveJournal()?.discardNote).toContain('옮기던 원본이 없습니다')
    } finally {
      await t.close()
    }
  })

  it('크기·수정 시각이 같아도 파일 번호가 다르면 원본으로 보지 않는다. 번호까지 같으면 복사본을 지워 되돌린다', async () => {
    const t = await setup('rec-ino', (a, b) => {
      touch(a, 'SSIS-001.mp4', 8, 9)
      touch(b, TEMP, 8, 1)
    })
    try {
      const store = ctxOf(t).store.state
      const { recoverMove } = await import('../../src/main/videos/move')
      const own = fileMark(path.join(t.lib, 'SSIS-001.mp4')).ino!
      store.update((s) => ({ ...s, pendingMove: pending({ subs: [] }, `${BigInt(own) + 1n}`) }))
      expect(recoverMove(ctxOf(t))).toMatchObject({ settled: true })
      expect(read(t.lib, 'SSIS-001.mp4')).toEqual(fill(8, 9))
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))

      fs.renameSync(path.join(t.lib2, 'SSIS-001.mp4'), path.join(t.lib2, TEMP))
      store.update((s) => ({ ...s, pendingMove: pending({ subs: [] }, own) }))
      expect(recoverMove(ctxOf(t))).toMatchObject({ settled: true })
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4'])
      expect(ls(t.lib2)).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('지금 기록(자막별 단계): 원본을 지운 뒤 끊긴 자리에 다른 파일이 생겨도 복사본을 마저 옮긴다', async () => {
    let t = await setup(
      'rec-steps',
      (a, b) => {
        touch(a, 'SSIS-001.mp4', 8, 1)
        touch(a, SUB, 3, 1)
        fs.mkdirSync(b)
      },
      { moveFs: { sameDrive: () => false, rename: exdev } },
    )
    try {
      const src = path.join(t.lib, 'SSIS-001.mp4')
      // 원본을 지운 바로 뒤에 앱이 꺼진 것처럼: 끝까지 옮긴 뒤 복사본은 임시 이름으로, 진행 기록은 원본을 지우기 직전 것으로 되돌린다
      let snapshot: PendingMove | null = null
      const realUnlink = fs.unlinkSync
      vi.spyOn(fs, 'unlinkSync').mockImplementation((p) => {
        if (String(p) === src) snapshot = structuredClone(ctxOf(t).store.state.get().pendingMove)
        realUnlink(p)
      })
      const id = t.at('SSIS-001.mp4').id
      await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      vi.restoreAllMocks()
      expect(snapshot).toMatchObject({ step: 'delete', videoStep: 'delete' })
      fs.renameSync(path.join(t.lib2, 'SSIS-001.mp4'), path.join(t.lib2, snapshot!.temp!))
      fs.renameSync(path.join(t.lib2, SUB), path.join(t.lib2, snapshot!.subs[0][1]!))
      touch(t.lib, 'SSIS-001.mp4', 20, 9)
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: snapshot }))
      await t.close()
      t = await reopen(t)
      expect(read(t.lib, 'SSIS-001.mp4')).toEqual(fill(20, 9))
      expect(read(t.lib2, 'SSIS-001.mp4')).toEqual(fill(8, 1))
      expect(read(t.lib2, SUB)).toEqual(fill(3, 1))
      expect(ls(t.lib)).toEqual(['SSIS-001.mp4'])
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      await t.close()
    }
  })
})
