// 훑기 워커가 스스로 죽으면 다시 띄운다 (도는 중이던 훑기는 실패하고, 그 폴더들은 새 워커로 바로 다시 훑는다).
// close로 끈 것은 다시 띄우지 않고, 계속 죽으면 한도(1분에 3번)에서 멈추며 그 뒤에는 폴더를 다시 훑지도 않는다.
// 같은 스레드에서 훑는 가짜 워커를 쓴다 (videoFixture.inlineWorker).
import type { EventEmitter } from 'node:events'
import path from 'node:path'
import type { Worker } from 'node:worker_threads'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import * as appLog from '../../src/main/appLog'
import type { VideoService } from '../../src/main/videos/service'
import { cleanTmp, tmpDir } from './tmp'
import { inlineWorker, makeCatalog, makeService, touch } from './videoFixture'

// 오류 기록은 시험이 읽을 수 있게 가짜로 바꾼다
vi.mock('../../src/main/appLog', async (original) => ({ ...(await original<typeof import('../../src/main/appLog')>()), logError: vi.fn() }))
const logged = () => vi.mocked(appLog.logError).mock.calls.map(([where]) => where)

afterAll(() => cleanTmp())
afterEach(() => {
  vi.useRealTimers()
  vi.mocked(appLog.logError).mockClear()
})

const later = (ms = 30) => new Promise((r) => setTimeout(r, ms))

/** 가짜 워커가 훑기 요청을 받았을 때 하는 일: silent 개의 워커는 답하지 않고, 그다음 dieOnScan 개는 받자마자 죽고, 그다음 failScans 번은 오류로 답한다 (failWhile이 true인 동안도 오류로 답한다) */
interface WorkerPlan {
  silent?: number
  dieOnScan?: number
  failScans?: number
  failWhile?: () => boolean
}

/** 만든 워커마다 die()로 스스로 죽게 할 수 있는 가짜 워커 모음. scans: 그 워커가 받은 훑기 요청마다의 폴더 번호. */
function workers(plan: WorkerPlan = {}) {
  const { silent = 0, dieOnScan = 0, failScans = 0, failWhile } = plan
  const made: { worker: Worker; scans: string[][]; die(): void }[] = []
  let failed = 0
  const create = () => {
    const worker = inlineWorker()
    const em = worker as unknown as EventEmitter & { postMessage(m: unknown): void }
    let dead = false
    const nth = made.length
    const post = em.postMessage
    const handle = {
      worker,
      scans: [] as string[][],
      die: () => {
        dead = true
        em.emit('exit', 1)
      },
    }
    em.postMessage = (m) => {
      if (dead) return
      const req = m as { id: number; args: [{ id: string }[]] }
      handle.scans.push(req.args[0].map((r) => r.id))
      if (nth < silent) return
      if (nth < silent + dieOnScan) return handle.die()
      if (failed < failScans || failWhile?.()) {
        failed++
        setImmediate(() => em.emit('message', { id: req.id, error: 'boom' }))
        return
      }
      post(m)
    }
    made.push(handle)
    return worker
  }
  return { made, create }
}

function setup(prefix: string, plan: WorkerPlan = {}) {
  const dir = tmpDir(prefix)
  const lib = path.join(dir, 'lib')
  touch(lib, 'SSIS-001.mp4')
  touch(lib, 'SSIS-002.mp4')
  const w = workers(plan)
  // 상태를 알릴 때마다의 글 (오류로 끝난 훑기의 글이 다시 훑는 글에 덮이기 전에 본다)
  const messages: string[] = []
  const svc: VideoService = makeService(dir, {
    catalog: { isReady: true, busy: false, dbFile: makeCatalog(dir) },
    createWorker: w.create,
    emitStatus: () => messages.push(svc.status().message),
  })
  const names = () =>
    svc
      .listing()
      .files.map((f) => f.name)
      .sort()
  return { dir, lib, svc, w, names, messages }
}

