import fs from 'node:fs'
import path from 'node:path'
import { logError } from './appLog'
import { FailureLog } from './failureLog'

/** 다른 프로그램(OneDrive·백신)이 잠깐 잡고 있을 때 나는 읽기 오류. 조금 쉬었다가 다시 읽는다. */
const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES'])

/** 열어 둔 저장소 (파일 경로 → 저장소). 같은 파일을 다시 열면 새것으로 바꾼다. stores.ts가 읽기·저장 실패를 모을 때 본다. */
const opened = new Map<string, JsonStore<unknown>>()

export interface JsonStoreProblem {
  path: string
  kind: 'read' | 'parse' | 'save'
  message: string
}
const problemListeners = new Set<(file: string, problem: JsonStoreProblem | null) => void>()

/** 실패·회복 때만 알린다. 저장 시도마다 화면을 다시 그리지 않는다. */
export function onJsonStoreProblem(listener: (file: string, problem: JsonStoreProblem | null) => void): () => void {
  problemListeners.add(listener)
  return () => void problemListeners.delete(listener)
}

/** 지금 열려 있는 저장소들 */
export function openedJsonStores(): JsonStore<unknown>[] {
  return [...opened.values()]
}

/**
 * 파일을 읽는다. 잡혀 있어서(EBUSY·EPERM·EACCES) 못 읽으면 100ms·200ms… 쉬며 다시 읽는다 (모두 1초쯤).
 * 앱을 켤 때 한 번뿐이라 잠깐 멈춰도 괜찮다 (backup.ts의 renameRetry와 같은 방식). 끝내 못 읽으면 마지막 오류를 던진다.
 */
function readRetry(file: string, tries = 5): string {
  for (let i = 1; ; i++) {
    try {
      return fs.readFileSync(file, 'utf8')
    } catch (e) {
      if (i >= tries || !BUSY.has((e as NodeJS.ErrnoException).code ?? '')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * i)
    }
  }
}

/** 쓰기를 모으는 기본 시간 (ms). 결과가 계속 들어오는 큰 기록은 더 길게 모은다 (생성자의 saveDelayMs) */
const SAVE_DELAY_MS = 300

/** 저장이 실패하면 처음 이만큼(ms) 뒤에 다시 저장하고, 실패가 이어지면 두 배씩 늘려 RETRY_MAX_MS까지 */
const RETRY_FIRST_MS = 2000
const RETRY_MAX_MS = 60_000

/** 작은 JSON 파일 저장소. 쓰기는 모아서 임시 파일 → 디스크에 내리기(fsync) → 이름 바꾸기로 저장한다. */
export class JsonStore<T> {
  private value: T
  private timer: NodeJS.Timeout | null = null
  /** 걸려 있는 타이머가 울릴 시각 (Date.now 기준 ms). saveSoon이 더 이른지 가린다 */
  private timerDue = 0
  /** 바뀐 내용이 있을 때만 저장한다. 읽기에 실패한 파일을 기본값으로 덮어쓰지 않기 위해서다. */
  private dirty = false
  /** 파일이 있는데 읽지 못했다. 진짜 파일을 기본값으로 덮어쓰지 않도록 이 저장소는 끝까지 파일을 쓰지 않는다. */
  private failedRead = false
  /** 저장 실패가 이어진 횟수와 app.log에 남기는 제한 (성공하면 처음부터) */
  private saveFailures = new FailureLog()
  private problemValue: JsonStoreProblem | null = null

