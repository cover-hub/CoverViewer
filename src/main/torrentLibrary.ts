// 토렌트 파일은 읽기만 한다. 정상 결과만 앱의 캐시에 남기고 실패하면 지난 결과를 유지한다.
import path from 'node:path'
import { EMPTY_TORRENTS, type TorrentSnapshot, type TorrentState, type TorrentStatus } from '@shared/torrents'
import type { JsonStore } from './jsonStore'
import { scanTorrents } from './torrents'

export interface TorrentLibraryDeps {
  store: JsonStore<TorrentState>
  folder(): string
  saveFolder(folder: string): void
  emit(status: TorrentStatus): void
  scan?: (folder: string) => Promise<TorrentSnapshot>
}

export class TorrentLibrary {
  private busy = false
  private error: string | null = null
  private closed = false

  constructor(private deps: TorrentLibraryDeps) {}

  status(): TorrentStatus {
    const folder = this.deps.folder()
    const saved = this.deps.store.get()
    return { ...(folder && saved.folder === folder ? saved.snapshot : EMPTY_TORRENTS), folder, error: this.error, busy: this.busy }
  }

  async choose(folder: string): Promise<TorrentStatus> {
    if (!path.isAbsolute(folder)) throw new Error('토렌트 폴더는 절대 경로여야 합니다')
    return this.read(folder, true)
  }

  async refresh(): Promise<TorrentStatus> {
    const folder = this.deps.folder()
    return folder ? this.read(folder, false) : this.status()
  }

  clear(): TorrentStatus {
    this.requireIdle()
    this.deps.saveFolder('')
    this.deps.store.set({ folder: '', snapshot: EMPTY_TORRENTS })
    this.error = null
    this.deps.emit(this.status())
    return this.status()
  }

  close(): void {
    this.closed = true
  }

  private requireIdle(): void {
    if (this.closed) throw new Error('앱을 끄는 중입니다')
    if (this.busy) throw new Error('토렌트 폴더를 읽는 중입니다')
  }

  private async read(folder: string, choose: boolean): Promise<TorrentStatus> {
    this.requireIdle()
    this.busy = true
    this.error = null
    this.deps.emit(this.status())
    try {
      const snapshot = await (this.deps.scan ?? scanTorrents)(folder)
      // 끄는 중이거나 읽는 동안 설정이 달라졌으면 옛 결과를 저장하지 않는다.
      if (!this.closed && (choose || this.deps.folder() === folder)) {
        if (choose) this.deps.saveFolder(folder)
        this.deps.store.set({ folder, snapshot })
      }
    } catch (e) {
      if (!this.closed) this.error = `토렌트 폴더를 읽지 못했습니다 (${folder}): ${e instanceof Error ? e.message : String(e)}`
    } finally {
      this.busy = false
      if (!this.closed) this.deps.emit(this.status())
    }
    return this.status()
  }
}
