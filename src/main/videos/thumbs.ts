// 영상 정보(길이·해상도)와 장면 썸네일. ffmpeg로 파일 앞부분(정보)과 장면 하나(썸네일)만 읽는다.
//  - 정보: 모든 영상 (해상도 표시·중복 정리·통계에 쓴다) → data\videos\media.json
//  - 썸네일: 품번 없는 영상 (표지가 없으니까) → data\videos\thumbs\<번호>.jpg
// 영상 파일은 읽기만 한다. 외장하드를 덜 괴롭히게 한 번에 하나씩, 낮은 우선순위로 돈다.
// 영상이 수천 개여도 결과 하나의 비용이 개수에 달리지 않게 한다: 기록 맵은 제자리에서 고치고, 센 수는 바뀔 때 고치고, 다음 고르기는 위치를 기억한다.
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { VIDEO_FILES } from '../dataFiles'
import { JsonStore } from '../jsonStore'

export interface ThumbMeta {
  /** 영상 길이 (초) */
  d: number | null
  ok: boolean
  at: number
  /** 썸네일의 dHash (품번 없는 영상의 중복 찾기). 만들 수 없으면 null, 아직 안 만들었으면 없음 */
  h?: string | null
  /** 소유자가 고른 대표 장면 위치 (길이의 비율 0~1). 없으면 기본(30%). dHash는 처음 장면의 것을 그대로 둔다 (중복 판정이 바뀌지 않게) */
  p?: number
}

export { THUMB_PICKS } from '@shared/videoTypes'

/** 영상 정보. 파일 크기·날짜가 바뀌면 다시 읽는다. */
export interface MediaMeta {
  d: number | null
  w: number | null
  h: number | null
  /** 영상 코덱 (h264, hevc …) */
  v: string | null
  size: number
  mtime: number
}

export interface ProbeInfo {
  duration: number | null
  width: number | null
  height: number | null
  codec: string | null
  /** 파일을 읽지 못했다 (readFailed: 끊김·ffmpeg가 못 뜸·입력을 열지 못함). 기록으로 남기지 않고 나중에 다시 읽는다. 끝까지 읽었는데 정보가 없는 파일은 없음 */
  failed?: boolean
}

/** ffmpeg 위치: CoverViewer\tools\ffmpeg\ffmpeg.exe, 없으면 PATH */
export function findFfmpeg(toolsDir: string): string | null {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const own = path.join(toolsDir, 'ffmpeg', exe)
  if (fs.existsSync(own)) return own
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    const p = path.join(dir.replace(/^"|"$/g, ''), exe)
    if (fs.existsSync(p)) return p
  }
  return null
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess

export interface FfmpegOptions {
  /** 끊으면(앱 끄기) 도는 ffmpeg를 죽이고 더 띄우지 않는다. 그 결과는 "못 읽음"(종료 코드 null)이다 */
  signal?: AbortSignal
  /** 시험에서는 가짜를 넘긴다 (진짜 ffmpeg를 띄우지 않는다) */
  spawn?: SpawnFn
}

function run(ffmpeg: string, args: string[], timeoutMs: number, opts: FfmpegOptions = {}): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const { signal } = opts
    // 끄는 중이면 띄우지 않는다
    if (signal?.aborted) return resolve({ code: null, stderr: '' })
    let child: ChildProcess
    try {
      child = (opts.spawn ?? spawn)(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    } catch (e) {
      return resolve({ code: -1, stderr: String(e) })
    }
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // 우선순위를 못 바꿔도 그냥 돈다
    }
    let stderr = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (s: string) => {
      if (stderr.length < 20_000) stderr += s
    })
    const kill = () => child.kill()
    const timer = setTimeout(kill, timeoutMs)
    // 앱을 끌 때: 기다리지 않고 죽인다 (Windows는 부모가 끝나도 자식이 남아 외장하드 파일을 최대 1분 붙잡는다 → 다음 실행의 옮기기·정리가 EBUSY)
    signal?.addEventListener('abort', kill, { once: true })
    const done = (r: { code: number | null; stderr: string }) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', kill)
      resolve(r)
    }
    child.on('error', (e) => done({ code: -1, stderr: String(e) }))
    child.on('close', (code) => done({ code, stderr }))
  })
}

