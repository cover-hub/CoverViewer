import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { PendingMove } from '@shared/videoTypes'
import type { VideoCtx } from '../../src/main/videos/context'
import { cleanLeftovers, recoverMove, reviveStranded } from '../../src/main/videos/move'
import { recoverDedupe } from '../../src/main/videos/dedupe'
import { MTIME, reopen, setup, touch, videosLog, type Setup } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())
const ctxOf = (t: Setup) => (t.svc as unknown as { ctx: VideoCtx }).ctx
const NAME = 'SSIS-001.mp4',
  TEMP = `${NAME}.cv-abc123.tmp`
const SUB = 'SSIS-001.srt',
  SUB_TEMP = `${SUB}.cv-abc123.tmp`
const VISIBLE = 'SSIS-001 (되찾음 abc123).mp4',
  VISIBLE_SUB = 'SSIS-001 (되찾음 abc123).srt'
const pending = (visible = true): PendingMove => ({
  step: 'delete',
  temp: TEMP,
  ...(visible ? { visible: VISIBLE } : {}),
  subs: [[SUB, SUB_TEMP, false]],
  undo: null,
  at: 1,
  entry: { id: 'exit', batch: 'exit', at: 1, code: 'SSIS-001', from: ['r1', NAME], to: ['r2', NAME], subs: [SUB], copied: true, size: 8, mtime: MTIME.getTime(), undone: false },
})
function knownDrives(t: Setup, p: PendingMove) {
  ctxOf(t).store.state.update((s) => ({ ...s, roots: s.roots.map((r) => ({ ...r, volume: fs.statSync(r.path).dev })), pendingMove: p }))
  ctxOf(t).store.state.flush()
}
function deny(file: string, code: string, when = () => true) {
  const real = fs.lstatSync
  let reads = 0
  const spy = vi.spyOn(fs, 'lstatSync').mockImplementation(((p: fs.PathLike, opts?: unknown) => {
    if (String(p) === file && when()) {
      reads++
      throw Object.assign(new Error(`${code}: ${file}`), { code })
    }
    return real(p, opts as undefined)
  }) as typeof fs.lstatSync)
  return { release: () => spy.mockRestore(), reads: () => reads }
}
const tracked = (t: Setup) => [
  path.join(t.lib, NAME),
  path.join(t.lib2, NAME),
  path.join(t.lib2, TEMP),
  path.join(t.lib2, VISIBLE),
  path.join(t.lib, SUB),
  path.join(t.lib2, SUB),
  path.join(t.lib2, SUB_TEMP),
  path.join(t.lib2, VISIBLE_SUB),
]

