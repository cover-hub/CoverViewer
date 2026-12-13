// IPC 처리기 등록과 화면 알림. 채널 이름은 모두 @shared/ipc의 표에서 가져온다.
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isCall, isEvent, type ChannelTable, type EventSpec } from '@shared/ipc'
import { logError } from '../appLog'

type Fn = (...args: any[]) => any

/**
 * Api 모양 그대로의 처리기 (on… 알림은 뺀다). 인수는 화면이 보낸 값이므로 처리기 안에서 다시 확인한다.
 * 돌려주는 값은 그대로든 Promise든 된다.
 */
export type Handlers<T> = {
  [K in keyof T as K extends `on${Capitalize<string>}` ? never : K]: T[K] extends Fn ? (...args: Parameters<T[K]>) => Awaited<ReturnType<T[K]>> | ReturnType<T[K]> : Handlers<T[K]>
}

/** main → 화면 알림 (창이 없으면 버린다) */
export type Send = <A extends unknown[]>(spec: EventSpec<A>, ...args: A) => void

/** 알림을 받는 창 (BrowserWindow의 일부) */
interface SendTarget {
  isDestroyed(): boolean
  webContents: { send(channel: string, ...args: any[]): void }
}

/** 창에 보내는 `Send`를 만든다. 창은 보낼 때마다 얻으므로 아직 없거나(null) 닫혔으면 버린다. 채널은 표의 알림(IPC.<묶음>.on…)으로만 고른다 */
export function sendTo(target: () => SendTarget | null): Send {
  return (spec, ...args) => {
    const w = target()
    if (w && !w.isDestroyed()) w.webContents.send(spec.channel, ...args)
  }
}

/** 요청을 보낸 화면이 앱 화면인지 가리는 함수 (createWindow가 건다). 걸기 전에는 모든 요청을 거절한다 */
let appUrlCheck: ((url: string) => boolean) | null = null
export function setAppUrlCheck(check: ((url: string) => boolean) | null): void {
  appUrlCheck = check
}

/** 요청을 보낸 프레임의 주소 (이미 닫힌 프레임이면 빈 글자) */
function senderUrl(e: IpcMainInvokeEvent): string {
  try {
    return e.senderFrame?.url ?? ''
  } catch {
    return ''
  }
}

/** 앱 화면이 아닌 곳(창이 옮겨 간 다른 파일·주소)에서 온 요청은 처리하지 않는다. 그런 화면에는 preload가 다시 돌아 window.api가 생기기 때문이다 */
/** 거절한 주소 (같은 주소는 한 번만 기록한다). 배포판에서 앱 화면 판별이 어긋나 모든 요청이 막히면 app.log로 원인을 본다 */
const refused = new Set<string>()

function assertFromApp(e: IpcMainInvokeEvent): void {
  const url = senderUrl(e)
  if (url && appUrlCheck?.(url)) return
  if (!refused.has(url) && refused.size < 20) {
    refused.add(url)
    logError('ipc', new Error(`허용되지 않은 화면의 요청을 거절했습니다: ${url || '(주소 없음)'}`))
  }
  throw new Error('허용되지 않은 화면의 요청입니다')
}

/** 채널 표를 따라 처리기를 ipcMain에 건다. 앱 화면이 아닌 곳의 요청은 거절한다 */
export function registerHandlers<T>(table: ChannelTable<T>, handlers: Handlers<T>): void {
  const h = handlers as Record<string, unknown>
  for (const [key, spec] of Object.entries(table as Record<string, unknown>)) {
    if (isEvent(spec)) continue
    if (isCall(spec)) {
      const fn = h[key] as Fn
      ipcMain.handle(spec.channel, (e, ...args) => {
        assertFromApp(e)
        return fn(...args)
      })
    } else registerHandlers(spec as ChannelTable<unknown>, h[key] as Handlers<unknown>)
  }
}
