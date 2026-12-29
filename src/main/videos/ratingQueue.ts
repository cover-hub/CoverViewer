// 재생 중이라 이름을 못 바꾼 평점만 저장하고, 파일이 풀리면 기존 평점 변경으로 되돌려 보낸다.
import path from 'node:path'
import { clampRating } from '@shared/rating'
import type { RatingResult } from '@shared/videoTypes'
import { FailureLog, WAIT_LOG_EVERY } from '../failureLog'
import type { VideoCtx } from './context'
import { isInside, qbitSavePaths, type QbitPaths } from './qbit'
import { setRating } from './rating'
import { assertRatingLocation, ratingIdentity, rootReady, sameRatingIdentity, TRANSIENT_CODES, type RatingIdentity } from './ratingIdentity'
import type { PendingRating } from './store'

export interface RatingOperation {
  level: 'info' | 'success' | 'warning' | 'error'
  source: string
  message: string
}

interface QueueDeps {
  assertFree(): void
  qbit(): QbitPaths
  qbitConfirm(): boolean
  /** 그 폴더가 있는 드라이브의 일련번호 */
  volume(dir: string): number | null
  report(entry: RatingOperation): void
}

const RETRY_MS = 5000

export class RatingQueue {
  private timer: NodeJS.Timeout | null = null
  private closed = false
  private started = false
  private failures = new Map<string, FailureLog>()
  /** 끝난 예약을 치우지 못한 횟수 (기다린 횟수와 따로 세어, 오래 기다린 뒤의 첫 저장 실패도 바로 알린다) */
  private saveFailures = new Map<string, FailureLog>()
  /** 예약 삭제를 저장하지 못했으면 같은 실행에서 그 예약을 다시 수행하지 않는다. */
  private finished = new Set<string>()

  constructor(
    private readonly ctx: VideoCtx,
    private readonly deps: QueueDeps,
  ) {}

  start(): void {
    if (this.closed || this.started) return
    this.started = true
    for (const entry of this.entries()) this.report('info', entry, '지난번 평점 예약을 이어 기다립니다')
    this.arm()
  }

