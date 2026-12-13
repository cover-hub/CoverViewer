// window.api: @shared/ipc의 채널 표를 따라 만든다. on…은 main 알림 구독(끊는 함수를 돌려준다), 나머지는 invoke.
import { contextBridge, ipcRenderer } from 'electron'
import type { Api } from '@shared/api'
import { IPC, isCall, isEvent } from '@shared/ipc'

function on(channel: string, cb: (...args: unknown[]) => void): () => void {
  const listener = (_e: Electron.IpcRendererEvent, ...args: unknown[]) => cb(...args)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

/** 표의 모양 그대로 함수를 만든다. invoke는 선언한 인수 개수만 보낸다 (이벤트 객체 같은 덤이 딸려 가지 않게). */
function build(table: object): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, spec] of Object.entries(table)) {
    if (isEvent(spec)) out[key] = (cb: (...args: unknown[]) => void) => on(spec.channel, cb)
    else if (isCall(spec)) out[key] = (...args: unknown[]) => ipcRenderer.invoke(spec.channel, ...args.slice(0, spec.arity))
    else out[key] = build(spec as object)
  }
  return out
}

const api = build(IPC) as unknown as Api

contextBridge.exposeInMainWorld('api', api)
