// IPC 채널 표와 처리기: 채널 글자가 겹치지 않는지, 처리기를 채널마다 한 번씩 거는지, 앱 화면이 아닌 곳의 요청을 거절하는지, 화면이 보낸 값을 다시 확인·자르는지.
// electron은 가짜로 바꾼다 (ipcMain.handle, 저장 창).
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { dialog, ipcMain, shell } from 'electron'
import type { Api } from '@shared/api'
import type { TabState } from '@shared/tabState'
import { IPC, isCall, isEvent, type CallSpec, type EventSpec } from '@shared/ipc'
import { defaultSettings } from '../../src/main/settings'
import { KIND_LABELS } from '@shared/constants'
import type { UserTerm } from '@shared/userTerms'
import { TERM_KINDS, type NameOverrides, type SearchRequest, type Settings, type Term } from '@shared/types'
import type { CatalogService } from '../../src/main/catalog/service'
import type { ClipboardWatch } from '../../src/main/clipboardWatch'
import { CoverResolver, type DiskCache } from '../../src/main/covers'
import { JsonStore } from '../../src/main/jsonStore'
import { DATA } from '../../src/main/dataFiles'
import type { LibraryStore } from '../../src/main/library'
import type { QuickHide } from '../../src/main/quickHide'
import type { PinLock } from '../../src/main/security'
import type { TranslateService } from '../../src/main/translate/service'
import type { TitleStore } from '../../src/main/translate/store'
import { appUrlMatcher, cleanTerms, flag, isTermKind, oneOf, optNumList, str, strList, strOrNull } from '../../src/main/ipc/args'
import { appHandlers } from '../../src/main/ipc/app'
import { catalogHandlers } from '../../src/main/ipc/catalog'
import { coverHandlers } from '../../src/main/ipc/covers'
import { recordHandlers } from '../../src/main/ipc/records'
import { registerHandlers, sendTo, setAppUrlCheck, type Handlers } from '../../src/main/ipc/register'
import { settingsHandlers } from '../../src/main/ipc/settings'
import { titleHandlers } from '../../src/main/ipc/titles'
import { StartupNotices } from '../../src/main/startupNotices'
import { openFakeCatalog } from './catalogFixture'
import { cleanTmp, tmpDir } from './tmp'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  dialog: { showSaveDialog: vi.fn() },
  app: { getVersion: () => '0.1.0' },
  shell: { openExternal: vi.fn(async () => {}) },
}))

afterAll(() => cleanTmp())

/** 표를 훑어 call·event를 모은다 (경로는 "library.list" 모양) */
function walk(table: unknown, prefix = ''): { calls: [string, CallSpec][]; events: [string, EventSpec][] } {
  const calls: [string, CallSpec][] = []
  const events: [string, EventSpec][] = []
  for (const [key, spec] of Object.entries(table as Record<string, unknown>)) {
    const at = prefix ? `${prefix}.${key}` : key
    if (isCall(spec)) calls.push([at, spec])
    else if (isEvent(spec)) events.push([at, spec])
    else {
      const sub = walk(spec, at)
      calls.push(...sub.calls)
      events.push(...sub.events)
    }
  }
  return { calls, events }
}

/** 메모리 안의 가짜 JsonStore */
function memStore<T>(value: T): JsonStore<T> {
  let v = value
  return {
    get: () => v,
    set: (n: T) => {
      v = n
    },
    update: (fn: (x: T) => T) => (v = fn(v)),
  } as unknown as JsonStore<T>
}

/** 앱 화면(index.html) 주소와, 그 화면이 보낸 요청의 이벤트 모양 */
const APP_PAGE = 'file:///C:/Apps/CoverViewer/out/renderer/index.html'
const fromApp = { senderFrame: { url: `${APP_PAGE}#/search` } } as never

describe('IPC 채널 표', () => {
  const { calls, events } = walk(IPC)

  it('요청 채널끼리, 알림 채널끼리는 글자가 겹치지 않는다', () => {
    const callChannels = calls.map(([, s]) => s.channel)
    const eventChannels = events.map(([, s]) => s.channel)
    expect(new Set(callChannels).size).toBe(callChannels.length)
    expect(new Set(eventChannels).size).toBe(eventChannels.length)
  })

  it('요청과 알림이 같은 글자를 쓰는 것은 이 셋뿐이다 (방향이 달라 괜찮다)', () => {
    const eventChannels = new Set(events.map(([, s]) => s.channel))
    const shared = calls.map(([, s]) => s.channel).filter((c) => eventChannels.has(c))
    expect(shared.sort()).toEqual(['catalog:status', 'titles:status', 'videos:played'])
  })

  it('켤 때 알림 가져오기(app:takeNotices)는 인수 없는 요청이다 (내 영상의 videos:takeNotices와 따로)', () => {
    expect(IPC.app.takeNotices).toEqual({ kind: 'call', channel: 'app:takeNotices', arity: 0 })
    expect(IPC.videos.takeNotices.channel).toBe('videos:takeNotices')
    expect(calls.map(([at]) => at)).toContain('app.takeNotices')
  })

  it('알림은 이름이 on…이고 요청은 아니다', () => {
    for (const [at] of events) expect(at.split('.').at(-1)).toMatch(/^on[A-Z]/)
    for (const [at] of calls) expect(at.split('.').at(-1)).not.toMatch(/^on[A-Z]/)
  })
})

describe('IPC 인수 확인 도구', () => {
  it('글자·참거짓·정한 값', () => {
    expect([str(undefined), str(null), str(0), str(12), str('a')]).toEqual(['', '', '0', '12', 'a'])
    expect([flag(undefined), flag(0), flag(''), flag(1), flag('x')]).toEqual([false, false, false, true, true])
    expect(oneOf('b', ['a', 'b'] as const, 'a')).toBe('b')
    expect(oneOf('c', ['a', 'b'] as const, 'a')).toBe('a')
    expect(oneOf(undefined, ['a', 'b'] as const, 'b')).toBe('b')
  })

  it('글자 또는 null: 없거나(null·undefined) 빈 글자만 null(= 지우기), 나머지는 글자로', () => {
    expect([strOrNull(null), strOrNull(undefined), strOrNull('')]).toEqual([null, null, null])
    expect([strOrNull('https://a'), strOrNull(' '), strOrNull(0), strOrNull(12), strOrNull(false)]).toEqual(['https://a', ' ', '0', '12', 'false'])
    // 빈 배열은 글자로 바꾸면 ''이 되지만 없는 값이 아니다 (받는 쪽이 주소 형식 오류로 거절한다)
    expect(strOrNull([])).toBe('')
  })

  it('목록: 배열이 아니면 빈 목록(글자)·undefined(숫자, 모두), 글자는 개수를 자른다', () => {
    expect(strList('abc', 5)).toEqual([])
    expect(strList(null, 5)).toEqual([])
    expect(strList([1, 'b', null, 4], 3)).toEqual(['1', 'b', 'null'])
    expect(optNumList(undefined)).toBeUndefined()
    expect(optNumList('1,2')).toBeUndefined()
    expect(optNumList(['1', 2, 'x'])).toEqual([1, 2, NaN])
  })
})

