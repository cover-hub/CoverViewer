// 재생·공유 중이라 휴지통으로 못 보낸 파일만 저장하고, 파일이 풀리면 기존 휴지통 보내기로 되돌려 보낸다.
import path from 'node:path'
import type { PendingTrashInfo, TrashRequest, TrashResult } from '@shared/videoTypes'
import { FailureLog, WAIT_LOG_EVERY } from '../failureLog'
import type { VideoCtx } from './context'
import { assertNotOpen } from './fileOps'
import { isInside, qbitSavePaths, type QbitPaths } from './qbit'
import { assertRatingLocation, ratingIdentity, rootReady, sameRatingIdentity, TRANSIENT_CODES, type RatingIdentity } from './ratingIdentity'
import type { RatingOperation } from './ratingQueue'
import type { PendingTrash } from './store'
import { trashBusy, trashFiles, type TrashEnv, type TrashItem } from './trash'

interface TrashQueueDeps {
  assertFree(): void
  qbit(): QbitPaths
  qbitConfirm(): boolean
  env(): TrashEnv
  trashItem?: TrashItem
  cancelRating?(id: string): void
  report(entry: RatingOperation): void
}

const RETRY_MS = 5000
/** 이보다 오래된 예약은 실행하지 않는다 (오래 빠져 있던 드라이브를 꽂았을 때 잊고 있던 파일이 휴지통으로 가지 않게) */
export const TRASH_RESERVE_DAYS = 30

export class TrashQueue {
  private timer: NodeJS.Timeout | null = null
  private closed = false
  private started = false
  private retrying = false
  private lastTrashItem: TrashItem | undefined
  /** 지금 휴지통에 넣는 중인 예약 파일 (이때는 취소할 수 없다) */
  private sending: string | null = null
  /** 휴지통으로 보내는 동안(훑기가 끝나기를 기다리는 때 포함) 소유자가 남기려 한 파일: 아직 예약이 없어도 보내지도 예약하지도 않는다 */
  private keptNow: Set<string> | null = null
  private failures = new Map<string, FailureLog>()
  /** 끝난 예약을 치우지 못한 횟수 (기다린 횟수와 따로 센다) */
  private saveFailures = new Map<string, FailureLog>()
  /** 예약 삭제를 저장하지 못했으면 같은 실행에서 그 예약을 다시 수행하지 않는다. */
  private finished = new Set<string>()

  constructor(
    private readonly ctx: VideoCtx,
    private readonly deps: TrashQueueDeps,
  ) {}

  start(): void {
    if (this.closed || this.started) return
    this.started = true
    for (const entry of this.entries()) {
      if (this.expire(entry)) continue
      this.report('info', entry, '지난번 휴지통 예약을 이어 기다립니다')
    }
    this.arm()
  }

  /**
   * 휴지통 보내기를 실행한다. req.queue가 true면 다른 프로그램이 쓰는 파일(EBUSY)을 예약해 두고
   * 파일이 풀리면 자동으로 휴지통으로 보낸다.
   */
  async request(req: TrashRequest, trashItem: TrashItem): Promise<TrashResult> {
    if (this.closed) throw new Error('앱을 닫는 중입니다')
    if (trashBusy()) throw new Error('다른 파일을 휴지통으로 보내는 중입니다')
    this.lastTrashItem = trashItem
    const env = this.deps.env()
    const confirmed = this.deps.qbitConfirm() === false ? { ...req, torrentOk: true } : req
    const ids = new Set(confirmed.ids)
    const kept = (this.keptNow = new Set())
    let result: TrashResult
    try {
      result = await trashFiles(this.ctx, confirmed, trashItem, env, {
        ...(confirmed.queue ? { busy: (identity: RatingIdentity) => this.enqueue(identity, confirmed.torrentOk === true) } : {}),
        stop: (id) => (kept.has(id) ? '보내기 전에 다시 재생하거나 다른 작업을 골라 보내지 않았습니다' : null),
      })
    } finally {
      this.keptNow = null
    }
    // 이번에 즉시 휴지통으로 간 파일이 이전 예약 목록에 있었다면 정리한다.
    if (result.trashed > 0) {
      for (const entry of this.entries()) {
        if (!ids.has(entry.id)) continue
        try {
          this.ctx.store.find(entry.id)
        } catch {
          this.remove(entry)
        }
      }
    }
    this.arm()
    return result
  }

