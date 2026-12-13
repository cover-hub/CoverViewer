import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from '../router'
import { canOpenShortcutHelp, HELP_SHORTCUT, shortcutGroups } from '../shortcuts'
import { useApp, useViewer } from '../store'
import { isTyping } from '../util'
import { Icon } from './Icon'
import { moveDialogOpen } from './MoveDialog'

/** 지금 화면의 단축키. 키 처리는 뷰어보다 먼저 걸고, 열린 동안 뒤 화면으로 보내지 않는다. */
export function ShortcutHelp() {
  const { current } = useRouter()
  const { locked } = useApp()
  const { viewer } = useViewer()
  const [open, setOpen] = useState(false)
  const opened = useRef(false)
  const lockRef = useRef(locked)
  const previousFocus = useRef<HTMLElement | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  const close = useCallback(() => {
    opened.current = false
    setOpen(false)
    if (!lockRef.current && !moveDialogOpen() && previousFocus.current?.isConnected) previousFocus.current.focus({ preventScroll: true })
  }, [])
  const show = useCallback(() => {
    if (lockRef.current || moveDialogOpen()) return
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    opened.current = true
    setOpen(true)
  }, [])

  useEffect(() => {
    lockRef.current = locked
    if (opened.current) close()
  }, [locked, current, viewer, close])
  useEffect(() => {
    if (open) closeRef.current?.focus({ preventScroll: true })
  }, [open])

  // 이 구독은 다시 걸지 않는다. 뷰어의 capture 처리보다 항상 먼저 도움말 키를 받는다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (lockRef.current || moveDialogOpen()) return
      const key = {
        key: e.key,
        code: e.code,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        typing: isTyping(e),
        isComposing: e.isComposing,
        repeat: e.repeat,
      }
      if (opened.current) {
        e.stopImmediatePropagation()
        if (e.key === 'Escape' || HELP_SHORTCUT.matches(key)) {
          e.preventDefault()
          close()
        } else if (e.key === 'Tab') {
          e.preventDefault()
          const target = document.activeElement === closeRef.current ? bodyRef.current : closeRef.current
          target?.focus({ preventScroll: true })
        } else if ((e.key === 'Enter' || e.key === ' ') && e.target === closeRef.current) {
          e.preventDefault()
          close()
        } else if (e.altKey || e.ctrlKey || e.metaKey || e.key === 'Backspace') e.preventDefault()
        return
      }
      if (canOpenShortcutHelp(key, { locked: lockRef.current, moving: moveDialogOpen() })) {
        e.preventDefault()
        e.stopImmediatePropagation()
        show()
      }
    }
    const onMouse = (e: MouseEvent) => {
      if (opened.current && !lockRef.current && !moveDialogOpen() && (e.button === 3 || e.button === 4)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onMouse, true)
    window.addEventListener('mouseup', onMouse, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onMouse, true)
      window.removeEventListener('mouseup', onMouse, true)
    }
  }, [close, show])

  const help = shortcutGroups(current, !!viewer)
  return (
    <>
      <button className="icon-btn" title="단축키 도움말 (?)" aria-label="단축키 도움말" onClick={show}>
        ?
      </button>
      {open &&
        !locked &&
        createPortal(
          <div
            className="shortcut-help-backdrop"
            onClick={(e) => {
              if (e.target === e.currentTarget) close()
            }}
          >
            <section className="shortcut-help" role="dialog" aria-modal="true" aria-labelledby="shortcut-help-title" aria-describedby="shortcut-help-note">
              <header>
                <h2 id="shortcut-help-title">{help.title} 단축키</h2>
                <button ref={closeRef} className="icon-btn" title="도움말 닫기 (Esc)" aria-label="도움말 닫기" onClick={close}>
                  <Icon name="close" size={20} />
                </button>
              </header>
              <div ref={bodyRef} className="shortcut-help-body" tabIndex={0} aria-label="단축키 표">
                {help.groups.map((group) => (
                  <table key={group.title}>
                    <caption>{group.title}</caption>
                    <tbody>
                      {group.rows.map((row) => (
                        <tr key={row.keys}>
                          <th scope="row">
                            <kbd>{row.keys}</kbd>
                          </th>
                          <td>{row.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ))}
                <p id="shortcut-help-note">{help.note}</p>
              </div>
              <footer>Esc 또는 ?로 닫기</footer>
            </section>
          </div>,
          document.body,
        )}
    </>
  )
}
