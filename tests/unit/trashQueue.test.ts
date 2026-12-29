// 휴지통 예약 (videos/trashQueue.ts): 재생·공유 중이라 못 보낸 파일을 예약했다 풀리면 보낸다. 파일을 없애는 길이라 "보내지 않아야 할 때"를 주로 본다:
// 소유자가 취소했거나 남기려는 뜻을 보였을 때(평점·재생·중복 정리), 다른 파일로 바뀌었을 때, 오래됐을 때, 앱을 닫을 때.
// 가짜 영상은 tests/.tmp에만, 휴지통은 가짜(fakeTrash), 재생 잠금은 holdOpen, 시간은 가짜 타이머로 본다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dupSignature, type TrashResult } from '@shared/videoTypes'
import { VIDEO_FILES } from '../../src/main/dataFiles'
import { JsonStore } from '../../src/main/jsonStore'
import type { QbitPaths } from '../../src/main/videos/qbit'
import type { RatingOperation } from '../../src/main/videos/ratingQueue'
import type { VideoService } from '../../src/main/videos/service'
import { VideoStore } from '../../src/main/videos/store'
import { TRASH_RESERVE_DAYS } from '../../src/main/videos/trashQueue'
import { holdOpen, ls, touch } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'
import { fakeTrash, makeService } from './videoFixture'

const services: VideoService[] = []
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(async () => {
  vi.restoreAllMocks()
  for (const service of services.splice(0)) await service.close()
  vi.useRealTimers()
})
afterAll(cleanTmp)

type Trash = (p: string) => Promise<void>
interface Opts {
  qbit?: () => QbitPaths
  qbitConfirm?: () => boolean
  trashItem?: (dir: string, base: Trash) => Trash
}

async function start(dir: string, opts: Opts = {}) {
  const reports: RatingOperation[] = []
  const bin = fakeTrash(dir)
  const trashItem = opts.trashItem ? opts.trashItem(dir, bin.trashItem) : bin.trashItem
  const svc = makeService(dir, {
    catalog: { isReady: false, busy: false, dbFile: '' },
    qbit: opts.qbit ?? (() => ({ save: null, temp: null })),
    qbitConfirm: opts.qbitConfirm,
    trashItem,
    reportOperation: (entry) => reports.push(entry),
  })
  services.push(svc)
  svc.init()
  await svc.scan()
  return { svc, reports, sent: bin.sent, trashItem }
}

async function fixture(opts: Opts = {}) {
  const dir = tmpDir('trash-queue-')
  const lib = path.join(dir, 'lib')
  const abs = touch(lib, 'clip.mp4')
  touch(lib, 'clip.ko.srt', 2)
  touch(lib, 'other.mp4', 9)
  const videos = path.join(dir, 'data', 'videos')
  fs.mkdirSync(videos, { recursive: true })
  const stateFile = path.join(videos, VIDEO_FILES.state)
  fs.writeFileSync(
    stateFile,
    JSON.stringify({ roots: [{ id: 'r1', path: lib, volume: fs.statSync(lib).dev, label: '시험 영상', rules: {}, addedAt: 1, lastScan: null, error: null }] }),
  )
  const running = await start(dir, opts)
  const at = (name: string) => running.svc.listing().files.find((f) => f.name === name)!
  const saved = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'))
  return { ...running, dir, lib, abs, stateFile, file: at('clip.mp4'), other: at('other.mp4'), saved }
}
type T = Awaited<ReturnType<typeof fixture>>

/** 가짜 타이머를 넘기며 비동기 일이 끝나게 한다 */
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const queueOf = (svc: VideoService) => (svc as unknown as { trashQueue: { retry(): Promise<void> } }).trashQueue
const settle = async (p: Promise<TrashResult>) => {
  await pass(2000)
  return p
}
const reserve = async (t: T) => {
  const release = holdOpen(t.abs)
  expect(await settle(t.svc.trash({ ids: [t.file.id], queue: true }, t.trashItem))).toMatchObject({ trashed: 0, queued: 1, failed: [] })
  expect(t.saved().trashQueue).toMatchObject([{ id: t.file.id, size: t.file.size }])
  return release
}
const kept = (t: T) => {
  expect(t.sent).toEqual([])
  expect(ls(t.lib)).toEqual(['clip.ko.srt', 'clip.mp4', 'other.mp4'])
}

