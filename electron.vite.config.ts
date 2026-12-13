import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { readBuildInfo } from './scripts/buildInfo.mjs'
import { tightenCsp } from './scripts/csp.mjs'

/**
 * 이 판의 빌드 정보 (커밋·빌드 시각). npm run dist는 scripts/dist.mjs가 정해 환경 변수로 넘긴 값을 쓴다 (ready.json과 같은 값).
 * 그 밖의 빌드(npm run build·dev)는 여기서 git을 읽는다. git이 없거나 실패하면 커밋은 'unknown'. 보이는 글은 src/shared/buildInfo.ts.
 */
function buildInfo() {
  try {
    const given = JSON.parse(process.env.COVER_BUILD_INFO ?? '')
    if (given && typeof given.commit === 'string' && typeof given.builtAt === 'string') return given
  } catch {
    // 넘겨받은 값이 없거나 망가짐: 직접 읽는다
  }
  return readBuildInfo(process.cwd())
}

/** 판 구분 (src/shared/edition.ts): COVER_EDITION=owner가 아니면 공개 배포판. main·preload·화면 모두 같은 값 */
const EDITION = JSON.stringify(process.env.COVER_EDITION === 'owner' ? 'owner' : 'public')

export default defineConfig({
  main: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // main 코드가 __BUILD_INFO__로 읽는다 (src/main/buildInfo.ts). 화면·preload에는 필요 없다 (설정 › 정보는 main이 만든 글을 받는다)
    define: { __BUILD_INFO__: JSON.stringify(buildInfo()), __EDITION__: EDITION },
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    define: { __EDITION__: EDITION },
  },
  renderer: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    // 배포판의 CSP에서 개발 서버용 조각(인라인 스크립트·웹소켓)을 뺀다. dev는 그대로 (scripts/csp.mjs)
    plugins: [react(), { name: 'cover-tighten-csp', apply: 'build', transformIndexHtml: { order: 'post', handler: tightenCsp } }],
    define: { __EDITION__: EDITION },
    build: { minify: 'esbuild' },
  },
})