export function parseDuration(stderr: string): number | null {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
}

/** ffmpeg -i 출력에서 길이·첫 영상 줄기의 코덱·해상도 (표지 그림 줄기는 뺀다) */
export function parseProbe(stderr: string): ProbeInfo {
  const info: ProbeInfo = { duration: parseDuration(stderr), width: null, height: null, codec: null }
  for (const line of stderr.split(/\r?\n/)) {
    if (!/Stream #\d+:\d+.*: Video: /.test(line) || /attached pic/.test(line)) continue
    const codec = /Video: ([\w-]+)/.exec(line)
    const size = /[\s,](\d{2,5})x(\d{2,5})[\s,\]]/.exec(line)
    if (!size) continue
    info.codec = codec ? codec[1] : null
    info.width = Number(size[1])
    info.height = Number(size[2])
    break
  }
  return info
}

/**
 * ffmpeg가 파일을 읽지 못했는지 (다음에 다시 읽을 실패): 시간 초과로 죽임(종료 코드 null), ffmpeg가 뜨지 못함(-1),
 * 입력을 열지도 못함(I/O 오류·잠든 외장하드·다른 프로그램이 잠금·그새 빠진 드라이브 …. "Input #"이 없다).
 * 입력을 열었는데 영상 줄기가 없거나 파일이 깨진 것("Invalid data found"·"moov atom not found")은 다시 읽어도 같아 실패가 아니다.
 * 읽은 값이 하나라도 있으면 실패가 아니다. 모르는 오류 글은 실패 쪽으로 본다 (잘못 보면 다음에 한 번 더 읽을 뿐이다).
 */
export function readFailed(r: { code: number | null; stderr: string }, info: ProbeInfo): boolean {
  if (info.duration !== null || info.width !== null || info.height !== null || info.codec !== null) return false
  if (r.code === null || r.code === -1) return true
  return !/^Input #\d/m.test(r.stderr) && !/Invalid data found|moov atom not found/i.test(r.stderr)
}

/** 영상 정보만 읽는다 (파일 앞부분만, 빠르다). 못 읽었으면 failed */
export async function probeFile(ffmpeg: string, src: string, opts: FfmpegOptions = {}): Promise<ProbeInfo> {
  const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-i', src], 30_000, opts)
  const info = parseProbe(r.stderr)
  return readFailed(r, info) ? { ...info, failed: true } : info
}

/** at초 지점의 장면 하나를 out(jpg)에 쓴다. 임시 이름에 만든 뒤 바꿔 끼운다 (실패하면 out은 그대로) */
export async function grabFrame(ffmpeg: string, src: string, out: string, at: number, opts: FfmpegOptions = {}): Promise<boolean> {
  const tmp = `${out}.tmp.jpg`
  fs.rmSync(tmp, { force: true })
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', at.toFixed(2), '-i', src, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', '-y', tmp]
  const r = await run(ffmpeg, args, 60_000, opts)
  if (r.code === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
    fs.renameSync(tmp, out)
    return true
  }
  fs.rmSync(tmp, { force: true })
  return false
}

/** 장면 하나를 jpg로. 길이의 30% 지점 (앞부분 로고를 피한다). 영상 정보도 함께 돌려준다. */
export async function makeThumb(ffmpeg: string, src: string, out: string, opts: FfmpegOptions = {}): Promise<{ ok: boolean; info: ProbeInfo }> {
  const info = await probeFile(ffmpeg, src, opts)
  for (const at of [info.duration ? Math.max(1, info.duration * 0.3) : 60, 3]) {
    if (opts.signal?.aborted) break
    if (await grabFrame(ffmpeg, src, out, at, opts)) return { ok: true, info }
  }
  return { ok: false, info }
}

export interface MediaTarget {
  id: string
  /** 읽을 영상 (전체 경로) */
  file: string
  size: number
  mtime: number
  /** 장면 썸네일도 만든다 (품번 없는 영상) */
  thumb: boolean
}

/** media.json·thumbs.json 저장을 모으는 시간 (ms). 결과가 계속 들어오는 동안 이만큼마다 한 번만 쓴다. 끌 때는 flush()가 바로 쓰고, 사람이 한 일(이름 바꾸기·지우기·다시 시도)은 saveSoon으로 0.3초 안에 쓴다 */
export const MEDIA_SAVE_DELAY_MS = 3000

