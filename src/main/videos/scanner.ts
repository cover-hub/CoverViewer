// 영상 폴더 훑기: 훑을 폴더를 모아 워커에서 차례로 훑고, 드라이브가 꽂히거나 qBittorrent가 다 받은 영상을 넣으면 다시 훑는다.
// 훑은 뒤에는 옮긴 파일의 정한 품번을 따라 옮기고, 처음 본 영상은 "새로 들어옴"으로 알린다.
import path from 'node:path'
import type { Worker } from 'node:worker_threads'
import type { VideoFile, VideosAdded } from '@shared/videoTypes'
import { logError } from '../appLog'
import { FailureLog } from '../failureLog'
import { RestartLimit, WorkerClient, type WorkerExit } from '../workerClient'
import { carryAssigned, markMovedRenames, stampFirstSeen } from './carry'
import { kindOf, openCatalogReader, type CatalogFile } from './catalogReader'
import type { VideoMedia } from './media'
import type { QbitPaths } from './qbit'
import { assignedPart, fileKey, type RootScan, type ScanRoot } from './scan'
import type { VideoStore } from './store'
import { SaveWatcher } from './watch'

export interface VideoScannerDeps {
  store: VideoStore
  media: VideoMedia
  catalog: CatalogFile
  createWorker: () => Worker
  qbit: () => QbitPaths
  /** 목록이 바뀜 (화면에 새 목록을 보낸다) */
  changed: () => void
  /** 지금 상태를 바로 보낸다 */
  emitStatus: () => void
  /** 새로 들어온 영상 알림 */
  emitAdded?: (a: VideosAdded) => void
  /** qBittorrent 저장 폴더 지켜보기의 기다리는 시간 (검증에서 줄인다) */
  watchDelays?: { debounceMs: number; stableMs: number }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class VideoScanner {
  scanning = false
  message = ''
  private worker: WorkerClient
  /** 훑기 워커를 스스로 죽은 뒤 다시 띄운 때 (1분에 3번까지) */
  private restarts = new RestartLimit()
  /** 훑기 실패가 이어질 때 app.log에 남기는 제한 (연속 실패는 첫 번과 10번마다. 훑기가 성공하면 처음부터) */
  private failures = new FailureLog()
  private queued = new Set<string>()
  private running: Promise<void> | null = null
  /** 훑는 도중 훑기 워커가 스스로 죽어 새 워커가 떴다: 끝난 뒤 다시 넣어 둔 폴더를 이어서 훑는다 (runScans가 켜고 start가 끈다) */
  private rescan = false
  /** 지금 워커가 폴더를 읽는 중 (그 결과를 기다리는 동안) */
  private inFlight: Promise<unknown> | null = null
  /** 파일을 옮기는 동안 훑기를 멈춘 수 (hold) */
  private holds = 0
  private onRelease: (() => void)[] = []
  private timer: NodeJS.Timeout | null = null
  /** qBittorrent 저장 폴더 (등록한 영상 폴더 안에 있을 때만) */
  private watcher: SaveWatcher
  /** 화면이 아직 가져가지 않은 새 영상 알림 (켜자마자 훑으면 창이 뜨기 전에 끝난다) */
  private pendingAdded: VideosAdded | null = null

  constructor(private deps: VideoScannerDeps) {
    this.worker = this.spawn()
    this.watcher = new SaveWatcher({ temp: () => deps.qbit().temp, onSettled: (dir) => this.saveSettled(dir), ...deps.watchDelays })
  }

  private spawn(): WorkerClient {
    const client = new WorkerClient(this.deps.createWorker())
    client.onExit = (exit) => this.workerExited(client, exit)
    return client
  }

  /** 훑기 워커가 끝났다. 스스로 죽은 것이면 다시 띄운다 (도는 중이던 훑기는 실패하고 다음 훑기부터 새 워커). terminate로 끈 것은 그대로 둔다. */
  private workerExited(client: WorkerClient, exit: WorkerExit): void {
    if (client === this.worker && !exit.terminated) this.restart(exit.error)
  }

  /** 한도(1분에 3번) 안이면 훑기 워커를 새로 띄운다. 넘었으면 기록하고 그대로 둔다 (훑기는 바로 오류로 끝난다). */
  private restart(why: unknown): void {
    if (!this.restarts.take()) {
      logError('훑기 워커를 더 띄우지 않습니다', why)
      return
    }
    logError('훑기 워커가 끝나 다시 띄웁니다', why)
    try {
      this.worker = this.spawn()
    } catch (e) {
      logError('훑기 워커를 띄우지 못했습니다', e)
    }
  }

  /** 15초마다 드라이브가 꽂혔는지 본다 */
  startDriveTimer(): void {
    this.timer = setInterval(() => void this.checkDrives(false), 15_000)
    this.timer.unref?.()
  }

  /** 드라이브 확인. focus면(창으로 돌아옴) 오래전에 훑은 폴더도 다시 훑는다. */
  async checkDrives(focus: boolean): Promise<void> {
    const { store } = this.deps
    const { changed, arrived } = store.locateAll()
    if (changed) {
      this.deps.changed()
      this.deps.media.updateTargets()
    }
    this.updateWatcher()
    const { staleRescan, staleMinutes } = store.state.get().options
    const stale =
      focus && staleRescan
        ? store.state
            .get()
            .roots.filter((r) => store.current.get(r.id) && (!r.lastScan || Date.now() - r.lastScan > staleMinutes * 60_000))
            .map((r) => r.id)
        : []
    const ids = [...new Set([...arrived, ...stale])]
    if (ids.length) await this.scan(ids)
  }

  /**
   * 파일을 옮기는 동안 훑기를 멈춘다 (옮기는 중간 모습이 목록에 들어가지 않게). 읽는 중인 훑기는 끝까지 기다린다.
   * 돌려준 함수를 부르면 다시 훑는다.
   */
  async hold(): Promise<() => void> {
    this.holds++
    while (this.inFlight) await this.inFlight.catch(() => 0)
    let done = false
    return () => {
      if (done) return
      done = true
      this.holds--
      if (!this.holds) for (const f of this.onRelease.splice(0)) f()
    }
  }

  private released(): Promise<void> {
    return this.holds ? new Promise((r) => this.onRelease.push(r)) : Promise.resolve()
  }

  /** 폴더를 훑는다 (없으면 전부). 이미 훑는 중이면 끝난 뒤에 이어서 한다. */
  scan(ids?: string[]): Promise<void> {
    for (const id of ids ?? this.deps.store.state.get().roots.map((r) => r.id)) this.queued.add(id)
    return this.start()
  }

  /** 큐의 폴더를 훑는 실행을 시작한다 (이미 돌고 있으면 그것). */
  private start(): Promise<void> {
    if (!this.running) {
      this.running = this.runScans().finally(() => {
        this.running = null
        // 훑는 도중 워커가 죽어 runScans가 폴더를 큐에 다시 넣었으면 (running을 비운 지금이어야 새 실행이 시작된다) 새 워커로 이어서 훑는다
        if (this.rescan) {
          this.rescan = false
          void this.start()
        }
      })
    }
    return this.running
  }

  private async runScans(): Promise<void> {
    const { store } = this.deps
    try {
      while (this.queued.size) {
        // 작품 데이터를 바꾸는 중에는 (파일 이름을 바꿔야 하므로) 열지 않고 기다린다.
        while (this.deps.catalog.busy) await sleep(3000)
        await this.released()
        const ids = [...this.queued]
        this.queued.clear()
        store.locateAll()
        const state = store.state.get()
        const roots: ScanRoot[] = state.roots
          .filter((r) => ids.includes(r.id) && store.current.get(r.id))
          .map((r) => ({ id: r.id, path: store.current.get(r.id)!, rules: r.rules }))
        if (!roots.length) continue
        this.scanning = true
        this.message = `영상 폴더 훑는 중: ${roots.map((r) => state.roots.find((x) => x.id === r.id)?.label).join(', ')}`
        this.deps.emitStatus()
        const temp = this.deps.qbit().temp
        const gens = new Map(roots.map((r) => [r.id, store.gen(r.id)]))
        // 한도에 걸려 멈춘 워커는 한도가 풀렸으면 이번 훑기에서 다시 띄운다
        const ended = this.worker.exit
        if (ended && !ended.terminated) this.restart(ended.error)
        const worker = this.worker
        const call = worker.call<RootScan[]>('scan', roots, { assigned: state.assigned, skipDirs: temp ? [temp] : [] }, this.deps.catalog.isReady ? this.deps.catalog.dbFile : null)
        this.inFlight = call
        let all: RootScan[]
        try {
          all = await call
        } catch (e) {
          // 워커가 스스로 죽었고 새 워커가 실제로 떴으면 (한도에 걸려 못 띄웠으면 this.worker는 죽은 그대로다) 이번 폴더들을 다시 훑게 한다.
          // 그대로 두면 다음 훑기 계기(드라이브 연결·창 복귀·수동)까지 옛 목록으로 남는다. 특정 폴더가 워커를 계속 죽여도 RestartLimit이 막는다.
          // 상태 글은 아래 catch가 지금처럼 오류로 보인다.
          if (worker.exit && !worker.exit.terminated && this.worker !== worker) {
            for (const r of roots) this.queued.add(r.id)
            this.rescan = true
          }
          throw e
        } finally {
          this.inFlight = null
        }
        // 읽는 동안 앱이 그 폴더의 목록을 직접 고쳤으면 (이름 바꾸기·휴지통·정리) 그 결과는 옛 모습이라 버리고 다시 훑는다
        const results = all.filter((r) => store.gen(r.id) === gens.get(r.id))
        for (const r of all) if (!results.includes(r)) this.queued.add(r.id)
        if (!results.length) continue
        // 폴더를 모두 읽었다. 정보를 못 읽은 파일이 있어도 된다: 손상된 파일 하나가 늘 실패해도 폴더 전체를 자꾸 다시 훑거나
        // 옮긴 파일의 품번 잇기가 멈추지 않게. 못 읽은 파일은 아래의 지난 항목(retained)과 unread로 지킨다
        const listed = results.filter((r) => r.ok && !r.failedDirs?.length)
        const unread = new Set(results.flatMap((r) => (r.failedFiles ?? []).map((rel) => fileKey(r.id, rel))))
        const now = Date.now()
        // 처음 본 파일 표시 (폴더를 처음 훑을 때·옮기거나 복사한 파일은 새것으로 치지 않는다)
        const prev = store.index.get()
        let added: VideoFile[] = []
        store.index.update((idx) => {
          const next = { ...idx }
          for (const r of results) {
            if (!r.ok) continue
            const failed = (r.failedDirs ?? []).map((dir) => dir.toLowerCase() + path.sep)
            const failedFiles = new Set((r.failedFiles ?? []).map((rel) => rel.toLowerCase()))
            const retained = (prev[r.id] ?? []).filter((file) => failedFiles.has(file.rel.toLowerCase()) || failed.some((dir) => file.rel.toLowerCase().startsWith(dir)))
            const foundIds = new Set(r.files.map((file) => file.id))
            const files = r.files.concat(retained.filter((file) => !foundIds.has(file.id)))
            const stamped = stampFirstSeen(prev, r.id, files, now)
            next[r.id] = stamped.files
            added = added.concat(stamped.added)
          }
          return next
        })
        store.state.update((s) => ({
          ...s,
          roots: s.roots.map((root) => {
            const r = results.find((x) => x.id === root.id)
            return r ? { ...root, lastScan: listed.includes(r) ? now : root.lastScan, error: r.error } : root
          }),
        }))
        this.carryMoved(new Set(listed.map((r) => r.id)), unread)
        const files = results.reduce((a, r) => a + r.files.length, 0)
        const secs = Math.max(...results.map((r) => r.ms)) / 1000
        this.message = `영상 ${files.toLocaleString()}개를 훑었습니다 (${secs.toFixed(1)}초)`
        const errors = results.filter((r) => r.error)
        if (errors.length) {
          this.message += ` · ${errors.map((r) => r.error).join(' / ')}`
          this.failures.fail('훑기 일부 실패', this.message)
        } else this.failures.ok()
        this.deps.changed()
        this.deps.media.updateTargets()
        if (added.length) this.announce(added)
      }
    } catch (e) {
      this.message = `훑지 못했습니다: ${e instanceof Error ? e.message : String(e)}`
      // 상태 글은 다음 훑기가 덮으므로 배포판(콘솔이 안 보임)에서는 app.log에도 남긴다. 앱을 끄느라 우리가 워커를 끈 것은 실패가 아니라서 남기지 않는다.
      if (!this.worker.exit?.terminated) this.failures.fail('훑기 실패', e)
    } finally {
      this.scanning = false
      this.deps.emitStatus()
    }
  }

  /**
   * 훑은 뒤: 경로가 사라진 "정한 품번"을 이름·크기가 같은 새 파일로 옮기고 (파일을 옮긴 경우),
   * 바꾼 이름이 사라진 이름 바꾸기 기록은 "옮겨짐"으로 표시한다. unread: 있는데 정보를 못 읽은 파일의 열쇠 (사라진 것이 아니다)
   */
  private carryMoved(scanned: Set<string>, unread: ReadonlySet<string>): void {
    if (!scanned.size) return
    const { store } = this.deps
    const index = store.index.get()
    const all = Object.values(index).flat()
    const s = store.state.get()
    const { assigned, moved } = carryAssigned(s.assigned, scanned, all, unread)
    const renames = markMovedRenames(s.renames, scanned, all, unread)
    if (assigned !== s.assigned || renames !== s.renames) store.state.update((x) => ({ ...x, assigned, renames }))
    if (!moved.length) return
    const reader = openCatalogReader(this.deps.catalog)
    try {
      const targets = new Map(moved.map(([, to]) => [to, assigned[to]]))
      store.index.update((idx) => {
        const next = { ...idx }
        for (const [rootId, files] of Object.entries(idx)) {
          if (!files.some((f) => targets.has(fileKey(rootId, f.rel)))) continue
          next[rootId] = files.map((f) => {
            const key = fileKey(rootId, f.rel)
            if (!targets.has(key)) return f
            const entry = targets.get(key)!
            const code = entry.code
            return { ...f, kind: kindOf(code, reader), code, how: 'assigned' as const, part: assignedPart(f.name, code, entry.part), review: null }
          })
        }
        return next
      })
    } finally {
      reader?.close()
    }
  }

  // ---------- 새로 들어온 영상 ----------

  /** 새 영상 알림: 품번(없으면 파일 이름) 몇 개와 수. 품번은 옮긴 파일의 정한 품번까지 붙은 뒤의 목록에서 읽는다. */
  private announce(added: VideoFile[]): void {
    const ids = new Set(added.map((f) => f.id))
    const files = Object.values(this.deps.store.index.get())
      .flat()
      .filter((f) => ids.has(f.id))
    const label = (f: VideoFile) => (f.kind !== 'none' && f.code ? f.code : null)
    // 품번이 있는 것 먼저
    const names = [...new Set([...files.map(label).filter((x): x is string => !!x), ...files.filter((f) => !label(f)).map((f) => f.name)])]
    const prev = this.pendingAdded
    this.pendingAdded = { count: (prev?.count ?? 0) + files.length, names: [...new Set([...names, ...(prev?.names ?? [])])].slice(0, 5) }
    this.deps.emitAdded?.(this.pendingAdded)
  }

  /** 새 영상 알림을 가져간다 (화면이 알림을 받거나 처음 뜰 때). 같은 알림을 두 번 보이지 않게 비운다. */
  takeAdded(): VideosAdded | null {
    const a = this.pendingAdded
    this.pendingAdded = null
    return a
  }

  /** qBittorrent 저장 폴더가 등록한 영상 폴더 안에 있으면 지켜본다 (다 받은 영상이 들어오면 그 폴더를 다시 훑는다) */
  updateWatcher(): void {
    const save = this.deps.qbit().save
    const inRoot = !!save && this.deps.store.rootsContaining(save).length > 0
    this.watcher.watch(inRoot ? save : null)
  }

  private saveSettled(dir: string): void {
    const ids = this.deps.store.rootsContaining(dir)
    if (ids.length) void this.scan(ids)
  }

  /** 드라이브 확인·저장 폴더 지켜보기를 멈춘다 */
  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.watcher.close()
  }

  terminate(): Promise<number> {
    return this.worker.terminate()
  }
}
