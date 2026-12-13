import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingMove } from '@shared/videoTypes'
import type { VideoCtx } from '../../src/main/videos/context'
import { recoverDedupe } from '../../src/main/videos/dedupe'
import { identityOf } from '../../src/main/videos/dedupeSafety'
import { cleanLeftovers, recoverMove, reviveStranded } from '../../src/main/videos/move'
import { exdev, MTIME, reopen, setup, touch, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())
const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
const mark = (file: string) => identityOf(fs.lstatSync(file, { bigint: true }))
const TEMP = 'SSIS-001.mp4.cv-abc123.tmp'
const SUB_TEMP = 'SSIS-001.srt.cv-abc123.tmp'

/** existsSync가 읽기 실패를 false로 숨기는 상황도 함께 흉내 낸다. 실제 ACL은 바꾸지 않는다. */
function unreadable(file: string, code: string, skip = 0, statOnly = false) {
  const realExists = fs.existsSync,
    realLstat = fs.lstatSync,
    realStat = fs.statSync
  const hits = { reads: 0 }
  vi.spyOn(fs, 'existsSync').mockImplementation((p) => (String(p) === file && !statOnly ? false : realExists(p)))
  const fail = (p: fs.PathLike) => {
    if (String(p) === file && ++hits.reads > skip) throw Object.assign(new Error(`${code}: ${file}`), { code })
  }
  if (!statOnly)
    vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, options?: unknown) => {
      fail(p)
      return realLstat(p, options as undefined)
    }) as typeof fs.lstatSync)
  vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, options?: unknown) => {
    fail(p)
    return realStat(p, options as undefined)
  }) as typeof fs.statSync)
  return hits
}

function pending(step: PendingMove['step']): PendingMove {
  return {
    step,
    entry: {
      id: 'access-move',
      batch: 'access',
      at: 1,
      code: 'SSIS-001',
      from: ['r1', 'SSIS-001.mp4'],
      to: ['r2', 'SSIS-001.mp4'],
      subs: [],
      copied: step !== 'rename',
      size: 8,
      mtime: MTIME.getTime(),
      undone: false,
    },
    temp: step === 'rename' ? null : TEMP,
    subs: [],
    undo: null,
    at: 1,
  }
}