/**
 * 한 번 켠 동안 영상 하나를 읽어 보는 횟수. 못 읽으면(ProbeInfo.failed·예외) 기록하지 않고 다른 것을 다 한 뒤 한 번 더 읽는다.
 * 그래도 못 읽으면 이번 실행에서는 그만두고 다음에 켤 때나 "실패한 것 다시"(retryFailed)에서 다시 읽는다.
 */
export const MEDIA_READ_TRIES = 2

/** 파일을 읽지 못한 결과 (ffmpeg를 부르다 예외) */
const lostInfo = (): ProbeInfo => ({ duration: null, width: null, height: null, codec: null, failed: true })

export class MediaQueue {
  private thumbs: JsonStore<Record<string, ThumbMeta>>
  private media: JsonStore<Record<string, MediaMeta>>
  private targets = new Map<string, MediaTarget>()
  /** targets를 Map 순서대로 편 배열 (next()가 위치를 기억하며 앞에서부터 한 번만 훑게 한다) */
  private order: MediaTarget[] = []
  /**
   * next()의 규칙별 위치 [정보만 필요한 것, 썸네일, 정보 빠진 것, 못 읽어 한 번 더 읽을 것]. 이 앞은 이미 끝났다.
   * 끝난 일은 되살아나지 않으므로 위치는 앞으로만 간다. 되살아날 수 있는 변화(대상 바꾸기·이름 바꾸기·지우기·다시 시도)는 resetCursors.
   * 새로 못 읽은 것은 마지막 규칙의 위치만 처음으로 돌린다 (markUnread).
   */
  private cursors = [0, 0, 0, 0]
  /**
   * 이번 실행에서 읽지 못한 영상: 그때의 크기·날짜와 읽어 본 횟수. 기록(media.json·thumbs.json)에는 남기지 않아 다음에 켜면 다시 읽는다.
   * 이것은 센 수(기록으로 센다)를 바꾸지 않고, 고르기에서만 뺀다 (needsThumb·needsProbe).
   */
  private unread = new Map<string, { size: number; mtime: number; tries: number }>()
  /** status()가 돌려주는 센 수 (바뀔 때 고친다): 썸네일 대상·완료, 정보 완료 */
  private counts = { thumbTotal: 0, thumbDone: 0, probed: 0 }
  private urgent: string[] = []
  private running = false
  private paused = false
  /** 앱을 끌 때(stop) 끊는다: 도는 ffmpeg를 죽이고 그 결과는 버린다. 한 번 끊으면 다시 돌지 않는다 */
  private stopping = new AbortController()
  /** 썸네일 jpg → dHash (main에서 electron nativeImage로. 없으면 만들지 않는다) */
  private hasher: ((jpg: string) => string | null) | null = null
  /** 새 썸네일의 dHash가 생김 (한 번 돌 때 모아서 한 번 알린다) */
  private onHashed: (() => void) | null = null
  private hashedNew = false
  /** dHash가 없는 예전 썸네일 번호 (hashMissing이 한 번 모아 두고 꺼내 쓴다) */
  private hashTodo: string[] = []
  private hashAt = 0

  constructor(
    private dir: string,
    private ffmpeg: () => string | null,
    private onChange: () => void,
    private onThumb: (id: string) => void,
    private onMedia: (id: string, m: MediaMeta) => void,
    private make: typeof makeThumb = makeThumb,
    private probe: typeof probeFile = probeFile,
    private grab: typeof grabFrame = grabFrame,
  ) {
    fs.mkdirSync(dir, { recursive: true })
    const obj = <T>(loaded: unknown) => (loaded && typeof loaded === 'object' ? (loaded as Record<string, T>) : {})
    this.thumbs = new JsonStore<Record<string, ThumbMeta>>(path.join(dir, '..', VIDEO_FILES.thumbs), {}, (l) => obj<ThumbMeta>(l), MEDIA_SAVE_DELAY_MS)
    this.media = new JsonStore<Record<string, MediaMeta>>(path.join(dir, '..', VIDEO_FILES.media), {}, (l) => obj<MediaMeta>(l), MEDIA_SAVE_DELAY_MS)
  }

