import { useEffect, useRef, useState } from 'react'
import { useApp } from '../store'
import { Icon } from './Icon'

/** PIN 잠금 화면. 잠긴 동안은 뒤의 화면을 가리고 키 입력도 막는다. */
export function LockScreen() {
  const { unlock } = useApp()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [wait, setWait] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    // 잠금 화면 밖으로 가는 키 입력(뷰어 단축키 등)을 막는다.
    // PIN 칸에서도 Alt 조합(Alt+← 뒤로 가기 등)은 막는다.
    const block = (e: KeyboardEvent) => {
      if (e.target !== inputRef.current || e.altKey) {
        e.stopPropagation()
        e.preventDefault()
        inputRef.current?.focus()
      }
    }
    // 마우스 뒤로·앞으로 버튼도 뒤의 화면을 움직이지 않게 막는다.
    const blockMouse = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.stopPropagation()
        e.preventDefault()
      }
    }
    window.addEventListener('keydown', block, true)
    window.addEventListener('mousedown', blockMouse, true)
    window.addEventListener('mouseup', blockMouse, true)
    return () => {
      window.removeEventListener('keydown', block, true)
      window.removeEventListener('mousedown', blockMouse, true)
      window.removeEventListener('mouseup', blockMouse, true)
    }
  }, [])

  useEffect(() => {
    if (wait <= 0) return
    const t = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000)
    return () => clearTimeout(t)
  }, [wait])

  const submit = async () => {
    if (!pin || wait) return
    let r: Awaited<ReturnType<typeof unlock>>
    try {
      r = await unlock(pin)
    } catch (e) {
      setPin('')
      setError(`확인하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
      return
    }
    if (r.ok) return
    setPin('')
    if (r.retryAfterMs) {
      setWait(Math.ceil(r.retryAfterMs / 1000))
      setError('여러 번 틀려서 잠시 기다려야 합니다')
    } else setError('PIN이 맞지 않습니다')
    inputRef.current?.focus()
  }

  return (
    <div className="lock-screen">
      <form
        className="lock-box"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Icon name="lock" size={40} />
        <h2>잠겨 있습니다</h2>
        <input
          ref={inputRef}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          disabled={wait > 0}
          placeholder={wait ? `${wait}초 뒤에 다시 입력` : 'PIN'}
          onChange={(e) => {
            setPin(e.target.value.replace(/\D/g, '').slice(0, 8))
            setError(null)
          }}
        />
        <button className="btn primary" type="submit" disabled={!pin || wait > 0}>
          열기
        </button>
        {error && <p className="err small">{error}</p>}
      </form>
    </div>
  )
}