  private enqueue(identity: RatingIdentity, torrentOk: boolean): void {
    if (BigInt(identity.ino) === 0n) throw new Error('파일 번호를 확인할 수 없어 자동 휴지통 보내기를 예약하지 못했습니다. 재생을 마친 뒤 다시 눌러 주세요')
    const { abs } = this.ctx.store.find(identity.id)
    if (!abs) throw new Error('영상 폴더가 연결돼 있지 않습니다')
    assertRatingLocation(identity.rel, abs)
    const qbit = this.deps.qbit()
    const entry: PendingTrash = {
      ...identity,
      at: Date.now(),
      torrentOk,
      qbitSave: qbit.save,
      qbitCategories: [...(qbit.categories ?? [])],
      qbitTemp: qbit.temp,
      qbitConfirm: this.deps.qbitConfirm(),
    }
    const others = this.entries().filter((x) => x.id !== identity.id)
    if (others.length >= 500) throw new Error('휴지통 예약이 500개입니다. 기다리는 작업이 끝난 뒤 다시 눌러 주세요')
    this.save([...others, entry], '휴지통 예약을 저장하지 못했습니다. 파일은 그대로입니다')
    this.ctx.changed()
    this.finished.delete(identity.id)
    this.failures.delete(identity.id)
    this.deps.cancelRating?.(identity.id)
    this.report('info', entry, '다른 프로그램이 쓰고 있어 기다립니다. 파일을 놓으면 휴지통으로 보냅니다')
  }

  /** 화면에 보일 예약 (오래된 것 먼저) */
  list(): PendingTrashInfo[] {
    return this.entries().map((x) => ({ id: x.id, name: path.basename(x.rel), path: path.join(this.ctx.store.current.get(x.root) ?? x.rootPath, x.rel), at: x.at }))
  }

  /**
   * 그 파일들의 예약을 취소하고 취소한 수를 돌려준다. 취소부터 디스크에 내리고, 못 내리면 예외 (예약은 그대로).
   * 소유자가 예약 뒤에 그 파일을 남기려는 뜻을 보인 때(평점·재생·중복 정리·옮기기·이름 바꾸기·자막 만들기)도 부른다.
   * 지금 보내는 중인 파일은 취소할 수 없다: 나머지를 먼저 취소한 뒤 예외로 알린다.
   */
  cancel(ids: string[], why: string): number {
    const pick = new Set(ids)
    if (this.keptNow) for (const id of ids) this.keptNow.add(id)
    const gone = this.entries().filter((x) => pick.has(x.id) && x.id !== this.sending)
    let canceled = 0
    if (gone.length) {
      this.save(
        this.entries().filter((x) => !gone.includes(x)),
        '휴지통 예약 취소를 저장하지 못했습니다. 예약은 그대로입니다',
      )
      for (const entry of gone) {
        this.failures.delete(entry.id)
        // 이미 끝났는데 저장하지 못해 남아 있던 예약은 치우기만 한다 (취소한 것이 아니다)
        if (this.finished.delete(entry.id)) continue
        canceled++
        this.report('info', entry, `휴지통 예약을 취소했습니다 (${why}). 파일은 그대로입니다`)
      }
      this.ctx.changed()
    }
    if (this.sending && pick.has(this.sending))
      throw new Error(
        `지금 휴지통으로 보내는 중인 파일의 예약은 취소하지 못했습니다. 윈도우 휴지통에서 되살릴 수 있습니다${canceled ? ` (나머지 ${canceled}개는 취소했습니다)` : ''}`,
      )
    return canceled
  }

