import { screen, type BrowserWindow, type Rectangle } from 'electron'
import { JsonStore } from './jsonStore'
import { fitBounds, sameSize } from './windowFit'

interface WindowState {
  bounds: Rectangle | null
  maximized: boolean
}

const DEFAULT_SIZE = { width: 1400, height: 900 }

/** 창 크기·위치·최대화 상태를 기억한다. 모니터 구성이 바뀌어 화면 밖이면 가운데로. */
export class WindowStateKeeper {
  private store: JsonStore<WindowState>

  constructor(file: string) {
    this.store = new JsonStore<WindowState>(file, { bounds: null, maximized: false })
  }

  /** BrowserWindow 생성 옵션에 넣을 크기·위치 */
  initial(): { width: number; height: number; x?: number; y?: number } {
    const b = this.store.get().bounds
    if (!b || b.width < 400 || b.height < 300) return { ...DEFAULT_SIZE }
    // 창의 가운데가 어느 모니터 작업 영역 안에 있어야 쓴다.
    const cx = b.x + b.width / 2
    const cy = b.y + b.height / 2
    const visible = screen.getAllDisplays().some((d) => cx >= d.workArea.x && cx <= d.workArea.x + d.workArea.width && cy >= d.workArea.y && cy <= d.workArea.y + d.workArea.height)
    return visible ? { x: b.x, y: b.y, width: b.width, height: b.height } : { width: b.width, height: b.height }
  }

  /**
   * 만든 창을 저장한 크기에 맞춘다. 배율이 1.0이 아닌 모니터에서는 생성 크기로 넘긴 값이 몇 px 더 큰 창이 되어
   * 켤 때마다 커졌다 (windowFit.ts). 창이 아직 안 보일 때(show: false) 부른다.
   */
  fit(win: BrowserWindow): void {
    const b = this.store.get().bounds
    if (!b || b.width < 400 || b.height < 300) return
    const at = this.initial()
    // 위치가 화면 밖이라 initial()이 위치를 뺐으면 창이 놓인 자리를 그대로 둔다.
    const pos = at.x === undefined || at.y === undefined ? win.getBounds() : b
    fitBounds({ x: pos.x, y: pos.y, width: b.width, height: b.height }, (ask) => {
      win.setBounds(ask)
      return win.getBounds()
    })
  }

  get maximized(): boolean {
    return this.store.get().maximized
  }

  track(win: BrowserWindow): void {
    let timer: NodeJS.Timeout | null = null
    const save = () => {
      if (win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return
      const maximized = win.isMaximized()
      const saved = this.store.get().bounds
      const now = win.getBounds()
      // 최대화 상태에서는 원래 크기를 지키려고 bounds를 덮어쓰지 않는다. 저장한 값과 반올림 오차만 다르면 그대로 둔다 (켤 때마다 1~2px씩 흔들리지 않게).
      const keep = maximized || (saved && Math.abs(saved.x - now.x) <= 2 && Math.abs(saved.y - now.y) <= 2 && sameSize(saved, now))
      this.store.set({ bounds: keep ? saved : now, maximized })
    }
    const later = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(save, 400)
    }
    win.on('resize', later)
    win.on('move', later)
    win.on('maximize', save)
    win.on('unmaximize', save)
    win.on('close', () => {
      save()
      this.store.flush()
    })
  }
}