describe('모든 추적 경로가 실제로 빈 옮기기 기록 해제', () => {
  it('오프라인 copy를 버릴 때도 200개가 넘는 leftovers를 버리지 않고 재연결 뒤 전부 처리한다', async () => {
    const waiting: [string, string][] = Array.from({ length: 205 }, (_, i) => ['r2', `old-${i}.mp4.cv-abc123.tmp`])
    let t = await setup(
      'leftovers-retain-all',
      (a) => {
        touch(a, NAME)
      },
      { lib2Offline: true },
    )
    try {
      const p = pending(false)
      p.step = 'copy'
      ctxOf(t).store.state.update((s) => ({ ...s, pendingMove: p, moveLeftovers: waiting }))
      t.svc.discardMoveJournal()
      expect(t.saved().moveLeftovers).toHaveLength(207)
      expect(t.saved().moveLeftovers.slice(0, 205)).toEqual(waiting)
      await t.close()
      t = await reopen(t)
      expect(t.saved().moveLeftovers).toHaveLength(207)
      const gone = path.join(t.dir, 'gone')
      for (const [, rel] of t.saved().moveLeftovers as [string, string][]) touch(gone, rel)
      await t.svc.checkDrives(false)
      cleanLeftovers(ctxOf(t))
      expect(fs.readdirSync(gone)).toEqual([])
      expect(t.svc.restoreBlock()).toBeNull()
      expect(fs.readFileSync(path.join(t.lib, NAME))).toEqual(Buffer.alloc(8, 1))
    } finally {
      await t.close()
    }
  })

  it('소유자가 폴더 등록을 빼면 남은 영상·자막·임시 파일 위치를 로그에 보관하고 파일은 그대로 둔다', async () => {
    let t = await setup('removed-root-locations', (_a, b) => {
      touch(b, VISIBLE)
      touch(b, TEMP)
      touch(b, SUB_TEMP, 12, 9)
    })
    try {
      ctxOf(t).store.state.update((s) => ({
        ...s,
        moveLeftovers: [['r2', TEMP]],
        moveStranded: [{ root: 'r2', dir: '', name: NAME, temp: TEMP, visible: VISIBLE, subs: [[SUB, SUB_TEMP]], at: 1 }],
      }))
      t.svc.removeRoot('r2')
      expect(videosLog(t)).toContain(path.join(t.lib2, SUB_TEMP))
      expect(videosLog(t)).toContain(path.join(t.lib2, VISIBLE))
      expect(videosLog(t)).toContain(path.join(t.lib2, TEMP))
      await t.close()
      t = await reopen(t)
      expect(t.svc.restoreBlock()).toBeNull()
      expect(fs.readFileSync(path.join(t.lib2, SUB_TEMP))).toEqual(Buffer.alloc(12, 9))
      expect(fs.readdirSync(t.lib2)).toHaveLength(3)
    } finally {
      await t.close()
    }
  })

  it('남은 임시 파일 위치를 보관하지 못하면 폴더 등록을 빼지 않는다', async () => {
    const t = await setup('removed-root-save-failure', (_a, b) => {
      touch(b, TEMP)
    })
    try {
      ctxOf(t).store.state.update((s) => ({ ...s, moveLeftovers: [['r2', TEMP]] }))
      const real = fs.appendFileSync
      const spy = vi.spyOn(fs, 'appendFileSync').mockImplementation((file, ...rest) => {
        if (String(file).includes(`${path.sep}logs${path.sep}`)) throw Object.assign(new Error('위치 로그 저장 거부'), { code: 'EACCES' })
        return real(file, ...rest)
      })
      expect(() => t.svc.removeRoot('r2')).toThrow('보관')
      expect(
        ctxOf(t)
          .store.state.get()
          .roots.some((r) => r.id === 'r2'),
      ).toBe(true)
      expect(fs.readFileSync(path.join(t.lib2, TEMP))).toEqual(Buffer.alloc(8, 1))
      spy.mockRestore()
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each(['rename', 'copy', 'delete-modern'] as const)('%s도 모든 추적 경로가 비었으면 가짜 완료 파일 기록 없이 해결한다', async (kind) => {
    let t = await setup('empty-step-kind', (_a, b) => fs.mkdirSync(b))
    try {
      const p = pending(false)
      if (kind === 'rename') {
        p.step = 'rename'
        p.temp = null
        p.subs = [[SUB, null, false]]
      } else if (kind === 'copy') p.step = 'copy'
      else {
        const file = touch(t.lib2, TEMP),
          st = fs.lstatSync(file, { bigint: true })
        const mark = { dev: st.dev.toString(), ino: st.ino.toString(), birthtimeNs: st.birthtimeNs.toString(), mtimeNs: st.mtimeNs.toString() }
        fs.unlinkSync(file)
        p.videoStep = 'done'
        p.videoIdentity = mark
        p.subStates = { [SUB]: { step: 'finish', size: 8, source: mark, copy: mark } }
      }
      knownDrives(t, p)
      expect(recoverMove(ctxOf(t))).toMatchObject({ settled: true, note: expect.stringContaining('모든') })
      expect(t.svc.moves()).toEqual([])
      await t.close()
      t = await reopen(t)
      expect(t.svc.restoreBlock()).toBeNull()
    } finally {
      await t.close()
    }
  })

  it.each(['new-file', 'EACCES'] as const)('버리기 안내 뒤 최종 확인에서 %s가 생기면 이전 부재 판정으로 해제하지 않는다', async (kind) => {
    let t = await setup('empty-discard-race', (_a, b) => fs.mkdirSync(b))
    try {
      const p = pending()
      knownDrives(t, p)
      const file = path.join(t.lib2, VISIBLE),
        real = fs.lstatSync
      let reads = 0
      const spy = vi.spyOn(fs, 'lstatSync').mockImplementation(((name: fs.PathLike, options?: unknown) => {
        if (String(name) === file && ++reads >= 3) {
          if (kind === 'EACCES') throw Object.assign(new Error('최종 확인 접근 거부'), { code: 'EACCES' })
          fs.writeFileSync(file, Buffer.alloc(8, 9))
        }
        return real(name, options as undefined)
      }) as typeof fs.lstatSync)
      expect(() => t.svc.discardMoveJournal()).toThrow()
      expect(reads).toBeGreaterThanOrEqual(3)
      expect(t.saved().pendingMove).toEqual(p)
      await t.close()
      spy.mockRestore()
      t = await reopen(t)
      if (kind === 'EACCES') expect(t.svc.moveJournal()).toBeNull()
      else expect(fs.readFileSync(file)).toEqual(Buffer.alloc(8, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each(['wrong-volume', 'junction', 'root-missing', 'parent-access'] as const)('등록 폴더 확인 실패(%s)는 파일들의 ENOENT와 구분해 기록을 보존한다', async (kind) => {
    let t = await setup('empty-location-guard', (_a, b) => fs.mkdirSync(b))
    try {
      const p = pending()
      if (kind === 'parent-access') {
        fs.mkdirSync(path.join(t.lib2, 'old'))
        p.entry.to[1] = path.join('old', NAME)
      }
      knownDrives(t, p)
      if (kind === 'wrong-volume') ctxOf(t).store.state.update((s) => ({ ...s, roots: s.roots.map((r) => (r.id === 'r2' ? { ...r, volume: r.volume! + 1 } : r)) }))
      else if (kind === 'root-missing') fs.renameSync(t.lib2, path.join(t.dir, 'safe-root'))
      else if (kind === 'parent-access') deny(path.join(t.lib2, 'old'), 'EIO')
      else {
        const real = fs.lstatSync
        vi.spyOn(fs, 'lstatSync').mockImplementation(((name: fs.PathLike, options?: unknown) => {
          const st = real(name, options as undefined)
          return String(name) === t.lib2 ? Object.assign(st, { isSymbolicLink: () => true }) : st
        }) as typeof fs.lstatSync)
      }
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      expect(t.svc.moveJournal()?.canDiscard).toBe(false)
      expect(() => t.svc.discardMoveJournal()).toThrow()
      await t.close()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingMove).toEqual(p)
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each(['copy', 'delete', 'leftovers', 'stranded', 'stranded-visible'] as const)(
    '%s: 등록 드라이브 안 하위 폴더가 이미 없어도 빈 임시 기록을 해결하고 재시작 뒤 복원을 막지 않는다',
    async (kind) => {
      let t = await setup('empty-record-kind', (a, b) => {
        touch(a, NAME)
        fs.mkdirSync(b)
      })
      try {
        const p = pending(false)
        p.entry.to[1] = path.join('old', NAME)
        if (kind === 'copy') p.step = 'copy'
        knownDrives(t, p)
        if (kind === 'leftovers' || kind.startsWith('stranded')) {
          ctxOf(t).store.state.update((s) => ({
            ...s,
            pendingMove: null,
            moveLeftovers: kind === 'leftovers' ? [['r2', path.join('old', TEMP)]] : [],
            moveStranded: kind.startsWith('stranded')
              ? [{ root: 'r2', dir: 'old', name: NAME, temp: TEMP, subs: [[SUB, SUB_TEMP]], at: 1, ...(kind === 'stranded-visible' ? { visible: VISIBLE } : {}) }]
              : [],
          }))
          ctxOf(t).store.state.flush()
          if (kind === 'leftovers') expect(cleanLeftovers(ctxOf(t))).toBe(1)
          else reviveStranded(ctxOf(t))
        } else expect(recoverMove(ctxOf(t)).settled).toBe(true)
        expect(t.svc.restoreBlock()).toBeNull()
        await t.close()
        t = await reopen(t)
        expect(t.svc.restoreBlock()).toBeNull()
        expect(t.saved()).toMatchObject({ pendingMove: null, moveLeftovers: [], moveStranded: [] })
        expect(fs.readFileSync(path.join(t.lib, NAME))).toEqual(Buffer.alloc(8, 1))
      } finally {
        await t.close()
      }
    },
  )

  it('모든 경로가 빈 pendingDedupe도 소유자가 기록만 해제하고 원문·위치를 보관할 수 있다', async () => {
    let t = await setup('dedupe-empty-exit', (_a, b) => fs.mkdirSync(b))
    try {
      const p = { keep: path.join(t.lib, NAME), staged: path.join(t.lib2, 'SSIS-001.cv-abc123.tmp'), target: path.join(t.lib2, NAME), copied: false, at: 1 }
      ctxOf(t).store.state.update((s) => ({ ...s, pendingDedupe: p }))
      expect(recoverDedupe(ctxOf(t)).settled).toBe(false)
      expect(t.svc.discardDedupeJournal(t.svc.listing().dedupeToken!)).toContain(p.staged)
      await t.close()
      t = await reopen(t)
      expect(t.svc.listing().pendingDedupe).toBeNull()
      expect(t.svc.listing().dedupeArchives).toEqual([expect.objectContaining({ record: p, note: expect.stringContaining(p.staged) })])
      expect(t.svc.restoreBlock()).toBeNull()
    } finally {
      await t.close()
    }
  })
  it.each(['recover', 'discard'] as const)('%s: 실제 부분 복구 → 안전한 시험 위치로 정리 → 기록 해제 → 재시작 뒤 파일 작업이 가능하다', async (route) => {
    let t = await setup('visible-all-gone', (_a, b) => {
      touch(b, TEMP)
      touch(b, SUB_TEMP, 12, 9)
    })
    try {
      knownDrives(t, pending(false))
      const blocked = deny(path.join(t.lib2, SUB_TEMP), 'EACCES', () => fs.existsSync(path.join(t.lib2, VISIBLE)))
      expect(() => t.svc.discardMoveJournal()).toThrow()
      expect(blocked.reads()).toBeGreaterThan(0)
      expect(t.saved().pendingMove.visible).toBe(VISIBLE)
      blocked.release()
      // 소유자가 이미 안전하게 정리한 상황. 가짜 파일만 tests/.tmp의 다른 자리에 둔다
      const video = path.join(t.dir, 'safe-video.mp4'),
        sub = path.join(t.dir, 'safe-sub.srt')
      fs.renameSync(path.join(t.lib2, VISIBLE), video)
      fs.renameSync(path.join(t.lib2, SUB_TEMP), sub)
      const calls: string[] = []
      for (const method of ['renameSync', 'unlinkSync', 'rmSync', 'linkSync'] as const) {
        const original = fs[method] as (...args: unknown[]) => void
        vi.spyOn(fs, method).mockImplementation((...args) => {
          if (args.some((v) => typeof v === 'string' && (v.startsWith(t.lib + path.sep) || v.startsWith(t.lib2 + path.sep)))) calls.push(method)
          original(...args)
        })
      }
      expect(t.svc.moveJournal()).toMatchObject({ canDiscard: true, discardNote: expect.stringContaining('모든') })
      if (route === 'recover') expect(recoverMove(ctxOf(t))).toMatchObject({ settled: true, note: expect.stringContaining('없') })
      else expect(t.svc.discardMoveJournal()).toContain('없')
      expect(calls).toEqual([])
      expect(t.svc.moveJournal()).toBeNull()
      expect(t.svc.restoreBlock()).toBeNull()
      vi.restoreAllMocks()
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()).toBeNull()
      touch(t.lib, 'SSIS-002.mp4')
      await t.svc.scan()
      expect((await t.svc.move({ ids: [t.at('SSIS-002.mp4').id], root: 'r2', dir: '' })).moved).toBe(1)
      expect(() => t.svc.removeRoot('r2')).not.toThrow()
      expect(fs.readFileSync(video)).toEqual(Buffer.alloc(8, 1))
      expect(fs.readFileSync(sub)).toEqual(Buffer.alloc(12, 9))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it('켜기에서 해제한 결과는 로그와 화면 알림에 남고 재시작 뒤에도 차단하지 않는다', async () => {
    let t = await setup('empty-startup-notice', (_a, b) => fs.mkdirSync(b))
    try {
      knownDrives(t, pending())
      await t.close()
      t = await reopen(t)
      expect(t.svc.moveJournal()).toBeNull()
      expect(t.svc.takeNotices().join(' ')).toContain('모든')
      expect(videosLog(t)).toContain('파일을 변경하지 않고')
      await t.close()
      t = await reopen(t)
      expect(t.svc.restoreBlock()).toBeNull()
      expect(t.svc.takeNotices()).toEqual([])
    } finally {
      await t.close()
    }
  })

  it('하위 폴더까지 이미 정리돼 없어도 등록한 드라이브를 확인한 뒤 경로 부재를 해결로 본다', async () => {
    let t = await setup('gone-parent-exit', (_a, b) => fs.mkdirSync(b))
    try {
      const p = pending()
      p.entry.from[1] = path.join('old', NAME)
      p.entry.to[1] = path.join('old', NAME)
      knownDrives(t, p)
      expect(recoverMove(ctxOf(t)).settled).toBe(true)
      await t.close()
      t = await reopen(t)
      expect(t.svc.restoreBlock()).toBeNull()
      expect(() => t.svc.removeRoot('r2')).not.toThrow()
    } finally {
      await t.close()
    }
  })

  it.each(Array.from({ length: 8 }, (_, i) => i))('추적 경로 %i의 접근 오류는 부재로 숨기지 않고 재시작에도 보존한다', async (index) => {
    let t = await setup('empty-access-preserved', (_a, b) => fs.mkdirSync(b))
    try {
      const p = pending()
      knownDrives(t, p)
      const blocked = deny(tracked(t)[index], ['EACCES', 'EPERM', 'EIO'][index % 3])
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      expect(blocked.reads()).toBeGreaterThan(0)
      expect(t.svc.moveJournal()?.canDiscard).toBe(false)
      expect(() => t.svc.discardMoveJournal()).toThrow()
      await t.close()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingMove).toEqual(p)
      blocked.release()
      await t.close()
      t = await reopen(t)
      expect(t.svc.restoreBlock()).toBeNull()
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each([4, 5])('영상이 남아 있어도 다른 추적 경로 %i의 읽기 실패를 숨겨 기록을 비우지 않는다', async (index) => {
    let t = await setup('present-and-error', (_a, b) => {
      touch(b, VISIBLE)
    })
    try {
      const p = pending()
      knownDrives(t, p)
      const blocked = deny(tracked(t)[index], 'EIO')
      expect(recoverMove(ctxOf(t)).settled).toBe(false)
      expect(blocked.reads()).toBeGreaterThan(0)
      expect(t.svc.moveJournal()?.canDiscard).toBe(false)
      await t.close()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingMove).toEqual(p)
      expect(fs.readFileSync(path.join(t.lib2, VISIBLE))).toEqual(Buffer.alloc(8, 1))
    } finally {
      vi.restoreAllMocks()
      await t.close()
    }
  })

  it.each([0, 1, 4, 5, 6, 7])('추적 경로 %i에 파일이 하나라도 남으면 전체 부재로 기록을 비우지 않는다', async (index) => {
    let t = await setup('empty-one-remaining', (_a, b) => fs.mkdirSync(b))
    try {
      const p = pending()
      knownDrives(t, p)
      const file = tracked(t)[index]
      fs.writeFileSync(file, Buffer.alloc(12, 9))
      const result = recoverMove(ctxOf(t))
      expect(result.settled).toBe(false)
      expect(t.svc.moveJournal()?.canDiscard).toBe(false)
      expect(result.note).toContain(t.svc.moveJournal()?.discardNote)
      expect(result.note).not.toContain('옮긴 기록 창에서 무엇이 남았는지')
      expect(() => t.svc.discardMoveJournal()).toThrow()
      await t.close()
      t = await reopen(t)
      expect(ctxOf(t).store.state.get().pendingMove).toEqual(p)
      expect(fs.readFileSync(file)).toEqual(Buffer.alloc(12, 9))
    } finally {
      await t.close()
    }
  })
})
