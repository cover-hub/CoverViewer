// 뷰어의 한국어 제목: "다시 번역"(예전 결과를 쓰지 않고 새로)과 "직접 고치기". 고친 제목은 "직접 고침"으로 표시한다.
import { useEffect, useState, type ReactNode } from 'react'
import { useApp, useKoTitles, useTranslate } from '../store'
import { errMsg } from '../util'

/** 번역 방법 4 = 사용자가 직접 고침 (main/translate/store.ts) */
const HOW_USER = 4

export function KoTitle({ code, koTitle, pending }: { code: string; koTitle: string | null; pending: ReactNode }) {
  const { toast, settings } = useApp()
  const koTitles = useKoTitles()
  const translate = useTranslate()
  const [how, setHow] = useState<number | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const latest = koTitles.get(code)

  // 작품이 바뀌거나 새 제목이 들어오면 방법(직접 고침인지)을 다시 읽는다
  useEffect(() => {
    let alive = true
    window.api.titles.info(code).then(
      (r) => alive && setHow(r?.how ?? null),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [code, latest])

  useEffect(() => {
    setEditing(null)
    setBusy(false)
  }, [code])

  const canModel = settings.translateEnabled && !!translate?.model

  const retranslate = async () => {
    setBusy(true)
    try {
      await window.api.titles.retranslate(code)
      toast('제목을 다시 번역했습니다')
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    const text = (editing ?? '').trim()
    if (!text) return
    try {
      await window.api.titles.edit(code, text)
      setEditing(null)
      toast('제목을 고쳤습니다. 한국어 제목 검색에도 쓰입니다')
    } catch (e) {
      toast(errMsg(e))
    }
  }

  if (editing !== null) {
    return (
      <form
        className="name-edit ko-edit"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <textarea
          autoFocus
          rows={3}
          value={editing}
          maxLength={500}
          placeholder="한국어 제목"
          onChange={(e) => setEditing(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setEditing(null)
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void save()
            }
          }}
        />
        <div className="name-edit-row">
          <button className="btn small primary" type="submit" disabled={!editing.trim()}>
            저장
          </button>
          <button className="btn small ghost" type="button" onClick={() => setEditing(null)}>
            취소
          </button>
          <span className="muted small">Enter 저장 · Shift+Enter 줄바꿈 · 되돌리려면 "다시 번역"</span>
        </div>
      </form>
    )
  }

  return (
    <div className="ko-title">
      {koTitle ? (
        <p className="vp-title-ko">
          {koTitle}
          {how === HOW_USER && (
            <span className="tag-mini edited" title="직접 고친 제목입니다. 원제가 바뀌면 다시 번역합니다.">
              직접 고침
            </span>
          )}
        </p>
      ) : (
        pending
      )}
      <div className="ko-tools">
        <button
          className="link"
          disabled={busy || !canModel}
          title={canModel ? '예전 결과를 쓰지 않고 번역 모델로 새로 번역합니다' : '제목 번역이 꺼져 있거나 번역 도구가 없습니다'}
          onClick={() => void retranslate()}
        >
          {busy ? '다시 번역하는 중…' : '다시 번역'}
        </button>
        <button className="link" onClick={() => setEditing(koTitle ?? '')} title="번역을 직접 고칩니다 (한국어 제목 검색에도 쓰입니다)">
          직접 고치기
        </button>
      </div>
    </div>
  )
}
