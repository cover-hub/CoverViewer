// 드라이브가 아주 없어진 옮기기 기록 버리기 (소유자 결정 2026-10-11, todo 1-12):
// 원본을 지우던 중(delete)의 기록인데 옮길 곳 드라이브가 빠졌으면, 두 번 확인받은 뒤에만 기록을 버린다.
// 하나뿐인 복사본일 수 있는 임시 파일은 지우지 않고 그 드라이브에 둔 채 moveStranded에 적고, 드라이브가 다시 연결되면 보이는 이름으로 둔다.
// 모두 tests/.tmp의 가짜 파일로 본다 ("빠진 드라이브"는 아직 없는 폴더 gone, 다시 연결은 그 폴더를 만드는 것).
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { MoveEntry, PendingMove } from '@shared/videoTypes'
import { discardConfirmTexts } from '../../src/renderer/src/moveHelpers'
import type { VideoCtx } from '../../src/main/videos/context'
import { reviveStranded } from '../../src/main/videos/move'
import type { StrandedCopy } from '../../src/main/videos/store'
import { holdOpen, ls, MTIME, R, reopen, setup, touch, videosLog } from './moveFixture'
import type { SetupOpts } from './moveFixture'
import { cleanTmp } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

const TEMP = 'SSIS-001.mp4.cv-abc123.tmp'
const SUB_TEMP = 'SSIS-001.srt.cv-abc123.tmp'

/** r1(연결됨) a\SSIS-001.mp4 → r2(빠짐) x\SSIS-001.mp4 로 옮기다 원본을 지우던 중에 끊긴 기록 */
const pending = (entry: Partial<MoveEntry> = {}): PendingMove => ({
  step: 'delete',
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
  temp: TEMP,
  subs: [['SSIS-001.srt', SUB_TEMP, false]],
  undo: null,
  at: 1,
})

/** 빠졌던 옮길 곳 드라이브를 다시 연결한다 (임시 파일이 그대로 남아 있다) */
function reconnect(dir: string): string {
  const gone = path.join(dir, 'gone')
  touch(gone, `x/${TEMP}`, 8, 7)
  touch(gone, `x/${SUB_TEMP}`, 2, 5)
  return path.join(gone, 'x')
}

/** tests/.tmp 안 가짜 영상 폴더의 일련번호를 기억한다. 빠진 r2도 같은 시험 드라이브로 돌아온다 */
function setupKnownDrive(name: string, build: Parameters<typeof setup>[1], opts: SetupOpts = {}) {
  const volumes = { ...opts.volumes }
  return setup(
    name,
    (lib, lib2) => {
      build(lib, lib2)
      const volume = fs.statSync(lib).dev
      for (const id of ['r1', 'r2']) if (!(id in volumes)) volumes[id] = volume
    },
    { ...opts, volumes },
  )
}

