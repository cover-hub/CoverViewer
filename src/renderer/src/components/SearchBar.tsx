import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { imageSrc, KIND_LABELS } from '@shared/constants'
import type { SearchHistoryEntry, Suggestion, Term, TermKind } from '@shared/types'
import { useApp } from '../store'
import { isPersonKind, personLabel } from '../util'
import { SEARCH_INPUT_SHORTCUTS, shortcutAction } from '../shortcuts'
import { Icon } from './Icon'
import { useTabScope, useTabValue } from '../tabState'
import { restoredSearchDraft } from '../tabStateView'
import { EMPTY_SUGGEST, enterPick, SUGGEST_COUNT_TITLE, suggestFresh, type SuggestState } from '../searchBarView'

export interface SearchBarHandle {
  focus(): void
}

const KIND_ORDER_LABEL: Record<Suggestion['kind'], string> = {
  ...KIND_LABELS,
  code: '품번',
  prefix: '계열',
  text: '제목',
}

/**
 * 칩 검색창. 배우·장르·제작사 등을 고르면 칩이 되고, 칩끼리는 모두 만족(AND)하는 작품을 찾는다.
 * 칩을 누르면 제외(빼기)로 바뀌고, ×로 지운다. 글자만 넣고 Enter면 품번·제목 검색.
 */
export const SearchBar = forwardRef<
  SearchBarHandle,
  {
    terms: Term[]
    text: string
    onSubmit(terms: Term[], text: string): void
    recent: SearchHistoryEntry[]
    onRemoveRecent(label: string): void
    placeholder?: string
    stateKey: string
  }