  constructor(
    private file: string,
    defaults: T,
    merge: (loaded: unknown, defaults: T) => T = (loaded, d) => (loaded as T) ?? d,
    /** set·update 뒤 저장까지 모으는 시간. flush()는 기다리지 않고 바로 쓴다 */
    private saveDelayMs = SAVE_DELAY_MS,
  ) {
    let loaded: unknown = undefined
    let text: string | null = null
    try {
      text = readRetry(file)
    } catch (e) {
      // 없는 파일은 처음 켠 것이다. 그 밖의 오류는 파일이 있는데 못 읽은 것이므로 기본값으로 돌되 저장하지 않는다.
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.failedRead = true
        this.problemValue = { path: file, kind: 'read', message: e instanceof Error ? e.message : String(e) }
        logError(`store 읽기 실패 (이 파일은 쓰지 않음): ${file}`, e)
      }
    }
    if (text !== null) {
      try {
        // 메모장 등으로 저장하면 붙는 BOM은 JSON.parse가 받지 않는다.
        loaded = JSON.parse(text.replace(/^﻿/, ''))
      } catch (e) {
        // 깨진 파일은 나중에 덮어쓰기 전에 옆에 남겨 둔다.
        logError(`store 해석 실패: ${file}`, e)
        this.problemValue = { path: file, kind: 'parse', message: e instanceof Error ? e.message : String(e) }
        try {
          fs.copyFileSync(file, `${file}.broken-${Date.now()}`)
        } catch (backupError) {
          // 복구할 조각을 보관하지 못했으면 원본을 지키고 켤 때 읽기 실패 알림에도 포함한다.
          this.failedRead = true
          this.problemValue = { path: file, kind: 'parse', message: `깨진 기록 보관 실패: ${backupError instanceof Error ? backupError.message : String(backupError)}` }
          logError(`store 깨진 기록 보관 실패 (이 파일은 쓰지 않음): ${file}`, backupError)
        }
      }
    }
    this.value = merge(loaded, defaults)
    opened.set(path.resolve(file), this as JsonStore<unknown>)
    if (this.problemValue) this.emitProblem()
  }

  /** 기록 파일 경로 */
  get path(): string {
    return this.file
  }

  /** 파일을 읽지 못해 기본값으로 시작했다 (이 파일은 쓰지 않는다) */
  get readFailed(): boolean {
    return this.failedRead
  }

  get problem(): JsonStoreProblem | null {
    return this.problemValue
  }

  private emitProblem(): void {
    for (const listener of problemListeners) {
      try {
        listener(this.file, this.problemValue)
      } catch {
        /* 결과 알림 실패로 기록 저장을 막지 않는다. */
      }
    }
  }

  /** 바뀐 내용을 아직 쓰지 못했다 (저장 실패, 또는 읽기 실패라 쓰지 않음) */
  get unsaved(): boolean {
    return this.dirty
  }

  get(): T {
    return this.value
  }

  set(v: T): void {
    this.value = v
    this.dirty = true
    this.scheduleSave()
  }

  update(fn: (v: T) => T): T {
    this.set(fn(this.value))
    return this.value
  }

  private scheduleSave(): void {
    if (this.timer || this.failedRead) return
    this.arm(this.saveDelayMs)
  }

  /** background: 이 타이머가 프로세스를 붙잡지 않게 한다 (다시 저장 타이머. 끌 때는 flushAll이 마지막으로 쓴다) */
  private arm(ms: number, background = false): void {
    this.timerDue = Date.now() + ms
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, ms)
    if (background) this.timer.unref()
  }

  /**
   * 바뀐 내용을 곧(기본 300ms 뒤) 저장하게 한다. 모으는 시간이 긴 저장소(생성자의 saveDelayMs)에서, 사람이 한 일처럼
   * 3초나 늦게 쓰면 안 되는 변경 뒤에 부른다. 큰 파일을 그때마다 fsync하는 flush()와 달리 한 번에 모아 쓰고 호출은 값싸다.
   * 걸려 있는 타이머가 더 늦으면 지우고 ms 뒤로 다시 걸고, 이미 그보다 이르면 그대로 둔다 (되풀이해 불러도 뒤로 밀리지 않는다).
   * 바뀐 내용이 없거나 읽기에 실패한 파일(쓰지 않는다)이면 아무것도 하지 않는다.
   */
  saveSoon(ms: number = SAVE_DELAY_MS): void {
    if (this.failedRead || !this.dirty) return
    if (this.timer) {
      if (this.timerDue <= Date.now() + ms) return
      clearTimeout(this.timer)
    }
    this.arm(ms)
  }

  /**
   * 저장한다. 실패해도 예외를 던지지 않는다. 바뀐 내용은 남겨 두고, app.log에 남긴 뒤(연속 실패는 첫 번과 10번마다) 2초 뒤부터 스스로 다시 저장한다
   * (실패가 이어지면 4초, 8초 … 최대 1분. 다음 set이나 끌 때를 기다리지 않는다). 저장됐으면 true. 읽기에 실패한 파일은 절대 쓰지 않고 늘 false.
   */
  flush(): boolean {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.failedRead) return false
    if (!this.dirty) return true
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const tmp = this.file + '.tmp'
      // 임시 파일에 쓰고 디스크에 내린(fsync) 뒤 이름을 바꾼다: 정전이 나도 예전 파일이나 새 파일 둘 중 하나가 온전히 남는다
      const fd = fs.openSync(tmp, 'w')
      try {
        // 한 번에 덜 써질 수 있으므로 다 쓸 때까지 이어 쓴 뒤 디스크에 내린다
        const data = Buffer.from(JSON.stringify(this.value, null, 1))
        for (let off = 0; off < data.length;) {
          const n = fs.writeSync(fd, data, off, data.length - off)
          if (n <= 0) throw new Error(`쓰지 못했습니다: ${this.file}`)
          off += n
        }
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(tmp, this.file)
      this.dirty = false
      this.saveFailures.ok()
      if (this.problemValue) {
        this.problemValue = null
        this.emitProblem()
      }
      return true
    } catch (e) {
      // 백신·동기화 프로그램이 잠깐 파일을 잡고 있으면 EPERM/EBUSY가 날 수 있다. 배포판은 콘솔이 안 보이므로 app.log에 남긴다.
      this.saveFailures.fail(`store 저장 실패 (다시 시도합니다): ${this.file}`, e)
      if (!this.problemValue) {
        this.problemValue = { path: this.file, kind: 'save', message: e instanceof Error ? e.message : String(e) }
        this.emitProblem()
      }
      this.retryLater()
      return false
    }
  }

  /** 저장이 실패했다: 잠시 뒤 다시 저장하게 건다 (2초, 실패가 이어지면 두 배씩 늘려 최대 1분) */
  private retryLater(): void {
    if (this.timer) return
    this.arm(Math.min(RETRY_FIRST_MS * 2 ** Math.min(this.saveFailures.count - 1, 10), RETRY_MAX_MS), true)
  }
}