  /** 같은 파일의 새 선택은 원래 평점·0점도 앞 예약을 무효화한다. 취소부터 디스크에 내린다. */
  request(ids: string[], rating: number): RatingResult {
    if (this.closed) throw new Error('앱을 닫는 중입니다')
    const result: RatingResult = { changed: 0, failed: [] }
    for (const id of new Set(ids)) {
      const previous = this.entries().find((x) => x.id === id)
      if (previous) {
        try {
          this.save(
            this.entries().filter((x) => x.id !== id),
            '이전 평점 예약 취소를 저장하지 못했습니다. 이전 예약은 유지됩니다',
          )
          this.failures.delete(id)
          this.finished.delete(id)
          this.report('info', previous, '새 평점 선택으로 이전 예약을 취소했습니다')
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e)
          result.failed.push({ name: path.basename(previous.rel), reason })
          this.report('error', previous, reason)
          continue
        }
      }
      const changed = setRating(this.ctx, [id], rating, { busy: (identity) => this.enqueue(identity, rating) })
      result.changed += changed.changed
      result.failed.push(...changed.failed)
      if (changed.queued) result.queued = (result.queued ?? 0) + changed.queued
    }
    this.arm()
    return result
  }

  private enqueue(identity: RatingIdentity, rating: number): void {
    if (BigInt(identity.ino) === 0n) throw new Error('파일 번호를 확인할 수 없어 자동 평점을 예약하지 못했습니다. 재생을 마친 뒤 다시 골라 주세요')
    const { abs } = this.ctx.store.find(identity.id)
    if (!abs) throw new Error('영상 폴더가 연결돼 있지 않습니다')
    assertRatingLocation(identity.rel, abs)
    const qbit = this.deps.qbit()
    const entry: PendingRating = {
      ...identity,
      rating: clampRating(rating),
      at: Date.now(),
      qbitSave: qbit.save,
      qbitCategories: [...(qbit.categories ?? [])],
      qbitTemp: qbit.temp,
      qbitConfirm: this.deps.qbitConfirm(),
    }
    if (this.entries().length >= 500) throw new Error('평점 예약이 500개입니다. 기다리는 작업이 끝난 뒤 다시 골라 주세요')
    this.save([...this.entries(), entry], '평점 예약을 저장하지 못했습니다. 파일 이름은 그대로입니다')
    this.report('info', entry, '다른 프로그램이 쓰고 있어 기다립니다. 파일을 놓으면 평점을 바꿉니다')
  }

  private entries(): PendingRating[] {
    return this.ctx.store.state.get().ratingQueue
  }

  private save(entries: PendingRating[], failure: string): void {
    const before = this.entries()
    this.ctx.store.state.update((s) => ({ ...s, ratingQueue: entries }))
    if (this.ctx.store.state.flush()) return
    // 뒤의 자동 저장도 거절한 예약을 받아들이지 않게 앞 상태로 돌린다.
    this.ctx.store.state.update((s) => ({ ...s, ratingQueue: before }))
    throw new Error(failure)
  }

  private arm(): void {
    if (this.closed || this.timer || !this.entries().length) return
    this.timer = setTimeout(() => {
      this.timer = null
      try {
        this.retry()
      } finally {
        this.arm()
      }
    }, RETRY_MS)
    this.timer.unref()
  }

  private retry(): void {
    if (this.closed || this.ctx.scanner.scanning) return
    for (const entry of this.entries()) {
      if (this.finished.has(entry.id)) {
        this.remove(entry)
        continue
      }
      // 파일 작업은 동기이지만, 다른 작업이 기다리는 동안에는 매 파일마다 같은 표로 막는다.
      try {
        this.deps.assertFree()
      } catch {
        return
      }
      const wait = () => {
        const failures = this.failures.get(entry.id) ?? new FailureLog(WAIT_LOG_EVERY)
        this.failures.set(entry.id, failures)
        if (failures.fail(`평점 자동 재시도: ${path.basename(entry.rel)}`, new Error('다른 프로그램이 파일을 쓰고 있습니다')))
          this.report('info', entry, `평점 자동 재시도 ${failures.count}회째: 파일이 풀리기를 기다립니다`)
      }
      let ready = () => true
      try {
        const root = this.ctx.store.state.get().roots.find((x) => x.id === entry.root)
        if (!root || root.path !== entry.rootPath || root.volume !== entry.rootVolume || root.addedAt !== entry.rootAddedAt)
          throw new Error('등록한 영상 폴더가 바뀌거나 빠졌습니다')
        // 드라이브가 빠진 예약은 버리지 않고 다음 연결을 기다린다 (막 뽑아 목록에는 아직 연결된 것으로 보일 때도).
        ready = () => rootReady(this.ctx.store.current.get(root.id), root, this.deps.volume)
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
          throw new Error('qBittorrent 보호 설정이 바뀌었습니다. 확인 뒤 평점을 다시 골라 주세요')
        if (isInside(abs, qbit.temp)) throw new Error('받는 중인 폴더로 바뀌었습니다')
        if (Object.entries(root.rules).some(([dir, rule]) => rule === 'skip' && (file.rel === dir || isInside(file.rel, dir)))) throw new Error('훑지 않는 폴더로 바뀌었습니다')
        const result = setRating(this.ctx, [entry.id], entry.rating, { expected: entry, busy: wait })
        if (result.queued) continue
        // 도중에 드라이브가 빠져 실패한 것은 파일이 바뀐 것이 아니다. 다시 연결되면 이어 한다
        if (!result.changed && result.failed.length && !ready()) continue
        this.finished.add(entry.id)
        if (result.changed)
          this.report(
            result.failed.length ? 'warning' : 'success',
            entry,
            `기다리던 평점을 바꿨습니다${result.failed.length ? ` (${result.failed.map((x) => x.reason).join('; ')})` : ''}`,
          )
        else if (result.failed.length) this.report('warning', entry, `평점 예약을 포기했습니다: ${result.failed.map((x) => x.reason).join('; ')}`)
        else this.report('info', entry, '이미 같은 평점이어서 예약을 마쳤습니다')
        this.remove(entry)
      } catch (e) {
        if (TRANSIENT_CODES.has((e as NodeJS.ErrnoException)?.code ?? '')) {
          wait()
          continue
        }
        if (!ready()) continue
        this.finished.add(entry.id)
        this.report('warning', entry, `평점 예약을 포기했습니다: ${e instanceof Error ? e.message : String(e)}`)
        this.remove(entry)
      }
    }
  }

  private remove(entry: PendingRating): void {
    try {
      this.save(
        this.entries().filter((x) => x.id !== entry.id),
        '끝난 평점 예약 정리를 저장하지 못했습니다',
      )
      this.finished.delete(entry.id)
      this.failures.delete(entry.id)
      this.saveFailures.delete(entry.id)
    } catch (e) {
      const failures = this.saveFailures.get(entry.id) ?? new FailureLog()
      this.saveFailures.set(entry.id, failures)
      if (failures.fail('평점 예약 정리 저장 실패', e)) this.report('error', entry, '끝난 평점 예약 정리를 저장하지 못했습니다. 다시 저장합니다')
    }
  }

  private report(level: RatingOperation['level'], entry: PendingRating, message: string): void {
    this.deps.report({ level, source: '평점 예약', message: `${path.join(entry.rootPath, entry.rel)} → ${entry.rating}점: ${message}` })
  }

  /** 휴지통 예약 등 다른 파일 작업이 들어오면 같은 파일의 대기 중인 평점 예약을 취소한다. */
  cancel(id: string): void {
    const previous = this.entries().find((x) => x.id === id)
    if (!previous) return
    try {
      this.save(
        this.entries().filter((x) => x.id !== id),
        '이전 평점 예약 취소를 저장하지 못했습니다',
      )
      this.failures.delete(id)
      this.finished.delete(id)
      this.report('info', previous, '휴지통 예약으로 이전 평점 예약을 취소했습니다')
    } catch {
      // 취소를 저장하지 못해도 휴지통 예약과 파일 안전 검사(sameRatingIdentity)는 유지된다.
    }
  }

  stop(): void {
    if (this.closed) return
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    for (const entry of this.entries()) if (!this.finished.has(entry.id)) this.report('warning', entry, '앱을 닫을 때까지 바꾸지 못했습니다. 다음에 켜면 이어 기다립니다')
  }
}
