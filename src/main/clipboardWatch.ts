// 클립보드의 품번 감지: 창으로 돌아오면 클립보드를 보고 품번이 있으면 화면에 알린다.
// 앱을 켜기 전에 복사해 둔 것과 앱에서 복사한 것은 묻지 않는다.
import { clipboard } from 'electron'
import { findCodes } from '@shared/codes'

export class ClipboardWatch {
  private last = ''

  constructor(
    private enabled: () => boolean,
    private onCodes: (codes: string[]) => void,
  ) {
    Promise.resolve(clipboard.readText())
      .then((t) => (this.last = t))
      .catch(() => {})
  }

  /** 창으로 돌아올 때 */
  async check(): Promise<void> {
    if (!this.enabled()) return
    let text = ''
    try {
      text = await clipboard.readText()
    } catch {
      return
    }
    if (!text || text === this.last || text.length > 20_000) return
    this.last = text
    const codes = findCodes(text)
    if (codes.length) this.onCodes(codes.slice(0, 500))
  }

  /** 앱에서 복사 (돌아와도 다시 묻지 않는다) */
  copy(text: string): void {
    this.last = text
    clipboard.writeText(text)
  }
}
