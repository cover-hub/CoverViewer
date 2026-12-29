// 설명서 스크린샷: 화면 시험(main.ts)과 같은 가짜 IPC·합성 표지로 앱 화면을 찍는다. 실제 main 서비스·소유자 기록·외부 요청은 쓰지 않는다.
// tests/flows/shots.mjs가 묶어 띄운다. 결과 PNG는 tests/.tmp/shots/run-*에 남고, 설명서에 쓸 것만 손으로 배포\문서\images로 옮긴다.
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage, protocol, session } from 'electron'
import { IPC, isCall, isEvent } from '../../src/shared/ipc'
import type { WorkDetail, WorkSummary } from '../../src/shared/types'
import { fixture } from './fixture'

const repo = process.cwd()
app.disableHardwareAcceleration()
app.on('window-all-closed', () => {})
const run = process.env.COVER_FLOW_RUN ?? ''
const relative = path.relative(path.join(repo, 'tests/.tmp/shots'), run)
if (!path.isAbsolute(run) || !relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('시험 폴더가 tests/.tmp/shots 안에 있어야 합니다')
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
const missing = new Set<string>()

/** 예시 작품 (실제 작품·사람 이름이 아니다) */
const ACTRESSES = ['예시 배우 가', '예시 배우 나', '예시 배우 다', '예시 배우 라'].map((name, i) => ({ id: 100 + i, name, ko: name }))
const works: WorkSummary[] = Array.from({ length: 24 }, (_, i) => ({
  id: i + 1,
  code: `ABC-${String(101 + i).padStart(3, '0')}`,
  cid: null,
  titleJa: `예시 작품 제목 ${i + 1} — 설명서용 가짜 데이터`,
  titleEn: null,
  titleKo: null,
  date: `2026-${String(12 - (i % 12)).padStart(2, '0')}-${String(1 + (i % 27)).padStart(2, '0')}`,
  actresses: [ACTRESSES[i % 4]],
}))

/** 작품 번호마다 다른 색의 합성 표지 (가로 800×538, 오른쪽 절반이 앞표지 자리) */
function coverPng(seed: number): Buffer {
  const w = 800
  const h = 538
  const hue = (seed * 47) % 360
  const rgb = (hh: number, l: number) => {
    const c = (1 - Math.abs(2 * l - 1)) * 0.55
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1))
    const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x]
    const m = l - c / 2
    return [r + m, g + m, b + m].map((v) => Math.round(v * 255))
  }
  const buf = Buffer.alloc(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const front = x >= w / 2
      const dx = x - w * 0.75
      const dy = y - h * 0.42
      const circle = front && dx * dx + dy * dy < 90 * 90
      const band = front && y > h * 0.78 && y < h * 0.86 && x > w * 0.58 && x < w * 0.92
      const l = circle ? 0.82 : band ? 0.92 : (front ? 0.55 : 0.4) + (y / h) * 0.15
      const [r, g, b] = rgb((hue + (front ? 0 : 30)) % 360, l)
      const o = (y * w + x) * 4
      buf[o] = b
      buf[o + 1] = g
      buf[o + 2] = r
      buf[o + 3] = 255
    }
  return nativeImage.createFromBitmap(buf, { width: w, height: h }).toPNG()
}

