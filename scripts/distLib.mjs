// npm run dist의 순서 (scripts/dist.mjs가 진짜 일꾼을 넣어 부른다). 일꾼을 갈아 끼울 수 있게 따로 뺐다: 시험이 가짜를 넣어
// "검사가 실패하면 아무것도 만들지 않는다" 같은 순서를 Windows 없이 확인한다 (tests/unit/buildInfo.test.ts).

/**
 * 인수. 알고 있는 것은 --skip-check(npm run check를 건너뛴다)뿐이다. 모르는 인수는 따로 돌려준다
 * (조용히 무시하면 --skip-chek 같은 오타가 검사를 건너뛴 줄 안다).
 * @param {string[]} argv
 * @returns {{ skipCheck: boolean, unknown: string[] }}
 */
export function parseDistArgs(argv) {
  return { skipCheck: argv.includes('--skip-check'), unknown: argv.filter((a) => a !== '--skip-check') }
}

/**
 * dist-next\ready.json에 쓸 내용. 앱(src/main/update.ts의 readyBuild)이 커밋·dirty·빌드 시각을 BuildInfo로 읽는다.
 * builtAt은 exe에 들어간 빌드 정보와 같은 값이다 (예전에는 다 만든 시각이었다. 읽는 쪽은 없다).
 * @param {{ commit: string, dirty: boolean, builtAt: string }} info
 * @param {string} version
 */
export function readyJson(info, version) {
  return { builtAt: info.builtAt, version, commit: info.commit, dirty: info.dirty }
}

/**
 * @typedef {object} DistDeps
 * @property {(cmd: string, args: string[], env?: Record<string, string>) => number} run 명령을 돌려 종료 코드를 돌려준다 (env는 덧붙일 환경 변수)
 * @property {() => { commit: string, dirty: boolean, builtAt: string }} buildInfo 지금 소스의 빌드 정보
 * @property {() => boolean} liveRunning dist\win-unpacked의 exe가 켜져 있는지
 * @property {() => void} removeStaging 예전 방식이 남긴 새 판(dist-next) 지우기
 * @property {(line: string) => void} log
 */

/** 앱이 켜져 있어 멈출 때의 종료 코드 */
export const LIVE_RUNNING_EXIT = 5
const LIVE_RUNNING_MESSAGE = 'CoverViewer가 켜져 있어 만들지 않습니다 (켜진 exe는 덮어쓸 수 없고, dist-next는 만들지 않는다: 소유자 결정 2026-10-17). 앱을 끄고 다시 npm run dist'

/**
 * 순서: 앱이 꺼졌는지 → npm run check → 빌드(빌드 정보를 환경 변수로 넘김) → 예전 새 판 지우기 → 앱이 꺼졌는지 다시 → dist\win-unpacked에 바로 패키징.
 * 종료 코드를 돌려준다 (0이면 성공). 검사가 실패하면 아무것도 만들지 않고 그 종료 코드로 멈춘다. 기본은 늘 검사한다.
 * 앱이 켜져 있으면 처음이든 패키징 직전이든 아무것도 덮어쓰지 않고 멈춘다 (예전처럼 dist-next에 만들어 두지 않는다).
 * @param {string[]} argv
 * @param {DistDeps} deps
 * @returns {number}
 */
export function runDist(argv, deps) {
  const args = parseDistArgs(argv)
  if (args.unknown.length) {
    deps.log(`모르는 인수: ${args.unknown.join(' ')} (쓸 수 있는 것: --skip-check)`)
    return 2
  }
  if (deps.liveRunning()) {
    deps.log(LIVE_RUNNING_MESSAGE)
    return LIVE_RUNNING_EXIT
  }
  if (args.skipCheck) {
    deps.log('--skip-check: npm run check를 건너뜁니다')
  } else {
    const code = deps.run('npm', ['run', 'check'])
    if (code !== 0) {
      deps.log(`npm run check가 실패했습니다 (종료 코드 ${code}). 아무것도 만들지 않고 멈춥니다. 급하면 npm run dist -- --skip-check`)
      return code
    }
  }

  // 빌드 정보를 여기서 한 번 정해 넘긴다 (electron.vite.config.ts가 COVER_BUILD_INFO를 읽는다)
  const info = deps.buildInfo()
  const code = deps.run('npx', ['electron-vite', 'build'], { COVER_BUILD_INFO: JSON.stringify(info) })
  if (code !== 0) return code
  // 예전 방식이 남긴 새 판은 버린다 (켤 때 옛 판으로 바꿔 끼우지 않게)
  deps.removeStaging()
  // 검사·빌드 동안 앱을 켰을 수 있다
  if (deps.liveRunning()) {
    deps.log(LIVE_RUNNING_MESSAGE)
    return LIVE_RUNNING_EXIT
  }
  return deps.run('npx', ['electron-builder', '--win', 'dir'])
}