  file(id: string): string {
    return path.join(this.dir, `${id}.jpg`)
  }

  info(id: string): ThumbMeta | null {
    return this.thumbs.get()[id] ?? null
  }

  /** 지금 파일과 맞는 영상 정보 (크기·날짜가 다르면 null) */
  mediaOf(id: string, size: number, mtime: number): MediaMeta | null {
    const m = this.media.get()[id]
    return m && m.size === size && m.mtime === mtime ? m : null
  }

  /** 썸네일 dHash 만들기를 건다 (새 썸네일은 만들 때, 예전 썸네일은 hashMissing으로) */
  setHasher(hash: (jpg: string) => string | null, onHashed: () => void): void {
    this.hasher = hash
    this.onHashed = onHashed
  }

  private hashOf(id: string): string | null {
    try {
      return this.hasher ? this.hasher(this.file(id)) : null
    } catch {
      return null
    }
  }

  /** dHash가 없는 예전 썸네일을 max개까지 만든다. 만든 수 (0이면 다 했다) */
  hashMissing(max: number): number {
    if (!this.hasher) return 0
    const all = this.thumbs.get()
    let done = 0
    for (let scanned = false; done < max;) {
      if (this.hashAt >= this.hashTodo.length) {
        // 모아 둔 것을 다 꺼냈다: 한 번 더 훑어 남은 것이 있는지 본다 (부를 때마다 전체를 훑지 않는다)
        if (scanned) break
        scanned = true
        this.hashTodo = Object.keys(all).filter((id) => all[id].ok && all[id].h === undefined)
        this.hashAt = 0
        continue
      }
      const id = this.hashTodo[this.hashAt++]
      const t = all[id]
      if (!t?.ok || t.h !== undefined) continue // 그새 지워지거나 만들어졌다
      all[id] = { ...t, h: this.hashOf(id) }
      done++
    }
    if (done) this.thumbs.update((m) => m)
    return done
  }

  /** 썸네일 기록이 없다 (센 수는 이것으로) */
  private wantsThumb(t: MediaTarget): boolean {
    return t.thumb && !this.thumbs.get()[t.id]
  }

  /** 지금 파일과 맞는 영상 정보 기록이 없다 (센 수는 이것으로) */
  private wantsProbe(t: MediaTarget): boolean {
    return !this.mediaOf(t.id, t.size, t.mtime)
  }

  /** 이번 실행에서 지금 모습(크기·날짜) 그대로 읽지 못했다 */
  private unreadNow(t: MediaTarget): { tries: number } | null {
    const u = this.unread.get(t.id)
    return u && u.size === t.size && u.mtime === t.mtime ? u : null
  }

  // 고르기: 이번 실행에서 읽지 못한 것은 빼고 맨 뒤 규칙(retryable)에서만 고른다
  private needsThumb(t: MediaTarget): boolean {
    return this.wantsThumb(t) && !this.unreadNow(t)
  }

  private needsProbe(t: MediaTarget): boolean {
    return this.wantsProbe(t) && !this.unreadNow(t)
  }

  /** 한 번 못 읽어 다른 것을 다 한 뒤 한 번 더 읽을 것 */
  private retryable(t: MediaTarget): boolean {
    const u = this.unreadNow(t)
    return !!u && u.tries < MEDIA_READ_TRIES && (this.wantsThumb(t) || this.wantsProbe(t))
  }

  /** 읽기 결과: 못 읽었으면 횟수를 더하고(한 번 더 읽을 수 있으면 마지막 규칙을 처음부터 다시 훑게), 읽었으면 지운다 */
  private markUnread(t: MediaTarget, failed: boolean): void {
    if (!failed) {
      this.unread.delete(t.id)
      return
    }
    const tries = (this.unreadNow(t)?.tries ?? 0) + 1
    this.unread.set(t.id, { size: t.size, mtime: t.mtime, tries })
    if (tries < MEDIA_READ_TRIES) this.cursors[3] = 0
  }

  /** 연결된 드라이브의 영상 전체. 바꾸면 남은 것부터 이어서 한다. */
  setTargets(list: MediaTarget[]): void {
    this.targets = new Map(list.map((t) => [t.id, t]))
    this.order = [...this.targets.values()]
    this.counts = { thumbTotal: 0, thumbDone: 0, probed: 0 }
    for (const t of this.order) this.tally(t, 1)
    this.resetCursors()
    this.kick()
    this.onChange()
  }

