// scripts/distLib.mjs의 타입 (시험이 가져온다)
import type { BuildInfo } from './buildInfo.mjs'

export interface DistDeps {
  /** 명령을 돌려 종료 코드를 돌려준다 (env는 덧붙일 환경 변수) */
  run(cmd: string, args: string[], env?: Record<string, string>): number
  buildInfo(): BuildInfo
  liveRunning(): boolean
  removeStaging(): void
  log(line: string): void
}

export function parseDistArgs(argv: string[]): { skipCheck: boolean; unknown: string[] }
export function readyJson(info: BuildInfo, version: string): { builtAt: string; version: string; commit: string; dirty: boolean }
/** 앱이 켜져 있어 멈출 때의 종료 코드 */
export const LIVE_RUNNING_EXIT: number
export function runDist(argv: string[], deps: DistDeps): number
