// 영상 정보·장면 썸네일 대기열(MediaQueue): 상태 센 수·다음 고르기 순서(고치기 전후 같아야 한다)와 기록 저장 모으기.
// 가짜 ffmpeg(make·probe)만 쓴다. 진짜 ffmpeg는 띄우지 않는다. 가짜 영상은 tests/.tmp에 만든다.
import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import {
  makeThumb,
  MediaQueue,
  parseProbe,
  probeFile,
  readFailed,
  type MediaMeta,
  type MediaTarget,
  type ProbeInfo,
  type SpawnFn,
  type ThumbMeta,
} from '../../src/main/videos/thumbs'
import { cleanTmp, tmpDir } from './tmp'
import { VideoMedia } from '../../src/main/videos/media'
import { fileId } from '../../src/main/videos/scan'
import { VideoStore } from '../../src/main/videos/store'
import { MTIME, R, reopen, setup, touch } from './moveFixture'

/** 시험이 만든 대기열: 끝날 때 모으던 저장을 내린다 (안 그러면 폴더를 지운 뒤 타이머가 다시 파일을 만든다) */
const opened: MediaQueue[] = []

afterAll(cleanTmp)
afterEach(() => {
  for (const q of opened.splice(0)) q.flush()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const INFO: ProbeInfo = { duration: 60, width: 1280, height: 720, codec: 'h264' }
const hex = (i: number) => i.toString(16).padStart(12, '0')

interface Seed {
  thumbs?: Record<string, ThumbMeta>
  media?: Record<string, MediaMeta>
}

interface Harness {
  q: MediaQueue
  dir: string
  /** 처리한 순서: thumb:<id> / probe:<id> */
  log: string[]
  /** 지금 도는 일이 끝날 때까지 기다린다 */
  idle: () => Promise<void>
  /** 대상 하나 (파일은 dir\<id>.mp4) */
  target: (id: string, over?: Partial<MediaTarget>) => MediaTarget
  hooks: {
    make?: (id: string) => void
    probe?: (id: string) => void
    fail?: Set<string>
    /** 정한 답 (없으면 INFO, 썸네일은 fail에 없으면 만듦): 'throw'면 예외 */
    answer?: (id: string) => { ok?: boolean; info?: ProbeInfo } | 'throw' | undefined
  }
}

/** 가짜 ffmpeg를 끼운 대기열. 기록 파일(thumbs.json·media.json)은 dir에 둔다 */
function harness(prefix: string, seed: Seed = {}, wait?: (ms: number) => Promise<void>): Harness {
  const dir = tmpDir(prefix)
  if (seed.thumbs) fs.writeFileSync(path.join(dir, 'thumbs.json'), JSON.stringify(seed.thumbs))
  if (seed.media) fs.writeFileSync(path.join(dir, 'media.json'), JSON.stringify(seed.media))
  const log: string[] = []
  const hooks: Harness['hooks'] = { fail: new Set() }
  const idOf = (src: string) => path.basename(src, '.mp4')
  let wake: (() => void) | null = null
  const q = new MediaQueue(
    path.join(dir, 'thumbs'),
    () => 'ffmpeg',
    () => {
      if (!q.status().running) wake?.()
    },
    () => {},
    () => {},
    async (_ff: string, src: string, out: string) => {
      const id = idOf(src)
      log.push(`thumb:${id}`)
      fs.writeFileSync(out, 'jpg')
      hooks.make?.(id)
      await wait?.(100)
      const a = hooks.answer?.(id)
      if (a === 'throw') throw new Error('가짜 ffmpeg 예외')
      return { ok: a?.ok ?? !hooks.fail?.delete(id), info: a?.info ?? INFO }
    },
    async (_ff: string, src: string) => {
      const id = idOf(src)
      log.push(`probe:${id}`)
      hooks.probe?.(id)
      await wait?.(100)
      const a = hooks.answer?.(id)
      if (a === 'throw') throw new Error('가짜 ffmpeg 예외')
      return a?.info ?? INFO
    },
  )
  opened.push(q)
  const target = (id: string, over: Partial<MediaTarget> = {}): MediaTarget => {
    const file = path.join(dir, `${id}.mp4`)
    if (!fs.existsSync(file)) touch(dir, `${id}.mp4`)
    return { id, file, size: 8, mtime: 1, thumb: false, ...over }
  }
  const idle = () =>
    new Promise<void>((resolve) => {
      if (!q.status().running) return resolve()
      wake = resolve
    })
  return { q, dir, log, idle, target, hooks }
}

/** 공개 메서드(info·mediaOf)만 보고 센 값 (status()의 정답) */
function counted(q: MediaQueue, targets: MediaTarget[]) {
  const live = [...new Map(targets.map((t) => [t.id, t])).values()]
  return {
    done: live.filter((t) => t.thumb && q.info(t.id)).length,
    total: live.filter((t) => t.thumb).length,
    probed: live.filter((t) => q.mediaOf(t.id, t.size, t.mtime)).length,
    probeTotal: live.length,
  }
}

const media = (size = 8, mtime = 1): MediaMeta => ({ d: 60, w: 1280, h: 720, v: 'h264', size, mtime })

// ---------------------------------------------------------------------------------------------
// 지금 동작을 붙잡는 시험: 고치기 전에도 후에도 같아야 한다
// ---------------------------------------------------------------------------------------------

/** 옛 next()·kick()을 그대로 옮긴 기준 (매번 처음부터 훑는다). 대기열의 처리 순서가 이것과 같아야 한다 */
class Oracle {
  readonly log: string[] = []
  private urgent: string[] = []
  private paused = true
  constructor(
    private targets: MediaTarget[],
    private thumbHave: Set<string>,
    private mediaAt: Map<string, { size: number; mtime: number }>,
  ) {}
  private needsThumb(t: MediaTarget) {
    return t.thumb && !this.thumbHave.has(t.id)
  }
  private needsProbe(t: MediaTarget) {
    const m = this.mediaAt.get(t.id)
    return !(m && m.size === t.size && m.mtime === t.mtime)
  }
  private next(urgentOnly: boolean): MediaTarget | null {
    while (this.urgent.length) {
      const id = this.urgent.shift()
      const t = this.targets.find((x) => x.id === id)
      if (t && (this.needsThumb(t) || this.needsProbe(t))) return t
    }
    if (urgentOnly) return null
    for (const t of this.targets) if (!t.thumb && this.needsProbe(t)) return t
    for (const t of this.targets) if (this.needsThumb(t)) return t
    for (const t of this.targets) if (this.needsProbe(t)) return t
    return null
  }
  request(ids: string[]) {
    const want = ids.filter((id) => {
      const t = this.targets.find((x) => x.id === id)
      return t && (this.needsThumb(t) || this.needsProbe(t))
    })
    if (!want.length) return
    this.urgent = [...want, ...this.urgent.filter((id) => !want.includes(id))].slice(0, 500)
    this.run(true)
  }
  setPaused(paused: boolean) {
    this.paused = paused
    if (!paused) this.run(false)
  }
  private run(urgent: boolean) {
    for (let t = this.next(urgent || this.paused); t; t = this.next(this.paused)) {
      if (this.needsThumb(t)) {
        this.log.push(`thumb:${t.id}`)
        this.thumbHave.add(t.id)
      } else this.log.push(`probe:${t.id}`)
      this.mediaAt.set(t.id, { size: t.size, mtime: t.mtime })
    }
  }
}

/** 시험마다 같은 난수 (고치기 전후에 같은 장면을 만든다) */
function lcg(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe('MediaQueue: 지금 동작', () => {
  it('상태 센 수: 썸네일 대상·완료, 정보 완료(크기·날짜가 맞는 것만), 없는 파일은 대상에서 빠진다', async () => {
    const h = harness('mq-status-', {
      thumbs: { [hex(2)]: { d: 60, ok: true, at: 1 } },
      media: { [hex(2)]: media(), [hex(4)]: media(), [hex(5)]: media(9) /* 크기가 달라 다시 읽는다 */ },
    })
    const { q } = h
    const targets = [h.target(hex(1), { thumb: true }), h.target(hex(2), { thumb: true }), h.target(hex(3)), h.target(hex(4)), h.target(hex(5)), h.target(hex(6), { thumb: true })]
    fs.rmSync(targets[5].file) // 드라이브가 빠졌거나 파일이 옮겨졌다
    q.setPaused(true)
    q.setTargets(targets)
    expect(q.status()).toEqual({ done: 1, total: 3, probed: 2, probeTotal: 6, running: false, paused: true })
    expect(q.status()).toMatchObject(counted(q, targets))

    // 일시정지 중에도 요청한 것은 한다
    q.request([hex(5)])
    await h.idle()
    expect(h.log).toEqual([`probe:${hex(5)}`])
    expect(q.status()).toMatchObject({ done: 1, total: 3, probed: 3, probeTotal: 6, paused: true })

    q.setPaused(false)
    await h.idle()
    // 정보만 → 썸네일 (없는 파일 hex(6)은 실패로 적지 않고 대상에서 뺀다)
    expect(h.log).toEqual([`probe:${hex(5)}`, `probe:${hex(3)}`, `thumb:${hex(1)}`])
    expect(q.status()).toEqual({ done: 2, total: 2, probed: 5, probeTotal: 5, running: false, paused: false })
    expect(q.info(hex(6))).toBeNull()
    expect(q.status()).toMatchObject(counted(q, targets.slice(0, 5)))
  })

  it('지우기·이름 바꾸기·다시 시도·끄기가 센 수에 바로 반영된다', async () => {
    const h = harness('mq-count-ops-')
    const { q } = h
    const targets = [h.target(hex(1), { thumb: true }), h.target(hex(2), { thumb: true }), h.target(hex(3)), h.target(hex(4))]
    h.hooks.fail?.add(hex(2))
    q.setTargets(targets)
    await h.idle()
    expect(q.status()).toMatchObject({ done: 2, total: 2, probed: 4, probeTotal: 4 })
    expect(q.info(hex(2))).toMatchObject({ ok: false })
    expect(q.status()).toMatchObject(counted(q, targets))

    // 휴지통으로 보낸 파일: 정보·썸네일 기록을 지운다 (대상 목록은 그대로 → 다시 읽을 것으로 센다)
    q.setPaused(true)
    q.forget(hex(1))
    expect(q.status()).toMatchObject({ done: 1, total: 2, probed: 3, probeTotal: 4 })
    expect(q.status()).toMatchObject(counted(q, targets))
    q.forget(hex(3))
    expect(q.status()).toMatchObject({ done: 1, total: 2, probed: 2, probeTotal: 4 })

    // 이름을 바꿔 번호가 바뀐 파일: 기록이 새 번호로 옮겨 가고, 새 번호가 대상이면 읽은 것으로 센다
    const renamed = h.target(hex(9), { thumb: true })
    q.setTargets([...targets, renamed])
    q.rename(hex(2), hex(9))
    expect(q.mediaOf(hex(9), 8, 1)).not.toBeNull()
    expect(q.mediaOf(hex(2), 8, 1)).toBeNull()
    expect(q.status()).toMatchObject(counted(q, [...targets, renamed]))
    expect(q.status()).toMatchObject({ done: 1, total: 3, probed: 2, probeTotal: 5 })

    // 만들지 못한 썸네일 다시 시도: 실패 기록(옮겨 간 hex(9)의 것)을 지운다. 일시정지 중이라 요청 전에는 하지 않는다
    q.retryFailed()
    expect(q.status()).toMatchObject({ done: 0, total: 3, probed: 2, probeTotal: 5 })
    expect(q.status()).toMatchObject(counted(q, [...targets, renamed]))
    h.log.length = 0
    h.hooks.fail?.clear()
    q.setPaused(false)
    await h.idle()
    expect(h.log).toEqual([`probe:${hex(3)}`, `thumb:${hex(1)}`, `thumb:${hex(2)}`, `thumb:${hex(9)}`])
    expect(q.status()).toMatchObject({ done: 3, total: 3, probed: 5, probeTotal: 5 })
    expect(q.status()).toMatchObject(counted(q, [...targets, renamed]))

    q.stop()
    expect(q.status()).toMatchObject({ done: 0, total: 0, probed: 0, probeTotal: 0 })
  })

  it('다시 시도: 실패 기록만 지우고 그 썸네일을 다시 만든다', async () => {
    const h = harness('mq-retry-')
    const { q } = h
    const targets = [h.target(hex(1), { thumb: true }), h.target(hex(2), { thumb: true })]
    h.hooks.fail?.add(hex(1))
    q.setTargets(targets)
    await h.idle()
    expect(h.log).toEqual([`thumb:${hex(1)}`, `thumb:${hex(2)}`])
    expect(q.status()).toMatchObject({ done: 2, total: 2 })
    q.retryFailed()
    expect(q.status()).toMatchObject({ done: 1, total: 2 })
    await h.idle()
    expect(h.log).toEqual([`thumb:${hex(1)}`, `thumb:${hex(2)}`, `thumb:${hex(1)}`])
    expect(q.info(hex(1))).toMatchObject({ ok: true })
    expect(q.status()).toMatchObject({ done: 2, total: 2 })
  })

  it('처리 순서: 요청한 것 → 정보만 필요한 것 → 썸네일 → 썸네일만 있고 정보가 없던 것 (무작위 장면 40개를 옛 알고리즘과 견준다)', async () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const rnd = lcg(seed)
      const n = 40
      const kinds = Array.from({ length: n }, () => ({ thumb: rnd() < 0.5, hasThumb: rnd() < 0.2, media: rnd() })) // media: <0.25 맞음, <0.35 크기가 다름
      const seedThumbs: Record<string, ThumbMeta> = {}
      const seedMedia: Record<string, MediaMeta> = {}
      const thumbHave = new Set<string>()
      const mediaAt = new Map<string, { size: number; mtime: number }>()
      kinds.forEach((k, i) => {
        const id = hex(i + 1)
        if (k.hasThumb) {
          thumbHave.add(id)
          seedThumbs[id] = { d: 1, ok: true, at: 1 }
        }
        if (k.media < 0.25) {
          mediaAt.set(id, { size: 8, mtime: 1 })
          seedMedia[id] = media()
        } else if (k.media < 0.35) {
          // 크기가 달라 다시 읽는다
          mediaAt.set(id, { size: 9, mtime: 1 })
          seedMedia[id] = media(9)
        }
      })
      const h = harness(`mq-order-${seed}-`, { thumbs: seedThumbs, media: seedMedia })
      const { q } = h
      const targets = kinds.map((k, i) => h.target(hex(i + 1), { thumb: k.thumb }))
      const oracle = new Oracle(targets, thumbHave, mediaAt)
      q.setPaused(true)
      q.setTargets(targets)
      // 요청 두 번 (둘째는 첫째와 겹치고 중복 번호·모르는 번호가 섞인다)
      const pick = () => Array.from({ length: 6 }, () => hex(1 + Math.floor(rnd() * (n + 3))))
      for (const ids of [pick(), pick()]) {
        oracle.request(ids)
        q.request(ids)
        await h.idle()
        expect(h.log).toEqual(oracle.log)
      }
      oracle.setPaused(false)
      q.setPaused(false)
      await h.idle()
      expect(h.log).toEqual(oracle.log)
      expect(h.log.length).toBeGreaterThan(10)
      expect(q.status()).toMatchObject(counted(q, targets))
      expect(q.status()).toMatchObject({ probed: n, probeTotal: n })
    }
  })

  it('처리 순서(손으로 쓴 것): 요청 → 정보만 → 썸네일 → 정보 빠진 썸네일', async () => {
    const h = harness('mq-order-hand-', {
      // c는 썸네일만 있고 정보가 없다 (예전 기록)
      thumbs: { [hex(3)]: { d: 1, ok: true, at: 1 } },
    })
    const { q } = h
    q.setPaused(true)
    q.setTargets([h.target(hex(1), { thumb: true }), h.target(hex(2)), h.target(hex(3), { thumb: true }), h.target(hex(4), { thumb: true }), h.target(hex(5))])
    // 요청: 최근 요청이 앞, 이미 끝난 것·모르는 번호는 뺀다
    q.request([hex(4), hex(99)])
    q.request([hex(5), hex(4)])
    await h.idle()
    expect(h.log).toEqual([`thumb:${hex(4)}`, `probe:${hex(5)}`])
    q.setPaused(false)
    await h.idle()
    expect(h.log).toEqual([`thumb:${hex(4)}`, `probe:${hex(5)}`, `probe:${hex(2)}`, `thumb:${hex(1)}`, `probe:${hex(3)}`])
  })

  it('돌다가 되살아나는 일: 지우기·다시 시도 한 것은 앞 순서부터 다시 한다', async () => {
    // 썸네일: a 실패 → b → c를 만드는 동안 다시 시도 → a가 d보다 먼저
    {
      const h = harness('mq-revive-retry-')
      const ids = ['a', 'b', 'c', 'd'].map((c) => c.repeat(12))
      h.hooks.fail?.add(ids[0])
      h.hooks.make = (id) => {
        if (id === ids[2]) h.q.retryFailed()
      }
      h.q.setTargets(ids.map((id) => h.target(id, { thumb: true })))
      await h.idle()
      expect(h.log).toEqual([ids[0], ids[1], ids[2], ids[0], ids[3]].map((id) => `thumb:${id}`))
      expect(h.q.info(ids[0])).toMatchObject({ ok: true })
    }
    // 썸네일: c를 만드는 동안 a를 지운다 (휴지통) → a를 다시
    {
      const h = harness('mq-revive-forget-')
      const ids = ['a', 'b', 'c', 'd'].map((c) => c.repeat(12))
      h.hooks.make = (id) => {
        if (id === ids[2]) h.q.forget(ids[0])
      }
      h.q.setTargets(ids.map((id) => h.target(id, { thumb: true })))
      await h.idle()
      expect(h.log).toEqual([ids[0], ids[1], ids[2], ids[0], ids[3]].map((id) => `thumb:${id}`))
    }
    // 정보만: p3를 읽는 동안 p1의 정보를 지운다 → p1을 다시
    {
      const h = harness('mq-revive-probe-')
      const ids = ['1', '2', '3', '4'].map((c) => c.repeat(12))
      h.hooks.probe = (id) => {
        if (id === ids[2]) h.q.forget(ids[0])
      }
      h.q.setTargets(ids.map((id) => h.target(id)))
      await h.idle()
      expect(h.log).toEqual([ids[0], ids[1], ids[2], ids[0], ids[3]].map((id) => `probe:${id}`))
    }
  })

  it('돌다가 대상 목록을 바꾸면 새 목록 순서로 이어서 한다', async () => {
    const h = harness('mq-retarget-')
    const [a, b, c, d, e] = ['a', 'b', 'c', 'd', 'e'].map((x) => x.repeat(12))
    h.hooks.probe = (id) => {
      if (id === b) h.q.setTargets([d, c, e, a].map((x) => h.target(x)))
    }
    h.q.setTargets([a, b, c, d].map((x) => h.target(x)))
    await h.idle()
    // b를 읽는 중에 목록이 바뀌었다: b는 끝까지 읽어 기록하고, 이미 읽은 a는 건너뛴다
    expect(h.log).toEqual([a, b, d, c, e].map((x) => `probe:${x}`))
    expect(h.q.status()).toMatchObject({ probed: 4, probeTotal: 4 })
  })

  it('없는 파일은 실패로 적지 않고 건너뛴다', async () => {
    const h = harness('mq-missing-')
    const t = [h.target(hex(1), { thumb: true }), h.target(hex(2), { thumb: true }), h.target(hex(3))]
    fs.rmSync(t[0].file)
    h.q.setTargets(t)
    await h.idle()
    expect(h.log).toEqual([`probe:${hex(3)}`, `thumb:${hex(2)}`])
    expect(h.q.info(hex(1))).toBeNull()
    expect(h.q.status()).toMatchObject({ done: 1, total: 1, probed: 2, probeTotal: 2 })
  })

  it('썸네일 dHash: 모자란 것을 개수만큼 만들고, 다 하면 0', () => {
    const h = harness('mq-hash-', {
      thumbs: {
        [hex(1)]: { d: 1, ok: true, at: 1 },
        [hex(2)]: { d: 1, ok: false, at: 1 },
        [hex(3)]: { d: 1, ok: true, at: 1, h: 'aaaaaaaaaaaaaaaa' },
        [hex(4)]: { d: 1, ok: true, at: 1 },
        [hex(5)]: { d: 1, ok: true, at: 1 },
      },
    })
    const { q } = h
    expect(q.hashMissing(10)).toBe(0) // 아직 만드는 쪽을 걸지 않았다
    const seen: string[] = []
    q.setHasher(
      (jpg) => {
        seen.push(path.basename(jpg, '.jpg'))
        return jpg.includes(hex(4)) ? null : 'bbbbbbbbbbbbbbbb'
      },
      () => {},
    )
    expect(q.hashMissing(2)).toBe(2)
    expect(seen).toEqual([hex(1), hex(4)])
    expect(q.info(hex(1))).toMatchObject({ h: 'bbbbbbbbbbbbbbbb' })
    expect(q.info(hex(4))?.h).toBeNull()
    expect(q.info(hex(5))?.h).toBeUndefined()
    expect(q.hashMissing(2)).toBe(1)
    expect(q.info(hex(5))).toMatchObject({ h: 'bbbbbbbbbbbbbbbb' })
    expect(q.hashMissing(2)).toBe(0)
    expect(q.info(hex(2))?.h).toBeUndefined()
    expect(q.info(hex(3))?.h).toBe('aaaaaaaaaaaaaaaa')
    q.flush()
    const saved = JSON.parse(fs.readFileSync(path.join(h.dir, 'thumbs.json'), 'utf8'))
    expect(saved[hex(1)].h).toBe('bbbbbbbbbbbbbbbb')
    expect(saved[hex(4)].h).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// 고친 동작: 제자리 수정, 저장 모으기, 끌 때 쓰기
// ---------------------------------------------------------------------------------------------

describe('MediaQueue: 기록 저장', () => {
  /** media.json·thumbs.json을 디스크로 내린 횟수 (임시 파일 → 이름 바꾸기) */
  function writes(dir: string) {
    const real = fs.renameSync
    const seen: Record<string, number> = { media: 0, thumbs: 0 }
    vi.spyOn(fs, 'renameSync').mockImplementation(((from: fs.PathLike, to: fs.PathLike) => {
      if (String(to) === path.join(dir, 'media.json')) seen.media++
      if (String(to) === path.join(dir, 'thumbs.json')) seen.thumbs++
      return real(from, to)
    }) as typeof fs.renameSync)
    return seen
  }
  const onDisk = (dir: string, name: 'media' | 'thumbs') => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')) as Record<string, ThumbMeta & MediaMeta>
    } catch {
      return null
    }
  }

  it('결과마다 기록 전체를 새로 만들지 않고 제자리에서 고친다', async () => {
    const h = harness('mq-inplace-')
    const { q } = h
    const mediaMap = q['media'].get()
    const thumbMap = q['thumbs'].get()
    const targets = [h.target(hex(1), { thumb: true }), h.target(hex(2)), h.target(hex(3), { thumb: true })]
    q.setTargets(targets)
    await h.idle()
    expect(q['media'].get()).toBe(mediaMap)
    expect(q['thumbs'].get()).toBe(thumbMap)
    expect(Object.keys(mediaMap)).toHaveLength(3)
    expect(Object.keys(thumbMap)).toHaveLength(2)
    // 이름 바꾸기·지우기·다시 시도·dHash 만들기도 같다
    h.q.setHasher(
      () => 'cccccccccccccccc',
      () => {},
    )
    q.rename(hex(1), hex(7))
    q.forget(hex(3))
    q.retryFailed()
    q.hashMissing(5)
    expect(q['media'].get()).toBe(mediaMap)
    expect(q['thumbs'].get()).toBe(thumbMap)
    expect(q.info(hex(7))).toMatchObject({ ok: true, h: 'cccccccccccccccc' })
    expect(q.info(hex(1))).toBeNull()
    expect(q.info(hex(3))).toBeNull()
    // 이미 받아 간 기록 객체는 바뀌지 않는다
    expect(mediaMap[hex(2)]).toMatchObject({ w: 1280 })
  })

  it('결과가 계속 들어와도 3초에 한 번만 쓰고, 끌 때(flush) 남은 것을 쓴다', async () => {
    vi.useFakeTimers()
    // 영상 하나에 0.1초 걸리는 가짜 ffmpeg: 5초 동안 50개
    const h = harness('mq-batch-', {}, (ms) => new Promise((r) => setTimeout(r, ms)))
    const { q } = h
    const seen = writes(h.dir)
    const targets = Array.from({ length: 50 }, (_, i) => h.target(hex(i + 1), { thumb: i % 2 === 0 }))
    q.setTargets(targets)

    await vi.advanceTimersByTimeAsync(1000)
    // 1초 동안 10개를 읽었다. 예전에는 0.3초마다 썼다
    expect(Object.keys(q['media'].get()).length).toBe(10)
    expect(seen).toEqual({ media: 0, thumbs: 0 })
    expect(onDisk(h.dir, 'media')).toBeNull()

    await vi.advanceTimersByTimeAsync(2100)
    // 처음 기록이 생긴 때부터 3초: 한 번 쓴다. 그때까지 모은 것이 한 번에 들어간다
    expect(seen.media).toBe(1)
    const first = Object.keys(onDisk(h.dir, 'media') ?? {}).length
    expect(first).toBeGreaterThanOrEqual(29)
    expect(first).toBeLessThanOrEqual(31)
    // 썸네일 기록은 정보만 읽는 25개가 끝난 2.5초 뒤에야 생기기 시작해서 아직 모으는 중이다
    expect(seen.thumbs).toBe(0)

    await vi.advanceTimersByTimeAsync(1900)
    // 5초 지났다. 다 읽었고 두 번째 저장 전이다
    expect(Object.keys(q['media'].get()).length).toBe(50)
    expect(seen).toEqual({ media: 1, thumbs: 0 })

    // 끌 때: 모아 둔 나머지를 바로 쓴다
    expect(q.status().running).toBe(false)
    q.flush()
    expect(seen).toEqual({ media: 2, thumbs: 1 })
    expect(Object.keys(onDisk(h.dir, 'media') ?? {})).toHaveLength(50)
    expect(Object.keys(onDisk(h.dir, 'thumbs') ?? {})).toHaveLength(25)
    expect(onDisk(h.dir, 'media')?.[hex(50)]).toMatchObject({ w: 1280, size: 8, mtime: 1 })

    // 내린 뒤에는 남은 타이머가 다시 쓰지 않는다
    await vi.advanceTimersByTimeAsync(10_000)
    expect(seen).toEqual({ media: 2, thumbs: 1 })
  })

  it('이름 바꾸기·지우기는 0.3초 안에 쓴다 (썸네일 jpg는 바로 옮기거나 지우므로 기록이 3초 늦게 가면 끊길 때 옛 기록이 되살아난다)', () => {
    vi.useFakeTimers()
    const h = harness('mq-batch-ops-', {
      thumbs: { [hex(1)]: { d: 1, ok: true, at: 1 }, [hex(2)]: { d: 1, ok: true, at: 1 } },
      media: { [hex(1)]: media(), [hex(2)]: media() },
    })
    const { q } = h
    const seen = writes(h.dir)
    touch(h.dir, `thumbs/${hex(1)}.jpg`, 3)
    touch(h.dir, `thumbs/${hex(2)}.jpg`, 3)
    q.rename(hex(1), hex(8))
    q.forget(hex(2))
    // jpg는 이미 옮기고 지웠다
    expect(fs.existsSync(path.join(h.dir, 'thumbs', `${hex(8)}.jpg`))).toBe(true)
    expect(fs.existsSync(path.join(h.dir, 'thumbs', `${hex(2)}.jpg`))).toBe(false)
    expect(seen).toEqual({ media: 0, thumbs: 0 })
    vi.advanceTimersByTime(299)
    expect(seen).toEqual({ media: 0, thumbs: 0 })
    vi.advanceTimersByTime(1)
    expect(seen).toEqual({ media: 1, thumbs: 1 })
    expect(Object.keys(onDisk(h.dir, 'media') ?? {})).toEqual([hex(8)])
    expect(Object.keys(onDisk(h.dir, 'thumbs') ?? {})).toEqual([hex(8)])
    // 끌 때는 더 쓸 것이 없고, 남은 타이머도 없다
    q.flush()
    vi.advanceTimersByTime(10_000)
    expect(seen).toEqual({ media: 1, thumbs: 1 })
  })

  it('다시 시도(실패 기록 지우기)도 0.3초 안에 쓴다. 정보 기록만 바뀐 지우기는 정보 파일만 쓴다', () => {
    vi.useFakeTimers()
    const h = harness('mq-batch-retry-', {
      thumbs: { [hex(1)]: { d: null, ok: false, at: 1 }, [hex(2)]: { d: 1, ok: true, at: 1 } },
      media: { [hex(1)]: media(), [hex(3)]: media() },
    })
    const { q } = h
    const seen = writes(h.dir)
    q.retryFailed()
    vi.advanceTimersByTime(300)
    expect(seen).toEqual({ media: 0, thumbs: 1 })
    expect(Object.keys(onDisk(h.dir, 'thumbs') ?? {})).toEqual([hex(2)])
    // 썸네일 없이 정보만 있던 영상을 지우면 정보 파일만 쓴다
    q.forget(hex(3))
    vi.advanceTimersByTime(300)
    expect(seen).toEqual({ media: 1, thumbs: 1 })
    expect(Object.keys(onDisk(h.dir, 'media') ?? {})).toEqual([hex(1)])
  })

  it('ffmpeg 결과는 지금처럼 3초에 모으고, 그사이 지우기·이름 바꾸기가 오면 그 저장이 앞당겨진다', async () => {
    vi.useFakeTimers()
    const h = harness('mq-batch-mixed-', {}, (ms) => new Promise((r) => setTimeout(r, ms)))
    const { q } = h
    const seen = writes(h.dir)
    q.setTargets([h.target(hex(1)), h.target(hex(2)), h.target(hex(3))])
    await vi.advanceTimersByTimeAsync(1000)
    // 결과 몇 개가 쌓였지만 3초가 되기 전이라 쓰지 않았다
    expect(Object.keys(q['media'].get()).length).toBeGreaterThan(0)
    expect(seen).toEqual({ media: 0, thumbs: 0 })
    // 사람이 한 일(이름 바꾸기)은 그 타이머를 0.3초 뒤로 당긴다
    q.rename(hex(1), hex(9))
    await vi.advanceTimersByTimeAsync(299)
    expect(seen.media).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(seen.media).toBe(1)
    expect(onDisk(h.dir, 'media')?.[hex(9)]).toMatchObject({ w: 1280 })
  })

  it('저장을 모으는 동안 앱을 다시 켜면(읽기) 쓴 것까지 읽는다', async () => {
    const h = harness('mq-reopen-')
    h.q.setTargets([h.target(hex(1), { thumb: true }), h.target(hex(2))])
    await h.idle()
    h.q.flush()
    const again = harness('mq-reopen2-')
    fs.copyFileSync(path.join(h.dir, 'media.json'), path.join(again.dir, 'media.json'))
    fs.copyFileSync(path.join(h.dir, 'thumbs.json'), path.join(again.dir, 'thumbs.json'))
    const q2 = new MediaQueue(
      path.join(again.dir, 'thumbs'),
      () => null,
      () => {},
      () => {},
      () => {},
    )
    expect(q2.mediaOf(hex(1), 8, 1)).toMatchObject({ w: 1280, v: 'h264' })
    expect(q2.mediaOf(hex(2), 8, 1)).toMatchObject({ d: 60 })
    expect(q2.info(hex(1))).toMatchObject({ ok: true, d: 60 })
    expect(q2.status()).toMatchObject({ done: 0, total: 0 }) // 대상은 setTargets로 정한다
  })
})

// ---------------------------------------------------------------------------------------------
// 읽기 실패: 시간 초과·예외·잠든 외장하드로 못 읽은 것은 기록으로 굳히지 않는다
// ---------------------------------------------------------------------------------------------

describe('MediaQueue: 읽기 실패', () => {
  /** 파일을 읽지 못함 (시간 초과로 끊김·입력을 열지 못함) */
  const LOST: ProbeInfo = { duration: null, width: null, height: null, codec: null, failed: true }
  /** 끝까지 읽었는데 영상 정보가 없음 (소리만·깨진 파일) */
  const EMPTY: ProbeInfo = { duration: null, width: null, height: null, codec: null }
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((x) => x.repeat(12))
  const saved = (dir: string, name: 'media' | 'thumbs'): Record<string, MediaMeta & ThumbMeta> | undefined => {
    const file = path.join(dir, `${name}.json`)
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined
  }
  /** 앱을 다시 켠 것처럼: 앞 대기열이 디스크에 쓴 기록으로 새 대기열을 연다 */
  const reopenQueue = (h: Harness, prefix: string) => {
    h.q.flush()
    return harness(prefix, { media: saved(h.dir, 'media'), thumbs: saved(h.dir, 'thumbs') })
  }

  it('못 읽은 것은 기록하지 않고 다른 것을 다 한 뒤 한 번 더 읽는다. 또 못 읽으면 이번 실행에서는 그만 (요청·다시 훑기에도)', async () => {
    const h = harness('mq-lost-')
    let bTries = 0
    h.hooks.answer = (id) => {
      if (id === a) return { info: LOST } // 늘 시간 초과
      if (id === b && bTries++ === 0) return 'throw' // 처음만 예외 (잠든 외장하드가 깨는 동안)
      return undefined
    }
    const targets = [h.target(a), h.target(b), h.target(c, { thumb: true }), h.target(d)]
    h.q.setTargets(targets)
    await h.idle()
    expect(h.log).toEqual([`probe:${a}`, `probe:${b}`, `probe:${d}`, `thumb:${c}`, `probe:${a}`, `probe:${b}`])
    expect(h.q.mediaOf(a, 8, 1)).toBeNull()
    expect(h.q.mediaOf(b, 8, 1)).toMatchObject({ w: 1280 })
    // 못 읽은 것은 읽은 수에 넣지 않는다 (기록과 같은 센 수)
    expect(h.q.status()).toMatchObject({ probed: 3, probeTotal: 4, done: 1, total: 1, running: false })
    expect(h.q.status()).toMatchObject(counted(h.q, targets))
    // 같은 실행에서는 더 읽지 않는다: 화면이 다시 요청해도, 훑기가 대상 목록을 다시 보내도
    h.q.request([a])
    h.q.setTargets([h.target(a), h.target(b), h.target(c, { thumb: true }), h.target(d)])
    await h.idle()
    expect(h.log).toHaveLength(6)
    h.q.flush()
    expect(saved(h.dir, 'media')?.[a]).toBeUndefined()
    expect(Object.keys(saved(h.dir, 'media') ?? {}).sort()).toEqual([b, c, d])
  })

  it('다음에 켜면 못 읽은 것을 다시 읽는다', async () => {
    const h = harness('mq-lost-next-')
    let lost = true
    h.hooks.answer = () => (lost ? { info: LOST } : undefined)
    h.q.setTargets([h.target(a)])
    await h.idle()
    expect(h.log).toEqual([`probe:${a}`, `probe:${a}`])
    const h2 = reopenQueue(h, 'mq-lost-next2-')
    lost = false
    h2.q.setTargets([h2.target(a)])
    await h2.idle()
    expect(h2.log).toEqual([`probe:${a}`])
    expect(h2.q.mediaOf(a, 8, 1)).toMatchObject({ w: 1280 })
  })

  it('진짜로 정보가 없는 파일(끝까지 읽었는데 영상 줄기가 없음)은 지금처럼 한 번만 읽고 기록한다', async () => {
    const h = harness('mq-empty-')
    h.hooks.answer = () => ({ info: EMPTY })
    h.q.setTargets([h.target(a)])
    await h.idle()
    expect(h.log).toEqual([`probe:${a}`])
    expect(h.q.mediaOf(a, 8, 1)).toEqual({ d: null, w: null, h: null, v: null, size: 8, mtime: 1 })
    expect(h.q.status()).toMatchObject({ probed: 1, probeTotal: 1 })
    // 다시 켜도 읽지 않는다
    const h2 = reopenQueue(h, 'mq-empty2-')
    h2.q.setTargets([h2.target(a)])
    await h2.idle()
    expect(h2.log).toEqual([])
  })

  it('썸네일 대상: 파일을 못 읽었으면 썸네일·정보 모두 남기지 않는다. 썸네일은 만들고 정보만 못 읽었으면 썸네일만 남기고 정보를 나중에 다시', async () => {
    const h = harness('mq-lost-thumb-')
    let bFirst = true
    h.hooks.answer = (id) => {
      if (id === a) return { ok: false, info: LOST }
      if (id === b && bFirst) {
        bFirst = false
        return { ok: true, info: LOST }
      }
      return undefined
    }
    const targets = [h.target(a, { thumb: true }), h.target(b, { thumb: true })]
    h.q.setTargets(targets)
    await h.idle()
    expect(h.log).toEqual([`thumb:${a}`, `thumb:${b}`, `thumb:${a}`, `probe:${b}`])
    expect(h.q.info(a)).toBeNull()
    expect(h.q.mediaOf(a, 8, 1)).toBeNull()
    expect(h.q.info(b)).toMatchObject({ ok: true })
    expect(h.q.mediaOf(b, 8, 1)).toMatchObject({ w: 1280 })
    expect(h.q.status()).toMatchObject({ done: 1, total: 2, probed: 1, probeTotal: 2 })
    expect(h.q.status()).toMatchObject(counted(h.q, targets))
  })

  it('"실패한 것 다시"는 이번 실행에서 못 읽은 것과 예전에 빈 값으로 굳은 정보도 다시 읽는다', async () => {
    const h = harness('mq-lost-retry-', { media: { [b]: { d: null, w: null, h: null, v: null, size: 8, mtime: 1 }, [c]: media() } })
    let lost = true
    h.hooks.answer = (id) => (id === a && lost ? { info: LOST } : undefined)
    const targets = [h.target(a), h.target(b), h.target(c)]
    h.q.setTargets(targets)
    await h.idle()
    expect(h.log).toEqual([`probe:${a}`, `probe:${a}`])
    expect(h.q.status()).toMatchObject({ probed: 2, probeTotal: 3 })
    lost = false
    h.q.retryFailed()
    // 빈 값으로 굳은 b의 기록도 지웠다 (센 수에 바로)
    expect(h.q.status()).toMatchObject(counted(h.q, targets))
    await h.idle()
    expect(h.log).toEqual([`probe:${a}`, `probe:${a}`, `probe:${a}`, `probe:${b}`])
    expect(h.q.mediaOf(a, 8, 1)).toMatchObject({ w: 1280 })
    expect(h.q.mediaOf(b, 8, 1)).toMatchObject({ w: 1280 })
    expect(h.q.status()).toMatchObject({ probed: 3, probeTotal: 3 })
  })

  it('읽기 실패 판단: 끊김·ffmpeg가 못 뜸·입력을 열지 못함은 실패, 입력을 열었는데 영상이 없거나 깨진 파일은 실패가 아니다', () => {
    const none = parseProbe('')
    // 시간 초과로 죽임(종료 코드 null)·ffmpeg를 띄우지 못함(-1)
    expect(readFailed({ code: null, stderr: '' }, none)).toBe(true)
    expect(readFailed({ code: -1, stderr: 'Error: spawn EACCES' }, none)).toBe(true)
    // 입력을 열지 못함: I/O 오류(잠든·빠진 외장하드)·다른 프로그램이 잠금·그새 없어짐
    expect(readFailed({ code: 1, stderr: '[in#0 @ 0000020] Error opening input: I/O error\nError opening input file E:\\a.mp4.' }, none)).toBe(true)
    expect(readFailed({ code: 1, stderr: 'E:\\a.mp4: Permission denied' }, none)).toBe(true)
    expect(readFailed({ code: 1, stderr: 'E:\\a.mp4: No such file or directory' }, none)).toBe(true)
    // 입력은 열었는데 영상 줄기가 없다 (소리만)
    const audio = "Input #0, mp3, from 'E:\\a.mp4':\n  Duration: N/A, bitrate: N/A\n  Stream #0:0: Audio: mp3, 44100 Hz, stereo"
    expect(readFailed({ code: 1, stderr: audio }, parseProbe(audio))).toBe(false)
    // 깨진 파일·모르는 형식
    expect(readFailed({ code: 1, stderr: 'E:\\a.mp4: Invalid data found when processing input' }, none)).toBe(false)
    expect(readFailed({ code: 1, stderr: '[mov,mp4,m4a @ 0] moov atom not found\nE:\\a.mp4: Invalid data found when processing input' }, none)).toBe(false)
    // 읽은 값이 있으면 실패가 아니다
    const got = "Input #0, mov, from 'a.mp4':\n  Duration: 00:01:00.00, start: 0\n  Stream #0:0: Video: h264, yuv420p, 1280x720, 30 fps"
    expect(readFailed({ code: null, stderr: got }, parseProbe(got))).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------
// 끌 때: 도는 ffmpeg를 죽인다 (외장하드 파일을 붙잡고 있으면 다음 실행의 옮기기·정리가 EBUSY)
// ---------------------------------------------------------------------------------------------

/** 가짜 ffmpeg 프로세스: 죽일 때까지 끝나지 않는다 (잠든 외장하드에서 멎은 ffmpeg). 띄운 인수와 죽인 수를 남긴다 */
function hungSpawn() {
  const calls: string[][] = []
  let killed = 0
  const spawn: SpawnFn = (_command, args) => {
    calls.push(args)
    const child = new EventEmitter() as ChildProcess & EventEmitter
    const stderr = Object.assign(new EventEmitter(), { setEncoding: () => stderr })
    Object.assign(child, {
      stderr,
      kill: () => {
        killed++
        setImmediate(() => child.emit('close', null))
        return true
      },
    })
    return child
  }
  return { spawn, calls, killed: () => killed }
}

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms))
/** 없는 명령: 가짜 spawn을 거치지 않는 길이 있어도 진짜 ffmpeg가 뜨지 않는다 */
const NO_FFMPEG = 'coverviewer-test-no-ffmpeg'
const [a12, b12] = ['a', 'b'].map((x) => x.repeat(12))

describe('MediaQueue: 끌 때 ffmpeg 죽이기', () => {
  it('끊으면 도는 ffmpeg를 죽이고, 썸네일 만들기는 다음 ffmpeg를 띄우지 않는다', async () => {
    const fake = hungSpawn()
    const ac = new AbortController()
    const probing = probeFile(NO_FFMPEG, 'E:\\a.mp4', { signal: ac.signal, spawn: fake.spawn })
    await tick()
    expect(fake.calls).toHaveLength(1)
    ac.abort()
    // 죽인 결과는 "못 읽음"이다 (기록하지 않는다)
    expect(await probing).toMatchObject({ duration: null, failed: true })
    expect(fake.killed()).toBe(1)

    const ac2 = new AbortController()
    const dir = tmpDir('mq-kill-make-')
    const making = makeThumb(NO_FFMPEG, 'E:\\a.mp4', path.join(dir, 'x.jpg'), { signal: ac2.signal, spawn: fake.spawn })
    await tick()
    ac2.abort()
    expect(await making).toMatchObject({ ok: false })
    // 정보 읽기 하나만 띄웠다 (끊은 뒤 장면 뽑기 두 번을 띄우지 않는다)
    expect(fake.calls).toHaveLength(2)
    expect(fake.killed()).toBe(2)
    // 이미 끊었으면 띄우지 않는다
    expect(await probeFile(NO_FFMPEG, 'E:\\a.mp4', { signal: ac.signal, spawn: fake.spawn })).toMatchObject({ failed: true })
    expect(fake.calls).toHaveLength(2)
  })

  it('stop()은 지금 도는 ffmpeg를 죽이고, 죽인 결과는 실패로도 기록하지 않으며 다음 영상을 읽지 않는다', async () => {
    for (const thumb of [false, true]) {
      const dir = tmpDir('mq-kill-')
      const fake = hungSpawn()
      const changes: string[] = []
      const q = new MediaQueue(
        path.join(dir, 'thumbs'),
        () => NO_FFMPEG,
        () => {},
        (id) => changes.push(`thumb:${id}`),
        (id) => changes.push(`media:${id}`),
        (ff, src, out, opts) => makeThumb(ff, src, out, { ...opts, spawn: fake.spawn }),
        (ff, src, opts) => probeFile(ff, src, { ...opts, spawn: fake.spawn }),
      )
      opened.push(q)
      touch(dir, 'a.mp4')
      touch(dir, 'b.mp4')
      q.setTargets([a12, b12].map((id, i) => ({ id, file: path.join(dir, `${'ab'[i]}.mp4`), size: 8, mtime: 1, thumb })))
      await tick()
      expect(fake.calls).toHaveLength(1)
      expect(q.status().running).toBe(true)
      q.stop()
      await tick()
      expect(fake.killed()).toBe(1)
      expect(q.status().running).toBe(false)
      // 죽인 a는 기록하지 않았고 (실패로도), b는 띄우지 않았다
      expect(fake.calls).toHaveLength(1)
      expect(changes).toEqual([])
      expect(q.info(a12)).toBeNull()
      q.flush()
      expect(fs.existsSync(path.join(dir, 'media.json'))).toBe(false)
      expect(fs.existsSync(path.join(dir, 'thumbs.json'))).toBe(false)
    }
  })
})

describe('VideoMedia: 썸네일 jpg 읽기 (cimg://thumb)', () => {
  it('번호 모양이 맞고 파일이 있으면 jpg, 아니면 null (번호가 아닌 글자는 읽지 않는다)', async () => {
    const dir = tmpDir('mq-thumbdata-')
    const store = new VideoStore(path.join(dir, 'videos'))
    const m = new VideoMedia(store, path.join(dir, 'videos', 'thumbs'), { findFfmpeg: () => null, onProgress: () => {}, onThumb: () => {} })
    try {
      fs.writeFileSync(path.join(dir, 'videos', 'thumbs', `${a12}.jpg`), 'jpg-bytes')
      fs.writeFileSync(path.join(dir, 'videos', 'secret.jpg'), 'no')
      expect(String(await m.thumbData(a12))).toBe('jpg-bytes')
      expect(await m.thumbData(b12)).toBeNull()
      for (const bad of ['../secret', 'A'.repeat(12), `${a12}x`, '']) expect(await m.thumbData(bad)).toBeNull()
    } finally {
      m.stop()
      m.flush()
      store.flush()
    }
  })
})

describe('VideoService 닫기', () => {
  it('옮겨서 번호가 바뀐 파일의 영상 정보·썸네일 기록은 닫을 때 디스크에 내려간다', async () => {
    const coded = fileId('r1', R('down/SSIS-001.mp4'))
    const t = await setup(
      'mq-close',
      (lib) => {
        touch(lib, 'down/SSIS-001.mp4', 8)
        touch(lib, '배우/other.mp4', 4)
      },
      {
        media: { [coded]: { d: 100, w: 1920, h: 1080, v: 'h264', size: 8, mtime: MTIME.getTime() } },
        thumbs: { [coded]: { d: 100, ok: true, at: 1 } },
      },
    )
    let movedId = ''
    try {
      const a = t.at('down/SSIS-001.mp4')
      expect(a).toMatchObject({ id: coded, width: 1920, thumb: true })
      await t.svc.move({ ids: [a.id], root: 'r1', dir: R('배우') })
      const moved = t.at('배우/SSIS-001.mp4')
      movedId = moved.id
      expect(moved.id).not.toBe(coded)
      expect(moved).toMatchObject({ width: 1920, thumb: true })
    } finally {
      await t.close()
    }
    // 닫은 직후: 새 번호로 옮겨 간 기록이 파일에 있다 (모으는 시간을 기다리지 않는다)
    const mediaOnDisk = JSON.parse(fs.readFileSync(path.join(t.videosDir, 'media.json'), 'utf8'))
    const thumbsOnDisk = JSON.parse(fs.readFileSync(path.join(t.videosDir, 'thumbs.json'), 'utf8'))
    expect(Object.keys(mediaOnDisk)).toEqual([movedId])
    expect(Object.keys(thumbsOnDisk)).toEqual([movedId])
    // 다시 켜면 그대로 읽는다
    const t2 = await reopen(t)
    try {
      expect(t2.at('배우/SSIS-001.mp4')).toMatchObject({ id: movedId, width: 1920, thumb: true })
    } finally {
      await t2.close()
    }
  })
})