describe('훑기 워커가 끝났을 때', () => {
  it('스스로 죽으면 다시 띄운다: 도는 중이던 훑기는 오류로 끝나고(상태 글), 그 폴더는 새 워커로 이어서 훑는다', async () => {
    const { lib, svc, w, names, messages } = setup('scan-restart-', { silent: 1 })
    try {
      // 첫 워커는 요청을 받고도 답하지 않는다
      await svc.addRoot(lib)
      const scanning = svc.scan()
      await later()
      expect(svc.status().scanning).toBe(true)
      expect(w.made).toHaveLength(1)
      expect(names()).toEqual([])

      w.made[0].die()
      expect(w.made).toHaveLength(2)
      await scanning
      // 오류로 끝난 훑기의 글이 알려졌다 (이어서 훑는 글이 덮기 전에)
      expect(messages.some((m) => m.startsWith('훑지 못했습니다'))).toBe(true)
      // 워커가 끝난 것과 그 때문에 훑기가 실패한 것, 둘 다 app.log에 남는다
      expect(logged()).toEqual(['훑기 워커가 끝나 다시 띄웁니다', '훑기 실패'])

      // 따로 훑으라고 하지 않아도 새 워커가 이어서 훑는다
      await svc.scan()
      expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      expect(svc.status()).toMatchObject({ scanning: false, message: expect.stringContaining('영상 2개를 훑었습니다') })
      expect(w.made).toHaveLength(2)
    } finally {
      await svc.close()
    }
  })

  it('훑는 도중 죽으면 새 워커로 그 폴더들을 다시 훑는다 (그동안 더해진 폴더도 함께)', async () => {
    const { dir, lib, svc, w, names } = setup('scan-restart-redo-', { silent: 1 })
    try {
      const lib2 = path.join(dir, 'lib2')
      touch(lib2, 'SSIS-003.mp4')
      const a = await svc.addRoot(lib)
      await later()
      // 훑는 중에 폴더가 하나 더해졌다 (다음에 이어서 훑을 폴더)
      const b = await svc.addRoot(lib2)
      expect(w.made[0].scans).toEqual([[a.id]])

      w.made[0].die()
      expect(w.made).toHaveLength(2)
      // 사람이 다시 훑으라고 하지 않았다: 훑던 폴더(a)와 기다리던 폴더(b)를 한 번에 새 워커가 훑는다
      await vi.waitFor(() => expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4', 'SSIS-003.mp4']))
      expect(w.made[1].scans).toHaveLength(1)
      expect([...w.made[1].scans[0]].sort()).toEqual([a.id, b.id].sort())
      expect(svc.status().message).toContain('영상 3개를 훑었습니다')
      await later()
      expect(w.made).toHaveLength(2)
      expect(w.made[1].scans).toHaveLength(1)
    } finally {
      await svc.close()
    }
  })

  it('다시 훑은 워커도 죽으면 한도(1분 3번)까지만 이어 훑고, 한도에 걸리면 다시 넣지 않는다. 한도가 풀린 뒤의 훑기는 새로 띄운다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 워커 4개가 훑기 요청을 받자마자 죽는다 (이 폴더가 워커를 계속 죽이는 것처럼)
    const { lib, svc, w, names, messages } = setup('scan-restart-redo-limit-', { dieOnScan: 4 })
    try {
      const root = await svc.addRoot(lib)
      // 처음 훑기 + 다시 띄운 워커 3개가 이어 훑다가 모두 죽는다 → 한도에 걸려 더 띄우지 않고 멈춘다
      await vi.waitFor(() => expect(logged()).toContain('훑기 워커를 더 띄우지 않습니다'))
      await later()
      expect(w.made).toHaveLength(4)
      expect(w.made.map((m) => m.scans)).toEqual([[[root.id]], [[root.id]], [[root.id]], [[root.id]]])
      // 훑기가 네 번 연달아 실패했지만 '훑기 실패'는 첫 번만 남는다 (같은 실패가 이어지면 10번마다)
      expect(logged()).toEqual([
        '훑기 워커가 끝나 다시 띄웁니다',
        '훑기 실패',
        '훑기 워커가 끝나 다시 띄웁니다',
        '훑기 워커가 끝나 다시 띄웁니다',
        '훑기 워커를 더 띄우지 않습니다',
      ])
      // 마지막 오류의 상태 글이 남고, 멈춰 있지 않다
      expect(svc.status()).toMatchObject({ scanning: false, message: expect.stringContaining('훑지 못했습니다') })
      expect(messages.at(-1)).toContain('훑지 못했습니다')
      expect(names()).toEqual([])

      // 더 이어 훑지 않는다
      await later(100)
      expect(w.made).toHaveLength(4)

      // 한도가 풀린 뒤의 훑기는 새 워커로 한다 (마지막으로 못 훑은 폴더가 큐에 남아 있지 않아도 사람이 훑으면 된다)
      vi.setSystemTime(Date.now() + 61_000)
      await svc.scan()
      expect(w.made).toHaveLength(5)
      expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
    } finally {
      await svc.close()
    }
  })

  it('워커가 죽은 것이 아니라 오류로 답한 훑기는 다시 훑지 않는다', async () => {
    const { lib, svc, w, names, messages } = setup('scan-restart-error-', { failScans: 1 })
    try {
      await svc.addRoot(lib)
      await vi.waitFor(() => expect(messages.some((m) => m === '훑지 못했습니다: boom')).toBe(true))
      await later(100)
      expect(w.made).toHaveLength(1)
      expect(w.made[0].scans).toHaveLength(1)
      expect(svc.status()).toMatchObject({ scanning: false, message: '훑지 못했습니다: boom' })
      expect(names()).toEqual([])
      // 상태 글에만 남지 않고 app.log에도 한 줄 남는다
      expect(logged()).toEqual(['훑기 실패'])
      expect(vi.mocked(appLog.logError).mock.calls[0][1]).toMatchObject({ message: 'boom' })
      // 다음 훑기 계기에서 훑는다
      await svc.scan()
      expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      expect(logged()).toEqual(['훑기 실패'])
    } finally {
      await svc.close()
    }
  })

  it('같은 오류로 훑기가 이어서 실패해도 app.log에는 첫 번과 10번마다만 남기고, 훑기가 성공하면 다시 첫 번부터 남긴다', async () => {
    let broken = true
    const { lib, svc, names } = setup('scan-fail-log-', { failWhile: () => broken })
    try {
      await svc.addRoot(lib)
      for (let i = 1; i < 12; i++) await svc.scan()
      // 12번 실패했다: 상태 글은 매번 그대로고, app.log에는 1번째와 10번째만
      expect(svc.status().message).toBe('훑지 못했습니다: boom')
      expect(logged()).toEqual(['훑기 실패', '훑기 실패 (연속 10번째)'])
      // 훑기가 성공하면 횟수를 처음부터 센다
      broken = false
      await svc.scan()
      expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      broken = true
      await svc.scan()
      expect(logged()).toEqual(['훑기 실패', '훑기 실패 (연속 10번째)', '훑기 실패'])
    } finally {
      await svc.close()
    }
  })

  it('close()로 끈 훑기는 다시 훑지 않는다', async () => {
    const { lib, svc, w } = setup('scan-restart-close-scan-', { silent: 1 })
    await svc.addRoot(lib)
    await later()
    expect(w.made[0].scans).toHaveLength(1)
    await svc.close()
    await later(100)
    expect(w.made).toHaveLength(1)
    expect(w.made[0].scans).toHaveLength(1)
    expect(logged()).toEqual([])
  })

  it('이미 지나가 버린 워커의 늦은 알림은 다시 띄우지 않는다 (처음 죽은 워커의 exit가 한 번 더 와도)', async () => {
    const { lib, svc, w, names } = setup('scan-restart-twice-')
    try {
      await svc.addRoot(lib)
      await svc.scan()
      w.made[0].die()
      w.made[0].die()
      expect(w.made).toHaveLength(2)
      await svc.scan()
      expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
    } finally {
      await svc.close()
    }
  })

  it('close()로 끈 것은 다시 띄우지 않는다', async () => {
    const { lib, svc, w } = setup('scan-restart-close-')
    await svc.addRoot(lib)
    await svc.scan()
    await svc.close()
    await later()
    expect(w.made).toHaveLength(1)
    w.made[0].die()
    expect(w.made).toHaveLength(1)
    // 끈 뒤에 훑으려 해도 새 워커를 띄우지 않고 오류로 끝난다
    await svc.scan()
    expect(w.made).toHaveLength(1)
    expect(svc.status().message).toContain('훑지 못했습니다')
    expect(logged()).toEqual([])
  })

  it('1분 안에 3번 다시 띄운 뒤 또 죽으면 멈추고 기록한다 (훑기는 멈춰 있지 않고 오류로 끝난다). 한도가 풀린 뒤의 훑기는 새로 띄운다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { lib, svc, w, names } = setup('scan-restart-limit-')
    try {
      await svc.addRoot(lib)
      await svc.scan()
      for (let i = 1; i <= 3; i++) {
        w.made.at(-1)!.die()
        expect(w.made).toHaveLength(i + 1)
      }
      w.made.at(-1)!.die()
      expect(w.made).toHaveLength(4)
      expect(logged()).toEqual(['훑기 워커가 끝나 다시 띄웁니다', '훑기 워커가 끝나 다시 띄웁니다', '훑기 워커가 끝나 다시 띄웁니다', '훑기 워커를 더 띄우지 않습니다'])

      // 죽은 워커에 맡기지 않고 바로 오류로 끝난다
      await svc.scan()
      expect(svc.status()).toMatchObject({ scanning: false, message: expect.stringContaining('훑지 못했습니다') })
      expect(w.made).toHaveLength(4)

      vi.setSystemTime(Date.now() + 61_000)
      await svc.scan()
      expect(w.made).toHaveLength(5)
      expect(names()).toEqual(['SSIS-001.mp4', 'SSIS-002.mp4'])
      expect(svc.status().message).toContain('영상 2개를 훑었습니다')
    } finally {
      await svc.close()
    }
  })
})