describe('작품 종류 확인', () => {
  it('종류 목록은 TermKind 전부다 (KIND_LABELS는 TermKind 전부를 키로 가져야 컴파일된다)', () => {
    expect([...TERM_KINDS].sort()).toEqual(Object.keys(KIND_LABELS).sort())
    expect(new Set(TERM_KINDS).size).toBe(TERM_KINDS.length)
    for (const k of TERM_KINDS) expect(isTermKind(k)).toBe(true)
  })

  it('목록에 없는 값(SQL 조각·빈 글자·글자가 아닌 것·객체의 기본 속성 이름)은 종류가 아니다', () => {
    for (const v of ['sqlite_master', 'work; DROP TABLE work', 'actress ', 'Actress', '', undefined, null, 1, {}, ['actress'], '__proto__', 'constructor', 'toString'])
      expect(isTermKind(v)).toBe(false)
  })

  it('검색 조건: 모르는 종류의 조건만 빼고 나머지는 그대로 둔다 (배열이 아니면 빈 목록)', () => {
    const ok: Term[] = [
      { kind: 'actress', id: 1, name: 'あい' },
      { kind: 'genre', id: 2, name: '', exclude: true },
    ]
    expect(cleanTerms(ok)).toEqual(ok)
    // 같은 객체를 돌려준다 (복사하거나 값을 고치지 않는다)
    expect(cleanTerms(ok)[1]).toBe(ok[1])
    const bad = [{ kind: 'id = id OR 1=1 --', id: 1, name: 'x' }, { kind: 'sqlite_master', id: 1, name: 'x' }, null, undefined, 5, 'actress', {}, { id: 3, name: 'y' }]
    expect(cleanTerms([...bad.slice(0, 2), ok[0], ...bad.slice(2), ok[1]])).toEqual(ok)
    expect(cleanTerms(bad)).toEqual([])
    for (const v of [undefined, null, 'actress', 7, { kind: 'actress' }]) expect(cleanTerms(v)).toEqual([])
  })
})

describe('앱 화면 주소 판별', () => {
  const page = 'file:///C:/Apps/Cover%20Viewer/resources/app/out/renderer/index.html'

  it('배포판: 해시만 다른 같은 파일이면 통과하고, 다른 파일·검색어·다른 주소는 거절한다', () => {
    const ok = appUrlMatcher(page, undefined, false)
    expect(ok(page)).toBe(true)
    expect(ok(`${page}#/videos/works`)).toBe(true)
    expect(ok(`${page}#`)).toBe(true)
    // 인코딩 방식이 달라도(공백) 같은 파일이면 같다
    expect(ok('file:///C:/Apps/Cover Viewer/resources/app/out/renderer/index.html#/x')).toBe(true)
    // 끌어다 놓은 파일, 다른 폴더의 같은 이름, 검색어가 붙은 주소
    expect(ok('file:///C:/Users/me/Downloads/evil.html')).toBe(false)
    expect(ok('file:///C:/Users/me/Downloads/index.html')).toBe(false)
    expect(ok('file:///C:/Apps/Cover%20Viewer/resources/app/out/renderer/index.html?x=1')).toBe(false)
    expect(ok('file:///C:/Apps/Cover%20Viewer/resources/app/out/renderer/other.svg')).toBe(false)
    expect(ok('file://evil/share/index.html')).toBe(false)
    expect(ok('https://example.com/')).toBe(false)
    expect(ok('about:blank')).toBe(false)
    expect(ok('')).toBe(false)
    expect(ok('not a url')).toBe(false)
  })

  it('윈도우 경로는 대소문자를 구별하지 않는다', () => {
    const lower = 'file:///c:/apps/cover%20viewer/resources/app/out/renderer/index.html#/x'
    expect(appUrlMatcher(page, undefined, true)(lower)).toBe(true)
    expect(appUrlMatcher(page, undefined, false)(lower)).toBe(false)
  })

  it('개발: 개발 서버와 출처가 같은 주소만 통과한다 (파일 주소는 거절)', () => {
    const ok = appUrlMatcher(page, 'http://localhost:5173', false)
    expect(ok('http://localhost:5173/')).toBe(true)
    expect(ok('http://localhost:5173/#/search')).toBe(true)
    expect(ok('http://localhost:51730/')).toBe(false)
    expect(ok('http://localhost:5173.evil.com/')).toBe(false)
    expect(ok('https://localhost:5173/')).toBe(false)
    expect(ok(page)).toBe(false)
  })

  it('기준 주소가 file: 이 아니면 아무것도 통과하지 않는다', () => {
    expect(appUrlMatcher('https://example.com/', undefined, false)('https://example.com/')).toBe(false)
  })
})

