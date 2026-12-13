// scripts/buildInfo.mjs의 타입 (electron.vite.config.ts와 시험이 가져온다). 모양은 src/shared/buildInfo.ts의 BuildInfo와 같다.
export interface BuildInfo {
  commit: string
  dirty: boolean
  builtAt: string
}

export type GitRunner = (cwd: string, args: string[]) => string | null

export function runGit(cwd: string, args: string[]): string | null
export function readBuildInfo(cwd: string, now?: Date, git?: GitRunner): BuildInfo
