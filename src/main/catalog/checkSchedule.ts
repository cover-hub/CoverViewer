// 작품 데이터 자동 확인의 때 (순수 함수. 소유자 결정 2026-10-12):
// 마지막 확인에서 한 달(30일)이 지났으면 켤 때 조용히 확인하고, 확인이 실패하면 하루 뒤 켤 때 한 번만 다시 묻는다.
// 다시 묻기도 실패하면 더 묻지 않고 한 달 뒤. 성공하면(수동 "새 데이터 확인"·"업데이트" 포함) 그때부터 다시 한 달.
// 사이트가 앱의 요청을 거부하면(403) 자동으로는 더 묻지 않는다. 수동 확인이 성공하면 다시 시작한다 (소유자 결정 2026-12-29).
import type { CheckFailure, DumpInfo } from '@shared/types'

export const DAY = 86_400_000
/** 자동 확인 간격: 마지막으로 물어 본 때부터 */
export const AUTO_CHECK_INTERVAL = 30 * DAY
/** 확인이 실패하면 이만큼 뒤에 켤 때 한 번 다시 묻는다 */
export const RETRY_DELAY = DAY

/** catalog-state.json: 새 데이터 확인 기록 */
export interface CatalogState {
  /** 마지막으로 물어 본 때 (성공·실패 모두. 설정 화면의 "n분 전 확인") */
  lastCheck: number | null
  /** 마지막으로 확인한 최신 덤프 */
  latest: DumpInfo | null
  /** 실패한 확인을 다시 물을 때. 없으면 다시 묻지 않는다 (실패한 적 없거나, 다시 묻기까지 끝남) */
  retryAt: number | null
  /** 마지막으로 확인에 성공한 때. 예전 판의 기록에는 없다 (null) */
  lastOk: number | null
  /** 마지막 확인이 실패한 까닭. 성공했으면 null */
  failed: CheckFailure | null
}

export const EMPTY_CATALOG_STATE: CatalogState = { lastCheck: null, latest: null, retryAt: null, lastOk: null, failed: null }

const time = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * 파일에서 읽은 값을 상태로. retryAt이 없던 옛 파일은 null로 읽고, 모양이 틀린 값은 버린다.
 * failed가 없던 옛 파일은 다시 묻기가 걸려 있으면 실패한 것이다.
 */
export function cleanCatalogState(loaded: unknown, defaults: CatalogState): CatalogState {
  if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) return defaults
  const r = loaded as Record<string, unknown>
  const l = r.latest as Record<string, unknown> | null | undefined
  const latest = l && typeof l === 'object' && !Array.isArray(l) && typeof l.url === 'string' ? (l as unknown as DumpInfo) : null
  const retryAt = time(r.retryAt)
  const failed = r.failed === 'blocked' || r.failed === 'error' ? r.failed : retryAt !== null ? 'error' : null
  return { lastCheck: time(r.lastCheck), latest, retryAt, lastOk: time(r.lastOk), failed }
}

/**
 * 켤 때 지금 확인할지. 다시 묻기가 걸려 있으면 그 때가 됐는지만 본다. 아니면 마지막 확인에서 한 달이 지났는지 본다.
 * 시계가 뒤로 돌아가 기록한 때가 미래가 되면 (그대로 두면 몇 달씩 막힌다) 확인한다.
 * 사이트가 거부한 뒤에는 묻지 않는다 (사람이 누른 확인이 성공할 때까지).
 */
export function autoCheckDue(s: Pick<CatalogState, 'lastCheck' | 'retryAt' | 'failed'>, now: number): boolean {
  if (s.failed === 'blocked') return false
  if (s.retryAt !== null) return now >= s.retryAt || s.retryAt - now > RETRY_DELAY
  if (s.lastCheck === null) return true
  return now - s.lastCheck >= AUTO_CHECK_INTERVAL || s.lastCheck > now
}

/** 확인에 성공했다: 다시 묻기를 지우고 그때부터 한 달 */
export function afterCheckOk(s: CatalogState, latest: DumpInfo, now: number): CatalogState {
  return { ...s, lastCheck: now, latest, retryAt: null, lastOk: now, failed: null }
}

/**
 * 확인에 실패했다. 하루 뒤 켤 때 한 번 다시 묻는다.
 * auto: 켤 때의 자동 확인이 실패했다. 다시 묻기를 기다리다 한 그 확인(retryAt이 걸려 있었음)이 또 실패했으면 더 묻지 않고 한 달 뒤.
 * 사람이 누른 확인이 실패하면 늘 하루 뒤 한 번 (자동으로는 한 번뿐이라 계속 되풀이되지 않는다).
 * blocked: 사이트가 앱의 요청을 거부했다. 다시 물어도 같으므로 다시 묻기를 걸지 않는다.
 */
export function afterCheckFailed(s: CatalogState, now: number, auto: boolean, blocked = false): CatalogState {
  if (blocked) return { ...s, lastCheck: now, retryAt: null, failed: 'blocked' }
  const retried = auto && s.retryAt !== null
  return { ...s, lastCheck: now, retryAt: retried ? null : now + RETRY_DELAY, failed: 'error' }
}
