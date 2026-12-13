// 영상 정보·장면 썸네일 대기열(MediaQueue)을 목록에 맞춘다: 무엇을 읽을지 정하고, 새로 읽은 정보는 모아서 화면에 보낸다.
import fs from 'node:fs'
import path from 'node:path'
import { isNonDmmCode } from '@shared/videoNames'
import type { MediaInfoLite, VideoStatus } from '@shared/videoTypes'
import { MediaQueue, type MediaMeta, type MediaTarget, type ThumbMeta } from './thumbs'
import type { VideoStore } from './store'

export interface VideoMediaHooks {
  /** ffmpeg 찾기 */
  findFfmpeg: () => string | null
  /** 진행 상태가 바뀜 */
  onProgress: () => void
  onThumb: (id: string, duration: number | null) => void
  /** 새로 읽은 영상 정보 (2초마다 모아서) */
  onMedia?: (batch: Record<string, MediaInfoLite>) => void
  /** 썸네일 jpg → dHash (품번 없는 영상의 중복 찾기. 없으면 만들지 않는다) */
  hash?: (jpg: string) => string | null
  /** 새 dHash가 생김 (목록을 다시 보낸다) */
  onHashes?: () => void
}

export class VideoMedia {
  private queue: MediaQueue
  private ffmpeg: string | null
  /** 영상 정보가 새로 들어오면 2초마다 모아서 화면에 보낸다 (파일마다 보내면 화면이 자주 다시 그려진다) */
  private batch: Record<string, MediaInfoLite> = {}
  private batchTimer: NodeJS.Timeout | null = null
  /** 예전 썸네일의 dHash를 조금씩 만드는 타이머 */
  private hashTimer: NodeJS.Timeout | null = null

  /** dir: data\videos\thumbs */
  constructor(
    private store: VideoStore,
    dir: string,
    private hooks: VideoMediaHooks,
  ) {
    this.ffmpeg = hooks.findFfmpeg()
    this.queue = new MediaQueue(
      dir,
      () => this.ffmpeg,
      () => hooks.onProgress(),
      (id) => hooks.onThumb(id, this.queue.info(id)?.d ?? null),
      (id, m) => this.arrived(id, m),
    )
    this.queue.setPaused(store.state.get().thumbsPaused)
    if (hooks.hash) {
      this.queue.setHasher(hooks.hash, () => hooks.onHashes?.())
      // 예전 썸네일(dHash 없음)은 켠 뒤 잠시 있다가 조금씩 (1,500개에 몇 초, 한 번만 하고 thumbs.json에 남는다)
      this.hashTimer = setTimeout(() => this.hashBackfill(false), 5000)
    }
  }

  private hashBackfill(any: boolean): void {
    const n = this.queue.hashMissing(10)
    if (n) {
      this.hashTimer = setTimeout(() => this.hashBackfill(true), 50)
      return
    }
    this.hashTimer = null
    if (any) this.hooks.onHashes?.()
  }

  status(): VideoStatus['thumbs'] {
    return { ffmpeg: this.ffmpeg, ...this.queue.status() }
  }

  info(id: string): ThumbMeta | null {
    return this.queue.info(id)
  }

  mediaOf(id: string, size: number, mtime: number): MediaMeta | null {
    return this.queue.mediaOf(id, size, mtime)
  }

  /** 영상 정보는 모든 영상, 장면 썸네일은 표지가 없는 영상 (품번 없음·FC2 등) */
  updateTargets(): void {
    const targets: MediaTarget[] = []
    const index = this.store.index.get()
    for (const r of this.store.state.get().roots) {
      const base = this.store.current.get(r.id)
      if (!base) continue
      for (const f of index[r.id] ?? []) {
        const thumb = !(f.kind === 'catalog' || (f.kind === 'outside' && !isNonDmmCode(f.code)))
        let file = path.join(base, f.rel)
        if (f.dvd) {
          // IFO는 ffmpeg가 못 읽으므로 본편의 첫 VOB를 쓴다
          try {
            const dir = path.dirname(file)
            const vob = fs.readdirSync(dir).find((n) => /^VTS_\d\d_1\.VOB$/i.test(n))
            if (vob) file = path.join(dir, vob)
          } catch {
            continue
          }
        }
        targets.push({ id: f.id, file, size: f.size, mtime: f.mtime, thumb })
      }
    }
    this.queue.setTargets(targets)
  }

  private arrived(id: string, m: MediaMeta): void {
    this.batch[id] = { w: m.w, h: m.h, d: m.d, v: m.v }
    if (this.batchTimer) return
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null
      const batch = this.batch
      this.batch = {}
      this.hooks.onMedia?.(batch)
    }, 2000)
  }

  request(ids: string[]): void {
    this.queue.request(ids)
  }

  setPaused(paused: boolean): void {
    this.store.state.update((s) => ({ ...s, thumbsPaused: paused }))
    this.queue.setPaused(paused)
  }

  retry(): void {
    this.ffmpeg = this.hooks.findFfmpeg()
    this.queue.retryFailed()
  }

  /** 이름을 바꿔 번호가 바뀐 파일의 영상 정보·썸네일을 옮긴다 */
  rename(from: string, to: string): void {
    this.queue.rename(from, to)
  }

  /** 대표 장면 바꾸기: 길이의 fraction 지점으로 썸네일만 바꾼다 (dHash는 그대로) */
  pickThumb(id: string, file: string, fraction: number): Promise<boolean> {
    this.ffmpeg ??= this.hooks.findFfmpeg()
    return this.queue.pickThumb(id, file, fraction)
  }

  /** 휴지통으로 보낸 파일의 영상 정보·썸네일을 지운다 */
  forget(id: string): void {
    this.queue.forget(id)
  }

  /**
   * 썸네일 jpg (없으면 null). 화면이 쪽마다 수십 개를 한꺼번에 요청하므로 메인 스레드에서 동기로 읽지 않는다
   * (캐시가 빈 디스크에서 100개를 동기로 읽으면 그동안 창이 멎는다: 리눅스 가상 디스크에서 11~29ms, HDD·OneDrive 자리 표시 파일이면 더 길 것이다)
   */
  async thumbData(id: string): Promise<Buffer | null> {
    if (!/^[0-9a-f]{12}$/.test(id)) return null
    try {
      return await fs.promises.readFile(this.queue.file(id))
    } catch {
      return null
    }
  }

  flush(): void {
    this.queue.flush()
  }

  stop(): void {
    if (this.hashTimer) clearTimeout(this.hashTimer)
    this.hashTimer = null
    this.queue.stop()
  }
}
