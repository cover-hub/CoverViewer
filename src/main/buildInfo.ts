// 이 판의 빌드 정보 (커밋·빌드 시각). 빌드할 때 electron.vite.config.ts가 main 번들에 __BUILD_INFO__를 넣는다 (define).
// 정의가 없는 곳(vitest, 정의 없이 실행한 도구)에서는 null이다. 보일 글을 만드는 순수 함수는 @shared/buildInfo에 있다.
import { parseBuildInfo, type BuildInfo } from '@shared/buildInfo'

// 이 파일 안에 선언한다: tsconfig를 어떻게 나누어도 이 파일이 검사되는 곳에서는 늘 통과한다.
declare const __BUILD_INFO__: unknown

/** 이 판의 빌드 정보. 정의가 없거나 모양이 맞지 않으면 null (앱이 이것 때문에 멈추지 않는다) */
export function buildInfo(): BuildInfo | null {
  try {
    return typeof __BUILD_INFO__ === 'undefined' ? null : parseBuildInfo(__BUILD_INFO__)
  } catch {
    return null
  }
}
