// 설정·PIN IPC. 설정을 바꾸면 프록시·빠른 숨기기 단축키·캐시 한도·번역 서버에 바로 반영한다.
import type { Api } from '@shared/api'
import { IPC } from '@shared/ipc'
import type { Settings } from '@shared/types'
import type { DiskCache } from '../covers'
import type { JsonStore } from '../jsonStore'
import type { QuickHide } from '../quickHide'
import type { PinLock } from '../security'
import { sanitizeSettings } from '../settings'
import type { TranslateService } from '../translate/service'
import { str } from './args'
import type { Handlers, Send } from './register'

export interface SettingsIpcDeps {
  settings: JsonStore<Settings>
  pin: PinLock
  cache: DiskCache
  quickHide: QuickHide
  applyProxy: (proxy: string) => void
  translate: () => TranslateService | null
  /** 가리기 설정이 바뀜: 검색 워커에 걸고 팔로우 새 작품 수를 다시 센다 */
  hideChanged: (hide: Settings['hide']) => void
  send: Send
}

export function settingsHandlers({ settings, pin, cache, quickHide, applyProxy, translate, hideChanged, send }: SettingsIpcDeps): Pick<Handlers<Api>, 'settings' | 'pin'> {
  const setPinEnabled = () => {
    const next = { ...settings.get(), pinEnabled: pin.enabled }
    settings.set(next)
    send(IPC.settings.onChanged, next)
  }
  /** 설정 화면에서 지금 PIN 확인. 잠시 막힌 동안이면 맞는 PIN이어도 기다리라고 알린다. */
  const requirePin = (value: unknown, wrong: string) => {
    const r = pin.verify(str(value))
    if (r.ok) return
    if (r.retryAfterMs) throw new Error(`여러 번 틀려서 ${Math.ceil(r.retryAfterMs / 1000)}초 뒤에 다시 시도할 수 있습니다`)
    throw new Error(wrong)
  }

  return {
    settings: {
      get: () => settings.get(),
      set: (patch) => {
        const prev = settings.get()
        const next = sanitizeSettings({ ...prev, ...patch, pinEnabled: pin.enabled }, prev)
        settings.set(next)
        if (next.proxy !== prev.proxy) applyProxy(next.proxy)
        if (next.hideShortcut !== prev.hideShortcut) quickHide.register(next.hideShortcut)
        if (next.cacheLimitGB < prev.cacheLimitGB) cache.trim(next.cacheLimitGB * 1024 ** 3).catch(() => {})
        translate()?.settingsChanged(prev, next)
        if (JSON.stringify(next.hide) !== JSON.stringify(prev.hide)) hideChanged(next.hide)
        send(IPC.settings.onChanged, next)
        return next
      },
    },

    pin: {
      set: (newPin, currentPin) => {
        if (pin.enabled) requirePin(currentPin, '지금 PIN이 맞지 않습니다')
        pin.set(String(newPin))
        setPinEnabled()
      },
      clear: (currentPin) => {
        requirePin(currentPin, 'PIN이 맞지 않습니다')
        pin.clear()
        setPinEnabled()
      },
      verify: (value) => pin.verify(str(value)),
    },
  }
}
