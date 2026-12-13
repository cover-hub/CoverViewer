// 앱 창 만들기. 검증용 환경 변수: COVER_ROUTE(첫 화면), COVER_SHOT(캡처하고 종료), COVER_EVAL(캡처 전 스크립트).
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, BrowserWindow, shell } from 'electron'
import { IPC } from '@shared/ipc'
import { logError } from './appLog'
import { appUrlMatcher } from './ipc/args'
import { sendTo, setAppUrlCheck } from './ipc/register'
import { permissionAllowed } from './permissions'
import { RendererErrorLog } from './rendererErrors'
import type { WindowStateKeeper } from './windowState'
// 창·작업 표시줄 아이콘 (배포판 exe 아이콘은 electron-builder가 같은 파일로 넣는다). npm run icon으로 다시 만든다
import iconPath from '../../build/icon.ico?asset'

// 배포판이 여는 화면 (개발 중에는 ELECTRON_RENDERER_URL의 개발 서버)
const APP_HTML = path.join(__dirname, '../renderer/index.html')

/** 숨겼거나 최소화한 창을 다시 보인다 */
export function showWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

export function createWindow(state: WindowStateKeeper): BrowserWindow {
  const w = new BrowserWindow({
    ...state.initial(),
    minWidth: 820,
    minHeight: 560,
    backgroundColor: '#111317',
    title: 'CoverViewer',
    icon: iconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // 배포판에서 개발자 도구를 열면 잠금 화면을 걷어내고 모든 기록을 볼 수 있다.
      devTools: !app.isPackaged,
    },
  })
  w.setMenu(null)
  state.fit(w)
  if (state.maximized) w.maximize()
  state.track(w)
  // 검증용 캡처 모드에서는 사용자의 포커스를 뺏지 않는다.
  w.once('ready-to-show', () => (process.env.COVER_SHOT ? w.showInactive() : w.show()))

  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  // 앱 화면만 열 수 있다. 다른 file:// 주소로 옮겨 가면(예: 끌어다 놓은 .html) 그 파일에도 preload가 돌아 window.api를 쥔다.
  // 같은 판별을 IPC 처리기도 쓴다 (요청을 보낸 화면이 앱 화면이 아니면 거절).
  const isAppUrl = appUrlMatcher(pathToFileURL(APP_HTML).href, process.env.ELECTRON_RENDERER_URL)
  setAppUrlCheck(isAppUrl)
  w.webContents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) e.preventDefault()
  })
  // 권한 요청은 쓰는 것만(전체 화면) 앱 화면에게만 허락한다 (처리기가 없으면 Electron은 모두 허락한다)
  w.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => callback(permissionAllowed(permission, details.requestingUrl || wc.getURL(), isAppUrl)))
  w.webContents.session.setPermissionCheckHandler((wc, permission, origin) => permissionAllowed(permission, wc?.getURL() || origin, isAppUrl))
  w.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'F12' && !app.isPackaged) w.webContents.toggleDevTools()
    if (input.key === 'F11') w.setFullScreen(!w.isFullScreen())
  })
  // 화면 프로세스가 죽으면(충돌·메모리 부족) 창이 하얗게 남는다. 기록하고 한 번만 다시 읽는다 (계속 죽으면 되풀이하지 않게).
  let reloaded = false
  w.webContents.on('render-process-gone', (_e, details) => {
    logError('render-process-gone', new Error(`화면 프로세스가 끝났습니다: ${details.reason} (exitCode ${details.exitCode})`))
    if (reloaded || details.reason === 'clean-exit' || w.isDestroyed()) return
    reloaded = true
    w.webContents.reload()
  })
  // 배포판은 개발자 도구가 꺼져 있어 화면의 오류가 아무 데도 남지 않는다. 콘솔의 오류 수준 메시지(처리하지 못한 오류·unhandledrejection·
  // ErrorBoundary의 console.error 포함)를 app.log에 남긴다. 무엇을 얼마나 남길지는 rendererErrors.ts (Electron 44: 이벤트 객체에 level·message·lineNumber·sourceId)
  const rendererErrors = new RendererErrorLog((line) => logError('화면', line))
  w.webContents.on('console-message', (details) => rendererErrors.accept(details))
  const send = sendTo(() => w)
  w.on('enter-full-screen', () => send(IPC.app.onFullscreen, true))
  w.on('leave-full-screen', () => send(IPC.app.onFullscreen, false))

  const route = process.env.COVER_ROUTE ?? ''
  if (process.env.ELECTRON_RENDERER_URL) w.loadURL(process.env.ELECTRON_RENDERER_URL + route)
  else w.loadFile(APP_HTML, { hash: route.replace(/^#/, '') })

  // 검증용: COVER_SHOT=<파일> 이면 화면을 캡처하고 종료한다.
  const shot = process.env.COVER_SHOT
  if (shot) {
    w.webContents.once('did-finish-load', () => {
      // COVER_EVAL: 캡처 전에 화면에서 실행할 스크립트 (조작 시나리오 검증용, 개발 모드 전용)
      const script = app.isPackaged ? undefined : process.env.COVER_EVAL
      if (script) setTimeout(() => w.webContents.executeJavaScript(script).catch((e) => console.error('COVER_EVAL', e)), 2500)
      setTimeout(
        async () => {
          const img = await w.webContents.capturePage()
          fs.writeFileSync(shot, img.toPNG())
          app.quit()
        },
        Number(process.env.COVER_SHOT_DELAY ?? 6000),
      )
    })
  }
  return w
}