  /** 화면에 보이는 것부터 */
  request(ids: string[]): void {
    const want = ids.filter((id) => {
      const t = this.targets.get(id)
      return t && (this.needsThumb(t) || this.needsProbe(t))
    })
    if (!want.length) return
    this.urgent = [...want, ...this.urgent.filter((id) => !want.includes(id))].slice(0, 500)
    this.kick(true)
  }

  setPaused(paused: boolean): void {
    this.paused = paused
    if (!paused) this.kick()
    this.onChange()
  }

  status(): { done: number; total: number; probed: number; probeTotal: number; running: boolean; paused: boolean } {
    const c = this.counts
    return { done: c.thumbDone, total: c.thumbTotal, probed: c.probed, probeTotal: this.targets.size, running: this.running, paused: this.paused }
  }

  /** 대상 하나가 센 수에 더하는 값을 더한다(sign 1) 또는 뺀다(-1). 기록만 보고 센다 (읽지 못한 것은 끝난 것으로 세지 않는다) */
  private tally(t: MediaTarget, sign: 1 | -1): void {
    const c = this.counts
    if (t.thumb) {
      c.thumbTotal += sign
      if (!this.wantsThumb(t)) c.thumbDone += sign
    }
    if (!this.wantsProbe(t)) c.probed += sign
  }

  /** id의 기록(thumbs·media)을 fn으로 고친다. 센 수는 그 id의 대상이 바뀐 만큼만 고친다 */
  private edit(id: string, fn: () => void): void {
    const t = this.targets.get(id)
    if (t) this.tally(t, -1)
    fn()
    if (t) this.tally(t, 1)
  }

  // 기록 맵은 제자리에서 고치고 update로 알린다 (결과마다 전체를 복사하지 않는다. 저장은 MEDIA_SAVE_DELAY_MS마다 모아서)
  private putThumb(id: string, rec: ThumbMeta): void {
    this.edit(id, () =>
      this.thumbs.update((all) => {
        all[id] = rec
        return all
      }),
    )
  }

  private dropThumb(id: string): void {
    this.edit(id, () =>
      this.thumbs.update((all) => {
        delete all[id]
        return all
      }),
    )
  }

  private putMedia(id: string, m: MediaMeta): void {
    this.edit(id, () =>
      this.media.update((all) => {
        all[id] = m
        return all
      }),
    )
  }

  private dropMedia(id: string): void {
    this.edit(id, () =>
      this.media.update((all) => {
        delete all[id]
        return all
      }),
    )
  }

  /** 지운 기록이 있어 앞에서 끝난 줄 알았던 일이 되살아날 수 있다: 처음부터 다시 훑는다 */
  private resetCursors(): void {
    this.cursors = [0, 0, 0, 0]
  }

  /** 규칙 하나의 다음 대상: 위치부터 훑어 처음 맞는 것 (맞는 것 앞은 끝난 것이니 위치를 거기까지 옮겨 둔다) */
  private firstOf(rule: number, match: (t: MediaTarget) => boolean): MediaTarget | null {
    let i = this.cursors[rule]
    // 파일이 없어 대상에서 뺀 것(targets에 더는 없거나 다른 객체)은 건너뛴다
    while (i < this.order.length && !(this.targets.get(this.order[i].id) === this.order[i] && match(this.order[i]))) i++
    this.cursors[rule] = i
    return this.order[i] ?? null
  }

  /** 다음 할 일: 요청한 것 → 영상 정보(썸네일이 필요 없는 것) → 썸네일(정보도 함께) → 못 읽었던 것 한 번 더 */
  private next(urgentOnly: boolean): MediaTarget | null {
    while (this.urgent.length) {
      const t = this.targets.get(this.urgent.shift()!)
      if (t && (this.needsThumb(t) || this.needsProbe(t))) return t
    }
    if (urgentOnly) return null
    return (
      this.firstOf(0, (t) => !t.thumb && this.needsProbe(t)) ??
      this.firstOf(1, (t) => this.needsThumb(t)) ??
      // 영상 정보를 따로 남기기 전에 썸네일만 만든 영상 (품번 없는 영상의 해상도)
      this.firstOf(2, (t) => this.needsProbe(t)) ??
      // 못 읽었던 것 (잠든 외장하드가 그새 깼을 수 있다)
      this.firstOf(3, (t) => this.retryable(t))
    )
  }