describe('처리기 등록', () => {
  it('요청 채널마다 ipcMain.handle을 정확히 한 번 걸고, 알림 채널은 걸지 않는다', async () => {
    const handle = vi.mocked(ipcMain.handle)
    handle.mockClear()
    const { calls, events } = walk(IPC)
    // 표와 같은 모양의 가짜 처리기: 받은 인수와 자기 경로를 돌려준다
    const mirror = (table: unknown, prefix = ''): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(table as Record<string, unknown>)
          .filter(([, spec]) => !isEvent(spec))
          .map(([key, spec]) => {
            const at = prefix ? `${prefix}.${key}` : key
            return [key, isCall(spec) ? (...args: unknown[]) => ({ at, args }) : mirror(spec, at)]
          }),
      )
    setAppUrlCheck(appUrlMatcher(APP_PAGE, undefined, false))
    registerHandlers(IPC, mirror(IPC) as unknown as Handlers<Api>)

    const registered = handle.mock.calls.map(([channel]) => channel)
    expect(registered).toHaveLength(calls.length)
    expect(new Set(registered)).toEqual(new Set(calls.map(([, s]) => s.channel)))
    // 알림만 있는 채널(요청과 글자를 같이 쓰지 않는 것)은 걸리지 않는다
    const callSet = new Set(registered)
    for (const [, s] of events) if (!callSet.has(s.channel)) expect(registered).not.toContain(s.channel)

    // 건 함수는 이벤트 객체를 빼고 화면이 보낸 인수를 그대로 처리기에 넘긴다
    const libPatch = handle.mock.calls.find(([channel]) => channel === IPC.library.patch.channel)![1]
    expect(await libPatch(fromApp, 'ABC-001', { favorite: true })).toEqual({ at: 'library.patch', args: ['ABC-001', { favorite: true }] })
  })

  it('앱 화면이 아닌 곳(다른 파일·주소, 프레임 없음, 닫힌 프레임)의 요청은 처리기를 부르지 않고 거절한다', async () => {
    const handle = vi.mocked(ipcMain.handle)
    handle.mockClear()
    const patch = vi.fn(() => 'done')
    const handlers = { library: { patch } } as unknown as Handlers<Pick<Api, 'library'>>
    registerHandlers({ library: { patch: IPC.library.patch } } as never, handlers as never)
    const run = handle.mock.calls.find(([channel]) => channel === IPC.library.patch.channel)![1]
    const closed = {
      get senderFrame(): never {
        throw new Error('Render frame was disposed')
      },
    }
    const denied = '허용되지 않은 화면의 요청입니다'

    setAppUrlCheck(appUrlMatcher(APP_PAGE, undefined, false))
    expect(await run(fromApp, 'A-1', {})).toBe('done')
    for (const e of [
      { senderFrame: { url: 'file:///C:/Users/me/Downloads/evil.html' } },
      { senderFrame: { url: 'file:///C:/Users/me/Downloads/evil.svg#/search' } },
      { senderFrame: { url: 'https://example.com/' } },
      { senderFrame: { url: '' } },
      { senderFrame: null },
      {},
      closed,
    ]) {
      expect(() => run(e as never, 'A-1', {})).toThrow(denied)
    }
    expect(patch).toHaveBeenCalledTimes(1)

    // 판별 함수를 걸기 전에는 앱 화면의 요청도 받지 않는다
    setAppUrlCheck(null)
    expect(() => run(fromApp, 'A-1', {})).toThrow(denied)
    expect(patch).toHaveBeenCalledTimes(1)
  })
})

describe('main → 화면 알림 보내기', () => {
  /** 창 모양만 흉내 낸다 (보내는 것은 webContents.send 하나) */
  const fakeWin = (destroyed = false) => ({ isDestroyed: () => destroyed, webContents: { send: vi.fn() } })

  it('채널과 인수를 그대로 webContents.send로 보낸다', () => {
    const w = fakeWin()
    const send = sendTo(() => w)
    send(IPC.app.onFullscreen, true)
    send(IPC.app.onFullscreen, false)
    send(IPC.library.onReload)
    expect(w.webContents.send.mock.calls).toEqual([[IPC.app.onFullscreen.channel, true], [IPC.app.onFullscreen.channel, false], [IPC.library.onReload.channel]])
  })

  it('창은 보낼 때마다 얻는다: 아직 없거나 닫혔으면 버리고, 나중에 생긴 창에는 보낸다', () => {
    let current: ReturnType<typeof fakeWin> | null = null
    const send = sendTo(() => current)
    send(IPC.app.onFullscreen, true) // 창이 아직 없다 (예외 없이 버림)
    const closed = fakeWin(true)
    current = closed
    send(IPC.app.onFullscreen, true)
    expect(closed.webContents.send).not.toHaveBeenCalled()
    const open = fakeWin()
    current = open
    send(IPC.app.onFullscreen, true)
    expect(open.webContents.send).toHaveBeenCalledWith(IPC.app.onFullscreen.channel, true)
  })

  it('채널 글자로 직접 보내지 않는다: main에서 webContents.send·.channel은 ipc/register.ts에만 있다 (알림은 send(IPC.<묶음>.on…)로만)', () => {
    const root = path.join(__dirname, '..', '..', 'src', 'main')
    const files: string[] = []
    const walkDir = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walkDir(path.join(dir, e.name))
        else if (e.name.endsWith('.ts')) files.push(path.join(dir, e.name))
      }
    }
    walkDir(root)
    expect(files.length).toBeGreaterThan(50)
    const direct = files
      .filter((f) => /\bwebContents\.send\(|\.channel\b/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f).split(path.sep).join('/'))
      .sort()
    expect(direct).toEqual(['ipc/register.ts'])
  })
})