  private expire(entry: PendingTrash): boolean {
    if (Date.now() - entry.at < TRASH_RESERVE_DAYS * 86400_000) return false
    this.finished.add(entry.id)
    this.report('warning', entry, `예약한 지 ${TRASH_RESERVE_DAYS}일이 지나 휴지통 예약을 취소했습니다. 파일은 그대로입니다`)
    this.remove(entry)
    return true
  }

  /** 그 예약이 아직 그대로 있는지 */
  private reserved(entry: PendingTrash): boolean {
    return this.entries().some((x) => x.id === entry.id && x.at === entry.at)
  }

  private entries(): PendingTrash[] {
    return this.ctx.store.state.get().trashQueue
  }

  private save(entries: PendingTrash[], failure: string): void {
    const before = this.entries()
    this.ctx.store.state.update((s) => ({ ...s, trashQueue: entries }))
    if (this.ctx.store.state.flush()) return
    // 뒤의 자동 저장도 거절한 예약을 받아들이지 않게 앞 상태로 돌린다.
    this.ctx.store.state.update((s) => ({ ...s, trashQueue: before }))
    throw new Error(failure)
  }

  private arm(): void {
    if (this.closed || this.timer || this.retrying || !this.entries().length) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.retry().finally(() => this.arm())
    }, RETRY_MS)
    this.timer.unref()
  }

  /** 테스트에서도 바로 호출할 수 있게 public으로 둔다. */
  async retry(): Promise<void> {
    if (this.closed || this.retrying || this.ctx.scanner.scanning) return
    const trashItem = this.deps.trashItem ?? this.lastTrashItem
    if (!trashItem) return
    this.retrying = true
    try {
      for (const entry of this.entries()) {
        if (this.closed) return
        if (this.finished.has(entry.id)) {
          this.remove(entry)
          continue
        }
        // 앞 파일을 보내는 사이 소유자가 취소했거나 다시 예약했으면 옛 것은 보지 않는다
        if (!this.reserved(entry)) continue
        if (this.expire(entry)) continue
        try {
          this.deps.assertFree()
        } catch {
          return
        }
        // 소유자가 다른 파일을 휴지통으로 보내는 중이면 다음에
        if (trashBusy()) return
        const wait = () => {
          // app.log에는 한 시간쯤마다, 화면의 로그 탭에는 처음 한 번만 남긴다
          const failures = this.failures.get(entry.id) ?? new FailureLog(WAIT_LOG_EVERY)
          this.failures.set(entry.id, failures)
          failures.fail(`휴지통 자동 재시도: ${path.basename(entry.rel)}`, new Error('다른 프로그램이 파일을 쓰고 있습니다'))
          if (failures.count === 1) this.report('info', entry, '다시 시도했지만 아직 쓰고 있습니다. 파일이 풀릴 때까지 계속 기다립니다')
        }
        let ready = () => true
        try {
          const root = this.ctx.store.state.get().roots.find((x) => x.id === entry.root)
          if (!root || root.path !== entry.rootPath || root.volume !== entry.rootVolume || root.addedAt !== entry.rootAddedAt)
            throw new Error('등록한 영상 폴더가 바뀌거나 빠졌습니다')
          // 드라이브가 빠진 예약은 버리지 않고 다음 연결을 기다린다.
          ready = () => rootReady(this.ctx.store.current.get(root.id), root, this.deps.env().volume)
          if (!ready()) continue
          const { file, abs } = this.ctx.store.find(entry.id)
          if (abs) assertRatingLocation(entry.rel, abs)
          if (!abs || !sameRatingIdentity(entry, ratingIdentity(file, root, abs))) throw new Error('예약한 뒤 파일이 바뀌었습니다')
          const qbit = this.deps.qbit()
          if (
            qbit.save !== entry.qbitSave ||
            qbitSavePaths(qbit).join('\n') !== qbitSavePaths({ save: entry.qbitSave, categories: entry.qbitCategories, temp: entry.qbitTemp }).join('\n') ||
            qbit.temp !== entry.qbitTemp ||
            this.deps.qbitConfirm() !== entry.qbitConfirm
          )
            throw new Error('qBittorrent 보호 설정이 바뀌었습니다. 확인 뒤 다시 눌러 주세요')
          if (isInside(abs, qbit.temp)) throw new Error('받는 중인 폴더로 바뀌었습니다')
          if (Object.entries(root.rules).some(([dir, rule]) => rule === 'skip' && (file.rel === dir || isInside(file.rel, dir)))) throw new Error('훑지 않는 폴더로 바뀌었습니다')
          // 아직 잠겨 있으면 여기서 바로 넘어간다 (trashFiles는 잠깐 기다려 보는 동안 다른 파일 작업을 모두 막는다)
          assertNotOpen(abs)
          /** 휴지통에 넣기 바로 전에 앱이 닫히거나 소유자가 예약을 취소했다 */
          let stopped = false
          let result: TrashResult
          try {
            result = await trashFiles(this.ctx, { ids: [entry.id], torrentOk: entry.torrentOk }, trashItem, this.deps.env(), {
              expected: entry,
              busy: wait,
              stop: () => {
                stopped = this.closed || !this.reserved(entry)
                if (stopped) return '보내기를 멈췄습니다'
                this.sending = entry.id
                return null
              },
            })
          } finally {
            this.sending = null
          }
          if (result.queued || stopped) continue
          // 도중에 드라이브가 빠져 실패한 것은 파일이 바뀐 것이 아니다. 다시 연결되면 이어 한다
          if (!result.trashed && !ready()) continue
          this.finished.add(entry.id)
          if (result.trashed) {
            const subText = result.subs ? ` (자막 ${result.subs}개 포함)` : ''
            const warnText = result.warnings.length ? ` — ${result.warnings.join('; ')}` : ''
            this.report(result.warnings.length ? 'warning' : 'success', entry, `기다리던 파일을 휴지통으로 보냈습니다${subText}${warnText}`)
          } else if (result.failed.length) {
            this.report('warning', entry, `휴지통 예약을 포기했습니다: ${result.failed.map((x) => x.reason).join('; ')}`)
          } else {
            this.report('info', entry, '휴지통 예약을 마쳤습니다')
          }
          this.remove(entry)
        } catch (e) {
          if (TRANSIENT_CODES.has((e as NodeJS.ErrnoException)?.code ?? '')) {
            wait()
            continue
          }
          if (!ready()) continue
          this.finished.add(entry.id)
          this.report('warning', entry, `휴지통 예약을 포기했습니다: ${e instanceof Error ? e.message : String(e)}`)
          this.remove(entry)
        }
      }
    } finally {
      this.retrying = false
    }
  }

  private remove(entry: PendingTrash): void {
    try {
      this.save(
        this.entries().filter((x) => x.id !== entry.id),
        '끝난 휴지통 예약 정리를 저장하지 못했습니다',
      )
      this.finished.delete(entry.id)
      this.failures.delete(entry.id)
      this.saveFailures.delete(entry.id)
      this.ctx.changed()
    } catch (e) {
      const failures = this.saveFailures.get(entry.id) ?? new FailureLog()
      this.saveFailures.set(entry.id, failures)
      if (failures.fail('휴지통 예약 정리 저장 실패', e)) this.report('error', entry, '끝난 휴지통 예약 정리를 저장하지 못했습니다. 다시 저장합니다')
    }
  }

  private report(level: RatingOperation['level'], entry: PendingTrash, message: string): void {
    this.deps.report({ level, source: '휴지통 예약', message: `${path.join(entry.rootPath, entry.rel)}: ${message}` })
  }

  stop(): void {
    if (this.closed) return
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const entry of this.entries())
      // 지금 넣는 중인 것은 끝난 결과를 따로 알린다
      if (!this.finished.has(entry.id) && entry.id !== this.sending) this.report('warning', entry, '앱을 닫을 때까지 휴지통으로 보내지 못했습니다. 다음에 켜면 이어 기다립니다')
  }
}
