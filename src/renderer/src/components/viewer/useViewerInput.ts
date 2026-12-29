import { useEffect, type Dispatch, type SetStateAction } from 'react'
import type { LibraryEntry, WorkSummary, WorkDetail } from '@shared/types'
import type { useApp } from '../../store'
import { isTyping } from '../../util'
import type { useVideos } from '../../videos'
import { NO_ZOOM, skimAdvances, stepSample, viewerKeyAction, type Zoom } from '../../viewerLogic'
import { moveDialogOpen } from '../MoveDialog'
import type { Stage } from './types'

type Input = Pick<ReturnType<typeof useVideos>, 'owned' | 'ratingBusy' | 'rate' | 'playWork'> & {
  locked: boolean
  stage: Stage
  setStage: Dispatch<SetStateAction<Stage>>
  item: WorkSummary
  gallery: WorkDetail['gallery']
  setZoom: Dispatch<SetStateAction<Zoom>>
  setPanel: Dispatch<SetStateAction<boolean>>
  patchLibrary: ReturnType<typeof useApp>['patchLibrary']
  entry: LibraryEntry | undefined
  title: string | null
  skim: boolean
  go(delta: number): void
  zoomAt(factor: number): void
  goBack(): void
  goForward(): void
  toggleSkim(): void
  close(): void
  actualSize(): void
  toggleSide(): void
  skimNext(): void
  save(): Promise<void>
}

export function useViewerInput({
  locked,
  stage,
  setStage,
  goBack,
  goForward,
  owned,
  item,
  ratingBusy,
  rate,
  go,
  gallery,
  toggleSkim,
  close,
  zoomAt,
  setZoom,
  actualSize,
  setPanel,
  toggleSide,
  patchLibrary,
  entry,
  title,
  skim,
  skimNext,
  save,
  playWork,
}: Input) {
  // ---------- 키보드 (어느 키가 무엇을 하는지는 viewerLogic.ts의 viewerKeyAction) ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 잠금 화면이 떠 있으면 뷰어 단축키를 받지 않는다 (잠금 화면이 키를 막는다). 옮기기 창도 같다 (그 창이 키를 받는다)
      if (locked || moveDialogOpen()) return
      const a = viewerKeyAction(
        { key: e.key, code: e.code, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, typing: isTyping(e), repeat: e.repeat },
        { cover: stage.kind === 'cover', sample: stage.kind === 'sample' },
      )
      if (a.kind === 'ignore') return
      if (a.kind === 'typing') {
        if (a.blur) (e.target as HTMLElement).blur()
        e.stopPropagation()
        return
      }
      if (a.kind === 'held') {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      // 뒤로 가기 (Alt+←, Backspace): 비슷한 작품에서 왔으면 그 작품으로, 아니면 뷰어를 닫고 목록으로. 화면 이동(라우터)까지 가지 않게 막는다.
      if (a.kind === 'back') {
        e.preventDefault()
        e.stopPropagation()
        if (a.toCover) setStage({ kind: 'cover' })
        else goBack()
        return
      }
      // 앞으로 가기 (Alt+→): 뒤로 가기로 떠난 비슷한 작품으로. 갈 곳이 없어도 뒤 화면이 움직이지 않게 막는다
      if (a.kind === 'forward') {
        e.preventDefault()
        e.stopPropagation()
        goForward()
        return
      }
      // 내 평점: Shift+1~4, Shift+0은 지우기 (이 작품의 내 파일 모두, 이름의 ㅁ 부분만). 0·1만 누르면 확대 단축키라 Shift를 쓴다.
      if (a.kind === 'rate') {
        const files = owned.get(item.code)?.files ?? []
        if (!files.length) return
        e.preventDefault()
        e.stopPropagation()
        if (!files.some((f) => ratingBusy.has(f.id))) void rate(files, a.rating)
        return
      }
      let handled = true
      switch (a.command) {
        case 'prev':
          go(-1)
          break
        case 'next':
          go(1)
          break
        case 'prevSample':
        case 'nextSample': {
          const to = stage.kind === 'sample' ? stepSample(stage.i, a.command === 'nextSample' ? 1 : -1, gallery.length) : null
          if (to !== null) setStage({ kind: 'sample', i: to })
          break
        }
        case 'toggleSkim':
          toggleSkim()
          break
        case 'toCover':
          setStage({ kind: 'cover' })
          break
        case 'close':
          close()
          break
        case 'zoomIn':
          zoomAt(1.25)
          break
        case 'zoomOut':
          zoomAt(0.8)
          break
        case 'zoomReset':
          setZoom(NO_ZOOM)
          break
        case 'actualSize':
          actualSize()
          break
        case 'togglePanel':
          // I 키는 열림을 기억한다 (정보 단추는 기억하지 않는다)
          setPanel((p) => {
            try {
              localStorage.setItem('viewer.panel', p ? '0' : '1')
            } catch {
              // 저장 못 해도 지금 화면에는 반영
            }
            return !p
          })
          break
        case 'toggleSide':
          toggleSide()
          break
        case 'favorite':
          void patchLibrary(item.code, { favorite: !entry?.favorite, title })
          if (skimAdvances(a.command, skim)) skimNext()
          break
        case 'checked':
          void patchLibrary(item.code, { checked: !entry?.checked, title })
          if (skimAdvances(a.command, skim)) skimNext()
          break
        case 'save':
          void save()
          break
        case 'play': {
          if (owned.get(item.code)?.online) void playWork(item.code)
          else handled = false
          break
        }
        default:
          handled = false
      }
      e.stopPropagation()
      if (handled) e.preventDefault()
    }
    // 마우스 뒤로 버튼: 비슷한 작품에서 왔으면 그 작품으로, 아니면 닫는다. 앞으로 버튼: 뒤로 가기로 떠난 작품으로
    // (뒤 화면의 라우터 뒤로·앞으로 가기보다 먼저 받는다)
    const onMouse = (e: MouseEvent) => {
      if (locked || moveDialogOpen() || (e.button !== 3 && e.button !== 4)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.button === 4) goForward()
      else if (stage.kind !== 'cover') setStage({ kind: 'cover' })
      else goBack()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mouseup', onMouse, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mouseup', onMouse, true)
    }
  })
}
