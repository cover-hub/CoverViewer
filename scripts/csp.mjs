// 배포판(electron-vite build)의 index.html에서 개발용 Content-Security-Policy 조각을 뺀다.
// 개발 서버(vite dev)는 React 새로고침 준비 스크립트를 인라인으로 넣고 웹소켓(ws://localhost)으로 연결하므로 src/renderer/index.html의 CSP에
// `script-src 'unsafe-inline'`과 `connect-src ws://localhost:*`가 들어 있다. 배포판은 둘 다 필요 없다 (스크립트는 assets의 파일 하나, 연결은 cimg뿐).
// electron.vite.config.ts의 플러그인(build 때만)이 쓴다. 기대한 조각이 없으면 조용히 넘어가지 않고 빌드를 멈춘다 (CSP가 바뀌었는데 이 규칙이 안 맞으면 알아채게).

const DEV_SCRIPT = "script-src 'self' 'unsafe-inline'"
const PROD_SCRIPT = "script-src 'self'"
const DEV_CONNECT = "connect-src 'self' cimg: ws://localhost:*"
const PROD_CONNECT = "connect-src 'self' cimg:"

/**
 * @param {string} html index.html 내용
 * @returns {string}
 */
export function tightenCsp(html) {
  if (!html.includes(DEV_SCRIPT) || !html.includes(DEV_CONNECT)) {
    throw new Error('index.html의 Content-Security-Policy가 예상과 달라 배포판용으로 조일 수 없습니다 (scripts/csp.mjs를 맞추세요)')
  }
  return html.replace(DEV_SCRIPT, PROD_SCRIPT).replace(DEV_CONNECT, PROD_CONNECT)
}
