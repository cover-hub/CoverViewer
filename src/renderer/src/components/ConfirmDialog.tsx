import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { appConfirm, type ConfirmDetails } from '../confirmController'
import { useRouter } from '../router'
import { useApp, useViewer } from '../store'
import { Icon } from './Icon'

/** 모든 확인은 취소에 초점을 둔다. Enter는 지금 초점을 둔 버튼만 누른다. */
export function ConfirmDialog() {
  const request = useSyncExternalStore(appConfirm.subscribe, appConfirm.getSnapshot)
  const { locked } = useApp()
  const { viewer } = useViewer()
  const { current } = useRouter()
  const panel = useRef<HTMLElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const context = useRef({ locked, current, viewer })
  useLayoutEffect(() => {
    context.current = { locked, current, viewer }
  }, [locked, current, viewer])

  useLayoutEffect(() => {
    appConfirm.cancel()
    appConfirm.setEnabled(!locked)
    return () => appConfirm.setEnabled(false)
  }, [locked, current, viewer])

  // Shell의 첫 자식이므로 도움말·뷰어보다 먼저 capture를 건다. 열고 닫아도 구독 순서를 유지한다.
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const pending = appConfirm.getSnapshot()
      if (!pending) return
      e.stopImmediatePropagation()
      if (e.type === 'keyup') {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') e.preventDefault()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        appConfirm.answer(pending.id, false)
      } else if (e.key === 'Tab') {
        e.preventDefault()
        const targets = Array.from(panel.current?.querySelectorAll<HTMLElement>('button, [tabindex="0"]') ?? [])
        const at = targets.indexOf(document.activeElement as HTMLElement)
        targets[(at + (e.shiftKey ? -1 : 1) + targets.length) % targets.length]?.focus({ preventScroll: true })
      } else if (e.key === 'Enter' || e.key === ' ') {
        if (document.activeElement instanceof HTMLButtonElement && panel.current?.contains(document.activeElement)) {
          e.preventDefault()
          if (!e.repeat && !e.isComposing) document.activeElement.click()
        } else if (e.key === 'Enter') e.preventDefault()
      } else if (e.altKey || e.ctrlKey || e.metaKey || e.key === 'Backspace') e.preventDefault()
    }
    const onMouse = (e: MouseEvent) => {
      if (appConfirm.getSnapshot() && (e.button === 3 || e.button === 4)) {
        e.preventDefault()
        e.stopImmediatePropagation()
      }
    }
    const onFocus = (e: FocusEvent) => {
      if (appConfirm.getSnapshot() && !panel.current?.contains(e.target as Node)) cancel.current?.focus({ preventScroll: true })
    }
    const onExit = () => appConfirm.setEnabled(false)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey, true)
    window.addEventListener('mousedown', onMouse, true)
    window.addEventListener('mouseup', onMouse, true)
    window.addEventListener('focusin', onFocus, true)
    window.addEventListener('beforeunload', onExit)
    window.addEventListener('pagehide', onExit)
    const off = window.api.app.onSaveTabState(onExit)
    return () => {
      off()
      onExit()
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('mousedown', onMouse, true)
      window.removeEventListener('mouseup', onMouse, true)
      window.removeEventListener('focusin', onFocus, true)
      window.removeEventListener('beforeunload', onExit)
      window.removeEventListener('pagehide', onExit)
    }
  }, [])

  useLayoutEffect(() => {
    if (!request || locked) return
    const opened = context.current
    const previous = request.origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    const app = document.querySelector<HTMLElement>('.app')
    if (app) app.inert = true
    cancel.current?.focus({ preventScroll: true })
    return () => {
      if (app) app.inert = false
      if (previous?.isConnected) previous.focus({ preventScroll: true })
      // 호출한 쪽의 finally에서 단추 잠금이 풀린 뒤에도 돌아간다. 다음 확인이나 화면 이동에는 끼어들지 않는다.
      const restore = (remaining: number) =>
        requestAnimationFrame(() => {
          const now = context.current
          if (
            !previous?.isConnected ||
            document.activeElement !== document.body ||
            !appConfirm.isEnabled() ||
            appConfirm.getSnapshot() ||
            now.locked ||
            now.current !== opened.current ||
            now.viewer !== opened.viewer
          )
            return
          previous.focus({ preventScroll: true })
          if (document.activeElement !== previous && remaining > 0) restore(remaining - 1)
        })
      restore(3)
    }
  }, [request, locked])

  if (!request || locked) return null
  const answer = (ok: boolean) => appConfirm.answer(request.id, ok)
  return createPortal(
    <div
      className="app-confirm-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) answer(false)
      }}
    >
      <section ref={panel} className="app-confirm" role="dialog" aria-modal="true" aria-labelledby="app-confirm-title" aria-describedby="app-confirm-body">
        <header>
          <h2 id="app-confirm-title">확인</h2>
          <button className="icon-btn" data-confirm="close" aria-label="확인 창 닫기" title="닫기 (Esc)" onClick={() => answer(false)}>
            <Icon name="close" size={20} />
          </button>
        </header>
        <div className="app-confirm-body" id="app-confirm-body" tabIndex={0}>
          {request.text}
          {request.details && <DetailList key={request.id} details={request.details} />}
        </div>
        <footer>
          <button ref={cancel} className="btn" data-confirm="cancel" onClick={() => answer(false)}>
            취소
          </button>
          <button className="btn primary" data-confirm="accept" onClick={() => answer(true)}>
            확인
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  )
}

/** 목록을 펼쳐도 확인 답은 보내지 않는다. 새 확인에서는 다시 접는다. */
function DetailList({ details }: { details: ConfirmDetails }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="app-confirm-details">
      <button className="btn small" aria-expanded={open} aria-controls="app-confirm-list" onClick={() => setOpen((v) => !v)}>
        {open ? '전체 목록 접기' : details.label}
      </button>
      {open && <pre id="app-confirm-list">{details.text}</pre>}
    </div>
  )
}