void app.whenReady().then(async () => {
  const { mock, state } = fixture(run, () => {})
  const m = mock as Record<string, any>
  const first = state.listing.files[0]
  state.listing.files = works.slice(0, 10).map((w, i) => ({
    ...first,
    id: `${String(i).padStart(2, '0')}3456abcdef`,
    rel: `예시 배우\\${w.code}.mp4`,
    name: `${w.code}${i % 3 === 0 ? ' ㅁㅁㅁ' : ''}.mp4`,
    dir: '예시 배우',
    code: w.code,
    size: 3_000_000_000 + i * 1e8,
    subs: i % 2,
  }))
  state.listing.roots[0].label = '예시 영상 폴더 (D:)'
  state.listing.roots[1].label = '예시 외장 하드 (E:)'
  state.listing.roots[0].files = 10
  // 화면에 보이는 경로는 가짜로 (실행 폴더 경로에는 이 PC의 사용자 폴더 이름이 들어 있다)
  for (const [i, shown] of ['D:\\영상', 'E:\\영상'].entries()) Object.assign(state.listing.roots[i], { path: shown, current: shown, lastScan: Date.now() - 3_600_000 })
  m.app.paths = async () => ({ data: 'D:\\CoverViewer\\data', cache: 'D:\\CoverViewer\\data\\covers', catalog: 'D:\\CoverViewer\\data\\catalog' })
  m.catalog.status = async () => ({
    ready: true,
    works: 412_345,
    actresses: 0,
    dumpDate: '2026-12-08',
    importedAt: Date.now(),
    dbBytes: 0,
    job: null,
    latest: null,
    lastCheck: Date.now(),
    lastOk: Date.now(),
    checkFailed: null,
    updateAvailable: false,
  })
  m.app.version = async () => '0.2.0 (public)'
  m.search = async (request: { text: string; page: number; perPage: number }) => ({
    mode: 'catalog',
    items: works.filter((w) => !request.text || w.code.includes(request.text.toUpperCase()) || w.titleJa!.includes(request.text)),
    total: works.length,
    page: request.page,
    perPage: request.perPage,
    missing: 0,
    header: null,
    label: '',
    notice: null,
    catalogReady: true,
  })
  m.byCodes = async (codes: string[]) => works.filter((w) => codes.includes(w.code))
  m.detail = async (id: number): Promise<WorkDetail | null> => {
    const work = works.find((w) => w.id === id)
    return work
      ? {
          ...work,
          titleEnMachine: false,
          comment: '설명서용 가짜 작품입니다. 실제 앱에서는 작품 데이터의 소개 글이 여기에 보입니다.',
          runtime: 120,
          maker: { id: 1, name: '예시 제작사' },
          label: { id: 2, name: '예시 레이블' },
          series: { id: 3, name: '예시 시리즈' },
          people: [],
          actors: [],
          directors: [{ id: 4, name: '예시 감독' }],
          genres: ['드라마', '고화질', '단독 출연'].map((name, i) => ({ id: 10 + i, name, hidden: false })),
          gallery: [],
          trailer: null,
          services: [],
          cids: [],
          cover: null,
          editionList: [],
        }
      : null
  }
  // 정의하지 않은 요청은 기록만 하고 오류로 돌려준다 (화면은 그대로 찍는다)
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
        if (typeof value !== 'function') {
          missing.add(method)
          throw new Error(`설명서 화면에서 정의하지 않은 요청: ${method}`)
        }
        return value(...args)
      })
    }
  }
  register(IPC, mock)
  await session.defaultSession.setProxy({ proxyRules: '127.0.0.1:9' })
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !['file:', 'cimg:', 'data:', 'devtools:'].includes(new URL(details.url).protocol) }))
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  protocol.handle('cimg', (request) => {
    const seed = [...request.url].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7)
    return new Response(Uint8Array.from(coverPng(seed)), { headers: { 'Content-Type': 'image/png' } })
  })

  const win = new BrowserWindow({
    x: -20000,
    y: -20000,
    width: 1280,
    height: 820,
    show: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: { preload: path.join(repo, 'out/preload/index.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  })
  win.setMenu(null)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('did-finish-load', () => win.showInactive())
  await win.loadFile(path.join(repo, 'out/renderer/index.html'))
  const js = <T = unknown>(expression: string): Promise<T> => win.webContents.executeJavaScript(expression)
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const shot = async (label: string) => {
    await wait(900)
    await js(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`)
    fs.writeFileSync(path.join(run, `${label}.png`), (await win.webContents.capturePage()).toPNG())
  }
  /** 글자가 같은 단추를 누른다 (옆 메뉴·탭). 해시만 바꾸면 화면이 따라오지 않는다 */
  const press = async (selector: string, label: string) => {
    const ok = await js<boolean>(
      `(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.textContent.trim().startsWith(${JSON.stringify(label)}));if(!e)return false;e.click();return true})()`,
    )
    if (!ok) missing.add(`단추 없음: ${label}`)
    await wait(700)
  }
  const active = '.route:not(.route-hidden)'

  await wait(1500)
  await shot('01-search')
  await js(`document.querySelector('${active} [data-card]')?.click()`)
  await shot('02-viewer')
  await js(`document.querySelector('.viewer button[title*="닫기"], .viewer-close')?.click()`)
  await press('.sidebar button', '내 영상')
  await shot('03-videos')
  await press(`${active} button`, '폴더 관리')
  await shot('04-video-folders')
  await press('.sidebar button', '보관함')
  await shot('05-library')
  await press('.sidebar button', '설정')
  await shot('06-settings')
  fs.writeFileSync(path.join(run, 'missing.json'), JSON.stringify([...missing].sort(), null, 2))
  app.exit(0)
})
