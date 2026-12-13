// 실제 main 서비스는 가져오지 않는다. 화면·preload·IPC 계약만 합쳐 실패와 취소를 시험한다.
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage, protocol, session } from 'electron'
import { IPC, isCall, isEvent } from '../../src/shared/ipc'
import { sendTo } from '../../src/main/ipc/register'
import { fixture } from './fixture'
import { scenarios } from './scenarios'

const repo = process.cwd()
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
const run = process.env.COVER_FLOW_RUN ?? ''
const relative = path.relative(path.join(repo, 'tests/.tmp/flows'), run)
if (!path.isAbsolute(run) || !relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('시험 폴더가 tests/.tmp/flows 안에 있어야 합니다')
for (const [key, dir] of [
  ['userData', 'profile'],
  ['sessionData', 'profile'],
  ['temp', 'temp'],
  ['logs', 'logs'],
  ['crashDumps', 'crashes'],
] as const) {
  const location = path.join(run, dir)
  fs.mkdirSync(location, { recursive: true })
  app.setPath(key, location)
}
protocol.registerSchemesAsPrivileged([{ scheme: 'cimg', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
const calls: { method: string; args: unknown[] }[] = []
const unexpected: string[] = []
const checks: { name: string; passed: boolean }[] = []
const errors: string[] = []
let complete = false
const save = () => fs.writeFileSync(path.join(run, 'results.json'), JSON.stringify({ complete, checks, calls, unexpected, errors }, null, 2))
const fatal = (error: unknown) => {
  errors.push(String(error instanceof Error ? error.stack : error))
  save()
  console.error(error)
  app.exit(1)
}
process.on('uncaughtException', fatal)
process.on('unhandledRejection', fatal)

void app
  .whenReady()
  .then(async () => {
    const send = sendTo(() => BrowserWindow.getAllWindows()[0])
    const { mock, state, fakeFile } = fixture(run, (code, entry) => send(IPC.library.onChanged, code, entry))
    // 정의하지 않은 요청은 기록하고 실패시킨다. 옮기기·휴지통·외부 프로그램으로 이어지는 기본 처리기는 없다.
    const register = (table: object, impl: object, prefix = '') => {
      for (const [key, spec] of Object.entries(table)) {
        const method = prefix + key
        const value = (impl as Record<string, unknown>)[key]
        if (isEvent(spec)) continue
        if (!isCall(spec)) {
          register(spec, (value as object) ?? {}, `${method}.`)
          continue
        }
        ipcMain.handle(spec.channel, (_event, ...args: unknown[]) => {
          calls.push({ method, args })
          if (typeof value !== 'function') {
            unexpected.push(method)
            throw new Error(`시험에서 허용하지 않은 요청: ${method}`)
          }
          return value(...args)
        })
      }
    }
    register(IPC, mock)
    await session.defaultSession.setProxy({ proxyRules: '127.0.0.1:9' })
    session.defaultSession.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !['file:', 'cimg:', 'data:', 'devtools:'].includes(new URL(details.url).protocol) }),
    )
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    const bitmap = Buffer.alloc(400 * 560 * 4, 100)
    const png = nativeImage.createFromBitmap(bitmap, { width: 400, height: 560 }).toPNG()
    protocol.handle('cimg', () => new Response(Uint8Array.from(png), { headers: { 'Content-Type': 'image/png' } }))

    for (const [name, width, height] of [
      ['normal', 1280, 840],
      ['small', 840, 620],
    ] as const) {
      // 화면 밖에 비활성으로 띄워 그리기는 유지하고 소유자의 입력 초점은 건드리지 않는다.
      const win = new BrowserWindow({
        x: -20000,
        y: -20000,
        width,
        height,
        show: false,
        focusable: false,
        skipTaskbar: true,
        webPreferences: { preload: path.join(repo, 'out/preload/index.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
      })
      win.setMenu(null)
      win.webContents.setWindowOpenHandler(() => {
        unexpected.push('window.open')
        return { action: 'deny' }
      })
      win.webContents.on('render-process-gone', (_e, details) => fatal(new Error(`화면 종료: ${details.reason}`)))
      win.webContents.on('console-message', (details) => {
        if (details.level === 'error') errors.push(details.message)
      })
      win.webContents.on('did-finish-load', () => {
        win.showInactive()
      })
      state.playFails = state.ratingFails = state.noteFails = true
      state.library.clear()
      state.savedSearches = []
      state.alerts = []
      state.subtitleFound = state.checkFails = false
      const before = fs.readFileSync(fakeFile)
      await win.loadFile(path.join(repo, 'out/renderer/index.html'))
      await win.webContents.executeJavaScript(
        `window.__flowErrors=[];addEventListener('error',e=>window.__flowErrors.push(e.message));addEventListener('unhandledrejection',e=>window.__flowErrors.push(String(e.reason)));window.confirm=()=>{throw Error('native confirm 금지')};void 0`,
      )
      await scenarios({
        win,
        run,
        name,
        calls,
        state,
        send,
        check: (label, passed) => {
          checks.push({ name: `${name}: ${label}`, passed })
          save()
          if (!passed) throw new Error(`${name}: ${label}`)
        },
      }).catch(async (error) => {
        try {
          fs.writeFileSync(path.join(run, `${name}-failure.html`), await win.webContents.executeJavaScript('document.documentElement.outerHTML'))
          fs.writeFileSync(path.join(run, `${name}-failure.png`), (await win.webContents.capturePage()).toPNG())
        } catch {
          // 화면 프로세스가 죽었어도 원래 실패를 보고한다.
        }
        throw error
      })
      checks.push({ name: `${name}: 가짜 파일 내용·위치 유지`, passed: before.equals(fs.readFileSync(fakeFile)) && !fs.existsSync(path.join(run, 'target', 'FLOW-001.mp4')) })
      win.destroy()
    }
    checks.push({ name: '예상 밖 IPC·화면 오류 없음', passed: !unexpected.length && !errors.length })
    complete = true
    save()
    const passed = checks.every((c) => c.passed)
    console.log(`대표 흐름 ${checks.length}개 확인: ${passed ? '통과' : '실패'}`)
    app.exit(passed ? 0 : 1)
  })
  .catch(fatal)
