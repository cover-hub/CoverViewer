/** 중요한 작업 결과. 화면에서는 읽기와 기존 작업 화면으로 이동만 한다. */
export type OperationLevel = 'info' | 'success' | 'warning' | 'error'
export type OperationTarget = 'works' | 'review' | 'folders' | 'settings' | 'library'

export interface OperationInput {
  level: OperationLevel
  source: string
  message: string
  target?: OperationTarget
}

export interface OperationEntry extends OperationInput {
  id: string
  at: number
}

export interface OperationIssue {
  key: string
  source: string
  message: string
  at: number
}

export interface OperationSnapshot {
  entries: OperationEntry[]
  issues: OperationIssue[]
}

export const OPERATION_LIMIT = 1000

const LEVELS: readonly string[] = ['info', 'success', 'warning', 'error']
const TARGETS: readonly string[] = ['works', 'review', 'folders', 'settings', 'library']

/** 파일이 손상됐거나 낡은 판이어도 목록 크기와 글자 수를 제한한다. */
export function cleanOperations(raw: unknown): OperationEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, OPERATION_LIMIT).flatMap((item): OperationEntry[] => {
    if (!item || typeof item !== 'object') return []
    const r = item as Record<string, unknown>
    if (
      typeof r.id !== 'string' ||
      typeof r.at !== 'number' ||
      !Number.isFinite(r.at) ||
      r.at < 0 ||
      r.at > 8.64e15 ||
      !LEVELS.includes(String(r.level)) ||
      typeof r.source !== 'string' ||
      typeof r.message !== 'string'
    )
      return []
    return [
      {
        id: r.id.slice(0, 100),
        at: r.at,
        level: r.level as OperationLevel,
        source: r.source.slice(0, 100),
        message: r.message.slice(0, 12000),
        ...(TARGETS.includes(String(r.target)) ? { target: r.target as OperationTarget } : {}),
      },
    ]
  })
}
