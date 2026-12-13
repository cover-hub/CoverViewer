// 창 소리 끄기: 숨겼거나 잠겨 있는 동안은 소리를 끈다 (잠금 화면 뒤에서 샘플 영상이 계속 울리지 않게).
// 이유가 하나라도 남아 있으면 꺼 두고, 모두 사라지면 켠다. electron을 가져오지 않아 테스트가 직접 부른다.
export type MuteReason = 'hidden' | 'locked'

export class AudioGate {
  private reasons = new Set<MuteReason>()
  private applied = false

  /** apply(muted): webContents.setAudioMuted. 상태가 바뀔 때만 부른다 */
  constructor(private apply: (muted: boolean) => void) {}

  get muted(): boolean {
    return this.reasons.size > 0
  }

  set(reason: MuteReason, on: boolean): void {
    if (on) this.reasons.add(reason)
    else this.reasons.delete(reason)
    if (this.muted !== this.applied) {
      this.applied = this.muted
      this.apply(this.applied)
    }
  }
}
