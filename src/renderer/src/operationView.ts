// 로그의 찾기·표시·이동 대상은 API 없이 계산한다. 재실행은 이동한 화면의 기존 확인을 거친다.
import type { OperationEntry, OperationLevel, OperationTarget } from '@shared/operations'
import type { Route } from './router'

export type OperationFilter = 'all' | OperationLevel
export const OPERATION_LABELS: Record<OperationLevel, string> = { info: '안내', success: '완료', warning: '주의', error: '실패' }

export function filterOperations(entries: OperationEntry[], filter: OperationFilter, query: string): OperationEntry[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter((entry) => (filter === 'all' || entry.level === filter) && words.every((word) => `${entry.source}\n${entry.message}`.toLocaleLowerCase().includes(word)))
}

export function operationRoute(target: OperationTarget): Route {
  if (target === 'settings') return { name: 'settings' }
  if (target === 'library') return { name: 'library', tab: 'all' }
  return { name: 'videos', tab: target }
}

export function unseenOperations(entries: OperationEntry[], seenAt: number): number {
  return entries.filter((entry) => entry.at > seenAt && (entry.level === 'error' || entry.level === 'warning')).length
}

/** 마지막 화면이 로그여도 PIN 잠금을 푼 뒤 실제로 볼 수 있을 때만 읽은 것으로 한다. */
export function canReadOperations(active: boolean, locked: boolean): boolean {
  return active && !locked
}
