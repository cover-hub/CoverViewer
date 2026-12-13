// 뷰어 오른쪽의 "비슷한 작품" 패널. 정보 패널 아래 목록과 같은 조회·기준 버튼을 큰 카드로 보여 준다.
// 왼쪽 가장자리를 끌어 너비를 바꾸고(두 번 클릭하면 기본 너비), 열림·너비는 설정에 남는다.
import { useEffect, useRef, useState } from 'react'
import { SIMILAR_PANEL_WIDTH, type WorkDetail, type WorkSummary } from '@shared/types'
import type { ViewerPaging } from '../viewerPaging'
import { useApp } from '../store'
import { Icon } from './Icon'
import { SimilarModes, useSimilar, useSimilarBody } from './SimilarList'

/** 표지 자리로 남겨 둘 최소 너비 (표지가 너무 작아지지 않게) */
const MIN_STAGE = 400

/** 창에 맞춘 너비: 최소 280px, 창의 65%까지, 정보 패널(reserved)을 빼고도 표지 자리를 MIN_STAGE만큼 남긴다 */
function fitWidth(want: number, winW: number, reserved: number): number {
  const max = Math.max(SIMILAR_PANEL_WIDTH.min, Math.min(winW * 0.65, winW - reserved - MIN_STAGE))
  return Math.round(Math.min(max, Math.max(SIMILAR_PANEL_WIDTH.min, want)))
}

export function SimilarPanel({
  workId,
  detail,
  reserved,
  back,
  onOpen,
  onBack,
  onClose,
}: {
  workId: number | null
  detail: WorkDetail | null
  /** 이 패널 말고 표지 옆에 붙은 것의 너비 (열린 정보 패널) */
  reserved: number
  /** 뒤로 가면 돌아갈 품번 (비슷한 작품을 눌러 넘어왔을 때) */
  back: string | null
  onOpen(items: WorkSummary[], index: number, paging?: ViewerPaging): void
  onBack(): void
  onClose(): void
}) {
  const { settings, updateSettings } = useApp()
  const s = useSimilar(workId)
  const body = useSimilarBody(s, onOpen, 'medium', 'similar-side-grid')
  // 원하는 너비(저장값)와 창 너비. 창이 좁아지면 화면에서만 줄이고 저장값은 그대로 둔다
  const [want, setWant] = useState(settings.similarPanelWidth)
  const [winW, setWinW] = useState(() => window.innerWidth)
  const width = fitWidth(want, winW, reserved)
  const asideRef = useRef<HTMLElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; from: number; now: number } | null>(null)

  useEffect(() => {
    const onResize = () => setWinW(window.innerWidth)
    window.addEventListener('resize', onResize)
    // 끄는 중에 패널이 닫혀도 커서 표시를 남기지 않는다
    const viewer = asideRef.current?.parentElement
    return () => {
      window.removeEventListener('resize', onResize)
      viewer?.classList.remove('similar-resizing')
    }
  }, [])

  // 다른 작품·기준으로 바뀌면 목록 맨 위부터
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [s.key])

  const save = (w: number) => {
    setWant(w)
    if (w !== settings.similarPanelWidth) void updateSettings({ similarPanelWidth: w })
  }

  /** 끄는 동안은 뷰어 전체에 좌우 커서 (손잡이 밖으로 나가도) */
  const setResizing = (on: boolean) => asideRef.current?.parentElement?.classList.toggle('similar-resizing', on)

  const endDrag = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setResizing(false)
    // 움직이지 않았으면(두 번 클릭의 첫 클릭 등) 저장하지 않는다 (창 때문에 줄어 보이는 값으로 덮지 않게)
    if (d.now !== d.from) save(d.now)
  }

  return (
    <aside ref={asideRef} className="similar-side" style={{ width }}>
      <div
        className="similar-resize"
        role="separator"
        aria-orientation="vertical"
        title="끌어서 너비 조절 · 두 번 클릭하면 기본 너비"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, from: width, now: width }
          setResizing(true)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          // 끄는 동안은 너비만 바로 바꾸고(카드를 다시 그리지 않는다) 놓을 때 저장한다
          d.now = fitWidth(d.from + d.x - e.clientX, window.innerWidth, reserved)
          if (asideRef.current) asideRef.current.style.width = `${d.now}px`
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => save(SIMILAR_PANEL_WIDTH.default)}
      />
      <div className="ss-head">
        <h3>
          비슷한 작품
          {s.items && s.count > 0 && <span className="muted small">{s.count.toLocaleString()}편</span>}
        </h3>
        <div className="spacer" />
        {back && (
          <button className="btn small" title="뒤로 (Backspace · 마우스 뒤로 버튼). 앞으로는 Alt+→ · 마우스 앞으로 버튼" onClick={onBack}>
            <Icon name="back" size={14} /> {back}
          </button>
        )}
        <button className="icon-btn" title="패널 닫기 (R)" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      {workId !== null && <SimilarModes detail={detail} />}
      <div ref={scrollRef} className="ss-body">
        {workId === null ? <p className="muted small">작품 데이터에 없는 품번이라 비슷한 작품을 찾을 수 없습니다.</p> : body}
      </div>
    </aside>
  )
}