describe('복구에서 읽기 실패와 파일 부재 구분', () => {
  it.each([
    ['EACCES', 0, 'temp'],
    ['EPERM', 0, 'temp'],
    ['EIO', 0, 'temp'],
    ['EACCES', 1, 'temp'],
    ['EIO', 0, 'source'],
  ] as const)('중복 정리 %s (통과한 읽기 %i, %s): 재시작 뒤에도 원문·임시 위치·파일을 보존한다', async (code, skip, fault) => {
    let t = await setup('dedupe-access', (a) => {
      touch(a, 'SSIS-001.mp4')
    })
    const p = {
      keep: path.join(t.lib, 'SSIS-001.mp4'),
      staged: touch(t.lib, 'SSIS-001.cv-abc123.tmp', 12, 9),
      copied: true,
      at: 1,
      ...(fault === 'source' ? { target: touch(t.lib, 'final.mp4') } : {}),
    }
    try {
      if (fault === 'source') fs.unlinkSync(p.staged)
      ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p }))
      const hits = unreadable(fault === 'temp' ? p.staged : p.keep, code, skip)
      expect(recoverDedupe(ctxOf(t))).toMatchObject({ settled: false, note: expect.stringContaining(p.staged) })
      expect(hits.reads).toBeGreaterThan(skip)
      expect(t.svc.listing().pendingDedupe).toEqual(p)
      await t.close()
      t = await reopen(t)
      expect(t.svc.listing().pendingDedupe).toEqual(p)
      expect(t.svc.takeNotices().join(' ')).toContain(p.staged)
      expect(() => t.svc.removeRoot('r1')).toThrow('중복 정리')
      await t.close()
      expect(t.saved().pendingDedupe).toEqual(p)
      expect(t.saved().dedupeArchives ?? []).toEqual([])
      vi.restoreAllMocks()
      expect(fs.readFileSync(p.keep)).toEqual(Buffer.alloc(8, 1))
      if (fault === 'temp') expect(fs.readFileSync(p.staged)).toEqual(Buffer.alloc(12, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each(['copy', 'delete', 'rename', 'stat'] as const)('옮기기 %s: 접근 불가를 완료로 처리하지 않고 재시작에서도 기록을 남긴다', async (kind) => {
    let t = await setup('move-access', (a, b) => {
      if (kind === 'copy' || kind === 'rename') touch(a, 'SSIS-001.mp4')
      fs.mkdirSync(b)
      if (kind !== 'copy') touch(b, 'SSIS-001.mp4')
      if (kind === 'copy' || kind === 'delete') touch(b, TEMP, 12, 9)
    })
    const p = pending(kind === 'stat' ? 'delete' : kind)
    const blocked = kind === 'rename' ? path.join(t.lib, 'SSIS-001.mp4') : path.join(t.lib2, kind === 'stat' ? 'SSIS-001.mp4' : TEMP)
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: p }))
      const hits = unreadable(blocked, 'EACCES', 0, kind === 'stat')
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      expect(hits.reads).toBeGreaterThan(0)
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()).not.toBeNull()
      await t.close()
      expect(t.saved().pendingMove).toEqual(p)
      vi.restoreAllMocks()
      expect(fs.readFileSync(blocked)).toEqual(Buffer.alloc(kind === 'copy' || kind === 'delete' ? 12 : 8, kind === 'copy' || kind === 'delete' ? 9 : 1))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each(['keep', 'finish', 'done'] as const)('자막 %s: 읽지 못한 자막은 최종 이름이 있어도 복구 완료로 처리하지 않는다', async (step) => {
    let t = await setup('sub-access', (a, b) => {
      touch(a, 'SSIS-001.srt')
      touch(b, 'SSIS-001.mp4')
      const copy = touch(b, SUB_TEMP)
      fs.linkSync(copy, path.join(b, 'SSIS-001.srt'))
    })
    const copy = path.join(t.lib2, SUB_TEMP)
    const p: PendingMove = {
      ...pending('delete'),
      videoStep: 'done',
      videoIdentity: mark(path.join(t.lib2, 'SSIS-001.mp4')),
      subs: [['SSIS-001.srt', SUB_TEMP, false]],
      subStates: { 'SSIS-001.srt': { step, size: 8, source: mark(path.join(t.lib, 'SSIS-001.srt')), copy: mark(copy) } },
    }
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: p }))
      unreadable(step === 'done' ? path.join(t.lib2, 'SSIS-001.srt') : copy, 'EIO', step === 'done' ? 1 : 0)
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(SUB_TEMP)
      expect(t.svc.moves()).toEqual([])
      await t.close()
      expect(t.saved().pendingMove.subStates['SSIS-001.srt'].step).toBe(step)
      vi.restoreAllMocks()
      expect(fs.readFileSync(copy)).toEqual(Buffer.alloc(8, 1))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each(['leftover', 'stranded'] as const)('%s: 읽지 못한 임시 파일을 이미 없다고 버리지 않고 재시작 뒤에도 위치를 남긴다', async (kind) => {
    let t = await setup('leftover-access', (_a, b) => {
      touch(b, TEMP, 12, 9)
    })
    const record = { root: 'r2', dir: '', name: 'SSIS-001.mp4', temp: TEMP, subs: [], at: 1 }
    try {
      ctxOf(t).store.state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveLeftovers: kind === 'leftover' ? [['r2', TEMP]] : [],
        moveStranded: kind === 'stranded' ? [record] : [],
      }))
      const copy = path.join(t.lib2, TEMP)
      const hits = unreadable(copy, 'EPERM')
      if (kind === 'leftover') expect(cleanLeftovers(ctxOf(t))).toBe(0)
      else reviveStranded(ctxOf(t))
      expect(hits.reads).toBeGreaterThan(0)
      await t.close()
      t = await reopen(t)
      await t.close()
      if (kind === 'leftover') expect(t.saved().moveLeftovers).toEqual([['r2', TEMP]])
      else expect(t.saved().moveStranded).toEqual([record])
      vi.restoreAllMocks()
      expect(fs.readFileSync(copy)).toEqual(Buffer.alloc(12, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('옮기기 기록만 버리기도 임시 파일 접근 실패면 중단하고 재시작 뒤 위치를 남긴다', async () => {
    let t = await setup('discard-access', (_a, b) => {
      touch(b, TEMP, 12, 9)
    })
    const p = pending('delete')
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: p }))
      const copy = path.join(t.lib2, TEMP)
      unreadable(copy, 'EACCES')
      expect(() => t.svc.discardMoveJournal()).toThrow()
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(TEMP)
      await t.close()
      expect(t.saved().pendingMove).toEqual(p)
      vi.restoreAllMocks()
      expect(fs.readFileSync(copy)).toEqual(Buffer.alloc(12, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('lstat으로 바꿔도 연결 경로를 정상 원본으로 인정해 임시 복사본을 지우지 않는다', async () => {
    let t = await setup('move-link-source', (a, b) => {
      touch(a, 'SSIS-001.mp4')
      touch(b, TEMP, 12, 9)
    })
    const p = pending('copy')
    const src = path.join(t.lib, 'SSIS-001.mp4')
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: p }))
      const real = fs.lstatSync
      vi.spyOn(fs, 'lstatSync').mockImplementation(((file: fs.PathLike, options?: unknown) => {
        const st = real(file, options as undefined)
        return String(file) === src ? Object.assign(st, { isSymbolicLink: () => true }) : st
      }) as typeof fs.lstatSync)
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(TEMP)
      await t.close()
      expect(t.saved().pendingMove).toEqual(p)
      vi.restoreAllMocks()
      expect(fs.readFileSync(path.join(t.lib2, TEMP))).toEqual(Buffer.alloc(12, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('영상 이름을 붙인 뒤 자막 접근이 실패해도 보이는 영상 이름과 자막 위치를 재시작까지 보존한다', async () => {
    let t = await setup('stranded-sub-access', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP, 12, 9)
    })
    try {
      ctxOf(t).store.state.update((s) => ({
        ...s,
        roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })),
        moveStranded: [{ root: 'r2', dir: '', name: 'SSIS-001.mp4', temp: TEMP, subs: [['SSIS-001.srt', SUB_TEMP]], at: 1 }],
      }))
      const copy = path.join(t.lib2, SUB_TEMP)
      unreadable(copy, 'EACCES')
      reviveStranded(ctxOf(t))
      await t.close()
      t = await reopen(t)
      await t.close()
      const left = t.saved().moveStranded
      expect(left).toEqual([expect.objectContaining({ visible: expect.stringContaining('되찾음'), subs: [['SSIS-001.srt', SUB_TEMP]] })])
      vi.restoreAllMocks()
      expect(fs.readFileSync(path.join(t.lib2, left[0].visible))).toEqual(Buffer.alloc(8, 1))
      expect(fs.readFileSync(copy)).toEqual(Buffer.alloc(12, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('옮기기 실행 중 자막 삭제 실패 뒤 원본도 읽지 못하면 finish로 넘기지 않고 기록을 남긴다', async () => {
    let sub = ''
    let t = await setup(
      'sub-delete-access',
      (a, b) => {
        touch(a, 'SSIS-001.mp4')
        sub = touch(a, 'SSIS-001.srt')
        fs.mkdirSync(b)
      },
      {
        moveFs: {
          sameDrive: () => false,
          rename: exdev,
          remove: (file) => {
            fs.unlinkSync(file)
            if (file.endsWith('.mp4')) unreadable(sub, 'EIO')
          },
        },
      },
    )
    try {
      const id = t.at('SSIS-001.mp4').id
      await t.svc.move({ ids: [id], root: 'r2', dir: '', cross: [id] })
      await t.close()
      expect(t.saved().pendingMove?.subStates['SSIS-001.srt'].step).toBe('delete')
      const subTemp = t.saved().pendingMove.subs[0][1]
      t = await reopen(t)
      expect(t.svc.moveJournal()?.temps).toContain(subTemp)
      await t.close()
      expect(t.saved().pendingMove.subStates['SSIS-001.srt'].step).toBe('delete')
      vi.restoreAllMocks()
      expect(fs.readFileSync(sub)).toEqual(Buffer.alloc(8, 1))
      expect(fs.readdirSync(t.lib2).some((n) => n.startsWith('SSIS-001.srt.cv-'))).toBe(true)
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })
})