describe('다른 프로그램이 놓으면 휴지통으로', () => {
  it('예약을 저장하고 화면에 보이며, 풀리면 자막과 함께 보내고 예약을 지운다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    expect(t.svc.listing().pendingTrash).toEqual([{ id: t.file.id, name: 'clip.mp4', path: t.abs, at: expect.any(Number) }])
    await pass(6000)
    kept(t)
    expect(t.reports.some((x) => x.message.includes('아직 쓰고 있습니다'))).toBe(true)
    release()
    await pass(6000)
    expect(t.sent.map((p) => path.basename(p))).toEqual(['clip.mp4', 'clip.ko.srt'])
    expect(t.saved().trashQueue).toEqual([])
    expect(t.svc.listing().pendingTrash).toEqual([])
    expect(t.reports.some((x) => x.level === 'success' && x.message.includes('기다리던 파일'))).toBe(true)
  })

  it('잠긴 파일을 기다리는 재시도는 다른 파일 작업을 막지 않는다', async () => {
    const t = await fixture()
    await reserve(t)
    const running = queueOf(t.svc).retry()
    expect(t.svc.cleaning()).toBe(false)
    await running
    kept(t)
  })

  it('앱을 닫으면 멈추고, 다음 실행이 저장한 예약을 잇는다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    t.svc.stopRatingQueue()
    release()
    await pass(6000)
    kept(t)
    await t.svc.close()
    const next = await start(t.dir)
    expect(next.reports.some((x) => x.message.includes('지난번 휴지통 예약'))).toBe(true)
    await pass(6000)
    expect(next.sent[0]).toBe(t.abs)
    expect(t.saved().trashQueue).toEqual([])
  })

  it('저장하지 못하면 예약을 거절하고 파일은 그대로 둔다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockReturnValue(false)
    const r = await settle(t.svc.trash({ ids: [t.file.id], queue: true }, t.trashItem))
    expect(r).toMatchObject({ trashed: 0, failed: [{ reason: expect.stringContaining('저장하지 못했습니다') }] })
    flush.mockRestore()
    release()
    await pass(6000)
    kept(t)
    expect(t.svc.listing().pendingTrash).toEqual([])
  })
})

