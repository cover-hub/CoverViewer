// 작업 결과를 작은 화면 목록과 긴 원문 로그에 함께 남긴다. 기록 실패는 재귀적으로 기록하지 않는다.
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { OPERATION_LIMIT, type OperationEntry, type OperationInput, type OperationIssue, type OperationSnapshot } from '@shared/operations'
import { appendLog } from './appLog'
import { onJsonStoreProblem, openedJsonStores, type JsonStore, type JsonStoreProblem } from './jsonStore'

export class OperationLog {
  private issues = new Map<string, OperationIssue>()
  private timer: NodeJS.Timeout | null = null
  private unwatch: (() => void) | null = null
  private emit: () => void = () => {}

  constructor(
    private store: JsonStore<OperationEntry[]>,
    private journal: string,
  ) {}

  snapshot(): OperationSnapshot {
    return { entries: this.store.get(), issues: [...this.issues.values()].sort((a, b) => b.at - a.at) }
  }

  setChanged(emit: () => void): void {
    this.emit = emit
  }

  private changed(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.emit()
    }, 300)
    this.timer.unref()
  }

  add(input: OperationInput): void {
    const at = Date.now()
    const source = input.source.slice(0, 100)
    const message = input.message.slice(0, 12000)
    const entry: OperationEntry = { ...input, source, message, id: randomUUID(), at }
    this.store.set([entry, ...this.store.get()].slice(0, OPERATION_LIMIT))
    const saved = appendLog(this.journal, JSON.stringify({ ...entry, source: input.source, message: input.message }))
    this.issue('journal', saved ? null : { source: '로그 저장', message: '작업 결과 원문을 저장하지 못했습니다. 다음 결과를 기록할 때 다시 시도합니다.' }, false)
    this.changed()
  }

  /** 지금도 해결되지 않은 문제. 같은 문제의 반복 알림은 첫 상태만 남긴다. */
  issue(key: string, value: { source: string; message: string } | null, record = true): void {
    const previous = this.issues.get(key)
    if (!value) {
      if (!previous) return
      this.issues.delete(key)
      if (record) this.add({ level: 'success', source: previous.source, message: `문제가 해결됐습니다: ${previous.message}` })
    } else {
      if (previous?.message === value.message) return
      this.issues.set(key, { key, ...value, at: Date.now() })
      if (record) this.add({ level: 'error', ...value })
    }
    this.changed()
  }

  /** 이미 열린 기록과 이후 여는 기록의 실패를 함께 본다. 자기 JSON 실패는 상태에만 표시해 재귀를 막는다. */
  watchStores(dataDir: string): void {
    this.unwatch?.()
    const root = path.resolve(dataDir)
    const own = path.resolve(this.store.path)
    const changed = (file: string, problem: JsonStoreProblem | null) => {
      const absolute = path.resolve(file)
      const relative = path.relative(root, absolute)
      if (relative.startsWith('..') || path.isAbsolute(relative)) return
      const message = problem
        ? `${relative}: ${problem.kind === 'read' ? '읽지 못해 이 기록은 저장하지 않습니다. 앱을 다시 켜기 전에 파일을 확인하세요.' : problem.kind === 'parse' ? '내용을 해석하지 못해 기본값으로 시작했습니다. 데이터 폴더의 원본과 보관본을 확인하세요.' : '아직 저장하지 못했습니다. 앱을 켜 둔 동안 자동으로 다시 저장합니다.'}\n${problem.message}`
        : null
      this.issue(`store:${absolute}`, message ? { source: '기록 저장', message } : null, absolute !== own)
    }
    this.unwatch = onJsonStoreProblem(changed)
    for (const store of openedJsonStores()) if (store.problem) changed(store.path, store.problem)
  }

  flush(): void {
    this.store.flush()
  }

  /** 모든 작업과 저장소의 마지막 결과를 받은 뒤 호출한다. 자기 저장 실패는 재귀 없이 현재 문제로 남긴다. */
  close(): void {
    this.flush()
    this.unwatch?.()
    this.unwatch = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.emit = () => {}
  }
}
