import { useEffect, useState } from 'react'
import { parseTermLines, termsToText, USER_TERMS_MAX } from '@shared/userTerms'
import { useApp } from '../store'
import { termChanges, type TermChange } from '../termImpactView'
import { TermImpact } from './TermImpact'
import { errMsg } from '../util'
import { useTabScope, useTabValue } from '../tabState'

/** 설정 › 제목 번역 안의 내 용어집 편집: 한 줄에 "원문 = 한국어". 저장하면 새로 번역하는 제목부터 적용된다. */
export function TermsEditor() {
  const { toast } = useApp()
  const [saved, setSaved] = useState<string | null>(null)
  const [draft, setDraft] = useTabValue<string | null>(useTabScope(), 'termsDraft', null, (v) => (typeof v === 'string' ? v : null))
  const text = draft ?? saved ?? ''
  const [busy, setBusy] = useState(false)
  /** 방금 저장한 용어의 차이 (저장한 뒤에도 영향 목록을 남겨 다시 번역할 작품을 고를 수 있게) */
  const [justSaved, setJustSaved] = useState<TermChange[]>([])
  useEffect(() => {
    window.api.terms.list().then(
      (list) => {
        const t = termsToText(list)
        setSaved(t)
      },
      () => setSaved(''),
    )
  }, [])
  if (saved === null) return null
  const parsed = parseTermLines(text)
  const dirty = text.trim() !== saved.trim()
  const savedTerms = parseTermLines(saved).terms
  const save = async () => {
    if (parsed.bad.length) return
    setBusy(true)
    try {
      const next = await window.api.terms.set(parsed.terms)
      const t = termsToText(next)
      setJustSaved(termChanges(savedTerms, next))
      setSaved(t)
      setDraft(null)
      toast(`내 용어 ${next.length}개를 저장했습니다. 이미 번역해 둔 제목은 아래 목록에서 작품을 열어 "다시 번역"을 눌러야 바뀝니다`, undefined, 7000)
    } catch (e) {
      toast(`저장하지 못했습니다: ${errMsg(e)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="row terms-row">
      <label>내 용어집</label>
      <div className="row-value column terms-box">
        <textarea
          value={text}
          rows={Math.min(14, Math.max(4, parsed.terms.length + 2))}
          spellCheck={false}
          placeholder={'한 줄에 하나: 원문 = 한국어\n熟女 = 숙녀\n人妻 = 아내'}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="row-value">
          <button className="btn small primary" disabled={!dirty || busy || parsed.bad.length > 0} onClick={save}>
            저장
          </button>
          <button className="btn small" disabled={!dirty || busy} onClick={() => setDraft(null)}>
            되돌리기
          </button>
          <span className="muted small">
            {parsed.terms.length.toLocaleString()}개 (최대 {USER_TERMS_MAX}개)
            {parsed.bad.length > 0 && <span className="terms-bad"> · 이 줄은 "원문 = 한국어" 모양이 아닙니다: {parsed.bad.slice(0, 8).join(', ')}번째 줄</span>}
          </span>
        </div>
        <span className="muted small">
          제목을 번역하기 전에 원문 속 이 낱말을 정한 한국어로 바꿔 모델에 보냅니다 (기본 용어 표보다 내 용어가 먼저, 긴 낱말부터). 용어를 바꾸면 이미 번역해 둔 제목은
          그대로이므로, 뷰어의 "다시 번역"을 누르거나 위의 "모두 지우기"로 비운 뒤 다시 보세요.
        </span>
        {dirty ? (
          <TermImpact key="draft" head="저장하면 바뀌는 용어" changes={termChanges(savedTerms, parsed.terms)} />
        ) : (
          <TermImpact key="saved" head="방금 저장한 용어" changes={justSaved} />
        )}
      </div>
    </div>
  )
}
