// qBittorrent 저장 폴더 지켜보기: 다 받은 영상이 들어오면 크기가 더 늘지 않을 때까지 기다렸다가 알린다 (그러면 그 영상 폴더를 다시 훑는다).
// 받는 중 폴더와 받는 중 파일(.!qB 등)은 보지 않는다. 파일 내용은 열지 않고 이름·크기만 본다.
import fs from 'node:fs'
import path from 'node:path'
import { PARTIAL_EXT, VIDEO_EXT } from '@shared/videoNames'
import { isInside } from './qbit'

export interface SaveWatcherOptions {
  /** 받는 중 폴더 (보지 않는다) */
  temp: () => string | null
  /** 영상이 들어와 크기가 멈췄다 */
  onSettled: (dir: string) => void
  /** 마지막 변화 뒤 기다리는 시간 */
  debounceMs?: number
  /** 크기가 멈췄는지 두 번 재는 사이 */
  stableMs?: number
}

/**
 * 폴더 안 영상 파일 수와 크기 합 (받는 중 폴더·파일 빼고). 크기가 멈췄는지 볼 때 쓴다.
 * 저장 폴더가 크면(폴더 수천 개) 한 번에 수백 ms~초가 걸려 메인 스레드에서 동기로 읽으면 그동안 창이 멎는다.
 * 그래서 폴더·파일 하나씩 비동기로 읽는다 (읽는 사이사이 다른 일이 돈다). 세는 규칙은 예전 동기 판과 같다.
 */
export async function videoSignature(dir: string, temp: string | null): Promise<string> {
  let count = 0
  let bytes = 0
  const walk = async (abs: string, depth: number): Promise<void> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = path.join(abs, e.name)
      if (e.isDirectory()) {
        if (depth < 6 && !(temp && (isInside(p, temp) || path.resolve(p).toLowerCase() === path.resolve(temp).toLowerCase()))) await walk(p, depth + 1)
      } else if (VIDEO_EXT.test(e.name) && !PARTIAL_EXT.test(e.name)) {
        try {
          bytes += (await fs.promises.stat(p)).size
          count++
        } catch {
          // 그새 옮겨짐
        }
      }
    }
  }
  await walk(dir, 0)
  return `${count}:${bytes}`
}

export class SaveWatcher {
  private watcher: fs.FSWatcher | null = null
  private dir: string | null = null
  private timer: NodeJS.Timeout | null = null
  private debounceMs: number
  private stableMs: number

  constructor(private opts: SaveWatcherOptions) {
    this.debounceMs = opts.debounceMs ?? 10_000
    this.stableMs = opts.stableMs ?? 5_000
  }

  get watching(): string | null {
    return this.dir
  }

  /** dir을 지켜본다 (바뀌었을 때만 다시 건다). null이면 끈다. */
  watch(dir: string | null): void {
    const next = dir ? path.resolve(dir) : null
    if (next && this.watcher && this.dir && next.toLowerCase() === this.dir.toLowerCase()) return
    this.close()
    if (!next) return
    try {
      this.watcher = fs.watch(next, { recursive: true, persistent: false }, (_ev, name) => this.onEvent(name ? String(name) : null))
      this.watcher.on('error', () => this.close())
      this.dir = next
    } catch {
      // 폴더가 없거나 지켜볼 수 없음: 다음 드라이브 확인 때 다시 해 본다
      this.watcher = null
      this.dir = null
    }
  }

  private onEvent(name: string | null): void {
    if (!this.dir) return
    if (name) {
      const abs = path.join(this.dir, name)
      const temp = this.opts.temp()
      if (temp && (isInside(abs, temp) || path.resolve(abs).toLowerCase() === path.resolve(temp).toLowerCase())) return
      // 영상 파일만 본다 (폴더가 생기면 그 안의 영상 파일 알림도 따로 온다)
      if (!VIDEO_EXT.test(name) || PARTIAL_EXT.test(name)) return
    }
    this.schedule(this.debounceMs)
  }

  private schedule(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.settle(), ms)
    this.timer.unref?.()
  }

  /** 크기가 멈출 때까지 기다린다 (복사·옮기기가 끝나야 해상도도 읽을 수 있다) */
  private async settle(): Promise<void> {
    this.timer = null
    const dir = this.dir
    if (!dir) return
    const temp = this.opts.temp()
    const a = await videoSignature(dir, temp)
    await new Promise((r) => setTimeout(r, this.stableMs))
    if (this.dir !== dir || this.timer) return
    const b = await videoSignature(dir, temp)
    // 읽는 동안 지켜보기를 끄거나(앱 끄기) 폴더가 바뀌었거나, 새 변화가 와서 다시 잴 타이머가 걸렸으면 그쪽에 맡긴다
    if (this.dir !== dir || this.timer) return
    if (b !== a) {
      this.schedule(this.stableMs)
      return
    }
    this.opts.onSettled(dir)
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    try {
      this.watcher?.close()
    } catch {
      // 이미 닫힘
    }
    this.watcher = null
    this.dir = null
  }
}
