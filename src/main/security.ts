import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { JsonStore } from './jsonStore'

interface PinFile {
  salt: string
  hash: string
}

const MAX_TRIES = 5
const LOCKOUT_MS = 30_000

/** PIN 잠금. PIN은 저장하지 않고 scrypt 해시만 남긴다. */
export class PinLock {
  private store: JsonStore<PinFile | null>
  private fails = 0
  private blockedUntil = 0

  constructor(file: string) {
    this.store = new JsonStore<PinFile | null>(file, null, (loaded) => {
      const r = loaded as PinFile | null
      return r && typeof r.salt === 'string' && typeof r.hash === 'string' ? r : null
    })
  }

  get enabled(): boolean {
    return this.store.get() !== null
  }

  static valid(pin: string): boolean {
    return /^\d{4,8}$/.test(pin)
  }

  private digest(pin: string, salt: string): Buffer {
    return scryptSync(pin, Buffer.from(salt, 'hex'), 32)
  }

  set(pin: string): void {
    if (!PinLock.valid(pin)) throw new Error('PIN은 숫자 4~8자리여야 합니다')
    const salt = randomBytes(16).toString('hex')
    this.store.set({ salt, hash: this.digest(pin, salt).toString('hex') })
    if (!this.store.flush()) throw new Error('PIN을 저장하지 못했습니다')
  }

  clear(): void {
    this.store.set(null)
    if (!this.store.flush()) throw new Error('PIN 해제를 저장하지 못했습니다')
  }

  /** 맞으면 true. 5번 틀리면 30초 동안 확인하지 않는다. */
  verify(pin: string): { ok: boolean; retryAfterMs: number } {
    const saved = this.store.get()
    if (!saved) return { ok: true, retryAfterMs: 0 }
    const now = Date.now()
    if (now < this.blockedUntil) return { ok: false, retryAfterMs: this.blockedUntil - now }
    // 저장된 값이 깨져 길이가 다르면 timingSafeEqual이 예외를 던지므로 먼저 길이를 본다.
    const stored = Buffer.from(String(saved.hash), 'hex')
    const ok = typeof pin === 'string' && pin.length <= 16 && stored.length === 32 && timingSafeEqual(this.digest(pin, String(saved.salt)), stored)
    if (ok) {
      this.fails = 0
      return { ok: true, retryAfterMs: 0 }
    }
    this.fails++
    if (this.fails >= MAX_TRIES) {
      this.fails = 0
      this.blockedUntil = now + LOCKOUT_MS
      return { ok: false, retryAfterMs: LOCKOUT_MS }
    }
    return { ok: false, retryAfterMs: 0 }
  }
}
