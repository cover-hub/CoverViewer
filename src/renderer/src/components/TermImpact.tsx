// 설정 › 내 용어집의 "용어 변경 영향": 고치거나 더한(지운) 원문마다 그 글자가 원제에 들어간 기존 번역을 보인다.
// 직접 고친 한글 제목은 "직접 고침"으로 표시한다 ("다시 번역"하면 새 번역으로 바뀐다). 작품을 누르면 뷰어로 열어 기존 "다시 번역"을 쓴다.
// 전체·백그라운드 재번역은 하지 않는다. 원제는 작품 데이터, 번역은 로컬 캐시(titles.db)에서 main이 찾는다 (번역 서버를 띄우지 않는다).
import { useEffect, useMemo, useState } from 'react'
import type { TermImpact as Impact } from '@shared/types'
import { TERM_IMPACT_SOURCES } from '@shared/userTerms'
import { changeText, impactMore, impactSources, impactText, type TermChange } from '../termImpactView'
import { useApp, useViewerActions } from '../store'
import { errMsg } from '../util'

/** 편집을 멈춘 뒤 이만큼 지나면 묻는다 */
const WAIT_MS = 400

export function TermImpact({ head, changes }: { head: string; changes: TermChange[] }) {
  const { toast, catalog } = useApp()
  const { openViewer } = useViewerActions()
  const [impacts, setImpacts] = useState<Map<string, Impact> | null>(null)
  const [ready, setReady] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const sources = useMemo(() => impactSources(changes), [changes])
  const key = sources.join('\n')

  useEffect(() => {
    if (!sources.length) return
    let alive = true
    const t = setTimeout(() => {
      window.api.terms.impact(sources).then(
        (list) => {
          if (!alive) return
          setReady(list !== null)
          setImpacts(new Map((list ?? []).map((i) => [i.ja, i])))
        },
        () => alive && setReady(false),
      )
    }, WAIT_MS)
    return () => {
      alive = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, catalog?.importedAt])

  if (!changes.length) return null

  /** 그 원문의 작품을 뷰어로 연다 (목록 순서로 ←/→) */
  const view = async (impact: Impact, index: number) => {
    try {
      const list = await window.api.byCodes(impact.works.map((w) => w.code))
      openViewer(list, index)
    } catch (e) {
      toast(errMsg(e))
    }
  }

  return (
    <div className="term-impact">
      <div className="term-impact-head">
        <strong>{head}</strong>
        <span className="muted small">
          작품을 누르면 뷰어에서 "다시 번역"을 쓸 수 있습니다 (한꺼번에 다시 번역하지 않습니다)
          {changes.length > TERM_IMPACT_SOURCES ? ` · 앞의 ${TERM_IMPACT_SOURCES}개 용어만 찾습니다` : ''}
        </span>
      </div>
      {!ready && <p className="muted small">작품 데이터나 번역 기록을 아직 열지 않아 찾지 못했습니다.</p>}
      <ul className="term-impact-list">
        {changes.slice(0, TERM_IMPACT_SOURCES).map((c) => {
          const i = impacts?.get(c.ja)
          const shown = open === c.ja && !!i?.works.length
          return (
            <li key={c.ja}>
              <button className="term-impact-term" disabled={!i?.total} aria-expanded={shown} onClick={() => setOpen(shown ? null : c.ja)}>
                <span className="term-impact-change">{changeText(c)}</span>
                <span className={i?.total ? 'term-impact-count' : 'term-impact-count muted'}>{ready ? impactText(i) : ''}</span>
                {!!i?.total && <span className="muted small">{shown ? '접기' : '보기'}</span>}
              </button>
              {shown && (
                <>
                  <ul className="term-impact-works">
                    {i.works.map((w, idx) => (
                      <li key={w.code} title={w.titleJa}>
                        <button className="term-impact-code" onClick={() => void view(i, idx)} title="뷰어로 열기 (다시 번역은 뷰어에서)">
                          {w.code}
                        </button>
                        {w.manual && (
                          <em className="tag-mini edited" title="직접 고친 제목입니다. 뷰어에서 다시 번역하면 새 번역으로 바뀝니다">
                            직접 고침 · 보호
                          </em>
                        )}
                        <span className="term-impact-ko">{w.ko}</span>
                        <span className="term-impact-ja muted">{w.titleJa}</span>
                      </li>
                    ))}
                  </ul>
                  {impactMore(i) && <p className="muted small">{impactMore(i)}</p>}
                </>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