  private removeTarget(id: string): void {
    const t = this.targets.get(id)
    if (!t) return
    this.tally(t, -1)
    this.targets.delete(id)
  }

  /** 결과를 기록으로 남기고 화면에 알린다 */
  private saveMedia(t: MediaTarget, info: ProbeInfo): void {
    const m: MediaMeta = { d: info.duration, w: info.width, h: info.height, v: info.codec, size: t.size, mtime: t.mtime }
    this.putMedia(t.id, m)
    this.onMedia(t.id, m)
  }

  private kick(urgent = false): void {
    const { signal } = this.stopping
    if (this.running || signal.aborted) return
    const ffmpeg = this.ffmpeg()
    if (!ffmpeg) return
    this.running = true
    void (async () => {
      try {
        for (let t = this.next(urgent || this.paused); t; t = this.next(this.paused)) {
          if (!this.targets.has(t.id) || !fs.existsSync(t.file)) {
            // 드라이브가 빠졌거나 파일이 옮겨졌다: 실패로 적지 않고 이번에는 건너뛴다
            this.removeTarget(t.id)
            continue
          }
          // 못 읽은 결과(시간 초과·예외·입력을 열지 못함)는 기록하지 않는다: 기록하면 크기·날짜가 같은 동안 다시 읽지 않아 영영 빈칸이 된다
          let lost: boolean
          if (this.wantsThumb(t)) {
            let r: { ok: boolean; info: ProbeInfo }
            try {
              r = await this.make(ffmpeg, t.file, this.file(t.id), { signal })
            } catch {
              r = { ok: false, info: lostInfo() }
            }
            // 끄면서 죽인 결과는 실패로도 남기지 않는다 (다음에 켜면 다시 읽는다)
            if (signal.aborted) break
            lost = !!r.info.failed
            // 파일을 못 읽어 못 만든 썸네일은 남기지 않는다 (장면이 깨져 못 만든 것은 지금처럼 실패로 남기고 "실패한 것 다시"로)
            if (r.ok || !lost) {
              const h = r.ok && this.hasher ? this.hashOf(t.id) : undefined
              if (h) this.hashedNew = true
              this.putThumb(t.id, { d: r.info.duration, ok: r.ok, at: Date.now(), ...(h !== undefined ? { h } : {}) })
            }
            if (!lost) this.saveMedia(t, r.info)
            if (r.ok) this.onThumb(t.id)
          } else {
            let info: ProbeInfo
            try {
              info = await this.probe(ffmpeg, t.file, { signal })
            } catch {
              info = lostInfo()
            }
            if (signal.aborted) break
            lost = !!info.failed
            if (!lost) this.saveMedia(t, info)
          }
          this.markUnread(t, lost)
          // 읽는 동안 대상 목록이 바뀌었으면 이 결과가 새 대상의 기록을 덮었을 수 있다 (끝난 일이 되살아날 수 있으니 처음부터 다시 훑는다)
          if (this.targets.get(t.id) !== t) this.resetCursors()
          this.onChange()
        }
      } finally {
        this.running = false
        this.onChange()
        if (this.hashedNew) {
          this.hashedNew = false
          this.onHashed?.()
        }
      }
    })()
  }

  /**
   * 앱을 끌 때: 지금 도는 ffmpeg를 죽이고 멈춘다 (기다리면 끈 뒤에도 외장하드 파일을 30초~1분 붙잡는다). 죽인 결과는 기록하지 않는다.
   * 다시 돌지 않는다 (기록 내리기 flush는 그대로 된다).
   */
  stop(): void {
    this.stopping.abort()
    this.targets.clear()
    this.order = []
    this.counts = { thumbTotal: 0, thumbDone: 0, probed: 0 }
    this.resetCursors()
    this.urgent = []
  }

