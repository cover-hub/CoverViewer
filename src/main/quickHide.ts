// 빠른 숨기기: 전역 단축키로 창을 숨기고 다시 보인다. 설정에 따라 숨길 때 PIN 잠금 화면을 건다.
import { globalShortcut, type BrowserWindow } from 'electron'
import { AudioGate } from './audioGate'
import { showWindow } from './window'

export class QuickHide {
  private ok = true
  /** 숨겼거나 잠겨 있는 동안 창 소리를 끈다 */
  private audio = new AudioGate((muted) => {
    const win = this.win()
    if (win && !win.isDestroyed()) win.webContents.setAudioMuted(muted)
  })

  constructor(
    private win: () => BrowserWindow | null,
    private accelerator: () => string,
    /** 숨길 때 잠금 화면을 건다 (설정과 PIN이 모두 켜져 있으면) */
    private lockOnHide: () => void,
  ) {}

  toggle(): void {
    const win = this.win()
    if (!win || win.isDestroyed()) return
    if (win.isVisible() && !win.isMinimized()) {
      this.lockOnHide()
      if (win.isFullScreen()) win.setFullScreen(false)
      win.hide()
      this.audio.set('hidden', true)
    } else {
      showWindow(win)
      this.audio.set('hidden', false)
    }
  }

  /** 화면이 잠금 상태를 알린다: 잠겨 있는 동안은 보이는 창이라도 소리를 끈다 (풀면 켠다) */
  setLocked(locked: boolean): void {
    this.audio.set('locked', locked)
  }

  register(accel: string): void {
    globalShortcut.unregisterAll()
    this.ok = true
    if (!accel) return
    try {
      this.ok = globalShortcut.register(accel, () => this.toggle())
    } catch {
      this.ok = false
    }
  }

  status(): { accelerator: string; ok: boolean } {
    return { accelerator: this.accelerator(), ok: this.ok }
  }
}
