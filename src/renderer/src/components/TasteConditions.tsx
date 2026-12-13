// 추천 조건 고르기. 작품 데이터의 기존 자동완성을 쓰고, 제목은 원제의 낱말을 직접 넣는다.
import { useEffect, useState } from 'react'
import { TASTE_KINDS } from '@shared/taste'
import type { TasteCondition, TasteKind } from '@shared/types'
import { addTasteCondition, KIND_LABEL, tasteKey, tasteSuggestion } from '../picksView'
import { Icon } from './Icon'
import { useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'

export function TasteConditions({
  active,
  only,
  onChange,
  label,
}: {
  active: boolean
  only: TasteCondition[]
  onChange: (list: TasteCondition[]) => void
  label: (e: TasteCondition, short?: boolean) => string
}) {
  const scope = useTabScope()
  const [kind, setKind] = useTabValue<TasteKind>(scope, 'conditionKind', 'genre', (v, fallback) => restoredChoice(v, TASTE_KINDS, fallback))
  const [text, setText] = useTabValue(scope, 'conditionText', '')
  const [found, setFound] = useState<{ key: string; list: TasteCondition[] } | null>(null)
  const key = `${kind}:${text.trim()}`
  useEffect(() => {
    if (!active || kind === 'title' || !text.trim()) return
    let alive = true
    const timer = setTimeout(() => {
      void window.api.suggest(text.trim()).then(
        (r) => {
          if (alive)
            setFound({
              key,
              list: r.items.flatMap((s) => {
                const e = tasteSuggestion(s)
                return e?.kind === kind ? [e] : []
              }),
            })
        },
        () => {},
      )
    }, 140)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [active, kind, text, key])
  const list = found?.key === key ? found.list : []
  const add = (e: TasteCondition) => {
    onChange(addTasteCondition(only, e))
    setText('')
  }
  return (
    <div className="taste-conditions">
      <div className="taste-chips">
        <b className="small">이것만 보기</b>
        {only.map((e) => (
          <span className="taste-chip" key={tasteKey(e)}>
            <span className="taste-name">
              {KIND_LABEL[e.kind]} {label(e, true)}
            </span>
            <button className="taste-mute" title={`${label(e)} 조건 지우기`} onClick={() => onChange(only.filter((x) => tasteKey(x) !== tasteKey(e)))}>
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
        <span className="muted small">고른 조건을 모두 만족하는 작품</span>
      </div>
      <form
        className="taste-picker"
        onSubmit={(e) => {
          e.preventDefault()
          if (kind === 'title' && text.trim()) add({ kind, id: null, name: text.trim().slice(0, 80) })
          else if (list[0]) add(list[0])
        }}
      >
        <select aria-label="추천 조건 종류" value={kind} onChange={(e) => setKind(e.target.value as TasteKind)}>
          {TASTE_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <input
          aria-label="추천 조건 찾기"
          value={text}
          maxLength={100}
          placeholder={kind === 'title' ? '일본어 원제의 낱말…' : '이름을 입력하고 아래에서 고르기…'}
          onChange={(e) => setText(e.target.value)}
        />
        {kind === 'title' && (
          <button className="btn small" disabled={!text.trim()}>
            넣기
          </button>
        )}
      </form>
      {kind !== 'title' && text.trim() && (
        <div className="taste-chips">
          {list.map((e) => (
            <button className="btn small" key={tasteKey(e)} onClick={() => add(e)}>
              {label(e)} 넣기
            </button>
          ))}
          {found?.key === key && !list.length && <span className="muted small">맞는 이름이 없습니다.</span>}
        </div>
      )}
    </div>
  )
}