describe('보내지 않아야 할 때', () => {
  it('예약 취소: 저장한 뒤에만 취소되고 파일은 그대로다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockReturnValue(false)
    expect(() => t.svc.cancelTrash([t.file.id])).toThrow('예약은 그대로')
    expect(t.svc.listing().pendingTrash).toHaveLength(1)
    flush.mockRestore()
    expect(t.svc.cancelTrash([t.file.id])).toBe(1)
    expect(t.svc.cancelTrash([t.file.id])).toBe(0)
    expect(t.saved().trashQueue).toEqual([])
    release()
    await pass(6000)
    kept(t)
  })

  it('평점을 새로 주면 휴지통 예약을 취소한다. 취소를 저장하지 못하면 평점도 바꾸지 않는다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockReturnValue(false)
    expect(() => t.svc.setRating([t.file.id], 4)).toThrow('휴지통 예약 취소를 저장하지 못했습니다')
    flush.mockRestore()
    expect(t.svc.setRating([t.file.id], 4)).toMatchObject({ queued: 1 })
    expect(t.saved()).toMatchObject({ trashQueue: [], ratingQueue: [{ rating: 4 }] })
    release()
    await pass(12_000)
    expect(t.sent).toEqual([])
    expect(ls(t.lib)).toEqual(['clipㅁㅁㅁㅁ.ko.srt', 'clipㅁㅁㅁㅁ.mp4', 'other.mp4'])
  })

  it('평점을 기다리다 휴지통을 예약하면 평점 예약이 빠지고 휴지통으로 간다', async () => {
    const t = await fixture()
    const release = holdOpen(t.abs)
    t.svc.setRating([t.file.id], 3)
    release()
    const again = await reserve(t)
    expect(t.saved().ratingQueue).toEqual([])
    again()
    await pass(6000)
    expect(t.sent[0]).toBe(t.abs)
  })

  it('앱에서 다시 재생하면 취소한다. 취소를 저장하지 못해도 재생은 막지 않는다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockReturnValue(false)
    expect(() => t.svc.keepPlayed([t.file.id])).not.toThrow()
    expect(t.svc.listing().pendingTrash).toHaveLength(1)
    flush.mockRestore()
    t.svc.keepPlayed([t.other.id, t.file.id])
    expect(t.saved().trashQueue).toEqual([])
    release()
    await pass(6000)
    kept(t)
  })

  it('다른 파일 작업 때문에 거절된 평점·중복 정리·옮기기·이름 바꾸기도 예약은 먼저 취소한다', async () => {
    const acts: [string, (t: T) => unknown][] = [
      ['평점', (t) => t.svc.setRating([t.file.id], 2)],
      ['중복 정리', (t) => t.svc.dedupe({ files: [t.file.id, t.other.id], keep: t.file.id, place: t.file.id, name: 'keep', rating: 0, adoptSubs: false }, t.trashItem)],
      ['옮기기', (t) => t.svc.move({ ids: [t.file.id], root: 'r1', dir: 'sub', cross: [] })],
      ['품번 정하기', (t) => t.svc.assign([t.file.id], 'SSIS-001', true)],
    ]
    for (const [name, act] of acts) {
      const t = await fixture()
      const release = await reserve(t)
      release()
      let open!: () => void
      const gate = new Promise<void>((r) => (open = r))
      const running = t.svc.trash({ ids: [t.other.id] }, () => gate)
      await pass(0)
      await expect((async () => act(t))(), name).rejects.toThrow('보내는 중')
      expect(t.saved().trashQueue, name).toEqual([])
      open()
      await running
      await pass(12_000)
      expect(t.sent, name).toEqual([])
      expect(fs.existsSync(t.abs), name).toBe(true)
    }
  })

  it('중복 정리 되돌리기: 다른 작업 때문에 거절돼도, 정리한 뒤 이름이 바뀐 파일이어도 예약을 먼저 취소한다', async () => {
    // 이름이 바뀐 때(to가 옛 이름)는 크기·수정 시각으로 찾는다
    for (const to of ['clip.mp4', 'before-rating.mp4']) {
      const t = await fixture()
      const release = await reserve(t)
      release()
      ;(t.svc as unknown as { store: VideoStore }).store.state.update((s) => ({
        ...s,
        dedupes: [
          { id: 'd1', at: 1, code: null, from: ['r1', 'old.mp4'], to: ['r1', to], subs: [], trashed: [], copied: false, undone: false, size: t.file.size, mtime: t.file.mtime },
        ],
      }))
      let open!: () => void
      const gate = new Promise<void>((r) => (open = r))
      const running = t.svc.trash({ ids: [t.other.id] }, () => gate)
      await pass(0)
      expect(() => t.svc.undoDedupe('d1'), to).toThrow('보내는 중')
      expect(t.saved().trashQueue, to).toEqual([])
      open()
      await running
      await pass(12_000)
      expect(fs.existsSync(t.abs), to).toBe(true)
    }
  })

  it('이름·옮기기 되돌리기, 품번 이름으로 바꾸기, 중복 아님도 예약을 취소한다', async () => {
    const id = (t: T) => t.file.id
    const entry = { root: 'r1', from: 'before.mp4', to: 'clip.mp4', subs: [], at: 1, undone: false }
    const state = (t: T) => (t.svc as unknown as { store: VideoStore }).store.state
    const acts: [string, (t: T) => unknown][] = [
      ['이름 되돌리기', (t) => (state(t).update((s) => ({ ...s, renames: [{ id: 'n1', ...entry }] })), t.svc.undoRename('n1'))],
      ['묶음 되돌리기', (t) => (state(t).update((s) => ({ ...s, renames: [{ id: 'n1', batch: 'b', ...entry }] })), t.svc.undoCodeNames('b'))],
      [
        '옮기기 되돌리기',
        (t) => {
          vi.spyOn(t.svc, 'moves').mockReturnValue([{ batch: 'b', undone: false, to: ['r1', 'clip.mp4'] } as never])
          return t.svc.undoMove('b')
        },
      ],
      [
        '중복 정리 되돌리기',
        (t) => {
          state(t).update((s) => ({
            ...s,
            dedupes: [{ id: 'd1', at: 1, code: null, from: ['r1', 'old.mp4'], to: ['r1', 'clip.mp4'], subs: [], trashed: [], copied: false, undone: false }],
          }))
          // 잠긴 파일이라 되돌리기 자체는 실패해도 예약은 풀려 있어야 한다
          t.svc.undoDedupe('d1')
        },
      ],
      ['중복 아님', (t) => t.svc.setNotDup(dupSignature([t.file, t.other]), true)],
      ['품번 틀림', (t) => t.svc.reject([id(t)])],
    ]
    for (const [name, act] of acts) {
      const t = await fixture()
      const release = await reserve(t)
      await (async () => act(t))().catch(() => 0)
      expect(t.saved().trashQueue, name).toEqual([])
      release()
    }
  })

  it('겹친 두 번째 보내기는 거절하고, 첫 보내기를 기다리는 사이의 재생을 잊지 않는다', async () => {
    const t = await fixture()
    const queue = (t.svc as unknown as { trashQueue: { request: VideoService['trash'] } }).trashQueue
    const scanner = (t.svc as unknown as { scanner: { hold(): Promise<() => void> } }).scanner
    const real = scanner.hold.bind(scanner)
    vi.spyOn(scanner, 'hold').mockImplementation(async () => {
      t.svc.keepPlayed([t.file.id])
      await expect(queue.request({ ids: [t.other.id] }, t.trashItem)).rejects.toThrow('보내는 중')
      return real()
    })
    expect(await settle(t.svc.trash({ ids: [t.file.id] }, t.trashItem))).toMatchObject({ trashed: 0 })
    kept(t)
  })

  it('넣는 중에 앱을 닫으면 끝난 결과만 알린다', async () => {
    let close: () => void = () => {}
    const t = await fixture({
      trashItem: (_dir, base) => async (p) => {
        close()
        await base(p)
      },
    })
    const release = await reserve(t)
    close = () => t.svc.stopRatingQueue()
    release()
    await queueOf(t.svc).retry()
    expect(t.sent[0]).toBe(t.abs)
    expect(t.reports.some((x) => x.message.includes('보내지 못했습니다'))).toBe(false)
  })

  it('자막 만들기와 검수 승인도 예약을 취소한다. 취소를 저장하지 못하면 하지 않는다', async () => {
    for (const act of [(t: T) => t.svc.makeSubtitles([t.file.id]), async (t: T) => void t.svc.accept([t.file.id], false)]) {
      const t = await fixture()
      await reserve(t)
      const flush = vi.spyOn(JsonStore.prototype, 'flush').mockReturnValue(false)
      await expect((async () => act(t))()).rejects.toThrow('예약은 그대로')
      flush.mockRestore()
      await (async () => act(t))().catch(() => 0)
      expect(t.saved().trashQueue).toEqual([])
    }
  })

  it('아직 예약되지 않은 보내기를 기다리는 사이 다시 재생하면 보내지도 예약하지도 않는다', async () => {
    for (const queue of [true, false]) {
      const t = await fixture()
      const scanner = (t.svc as unknown as { scanner: { hold(): Promise<() => void> } }).scanner
      const real = scanner.hold.bind(scanner)
      let release: (() => void) | null = null
      vi.spyOn(scanner, 'hold').mockImplementation(async () => {
        t.svc.keepPlayed([t.file.id])
        if (queue) release = holdOpen(t.abs)
        return real()
      })
      expect(await settle(t.svc.trash({ ids: [t.file.id], queue }, t.trashItem))).toMatchObject({ trashed: 0, failed: [{ reason: expect.stringContaining('다시 재생') }] })
      ;(release as (() => void) | null)?.()
      await pass(6000)
      kept(t)
      expect(t.saved().trashQueue ?? []).toEqual([])
      vi.restoreAllMocks()
      // 다음 보내기에는 남지 않는다
      expect(await settle(t.svc.trash({ ids: [t.file.id] }, t.trashItem))).toMatchObject({ trashed: 1 })
    }
  })

  it('한 파일을 보내는 중이어도 나머지 예약은 취소한다', async () => {
    let act: () => void = () => {}
    const t = await fixture({
      trashItem: (_dir, base) => async (p) => {
        act()
        await base(p)
      },
    })
    const free = [holdOpen(t.abs), holdOpen(path.join(t.lib, 'other.mp4'))]
    expect(await settle(t.svc.trash({ ids: [t.file.id, t.other.id], queue: true }, t.trashItem))).toMatchObject({ queued: 2 })
    act = () => {
      act = () => {}
      t.svc.keepPlayed([t.file.id, t.other.id])
    }
    for (const f of free) f()
    await pass(12_000)
    expect(t.sent.map((p) => path.basename(p))).toEqual(['clip.mp4', 'clip.ko.srt'])
    expect(fs.existsSync(path.join(t.lib, 'other.mp4'))).toBe(true)
    expect(t.saved().trashQueue).toEqual([])
  })

  it('끝난 예약을 저장하지 못했으면 다시 보내지 않고, 취소를 누르면 치우기만 한다', async () => {
    let tries = 0
    const t = await fixture({
      trashItem: () => async () => {
        tries++
        throw new Error('Failed to move item to the recycle bin')
      },
    })
    const release = await reserve(t)
    release()
    const flush = vi.spyOn(JsonStore.prototype, 'flush').mockReturnValue(false)
    await pass(16_000)
    expect(tries).toBe(1)
    expect(t.svc.listing().pendingTrash).toHaveLength(1)
    flush.mockRestore()
    expect(t.svc.cancelTrash([t.file.id])).toBe(0)
    expect(t.saved().trashQueue).toEqual([])
  })

  it('영상 폴더를 뺐다 다시 넣었거나, 훑지 않는 폴더·받는 중 폴더가 됐으면 보내지 않는다', async () => {
    type State = { roots: { addedAt: number; rules: Record<string, string> }[] }
    let temp: string | null = null
    const changes: ((t: T, s: State) => void)[] = [(_t, s) => (s.roots[0].addedAt = 2), (_t, s) => (s.roots[0].rules = { '.': 'skip', 'clip.mp4': 'skip' }), (t) => (temp = t.lib)]
    for (const change of changes) {
      temp = null
      const t = await fixture({ qbit: () => ({ save: null, temp }) })
      const release = await reserve(t)
      const { state } = (t.svc as unknown as { store: VideoStore }).store
      state.update((s) => {
        const next = structuredClone(s)
        change(t, next as unknown as State)
        return next
      })
      release()
      await pass(6000)
      kept(t)
      expect(t.saved().trashQueue).toEqual([])
    }
  })

  it('다른 파일 작업이 도는 동안에는 시도하지 않는다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    release()
    const deps = (t.svc as unknown as { trashQueue: { deps: { assertFree(): void } } }).trashQueue.deps
    const lock = vi.spyOn(deps, 'assertFree').mockImplementation(() => {
      throw new Error('옮기는 중')
    })
    await pass(12_000)
    kept(t)
    expect(t.saved().trashQueue).toHaveLength(1)
    lock.mockRestore()
    await pass(6000)
    expect(t.sent[0]).toBe(t.abs)
  })

  it('예약한 파일을 그새 직접 휴지통으로 보냈으면 예약을 치운다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    release()
    expect(await settle(t.svc.trash({ ids: [t.file.id] }, t.trashItem))).toMatchObject({ trashed: 1 })
    expect(t.saved().trashQueue).toEqual([])
    expect(t.reports.some((x) => x.message.includes('포기했습니다'))).toBe(false)
  })

  it('중복 정리에서 다룬 파일의 예약은 그 정리의 결정으로 바뀐다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    // 정리 자체가 거절돼도(다른 작품) 앞 예약은 풀린다: 파일을 남기는 쪽
    await t.svc.dedupe({ files: [t.file.id, t.other.id], keep: t.file.id, place: t.file.id, name: 'keep', rating: 0, adoptSubs: false }, t.trashItem).catch(() => 0)
    expect(t.saved().trashQueue).toEqual([])
    release()
    await pass(6000)
    expect(t.sent).not.toContain(t.abs)
  })

  it('휴지통에 넣기 바로 전에 앱을 닫거나 취소하면 보내지 않는다', async () => {
    for (const stop of [(t: T) => t.svc.stopRatingQueue(), (t: T) => void t.svc.cancelTrash([t.file.id])]) {
      const t = await fixture()
      const release = await reserve(t)
      release()
      const scanner = (t.svc as unknown as { scanner: { hold(): Promise<() => void> } }).scanner
      const real = scanner.hold.bind(scanner)
      vi.spyOn(scanner, 'hold').mockImplementation(async () => {
        const free = await real()
        stop(t)
        return free
      })
      await queueOf(t.svc).retry()
      kept(t)
      expect(t.reports.some((x) => x.message.includes('포기했습니다'))).toBe(false)
      vi.restoreAllMocks()
    }
  })

  it('휴지통에 넣는 중에는 취소했다고 답하지 않는다', async () => {
    let cancel: () => unknown = () => 0
    let error: unknown = null
    const t = await fixture({
      trashItem: (_dir, base) => async (p) => {
        try {
          if (p.endsWith('.mp4')) cancel()
        } catch (e) {
          error = e
        }
        await base(p)
      },
    })
    const release = await reserve(t)
    cancel = () => t.svc.cancelTrash([t.file.id])
    release()
    await queueOf(t.svc).retry()
    expect(String(error)).toContain('보내는 중인 파일')
    expect(t.sent[0]).toBe(t.abs)
  })

  it('기다리는 사이 다른 파일로 바뀌면 보내지 않고 예약을 버린다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    release()
    fs.renameSync(t.abs, path.join(t.dir, 'old.mp4'))
    touch(t.lib, 'clip.mp4')
    await pass(6000)
    kept(t)
    expect(t.saved().trashQueue).toEqual([])
    expect(t.reports.some((x) => x.level === 'warning' && x.message.includes('포기했습니다'))).toBe(true)
  })

  it('qBittorrent 보호 설정이 바뀌면 앞의 확인을 다시 쓰지 않는다', async () => {
    let on = false
    const t = await fixture({ qbitConfirm: () => on })
    const release = await reserve(t)
    on = true
    release()
    await pass(6000)
    kept(t)
    expect(t.saved().trashQueue).toEqual([])
  })

  it('오래된 예약은 켤 때도 켜 둔 동안에도 실행하지 않는다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    release()
    const later = Date.now() + TRASH_RESERVE_DAYS * 86400_000 + 1
    const now = vi.spyOn(Date, 'now').mockReturnValue(later)
    await pass(6000)
    kept(t)
    expect(t.saved().trashQueue).toEqual([])
    now.mockRestore()

    await reserve(t).then((free) => free())
    await t.svc.close()
    const s = t.saved()
    s.trashQueue[0].at -= TRASH_RESERVE_DAYS * 86400_000
    fs.writeFileSync(t.stateFile, JSON.stringify(s))
    const next = await start(t.dir)
    await pass(6000)
    expect(next.sent).toEqual([])
    expect(fs.existsSync(t.abs)).toBe(true)
    expect(next.reports.some((x) => x.message.includes('일이 지나'))).toBe(true)
  })

  it('폴더 밖을 가리키거나 깨진 저장 예약은 읽지 않는다', async () => {
    const t = await fixture()
    await reserve(t)
    const good = t.saved().trashQueue[0]
    await t.svc.close()
    const dir = path.dirname(t.stateFile)
    const read = (trashQueue: unknown) => {
      fs.writeFileSync(t.stateFile, JSON.stringify({ ...t.saved(), trashQueue }))
      return new VideoStore(dir).state.get().trashQueue
    }
    expect(read([good])).toHaveLength(1)
    for (const bad of [{ ...good, rel: '..\\clip.mp4' }, { ...good, torrentOk: 'yes' }, { ...good, at: 'now' }, { ...good, ino: '0' }, null, 3]) expect(read([bad])).toEqual([])
    expect(read('x')).toEqual([])
  })
})