>(function SearchBar({ terms: propTerms, text: propText, onSubmit, recent, onRemoveRecent, placeholder, stateKey }, ref) {
  const { settings, names } = useApp()
  const [draft, setDraft] = useTabValue(useTabScope(), 'draft', { route: stateKey, terms: propTerms, text: propText }, restoredSearchDraft)
  const { terms, text } = draft
  const setTerms = (terms: Term[]) => setDraft((d) => ({ ...d, route: stateKey, terms }))
  const setText = (text: string) => setDraft((d) => ({ ...d, route: stateKey, text }))
  // 받은 자동완성은 어떤 입력의 응답인지 함께 둔다 (입력을 바꾼 직후 Enter가 이전 제안을 고르지 않게)
  const [sug, setSug] = useState<SuggestState>(EMPTY_SUGGEST)
  const { items } = sug
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const seq = useRef(0)

  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), [])

  // 자동완성 (입력이 멈추면)
  useEffect(() => {
    const t = text.trim()
    if (!t) {
      setSug(EMPTY_SUGGEST)
      return
    }
    const id = ++seq.current
    const timer = setTimeout(() => {
      window.api.suggest(t).then(
        (r) => {
          if (id !== seq.current) return
          setSug({ query: t, items: r.items, sel: r.best })
        },
        () => {},
      )
    }, 140)
    return () => clearTimeout(timer)
  }, [text])

  // 바깥을 누르면 닫는다.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [])

  const submit = (nextTerms: Term[], nextText: string) => {
    setOpen(false)
    setSug(EMPTY_SUGGEST)
    onSubmit(nextTerms, nextText.trim())
  }

  /** 사람이면 한글 이름(고친 이름 먼저)과 원래 이름 */
  const shown = (s: Suggestion): { label: string; sub: string | null } => {
    if (!isPersonKind(s.kind) || s.id === undefined) return { label: s.label, sub: s.sub ?? null }
    const label = personLabel(s.kind, { id: s.id, name: s.label, ko: s.ko }, settings, names)
    return { label, sub: label === s.label ? (s.sub ?? null) : [s.label, s.sub].filter(Boolean).join(' · ') }
  }

  const pick = (s: Suggestion) => {
    if (s.kind === 'code' || s.kind === 'prefix' || s.kind === 'text') {
      submit(terms, s.value ?? text)
      return
    }
    const term: Term = { kind: s.kind as TermKind, id: s.id!, name: shown(s).label }
    const next = [...terms.filter((t) => !(t.kind === term.kind && t.id === term.id)), term]
    setTerms(next)
    setText('')
    submit(next, '')
  }

  const showRecent = open && !text.trim() && recent.length > 0
  const showItems = open && !!text.trim() && items.length > 0
  // 이전 입력의 제안이 남아 있으면 흐리게 보이고 키로는 고르지 않는다 (마우스로 누르면 그대로 고른다)
  const fresh = suggestFresh(sug, text)

  return (
    <div className="searchbar" ref={boxRef} onClick={() => inputRef.current?.focus()}>
      <Icon name="search" />
      <div className="chips-input">
        {terms.map((t, i) => (
          <span key={`${t.kind}:${t.id}`} className={`qchip kind-${t.kind}${t.exclude ? ' neg' : ''}`}>
            <button
              className="qchip-body"
              title={t.exclude ? '누르면 다시 포함' : '누르면 이 조건을 뺀 작품만'}
              onClick={(e) => {
                e.stopPropagation()
                const next = terms.map((x, j) => (j === i ? { ...x, exclude: !x.exclude } : x))
                setTerms(next)
                submit(next, text)
              }}
            >
              {t.exclude && <span className="qchip-minus">제외</span>}
              <span className="qchip-kind">{KIND_LABELS[t.kind]}</span>
              {t.name}
            </button>
            <button
              className="qchip-x"
              title="지우기"
              onClick={(e) => {
                e.stopPropagation()
                const next = terms.filter((_, j) => j !== i)
                setTerms(next)
                submit(next, text)
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={text}
          placeholder={terms.length ? '조건 더하기…' : placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setText(e.target.value)
            setOpen(true)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            const action = shortcutAction(SEARCH_INPUT_SHORTCUTS, e)
            if (action === 'suggestion' && e.key === 'ArrowDown' && showItems && fresh) {
              e.preventDefault()
              setSug((s) => ({ ...s, sel: Math.min(s.items.length - 1, s.sel + 1) }))
            } else if (action === 'suggestion' && e.key === 'ArrowUp' && showItems && fresh) {
              e.preventDefault()
              setSug((s) => ({ ...s, sel: Math.max(0, s.sel - 1) }))
            } else if (action === 'submit') {
              e.preventDefault()
              const at = enterPick(sug, text, showItems)
              if (at !== null) pick(items[at])
              else submit(terms, text)
            } else if (action === 'dismiss') {
              setOpen(false)
            } else if (action === 'removeTerm' && !text && terms.length) {
              setTerms(terms.slice(0, -1))
            }
          }}
        />
      </div>
      {(text || terms.length > 0) && (
        <button
          className="icon-btn tiny"
          title="모두 지우기"
          onClick={(e) => {
            e.stopPropagation()
            setTerms([])
            setText('')
            inputRef.current?.focus()
          }}
        >
          <Icon name="close" size={14} />
        </button>
      )}
      {showItems && (
        <ul className={fresh ? 'suggest' : 'suggest stale'}>
          {items.map((s, i) => (
            <li
              key={`${s.kind}:${s.id ?? s.value}:${i}`}
              className={fresh && i === sug.sel ? 'sel' : ''}
              onMouseEnter={() => setSug((x) => ({ ...x, sel: i }))}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(s)
              }}
            >
              <span className={`kind-tag kind-${s.kind}`}>{KIND_ORDER_LABEL[s.kind]}</span>
              {s.image ? <img className="suggest-face" src={imageSrc(s.image)} alt="" loading="lazy" /> : null}
              <span className="suggest-label">
                {shown(s).label}
                {shown(s).sub && <small>{shown(s).sub}</small>}
              </span>
              {s.count !== undefined && (
                <span className="suggest-count" title={SUGGEST_COUNT_TITLE}>
                  {s.count.toLocaleString()}편
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {showRecent && (
        <ul className="suggest">
          <li className="suggest-head">최근 검색</li>
          {recent.slice(0, 12).map((r) => (
            <li
              key={r.label}
              onMouseDown={(e) => {
                e.preventDefault()
                setTerms(r.terms)
                setText(r.text)
                submit(r.terms, r.text)
              }}
            >
              <Icon name="history" size={15} />
              <span className="suggest-label">{r.label}</span>
              <button
                className="icon-btn tiny"
                title="기록에서 지우기"
                onMouseDown={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  onRemoveRecent(r.label)
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
})