  /**
   * 사람이 한 일로 기록을 고친 뒤: 곧(0.3초) 저장하게 한다. 썸네일 jpg는 디스크에서 바로 옮기거나 지우는데 기록(thumbs.json·media.json)을
   * 3초 뒤에 쓰면 그 사이 비정상 종료 때 지운·옮긴 영상의 기록이 옛 모습으로 되살아난다. flush()를 바로 부르면 옮기기 100개가 큰 파일을
   * 100번 fsync하므로 부르지 않는다 (saveSoon은 타이머를 당기기만 해서 모아 쓴다). ffmpeg 결과는 지금처럼 3초에 모은다.
   */
  private saveSoon(): void {
    this.thumbs.saveSoon()
    this.media.saveSoon()
  }

  /** 이름을 바꿔 번호가 바뀐 파일: 영상 정보·썸네일을 새 번호로 옮긴다 (파일을 다시 읽지 않게. 이름을 바꿔도 크기·날짜는 그대로다) */
  rename(from: string, to: string): void {
    if (from === to) return
    this.resetCursors()
    const m = this.media.get()[from]
    if (m) {
      this.putMedia(to, m)
      this.dropMedia(from)
    }
    this.moveThumb(from, to)
    this.saveSoon()
  }

  private moveThumb(from: string, to: string): void {
    const t = this.thumbs.get()[from]
    if (!t) return
    try {
      if (fs.existsSync(this.file(from))) fs.renameSync(this.file(from), this.file(to))
    } catch {
      return // 썸네일 파일을 못 옮기면 새 번호로 다시 만든다
    }
    this.putThumb(to, t)
    this.dropThumb(from)
  }

  /**
   * 대표 장면 바꾸기 (소유자가 누를 때만): 길이의 fraction 지점 장면으로 썸네일 jpg만 바꾼다.
   * 중복 찾기의 dHash는 처음 장면의 것을 지킨다 (아직 없으면 바꾸기 전 그림으로 먼저 만든다). 못 만들면 원래 그림을 그대로 둔다.
   */
  async pickThumb(id: string, file: string, fraction: number): Promise<boolean> {
    const ffmpeg = this.ffmpeg()
    if (!ffmpeg) throw new Error('ffmpeg가 없어 장면을 만들 수 없습니다')
    const { signal } = this.stopping
    if (signal.aborted) return false
    const t = this.thumbs.get()[id]
    const d = t?.d ?? this.media.get()[id]?.d ?? null
    if (!d) throw new Error('영상 길이를 아직 모릅니다. 썸네일이 만들어진 뒤에 다시 해 보세요')
    const h = t?.ok ? (t.h !== undefined ? t.h : this.hashOf(id)) : undefined
    const ok = await this.grab(ffmpeg, file, this.file(id), Math.max(1, d * fraction), { signal })
    if (!ok || signal.aborted) return false
    this.putThumb(id, { d, ok: true, at: Date.now(), ...(h !== undefined ? { h } : {}), p: fraction })
    this.saveSoon()
    this.onThumb(id)
    return true
  }

  /** 휴지통으로 보낸 파일의 영상 정보·썸네일을 지운다 (같은 번호를 새 파일이 이어받을 수 있어서) */
  forget(id: string): void {
    this.resetCursors()
    this.unread.delete(id)
    try {
      if (this.media.get()[id]) this.dropMedia(id)
      if (!this.thumbs.get()[id]) return
      fs.rmSync(this.file(id), { force: true })
      this.dropThumb(id)
    } finally {
      this.saveSoon()
    }
  }

  /**
   * "실패한 것 다시": 만들지 못한 썸네일 기록을 지우고, 이번 실행에서 못 읽은 것과 값이 모두 빈 영상 정보 기록도 다시 읽게 한다
   * (빈 기록은 예전 판이 못 읽은 결과를 그대로 남긴 것일 수 있다. 진짜로 정보가 없는 파일이면 한 번 더 읽고 같은 기록이 된다)
   */
  retryFailed(): void {
    const all = this.thumbs.get()
    for (const id of Object.keys(all)) if (!all[id].ok) this.dropThumb(id)
    const media = this.media.get()
    for (const id of Object.keys(media)) {
      const m = media[id]
      if (m.d === null && m.w === null && m.h === null && m.v === null) this.dropMedia(id)
    }
    this.unread.clear()
    this.resetCursors()
    this.saveSoon()
    this.kick()
  }

  flush(): void {
    this.thumbs.flush()
    this.media.flush()
  }
}