describe('잠깐의 실패로 예약을 버리지 않는다', () => {
  it('소유자가 다른 파일을 휴지통으로 보내는 동안에는 기다린다', async () => {
    let open!: () => void
    const gate = new Promise<void>((r) => (open = r))
    let begin!: () => void
    const begun = new Promise<void>((r) => (begin = r))
    const t = await fixture()
    const release = await reserve(t)
    release()
    const running = t.svc.trash({ ids: [t.other.id] }, async (p) => {
      begin()
      await gate
      await t.trashItem(p)
    })
    await begun
    await queueOf(t.svc).retry()
    expect(t.saved().trashQueue).toHaveLength(1)
    open()
    await running
    await pass(12_000)
    expect(t.sent.map((p) => path.basename(p))).toEqual(['other.mp4', 'clip.mp4', 'clip.ko.srt'])
  })

  it('확인한 바로 뒤에 다시 잠겨 휴지통에 못 넣으면 예약을 남긴다', async () => {
    let lock: (() => void) | null = null
    let fail = true
    const t = await fixture({
      trashItem: (_dir, base) => async (p) => {
        if (fail) {
          fail = false
          lock = holdOpen(p)
          throw new Error('Failed to move item to the recycle bin')
        }
        await base(p)
      },
    })
    const release = await reserve(t)
    release()
    await queueOf(t.svc).retry()
    kept(t)
    expect(t.saved().trashQueue).toHaveLength(1)
    lock!()
    await pass(6000)
    expect(t.sent[0]).toBe(t.abs)
  })

  it('드라이브를 막 뽑아 목록에는 아직 연결된 것으로 보여도 예약을 남기고, 다시 꽂으면 이어 간다', async () => {
    const t = await fixture()
    const release = await reserve(t)
    release()
    fs.renameSync(t.lib, `${t.lib}-gone`)
    await queueOf(t.svc).retry()
    expect(t.saved().trashQueue).toHaveLength(1)
    fs.renameSync(`${t.lib}-gone`, t.lib)
    await pass(6000)
    expect(t.sent[0]).toBe(t.abs)
  })

  it('휴지통에 넣는 순간 드라이브가 빠져 실패해도 예약을 남긴다', async () => {
    let fail = true
    const t = await fixture({
      trashItem: (dir, base) => async (p) => {
        if (fail) {
          fail = false
          fs.renameSync(path.join(dir, 'lib'), path.join(dir, 'lib-gone'))
          throw new Error('Failed to move item to the recycle bin')
        }
        await base(p)
      },
    })
    const release = await reserve(t)
    release()
    await queueOf(t.svc).retry()
    expect(t.saved().trashQueue).toHaveLength(1)
    fs.renameSync(`${t.lib}-gone`, t.lib)
    // 드라이브가 다시 꽂힌 것을 알아본다 (앱은 15초마다 본다)
    await t.svc.scan()
    await pass(6000)
    expect(t.sent[0]).toBe(t.abs)
  })

  it('휴지통에 넣을 수 없는 파일(휴지통보다 큼 등)은 되풀이하지 않고 알린다', async () => {
    let tries = 0
    const t = await fixture({
      trashItem: () => async () => {
        tries++
        throw new Error('Failed to move item to the recycle bin')
      },
    })
    const release = await reserve(t)
    release()
    await pass(20_000)
    kept(t)
    expect(tries).toBe(1)
    expect(t.saved().trashQueue).toEqual([])
    expect(t.reports.some((x) => x.level === 'warning' && x.message.includes('휴지통보다 큰'))).toBe(true)
  })
})