describe('드라이브가 빠진 원본 지우기 기록 버리기', () => {
  it('두 번 확인받기 전에는 버리지 않고, 확인받으면 파일은 그대로 둔 채 기록만 버린다. 드라이브가 다시 연결되면 보이는 이름으로 (켤 때)', async () => {
    const t = await setupKnownDrive('stranded', (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), { lib2Offline: true, state: { pendingMove: pending() } })
    let destDir = ''
    try {
      const j = t.svc.moveJournal()!
      expect(j).toMatchObject({ step: 'delete', canDiscard: true, stranded: true, onlyOffline: true })
      expect(j.discardNote).toContain('하나뿐인 복사본')
      expect(j.discardNote).toContain('SSIS-001 (되찾음 abc123).mp4')
      // 화면은 두 번 묻는다 (둘째 글은 하나뿐인 복사본·다시 연결하라는 것)
      const texts = discardConfirmTexts(j)
      expect(texts).toHaveLength(2)
      expect(texts[1]).toContain(`${TEMP}, ${SUB_TEMP}`)
      expect(texts[1]).toContain('다시 연결할 수 있으면 버리지 말고')
      // 두 번째 확인을 받지 않은 요청(예전 화면·잘못 누름)은 거절하고 기록을 그대로 둔다
      expect(() => t.svc.discardMoveJournal()).toThrow('두 번 확인한 뒤에만')
      expect(t.saved().pendingMove).toMatchObject({ step: 'delete' })

      const line = t.svc.discardMoveJournal(true)
      expect(line).toContain('빠진 드라이브에 그대로 두었습니다')
      const saved = t.saved()
      expect(saved.pendingMove).toBeNull()
      expect(saved.moveStranded).toEqual([
        {
          root: 'r2',
          label: 'r2',
          rootPath: path.join(t.dir, 'gone'),
          dir: 'x',
          name: 'SSIS-001.mp4',
          temp: TEMP,
          subs: [['SSIS-001.srt', SUB_TEMP]],
          at: expect.any(Number),
        },
      ])
      expect(videosLog(t)).toContain('옮기기 진행 기록을 버렸습니다 (하나뿐인 복사본일 수 있는 임시 파일')
      // 기록이 없어졌으니 다시 옮길 수 있다 (옮긴 기록 창의 진행 기록도 없다)
      expect(t.svc.moveJournal()).toBeNull()
    } finally {
      await t.close()
    }

    // 드라이브가 다시 연결됐다. 보일 이름에 이미 다른 파일이 있으면 덮어쓰지 않고 번호를 붙인다
    destDir = reconnect(t.dir)
    touch(path.join(t.dir, 'gone'), 'x/SSIS-001 (되찾음 abc123).mp4', 3, 1)
    const again = await reopen(t)
    try {
      expect(ls(destDir)).toEqual(['SSIS-001 (되찾음 abc123 2).mp4', 'SSIS-001 (되찾음 abc123 2).srt', 'SSIS-001 (되찾음 abc123).mp4'])
      expect(fs.readFileSync(path.join(destDir, 'SSIS-001 (되찾음 abc123 2).mp4'))).toEqual(Buffer.alloc(8, 7))
      expect(fs.readFileSync(path.join(destDir, 'SSIS-001 (되찾음 abc123).mp4'))).toEqual(Buffer.alloc(3, 1))
      expect(again.saved().moveStranded).toEqual([])
      expect(again.svc.takeNotices().join('\n')).toContain('SSIS-001 (되찾음 abc123 2).mp4')
      // 보이는 이름이라 훑으면 목록에 나온다
      await again.svc.scan()
      expect(
        again
          .files()
          .filter((f) => f.root === 'r2')
          .map((f) => f.name),
      ).toContain('SSIS-001 (되찾음 abc123 2).mp4')
    } finally {
      await again.close()
    }
  }, 30_000)

  it('켜 둔 채 다시 연결돼도 다음 옮기기 전에 보이는 이름으로 둔다 (지우지 않는다)', async () => {
    const t = await setupKnownDrive(
      'stranded-move',
      (lib) => {
        touch(lib, 'b/IPX-997.mp4', 4)
      },
      { lib2Offline: true, state: { pendingMove: pending() } },
    )
    try {
      t.svc.discardMoveJournal(true)
      const destDir = reconnect(t.dir)
      await t.svc.checkDrives(false)
      const r = await t.svc.move({ ids: [t.at('b/IPX-997.mp4').id], root: 'r1', dir: 'c' })
      expect(r).toMatchObject({ moved: 1 })
      // 옮기기 결과에도 알린다
      expect(r.warnings.join('\n')).toContain(`${path.join(destDir, 'SSIS-001 (되찾음 abc123).mp4')}(으)로 두었습니다`)
      expect(ls(destDir)).toEqual(['SSIS-001 (되찾음 abc123).mp4', 'SSIS-001 (되찾음 abc123).srt'])
      expect(t.saved().moveStranded).toEqual([])
      expect(videosLog(t)).toContain('(드라이브가 다시 연결됐습니다. 원본이 남아 있었다면 중복으로 보입니다)')
    } finally {
      await t.close()
    }
  }, 30_000)

  it('드라이브가 영영 돌아오지 않아 그 영상 폴더를 빼면, 다음에 켤 때 기다리던 것을 목록에서 빼고 그 경로를 알린다', async () => {
    const t = await setup('stranded-removed', (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), { lib2Offline: true, state: { pendingMove: pending() } })
    try {
      t.svc.discardMoveJournal(true)
      // 진행 기록이 없어졌으니 그 영상 폴더를 뺄 수 있다
      t.svc.removeRoot('r2')
    } finally {
      await t.close()
    }
    const again = await reopen(t)
    try {
      expect(again.saved().moveStranded).toEqual([])
      // 등록을 뺀 뒤에도 버릴 때 적어 둔 영상 폴더 이름과 경로로 알린다 (무작위 번호만이 아니라)
      expect(again.svc.takeNotices().join('\n')).toContain(`영상 폴더 등록이 빠짐): r2 (${path.join(t.dir, 'gone')}) › x\\${TEMP}`)
    } finally {
      await again.close()
    }
  }, 30_000)

  it('등록 드라이브에서 하위 폴더까지 없으면 부재로 해결하고, 다른 일련번호의 드라이브에는 손대지 않는다', async () => {
    const t = await setupKnownDrive('stranded-volume', (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), {
      lib2Offline: true,
      state: { pendingMove: pending() },
    })
    try {
      t.svc.discardMoveJournal(true)
      const ctx = (t.svc as unknown as { ctx: VideoCtx }).ctx
      const waiting = structuredClone(ctx.store.state.get().moveStranded)
      // 등록 드라이브가 맞고 하위 폴더·모든 추적 경로가 ENOENT면 파일 작업 없이 해결한다
      fs.mkdirSync(path.join(t.dir, 'gone'), { recursive: true })
      await t.svc.checkDrives(false)
      expect(ctx.store.current.get('r2')).toBeTruthy()
      expect(reviveStranded(ctx).join('\n')).toContain('모든 추적 파일이 이미 없습니다')
      expect(ctx.store.state.get().moveStranded).toEqual([])
      // 그 경로에 일련번호가 다른 드라이브가 붙었다: 임시 파일이 있어도 손대지 않는다
      const destDir = reconnect(t.dir)
      ctx.store.state.update((s) => ({ ...s, moveStranded: waiting, roots: s.roots.map((r) => (r.id === 'r2' ? { ...r, volume: 1111 } : r)) }))
      expect(reviveStranded(ctx, undefined, () => 2222)).toEqual([])
      expect(ls(destDir)).toEqual([TEMP, SUB_TEMP])
      expect(ctx.store.state.get().moveStranded).toHaveLength(1)
      // 같은 드라이브인데 폴더는 있고 영상·자막 임시 파일이 모두 없다: 그때만 "이미 없음"으로 뺀다
      fs.rmSync(path.join(destDir, TEMP))
      fs.rmSync(path.join(destDir, SUB_TEMP))
      expect(reviveStranded(ctx, undefined, () => 1111).join('\n')).toContain('임시 파일이 이미 없습니다')
      expect(ctx.store.state.get().moveStranded).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('영상 이름 변경 뒤 저장이 끊긴 옛 기록에서도 자막 임시 파일이 남아 있으면 영상 상태를 추측하지 않고 기록을 보존한다', async () => {
    const visible = 'SSIS-001 (되찾음 abc123).mp4'
    const waiting: StrandedCopy[] = [{ root: 'r1', dir: 'x', name: 'SSIS-001.mp4', temp: TEMP, subs: [['SSIS-001.srt', SUB_TEMP]], at: 1 }]
    const t = await setupKnownDrive(
      'stranded-stale-visible',
      (lib) => {
        // 영상 이름은 바뀌었지만 자막은 잠겨 남았고, 디스크 기록에는 아직 visible이 없다
        touch(lib, `x/${visible}`, 8, 7)
        touch(lib, `x/${SUB_TEMP}`, 2, 5)
      },
      { state: { moveStranded: waiting } },
    )
    try {
      expect(t.saved().moveStranded).toEqual(waiting)
      expect(ls(path.join(t.lib, 'x'))).toEqual([visible, SUB_TEMP])
      expect(t.svc.takeNotices().join('\n')).toContain('자막 임시 파일이 남아 있어 기록을 그대로 둡니다')
    } finally {
      await t.close()
    }
    const again = await reopen(t)
    try {
      expect(again.saved().moveStranded).toEqual(waiting)
      expect(ls(path.join(t.lib, 'x'))).toEqual([visible, SUB_TEMP])
    } finally {
      await again.close()
    }
  }, 30_000)

  it.each(['temp', 'missing', 'subtitle'] as const)(
    '저장한 일련번호가 없으면 경로가 돌아와도 파일과 기록을 그대로 둔다 (%s, 다시 켠 뒤에도)',
    async (kind) => {
      const t = await setup(`stranded-unknown-${kind}`, (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), {
        lib2Offline: true,
        state: { pendingMove: pending() },
      })
      let before: StrandedCopy[] = []
      let files: string[] = []
      const destDir = path.join(t.dir, 'gone', 'x')
      try {
        t.svc.discardMoveJournal(true)
        reconnect(t.dir)
        const ctx = (t.svc as unknown as { ctx: VideoCtx }).ctx
        if (kind !== 'temp') fs.unlinkSync(path.join(destDir, TEMP))
        if (kind === 'subtitle') {
          const visible = 'SSIS-001 (되찾음 abc123).mp4'
          touch(path.join(t.dir, 'gone'), `x/${visible}`, 8, 7)
          ctx.store.state.update((s) => ({ ...s, moveStranded: s.moveStranded.map((entry) => ({ ...entry, visible })) }))
        }
        await t.svc.checkDrives(false)
        expect(ctx.store.current.get('r2')).toBeTruthy()
        expect(ctx.store.state.get().roots.find((r) => r.id === 'r2')?.volume).toBeNull()
        before = structuredClone(ctx.store.state.get().moveStranded)
        files = ls(destDir)
        expect(reviveStranded(ctx)).toEqual([])
        expect(ctx.store.state.get().moveStranded).toEqual(before)
        expect(ls(destDir)).toEqual(files)
      } finally {
        await t.close()
      }
      const again = await reopen(t)
      try {
        expect(again.saved().moveStranded).toEqual(before)
        expect(ls(destDir)).toEqual(files)
        expect(again.svc.takeNotices()).toEqual([])
      } finally {
        await again.close()
      }
    },
    30_000,
  )

  it.each(['base-null', 'destination-null', 'destination-other'] as const)(
    '현재 드라이브나 하위 폴더의 일련번호를 확인할 수 없으면 파일과 기록을 그대로 둔다 (%s)',
    async (kind) => {
      const t = await setupKnownDrive(`stranded-unverified-${kind}`, (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), {
        lib2Offline: true,
        state: { pendingMove: pending() },
      })
      try {
        t.svc.discardMoveJournal(true)
        const destDir = reconnect(t.dir)
        await t.svc.checkDrives(false)
        const ctx = (t.svc as unknown as { ctx: VideoCtx }).ctx
        const root = ctx.store.state.get().roots.find((r) => r.id === 'r2')!
        const before = structuredClone(ctx.store.state.get().moveStranded)
        const volume = (dir: string) => (dir === path.dirname(destDir) ? (kind === 'base-null' ? null : root.volume) : kind === 'destination-other' ? root.volume! + 1 : null)
        expect(reviveStranded(ctx, undefined, volume)).toEqual([])
        expect(ctx.store.state.get().moveStranded).toEqual(before)
        expect(ls(destDir)).toEqual([TEMP, SUB_TEMP])
      } finally {
        await t.close()
      }
    },
    30_000,
  )

  it('200개가 넘는 되찾기 대기 기록도 새 기록을 버릴 때와 다시 켤 때 전부 남긴다', async () => {
    const waiting: StrandedCopy[] = Array.from({ length: 205 }, (_, i) => ({
      root: 'r2',
      dir: 'x',
      name: `old-${i}.mp4`,
      temp: `old-${i}.mp4.cv-abc123.tmp`,
      subs: [],
      at: i,
    }))
    const t = await setupKnownDrive('stranded-retain-all', (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), {
      lib2Offline: true,
      state: { pendingMove: pending(), moveStranded: waiting },
    })
    let saved: StrandedCopy[] = []
    try {
      expect(t.saved().moveStranded).toEqual(waiting)
      t.svc.discardMoveJournal(true)
      saved = t.saved().moveStranded
      expect(saved).toHaveLength(206)
      expect(saved.slice(0, waiting.length)).toEqual(waiting)
      expect(saved.at(-1)).toMatchObject({ root: 'r2', temp: TEMP })
      expect(t.saved().pendingMove).toBeNull()
    } finally {
      await t.close()
    }
    const again = await reopen(t)
    try {
      expect(again.saved().moveStranded).toEqual(saved)
      expect(again.saved().pendingMove).toBeNull()
    } finally {
      await again.close()
    }
  }, 30_000)

  it('영상에 이름을 붙인 뒤 자막을 못 바꾸면(다른 프로그램이 엶) 그 자막만 남겨 다음에 다시 한다', async () => {
    const t = await setupKnownDrive('stranded-sub', (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), { lib2Offline: true, state: { pendingMove: pending() } })
    try {
      t.svc.discardMoveJournal(true)
      const ctx = (t.svc as unknown as { ctx: VideoCtx }).ctx
      const destDir = reconnect(t.dir)
      await t.svc.checkDrives(false)
      const release = holdOpen(path.join(destDir, SUB_TEMP))
      try {
        expect(reviveStranded(ctx).join('\n')).toContain('SSIS-001 (되찾음 abc123).mp4')
      } finally {
        release()
      }
      expect(ls(destDir)).toEqual(['SSIS-001 (되찾음 abc123).mp4', SUB_TEMP])
      expect(ctx.store.state.get().moveStranded).toMatchObject([{ visible: 'SSIS-001 (되찾음 abc123).mp4', subs: [['SSIS-001.srt', SUB_TEMP]] }])
      // 다음에는 자막만 마저 붙인다 (영상 이름은 그대로)
      expect(reviveStranded(ctx)).toEqual([])
      expect(ls(destDir)).toEqual(['SSIS-001 (되찾음 abc123).mp4', 'SSIS-001 (되찾음 abc123).srt'])
      expect(ctx.store.state.get().moveStranded).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('기록 모양이 이상한 것(앱 임시 이름이 아님)에는 손대지 않고 목록에서만 뺀다', async () => {
    const t = await setup('stranded-bad', (lib) => touch(lib, 'x/evil.mp4', 5, 9), {
      state: { moveStranded: [{ root: 'r1', dir: 'x', name: 'SSIS-001.mp4', temp: 'evil.mp4', subs: [], at: 1 }] },
    })
    try {
      expect(ls(path.join(t.lib, 'x'))).toEqual(['evil.mp4'])
      expect(t.saved().moveStranded).toEqual([])
      expect(t.svc.takeNotices().join('\n')).toContain('기록 모양이 이상함')
    } finally {
      await t.close()
    }
  }, 30_000)

  it('옮길 곳 영상 폴더의 등록까지 빠진 원본 지우기 기록은 (확인받아도) 버리지 않는다: 그 파일을 다시 찾을 수 없다', async () => {
    const t = await setup('stranded-unregistered', (lib) => fs.mkdirSync(path.join(lib, 'a'), { recursive: true }), {
      state: { pendingMove: pending({ to: ['nope', R('x/SSIS-001.mp4')] }) },
    })
    try {
      expect(t.svc.moveJournal()).toMatchObject({ canDiscard: false })
      expect(t.svc.moveJournal()?.stranded).toBeUndefined()
      expect(() => t.svc.discardMoveJournal(true)).toThrow('등록이 빠져')
      expect(t.saved().pendingMove).toMatchObject({ step: 'delete' })
    } finally {
      await t.close()
    }
  }, 30_000)

  it('보통 기록은 한 번만 묻는다', () => {
    expect(discardConfirmTexts({ from: 'A', to: 'B', temps: [], discardNote: '파일은 건드리지 않고 기록만 지웁니다' })).toEqual([
      '끝나지 않은 옮기기 기록을 버릴까요?\n\nA → B\n\n파일은 건드리지 않고 기록만 지웁니다',
    ])
  })
})
