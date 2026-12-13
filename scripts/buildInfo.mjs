// 빌드 정보 읽기: git의 짧은 커밋 해시, 커밋하지 않은 변경이 있는지, 빌드 시각.
// electron.vite.config.ts(빌드할 때 main에 define으로 넣는다)와 scripts/dist.mjs(ready.json에 같은 값을 쓴다)가 같이 쓴다.
// 값을 보일 글로 만드는 쪽은 src/shared/buildInfo.ts다.
import { execFileSync } from 'node:child_process'

/**
 * git 명령 하나를 돌려 출력(앞뒤 공백을 뗀 것)을 돌려준다. git이 없거나 저장소가 아니거나 실패하면 null.
 * @param {string} cwd
 * @param {string[]} args
 * @returns {string | null}
 */
export function runGit(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 15_000 }).trim()
  } catch {
    return null
  }
}

/**
 * 지금 소스의 빌드 정보. git을 못 읽으면 커밋은 'unknown' (빌드는 멈추지 않는다).
 * dirty는 추적 중인 파일에 커밋하지 않은 변경이 있는지다 (추적하지 않는 파일은 세지 않는다: 임시 메모 때문에 늘 dirty가 되지 않게).
 * 변경 여부를 알아내지 못하면 깨끗하다고 하지 않는다.
 * @param {string} cwd 저장소 폴더
 * @param {Date} [now]
 * @param {(cwd: string, args: string[]) => string | null} [git] 시험에서 가짜를 넣는다
 * @returns {{ commit: string, dirty: boolean, builtAt: string }}
 */
export function readBuildInfo(cwd, now = new Date(), git = runGit) {
  const builtAt = now.toISOString()
  const commit = git(cwd, ['rev-parse', '--short=7', 'HEAD'])
  if (!commit || !/^[0-9a-f]{4,40}$/.test(commit)) return { commit: 'unknown', dirty: false, builtAt }
  const status = git(cwd, ['status', '--porcelain', '--untracked-files=no'])
  return { commit, dirty: status === null || status.length > 0, builtAt }
}