describe('앱 처리기', () => {
  const setup = (
    notices = new StartupNotices(),
    codeUrls: string[] = [],
    userData = 'C:\\data',
    videos: () => { restoreBlock(withVideos: boolean): string | null } | null = () => null,
    tabState = memStore<TabState | null>(null),
    tabStateSaved = () => {},
  ) =>
    appHandlers({
      settings: memStore<Settings>({ ...defaultSettings('C:\save'), codeUrls }),
      tabState,
      tabStateSaving: () => {},
      tabStateSaved,
      userData,
      cache: {} as unknown as DiskCache,
      resolver: {} as unknown as CoverResolver,
      quickHide: {} as unknown as QuickHide,
      clipboard: {} as unknown as ClipboardWatch,
      notices,
      videos: videos as never,
    })

  it('지금 보관은 쓰기를 모으던 최신 기록부터 저장하며 실패하면 보관하지 않는다', () => {
    const data = tmpDir('ipc-backup-now-')
    const store = new JsonStore(path.join(data, DATA.library), { memo: '' })
    const h = setup(undefined, [], data)
    store.set({ memo: '방금 쓴 글' })
    const dir = h.app.backupNow() as string
    expect(fs.readFileSync(path.join(dir, DATA.library), 'utf8')).toContain('방금 쓴 글')
    store.set({ memo: '저장 못 한 글' })
    const flush = vi.spyOn(store, 'flush').mockReturnValue(false)
    try {
      expect(() => h.app.backupNow()).toThrow('중단')
      expect(fs.readdirSync(path.join(data, DATA.manualBackupDir))).toHaveLength(1)
    } finally {
      flush.mockRestore()
      store.flush()
    }
  })

  it('백업 삭제 IPC는 배열·개수를 확인하고 현재 기록·백업 밖 경로를 거절한다', () => {
    const data = tmpDir('ipc-backup-delete-')
    const root = path.join(data, DATA.backupDir, '2026-10-01')
    fs.mkdirSync(root, { recursive: true })
    fs.writeFileSync(path.join(root, DATA.library), '{}')
    fs.writeFileSync(path.join(data, DATA.library), '원래 기록')
    const h = setup(undefined, [], data)
    for (const value of [undefined, null, '2026-10-01', {}, Array.from({ length: 10001 }, () => '2026-10-01'), [null], ['../'], [data]]) {
      expect(() => h.app.deleteBackups(value as never)).toThrow()
    }
    expect(h.app.deleteBackups(['2026-10-01'])).toEqual({ deleted: ['2026-10-01'], failed: [] })
    expect(fs.readFileSync(path.join(data, DATA.library), 'utf8')).toBe('원래 기록')
  })

  it('탭 상태: 잘못된 요청은 기존 기록을 남기고, 마지막 응답은 저장 후 종료 대기를 푼다', () => {
    const store = memStore<TabState | null>(null)
    store.flush = vi.fn(() => true)
    const done = vi.fn()
    const h = setup(undefined, [], tmpDir('ipc-tabs-'), () => null, store, done)
    const state: TabState = { version: 1, section: 'settings', routes: { settings: '#/settings' }, views: { settings: { section: 'network', scroll: 400 } } }
    expect(h.app.getTabState()).toBeNull()
    h.app.saveTabState(state)
    expect(h.app.getTabState()).toEqual(state)
    h.app.saveTabState({ version: 2 } as never)
    expect(h.app.getTabState()).toEqual(state)
    const next = { ...state, views: { settings: { section: 'info', scroll: 1234, bad: Infinity } } }
    h.app.finishTabState(next, true)
    expect(h.app.getTabState()).toEqual({ ...state, views: { settings: { section: 'info', scroll: 1234 } } })
    expect(store.flush).toHaveBeenCalledOnce()
    expect(done).toHaveBeenCalledOnce()
    expect(vi.mocked(store.flush).mock.invocationCallOrder[0]).toBeLessThan(done.mock.invocationCallOrder[0])
  })

  it('백업 되살리기 예약: 내 영상을 열기 전·막힌 까닭이 있으면 예약하지 않고, 화면이 보낸 출처·파일은 다시 확인한다', async () => {
    const data = tmpDir('ipc-restore-')
    fs.mkdirSync(path.join(data, 'backup', '2026-10-10'), { recursive: true })
    fs.writeFileSync(path.join(data, 'backup', '2026-10-10', 'library.json'), '{}')
    // 내 영상이 아직 없으면 막는다 (끊긴 기록을 확인할 수 없다)
    expect(() => setup(undefined, [], data).app.scheduleRestore('2026-10-10', ['library.json'])).toThrow('내 영상 기록을 여는 중')
    expect((await setup(undefined, [], data).app.restoreChoices()).blocked).toContain('내 영상 기록을 여는 중')
    // 내 영상이 막으면 그 까닭
    const busy = setup(undefined, [], data, () => ({ restoreBlock: () => '파일을 옮기는 중입니다. 끝난 뒤에 하세요' }))
    expect(() => busy.app.scheduleRestore('2026-10-10', ['library.json'])).toThrow('옮기는 중')
    const h = setup(undefined, [], data, () => ({ restoreBlock: () => null }))
    // 경로를 벗어나는 출처·백업 목록에 없는 파일·배열이 아닌 값은 받지 않는다
    for (const from of ['..', '../..', '2026-10-10/..', 'before-restore/../../x', 5])
      expect(() => h.app.scheduleRestore(from as never, ['library.json'])).toThrow('찾지 못했습니다')
    expect(() => h.app.scheduleRestore('2026-10-10', ['../settings.json', 'videos/index.json'])).toThrow('고르세요')
    expect(() => h.app.scheduleRestore('2026-10-10', 'library.json' as never)).toThrow('고르세요')
    expect(h.app.scheduleRestore('2026-10-10', ['library.json', 'library.json'])).toMatchObject({ from: '2026-10-10', files: ['library.json'] })
    expect((await h.app.restoreChoices()).request).toMatchObject({ from: '2026-10-10', files: ['library.json'] })
    // 막힌 까닭이 없으면 blocked는 null
    expect((await h.app.restoreChoices()).blocked).toBeNull()
    await h.app.cancelRestore()
    expect((await h.app.restoreChoices()).request).toBeNull()
  })

  it('켤 때 알림: main이 모아 둔 것을 한 번 가져가면 비운다 (화면을 다시 읽어도 같은 알림이 또 뜨지 않는다)', () => {
    const notices = new StartupNotices()
    notices.add('기록 파일을 읽지 못해 기본값으로 시작했습니다: library.json')
    notices.add('두 번째')
    const h = setup(notices)
    expect(h.app.takeNotices()).toEqual(['기록 파일을 읽지 못해 기본값으로 시작했습니다: library.json', '두 번째'])
    expect(h.app.takeNotices()).toEqual([])
    expect(setup().app.takeNotices()).toEqual([])
  })

  it('품번 주소 열기: 설정에 있는 틀과 품번 모양의 품번으로만 만들어 기본 브라우저로 연다 (가짜 주소만)', async () => {
    const open = vi.mocked(shell.openExternal)
    open.mockClear()
    const h = setup(undefined, ['https://a.example.invalid/{code}', 'https://b.example.invalid/?q={code}'])
    expect(await h.app.openCodeUrl(1, 'ssis001')).toBe(true)
    expect(open).toHaveBeenLastCalledWith('https://b.example.invalid/?q=SSIS-001')
    open.mockClear()
    // 틀 번호가 벗어났거나 품번 모양이 아니면(주소 조각을 끼워 넣으려는 값 포함) 열지 않는다
    for (const [i, code] of [
      [2, 'SSIS-001'],
      [-1, 'SSIS-001'],
      [0.5, 'SSIS-001'],
      ['0', '../evil'],
      [0, 'x/../../y'],
      [0, ''],
      [0, null],
    ] as [unknown, unknown][]) {
      expect(await h.app.openCodeUrl(i as number, code as string), `${i} ${code}`).toBe(false)
    }
    expect(open).not.toHaveBeenCalled()
    expect(await setup().app.openCodeUrl(0, 'SSIS-001')).toBe(false)
  })

  it('잠금 상태 알림(app:setLocked): 참·거짓으로 바꿔 넘긴다', () => {
    const setLocked = vi.fn()
    const h = appHandlers({
      settings: memStore<Settings>(defaultSettings('C:\\save')),
      tabState: memStore<TabState | null>(null),
      tabStateSaving: () => {},
      tabStateSaved: () => {},
      userData: 'C:\\data',
      cache: {} as unknown as DiskCache,
      resolver: {} as unknown as CoverResolver,
      quickHide: { setLocked } as unknown as QuickHide,
      clipboard: {} as unknown as ClipboardWatch,
      notices: new StartupNotices(),
      videos: () => null,
    })
    h.app.setLocked(true)
    h.app.setLocked(0 as never)
    expect(setLocked.mock.calls).toEqual([[true], [false]])
  })

  it('버전: 앱 버전 · 커밋 · 빌드 시각 (빌드 정보가 없는 곳에서는 버전만)', () => {
    expect(setup().app.version()).toBe('0.1.0')
    vi.stubGlobal('__BUILD_INFO__', { commit: 'abc1234', dirty: true, builtAt: new Date(2026, 9, 12, 13, 5).toISOString() })
    try {
      expect(setup().app.version()).toBe('0.1.0 · abc1234-dirty · 2026-10-12 13:05')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('작품 데이터 처리기', () => {
  const request = (terms: unknown): SearchRequest => ({
    text: '同窓会',
    terms: terms as Term[],
    sort: 'date',
    page: 2,
    perPage: 30,
    filters: { yearFrom: 2020, yearTo: null, hideChecked: false, hideViewed: false, upcoming: true },
  })
  const setup = (catalog: Record<string, unknown>) =>
    catalogHandlers({
      catalog: catalog as unknown as CatalogService,
      follows: {} as never,
      library: { list: () => [], historyList: () => [] } as unknown as LibraryStore,
      videos: () => null,
      settings: memStore<Settings>(defaultSettings('C:\\save')),
      picks: {} as never,
      win: () => null,
    })

  it('비슷한 작품 구간: offset은 유한한 0 이상 정수로 받고 생략하면 둘레를 읽는다', async () => {
    const similarDated = vi.fn(async () => ({ total: 0, index: -1, offset: 0, items: [] }))
    const h = setup({ similarDated })
    await h.similarDated('4' as never, 'series', 'old', '48.9' as never)
    expect(similarDated).toHaveBeenLastCalledWith(4, 'series', 'old', 48)
    await h.similarDated(4, 'series', 'new', -4)
    expect(similarDated).toHaveBeenLastCalledWith(4, 'series', 'new', 0)
    for (const bad of [undefined, null, NaN, Infinity, 'bad']) {
      await h.similarDated(4, 'bad' as never, 'bad' as never, bad as never)
      expect(similarDated).toHaveBeenLastCalledWith(4, 'all', 'new', undefined)
    }
  })

  it('시리즈 수집 지도: 양의 정수 시리즈 번호만 넘긴다', async () => {
    const seriesMap = vi.fn(async () => null)
    const h = setup({ seriesMap })
    for (const id of [0, -1, 1.5, NaN, 'bad', null]) expect(await h.seriesMap(id as never)).toBeNull()
    expect(seriesMap).not.toHaveBeenCalled()
    await h.seriesMap('77' as never)
    expect(seriesMap).toHaveBeenCalledWith(77)
  })

  it('같이 나온 배우: 양의 정수 배우 번호만 넘긴다', async () => {
    const coStars = vi.fn(async () => null)
    const h = setup({ coStars })
    for (const id of [0, -3, 2.5, NaN, 'x', undefined]) expect(await h.coStars(id as never)).toBeNull()
    expect(coStars).not.toHaveBeenCalled()
    await h.coStars('26225' as never)
    expect(coStars).toHaveBeenCalledWith(26225)
  })

  it('제작 규모 점수 내역: 양의 정수 작품 번호만 넘긴다', async () => {
    const rankDetail = vi.fn(async () => null)
    const h = setup({ rankDetail })
    for (const id of [0, -1, 0.5, NaN, 'abc', {}]) expect(await h.rankDetail(id as never)).toBeNull()
    expect(rankDetail).not.toHaveBeenCalled()
    await h.rankDetail('12' as never)
    expect(rankDetail).toHaveBeenCalledWith(12)
  })

  it('점수 내역: 양수 작품 번호만 받고 취향은 저장된 기록에서 만든다', async () => {
    const tasteScore = vi.fn(async () => null)
    const h = setup({ tasteScore })
    for (const id of [0, -1, 1.5, NaN, 'bad']) expect(await h.tasteScore(id as never)).toBeNull()
    expect(tasteScore).not.toHaveBeenCalled()
    await h.tasteScore('4' as never)
    expect(tasteScore).toHaveBeenCalledWith(expect.objectContaining({ seeds: [], muted: [], boosted: [] }), 4)
  })

  it('검색: 모르는 종류의 조건은 서비스에 넘기지 않고, 나머지 요청은 그대로 넘긴다', async () => {
    const search = vi.fn(async () => 'found')
    const h = setup({ search })
    const good: Term[] = [
      { kind: 'maker', id: 1, name: 'メーカー1' },
      { kind: 'series', id: 10, name: '同窓会シリーズ', exclude: true },
    ]
    const evil = [{ kind: 'work WHERE 1=1; --', id: 1, name: 'x' }, { kind: 'sqlite_master', id: 2, name: 'y' }, null]

    // 올바른 요청은 그대로 (조건 객체도 같은 것)
    await h.search(request(good))
    expect(search).toHaveBeenLastCalledWith(request(good), [])
    expect((search.mock.calls.at(-1) as unknown as [SearchRequest])[0].terms[1]).toBe(good[1])

    expect(await h.search(request([evil[0], good[0], evil[1], evil[2], good[1]]))).toBe('found')
    expect(search).toHaveBeenLastCalledWith(request(good), [])

    // 배열이 아니면 조건 없음
    await h.search(request('maker'))
    expect(search).toHaveBeenLastCalledWith(request([]), [])
  })

  it('작품 정보(entity): 모르는 종류는 SQL을 거치지 않고 null, 아는 종류는 번호를 숫자로 바꿔 넘긴다', async () => {
    const entity = vi.fn(async (kind: string, id: number) => ({ kind, id }))
    const h = setup({ entity })
    for (const kind of TERM_KINDS) expect(await h.entity(kind, '12' as never)).toEqual({ kind, id: 12 })
    expect(entity).toHaveBeenCalledTimes(TERM_KINDS.length)

    entity.mockClear()
    for (const kind of ['sqlite_master', 'maker WHERE 1=0 UNION SELECT * FROM meta --', '', undefined, 3, {}, '__proto__']) expect(await h.entity(kind as never, 1)).toBeNull()
    expect(entity).not.toHaveBeenCalled()
  })

  it('품번으로 가져오기(byCodes): 글자로 바꿔 5000개까지 넘기고, 배열이 아니면 서비스에 빈 목록을 넘긴다 (예외를 내지 않는다)', async () => {
    const byCodes = vi.fn(async (codes: string[]) => codes)
    const h = setup({ byCodes })
    // 정상 입력은 그대로
    expect(await h.byCodes(['A-1', 'B-2'])).toEqual(['A-1', 'B-2'])
    expect(await h.byCodes([])).toEqual([])
    // 글자가 아닌 원소는 글자로
    expect(await h.byCodes([1, null, 'C-3'] as never)).toEqual(['1', 'null', 'C-3'])
    // 개수는 5000개까지 (앞쪽을 남긴다)
    const many = Array.from({ length: 6000 }, (_, i) => `A-${i}`)
    const cut = await h.byCodes(many)
    expect(cut).toHaveLength(5000)
    expect(cut[0]).toBe('A-0')
    expect(cut[4999]).toBe('A-4999')
    // 배열이 아니면 빈 목록 (문자열·숫자·객체는 예전에는 map이 없어 예외였다)
    for (const bad of ['A-1,B-2', 5, {}, { length: 2 }, undefined, null]) expect(await h.byCodes(bad as never)).toEqual([])
  })

  it('팔로우: 종류가 팔로우할 수 있는 것이 아니면 서비스를 부르지 않고 거절하고, 열쇠 목록은 풀어서 넘긴다 (배열이 아니면 모두)', async () => {
    const follows = { follow: vi.fn(async () => 'ok'), unfollow: vi.fn(async () => 'ok'), markSeen: vi.fn(async () => 'ok'), news: vi.fn(async () => []) }
    const h = catalogHandlers({
      catalog: {} as CatalogService,
      follows: follows as never,
      library: {} as LibraryStore,
      videos: () => null,
      settings: memStore<Settings>(defaultSettings('C:\\save')),
      picks: {} as never,
      win: () => null,
    })
    await h.follows.follow('77' as never, 'シリーズ', 'series')
    expect(follows.follow).toHaveBeenLastCalledWith(77, 'シリーズ', 'series')
    await expect(h.follows.follow(1, 'x', 'maker' as never)).rejects.toThrow(/종류/)
    await expect(h.follows.unfollow(1, 'work; --' as never)).rejects.toThrow(/종류/)
    expect(follows.follow).toHaveBeenCalledTimes(1)
    expect(follows.unfollow).not.toHaveBeenCalled()
    await h.follows.seen(['label:5', 'nope'])
    expect(follows.markSeen).toHaveBeenLastCalledWith([{ kind: 'label', id: 5 }])
    await h.follows.news(undefined)
    expect(follows.news).toHaveBeenLastCalledWith(undefined)
  })

  it('수록 시간(runtimes, 길이 검사): byCodes와 같이 글자로 바꿔 5000개까지, 배열이 아니면 빈 목록', async () => {
    const runtimes = vi.fn(async (codes: string[]) => codes)
    const h = setup({ runtimes })
    expect(await h.runtimes(['A-1', 2] as never)).toEqual(['A-1', '2'])
    expect(await h.runtimes(Array.from({ length: 6000 }, (_, i) => `A-${i}`))).toHaveLength(5000)
    for (const bad of ['A-1', 5, {}, undefined, null]) expect(await h.runtimes(bad as never)).toEqual([])
  })

  it('실제 작품 데이터에서: 끼워 넣은 조건은 무시되고 같은 결과가 나오며, 모르는 종류의 정보는 null이다', async () => {
    const { q, close } = openFakeCatalog(tmpDir('ipc-kind-'))
    try {
      const h = setup({ search: async (req: SearchRequest, exclude: string[]) => q.search(req, exclude).value, entity: async (kind: never, id: number) => q.entity(kind, id) })
      const maker: Term = { kind: 'maker', id: 1, name: 'メーカー1' }
      const codes = async (terms: unknown) => (await h.search({ ...request(terms), text: '', page: 1 })).items.map((i) => i.code)
      const base = await codes([maker])
      expect(base.length).toBeGreaterThan(0)
      expect(await codes([{ kind: '(SELECT 1)', id: 1, name: 'x' }, maker, { kind: 'sqlite_master', id: 1, name: 'y' }])).toEqual(base)
      expect(await h.entity('sqlite_master' as never, 1)).toBeNull()
      expect((await h.entity('maker', 1))?.name).toBe('メーカー1')
      // 맨 아래 층도 모르는 종류로는 쿼리를 하지 않는다
      expect(q.entity('sqlite_master' as never, 1)).toBeNull()
    } finally {
      close()
    }
  })
})

describe('표지 직접 지정 처리기', () => {
  /** 진짜 CoverResolver에 가짜 디스크 캐시(어떤 주소든 90x122 PNG)를 달아 네트워크 없이 돌린다 */
  const setup = (stored: Record<string, string> = {}) => {
    const png = new Uint8Array(24)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    png.set([0, 0, 0, 90], 16)
    png.set([0, 0, 0, 122], 20)
    const overrides = memStore<Record<string, string>>(stored)
    const read = vi.fn(async () => png)
    const cache = { read, write: async () => {}, remove: async () => {} } as unknown as DiskCache
    const settings = memStore<Settings>(defaultSettings('C:\\save'))
    const resolver = new CoverResolver(cache, () => settings.get(), {} as never, overrides, memStore({}))
    const h = coverHandlers({ resolver, settings, win: () => null, send: vi.fn() })
    return { h, overrides, read }
  }
  const NOT_HTTPS = 'https:// 이미지 주소만 쓸 수 있습니다'
  const NOT_URL = '주소 형식이 아닙니다'

  it('https 주소: 불러와 본 뒤 정리한 주소(href)를 저장하고 표지 정보를 돌려준다 (앞뒤 공백은 뗀다)', async () => {
    const { h, overrides, read } = setup({ 'XYZ-9': 'https://old.example.com/x.jpg' })
    const info = await h.covers.setOverride('ABC-123', '  https://img.example.com/a b.jpg  ')
    expect(info).toEqual({ url: 'https://img.example.com/a%20b.jpg', width: 90, height: 122, source: 'manual' })
    expect(read).toHaveBeenCalledWith('https://img.example.com/a%20b.jpg')
    expect(overrides.get()).toEqual({ 'XYZ-9': 'https://old.example.com/x.jpg', 'ABC-123': 'https://img.example.com/a%20b.jpg' })
    expect(await h.covers.override('ABC-123')).toBe('https://img.example.com/a%20b.jpg')
    expect(await h.covers.override('NONE-1')).toBeNull()
  })

  it('null이면 그 품번의 지정만 지운다', async () => {
    const { h, overrides } = setup({ 'ABC-123': 'https://img.example.com/a.jpg', 'XYZ-9': 'https://old.example.com/x.jpg' })
    expect(await h.covers.setOverride('ABC-123', null)).toBeNull()
    expect(overrides.get()).toEqual({ 'XYZ-9': 'https://old.example.com/x.jpg' })
  })

  it('https가 아닌 주소(http·file·data·javascript·ftp)와 사용자 정보가 있는 주소는 불러오지도 저장하지도 않고 거절한다', async () => {
    const stored = { 'ABC-123': 'https://img.example.com/a.jpg' }
    const { h, overrides, read } = setup(stored)
    for (const url of [
      'http://img.example.com/a.jpg',
      'file:///C:/Users/me/a.jpg',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      'ftp://img.example.com/a.jpg',
      'https://user:pw@img.example.com/a.jpg',
      'https://user@img.example.com/a.jpg',
    ]) {
      await expect(h.covers.setOverride('ABC-123', url)).rejects.toThrow(NOT_HTTPS)
    }
    expect(overrides.get()).toEqual(stored)
    expect(read).not.toHaveBeenCalled()
  })

  it('주소 모양이 아닌 글자는 거절한다 (공백뿐인 글자 포함)', async () => {
    const { h, overrides, read } = setup()
    for (const url of ['표지', 'img.example.com/a.jpg', '/a.jpg', '   ']) await expect(h.covers.setOverride('ABC-123', url)).rejects.toThrow(NOT_URL)
    expect(overrides.get()).toEqual({})
    expect(read).not.toHaveBeenCalled()
  })

  it('이상한 값: 없거나(undefined) 빈 글자는 지우기로 보고, 글자가 아닌 값은 주소 형식 오류로 거절한다 (저장해 둔 주소는 그대로)', async () => {
    const stored = { 'ABC-123': 'https://img.example.com/a.jpg' }
    for (const none of [undefined, '']) {
      const { h, overrides } = setup({ ...stored })
      expect(await h.covers.setOverride('ABC-123', none as never)).toBeNull()
      expect(overrides.get()).toEqual({})
    }
    const { h, overrides, read } = setup({ ...stored })
    for (const bad of [123, {}, [], true, 0]) await expect(h.covers.setOverride('ABC-123', bad as never)).rejects.toThrow(NOT_URL)
    expect(overrides.get()).toEqual(stored)
    expect(read).not.toHaveBeenCalled()
    // 품번이 글자가 아니어도 글자로 바꿔 쓴다
    expect(await h.covers.setOverride(42 as never, null)).toBeNull()
  })
})

describe('이름·제목 처리기', () => {
  const setup = (withTranslate = true) => {
    const names = memStore<NameOverrides>({ 'actress:1': '원래' })
    const setNames = vi.fn(async () => {})
    const send = vi.fn()
    const t = {
      status: vi.fn(() => 'status'),
      request: vi.fn(),
      startNow: vi.fn(),
      retranslate: vi.fn(async (code: string) => `다시:${code}`),
      setManual: vi.fn(async () => {}),
      info: vi.fn(() => null),
    }
    const terms = memStore<UserTerm[]>([])
    const h = titleHandlers({
      names,
      terms,
      catalog: { setNames } as unknown as CatalogService,
      titleStore: { bytes: () => 123 } as unknown as TitleStore,
      translate: () => (withTranslate ? (t as unknown as TranslateService) : null),
      send,
    })
    return { h, names, terms, setNames, send, t }
  }

  it('이름: 사람 종류만 받고, 번호는 숫자로, 이름은 다듬어 100자까지, 비거나 글자가 아니면 지운다', async () => {
    const { h, names, setNames, send } = setup()
    await expect(h.names.set('genre' as never, 1, 'x')).rejects.toThrow('이름을 고칠 수 없는 종류입니다')
    const next = await h.names.set('actress', '12' as never, `  ${'가'.repeat(150)}  `)
    expect(next['actress:12']).toBe('가'.repeat(100))
    expect(names.get()).toBe(next)
    expect(setNames).toHaveBeenCalledWith(next)
    expect(send).toHaveBeenCalledWith(IPC.names.onChanged, next)
    expect(await h.names.set('actress', 1, 42 as never)).not.toHaveProperty('actress:1')
    await h.names.set('director', 5, '감독')
    expect(await h.names.set('director', 5, '   ')).not.toHaveProperty('director:5')
  })

  it('내 용어집: 저장하면 원문·한국어가 있는 것만, 같은 원문은 앞의 것만 남기고 거른 목록을 돌려준다', () => {
    const { h, terms } = setup()
    const next = h.terms.set([{ ja: ' 中出し ', ko: '질내사정' }, { ja: '中出し', ko: '뒤' }, { ja: '', ko: 'x' }, { ja: 'y', ko: '' }, 7 as never, null as never])
    expect(next).toEqual([{ ja: '中出し', ko: '질내사정' }])
    expect(terms.get()).toBe(next)
    expect(h.terms.list()).toBe(next)
    expect(h.terms.set('아님' as never)).toEqual([])
  })

  it('번역 요청: 배열이 아니면 빈 목록, 글자로 바꿔 300개까지, 우선순위는 viewer 아니면 visible', () => {
    const { h, t } = setup()
    h.titles.request('ABC-001' as never, 'viewer')
    expect(t.request).toHaveBeenLastCalledWith([], 'viewer')
    h.titles.request(Array.from({ length: 400 }, (_, i) => i) as never, 'other' as never)
    const [codes, prio] = t.request.mock.calls.at(-1) as unknown as [string[], string]
    expect(codes).toHaveLength(300)
    expect(codes[0]).toBe('0')
    expect(prio).toBe('visible')
  })

  it('번역을 준비하기 전: 상태·정보는 null, 켜기·다시 번역·고치기는 알린다', () => {
    const { h } = setup(false)
    expect(h.titles.status()).toBeNull()
    expect(h.titles.info('A')).toBeNull()
    expect(h.titles.bytes()).toBe(123)
    for (const run of [() => h.titles.startNow(), () => h.titles.retranslate('A'), () => h.titles.edit('A', 'B')]) expect(run).toThrow('번역을 아직 준비하지 못했습니다')
  })

  it('다시 번역·고치기는 품번과 제목을 글자로 넘긴다', async () => {
    const { h, t } = setup()
    expect(await h.titles.retranslate(7 as never)).toBe('다시:7')
    await h.titles.edit(8 as never, undefined as never)
    expect(t.setManual).toHaveBeenCalledWith('8', '')
  })
})

describe('설정·PIN 처리기', () => {
  const setup = (opts: { pinEnabled?: boolean; verify?: { ok: boolean; retryAfterMs: number } } = {}) => {
    const settings = memStore<Settings>(defaultSettings('C:\\save'))
    const pinSet = vi.fn()
    const pinClear = vi.fn()
    const verify = vi.fn(() => opts.verify ?? { ok: true, retryAfterMs: 0 })
    const pin = { enabled: !!opts.pinEnabled, set: pinSet, clear: pinClear, verify } as unknown as PinLock
    const trim = vi.fn(async () => {})
    const register = vi.fn()
    const applyProxy = vi.fn()
    const settingsChanged = vi.fn()
    const hideChanged = vi.fn()
    const send = vi.fn()
    const h = settingsHandlers({
      settings,
      pin,
      cache: { trim } as unknown as DiskCache,
      quickHide: { register } as unknown as QuickHide,
      applyProxy,
      translate: () => ({ settingsChanged }) as unknown as TranslateService,
      hideChanged,
      send,
    })
    return { h, settings, pinSet, pinClear, verify, trim, register, applyProxy, settingsChanged, hideChanged, send }
  }

  it('설정: 범위를 바로잡고 PIN 여부는 PIN 잠금을 따르며, 바뀐 것만 바로 반영한다', () => {
    const { h, settings, trim, register, applyProxy, settingsChanged, hideChanged, send } = setup()
    const prev = settings.get()
    const next = h.settings.set({ perPage: 500, pinEnabled: true, cacheLimitGB: 2, cardSize: 'huge' as never })
    expect(next).toMatchObject({ perPage: 200, pinEnabled: false, cacheLimitGB: 2, cardSize: prev.cardSize })
    expect(settings.get()).toBe(next)
    expect(trim).toHaveBeenCalledWith(2 * 1024 ** 3)
    expect(applyProxy).not.toHaveBeenCalled()
    expect(register).not.toHaveBeenCalled()
    expect(settingsChanged).toHaveBeenCalledWith(prev, next)
    expect(send).toHaveBeenCalledWith(IPC.settings.onChanged, next)
    h.settings.set({ proxy: '127.0.0.1:9', hideShortcut: 'Ctrl+K', cacheLimitGB: 9 })
    expect(applyProxy).toHaveBeenCalledWith('127.0.0.1:9')
    expect(register).toHaveBeenCalledWith('Ctrl+K')
    // 한도를 늘리면 지우지 않는다
    expect(trim).toHaveBeenCalledTimes(1)
    // 가리기는 바뀌었을 때만 알리고, 값은 바로잡아 넘긴다
    expect(hideChanged).not.toHaveBeenCalled()
    h.settings.set({ hide: { ...prev.hide, image: false, groupCast: 999 } })
    expect(hideChanged).toHaveBeenCalledWith({ ...prev.hide, image: false, groupCast: 50 })
  })

  it('PIN: 켜져 있으면 지금 PIN을 확인하고, 막힌 동안이면 기다릴 초를 알린다', () => {
    const wrong = setup({ pinEnabled: true, verify: { ok: false, retryAfterMs: 0 } })
    expect(() => wrong.h.pin.set('1234', '0000')).toThrow('지금 PIN이 맞지 않습니다')
    expect(() => wrong.h.pin.clear('0000')).toThrow('PIN이 맞지 않습니다')
    expect(wrong.pinSet).not.toHaveBeenCalled()
    const blocked = setup({ pinEnabled: true, verify: { ok: false, retryAfterMs: 12_300 } })
    expect(() => blocked.h.pin.clear('0000')).toThrow('여러 번 틀려서 13초 뒤에 다시 시도할 수 있습니다')

    const off = setup()
    off.h.pin.set(1234 as never, undefined)
    expect(off.verify).not.toHaveBeenCalled()
    expect(off.pinSet).toHaveBeenCalledWith('1234')
    expect(off.send).toHaveBeenCalledWith(IPC.settings.onChanged, expect.objectContaining({ pinEnabled: false }))
    off.h.pin.verify(undefined as never)
    expect(off.verify).toHaveBeenLastCalledWith('')
  })
})

describe('보관함 내보내기 처리기', () => {
  it('저장 폴더에서 날짜 붙은 이름으로 저장 창을 열고, 고른 곳에 쓴다 (취소하면 null)', async () => {
    const dir = tmpDir('records-')
    const save = vi.mocked(dialog.showSaveDialog)
    const settings = memStore<Settings>(defaultSettings(path.join(dir, 'save')))
    const exportCsv = vi.fn(() => 'csv 내용')
    const h = recordHandlers({
      searches: memStore([]),
      savedSearches: memStore([]),
      library: { exportCsv } as unknown as LibraryStore,
      settings,
      win: () => null,
      send: vi.fn(),
    })
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')

    save.mockResolvedValueOnce({ canceled: true, filePath: '' })
    expect(await h.library.exportCsv(['A-1'])).toBeNull()
    expect(exportCsv).not.toHaveBeenCalled()
    expect((save.mock.calls[0] as unknown[])[1]).toEqual({
      defaultPath: path.join(dir, 'save', `CoverViewer_보관함_${stamp}.csv`),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    // 저장 창의 기본 폴더가 없으면 만든다
    expect(fs.existsSync(path.join(dir, 'save'))).toBe(true)

    const csv = path.join(dir, 'out.csv')
    save.mockResolvedValueOnce({ canceled: false, filePath: csv })
    expect(await h.library.exportCsv(undefined)).toBe(csv)
    expect(exportCsv).toHaveBeenCalledWith(undefined)
    expect(fs.readFileSync(csv, 'utf8')).toBe('csv 내용')

    const txt = path.join(dir, 'out.txt')
    save.mockResolvedValueOnce({ canceled: false, filePath: txt })
    expect(await h.library.exportTxt(['A-1', 'B-2'])).toBe(txt)
    expect((save.mock.calls[2] as unknown[])[1]).toEqual({
      defaultPath: path.join(dir, 'save', `CoverViewer_품번_${stamp}.txt`),
      filters: [{ name: '텍스트', extensions: ['txt'] }],
    })
    expect(fs.readFileSync(txt, 'utf8')).toBe('A-1\r\nB-2\r\n')
  })

  it('품번 TXT: 배열이 아니면 빈 목록으로 저장하고(예외 없음), 글자로 바꿔 20만 개까지만 쓴다', async () => {
    const dir = tmpDir('records-txt-')
    const save = vi.mocked(dialog.showSaveDialog)
    const h = recordHandlers({
      searches: memStore([]),
      savedSearches: memStore([]),
      library: {} as unknown as LibraryStore,
      settings: memStore<Settings>(defaultSettings(path.join(dir, 'save'))),
      win: () => null,
      send: vi.fn(),
    })
    const out = path.join(dir, 'out.txt')
    const write = async (codes: unknown) => {
      save.mockResolvedValueOnce({ canceled: false, filePath: out })
      expect(await h.library.exportTxt(codes as never)).toBe(out)
      return fs.readFileSync(out, 'utf8')
    }

    // 정상 입력은 한 줄에 하나, 끝에도 줄바꿈 (예전과 같다)
    expect(await write(['A-1', 'B-2'])).toBe('A-1\r\nB-2\r\n')
    expect(await write([])).toBe('\r\n')
    expect(await write([7, 'C-3'])).toBe('7\r\nC-3\r\n')
    // 배열이 아니면 빈 목록 (문자열·객체는 예전에는 join이 없어 예외였다)
    for (const bad of ['A-1\r\nB-2', 5, { length: 1 }, undefined, null]) expect(await write(bad)).toBe('\r\n')
    // 상한은 보관함이 담을 수 있는 크기보다 넉넉하다 (잘려 나가는 일이 없게)
    const big = Array.from({ length: 200_005 }, (_, i) => `A-${i}`)
    const lines = (await write(big)).split('\r\n')
    expect(lines).toHaveLength(200_001)
    expect(lines[0]).toBe('A-0')
    expect(lines[199_999]).toBe('A-199999')
    expect(lines[200_000]).toBe('')
  })
})
