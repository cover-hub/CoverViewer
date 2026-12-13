// 보관함 › 내 목록: 이름 붙인 작품 목록 (만들기·이름 바꾸기·지우기, 손으로 순서 바꾸기)과 카드·뷰어의 "목록에 넣기" 작은 창.
// 앱 기록(work-lists.json)만 바꾸고 작품·영상 파일은 건드리지 않는다. 재생·상세 열기는 기존 길을 쓴다.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { coverSrc } from '@shared/constants'
import { MAX_LIST_NAME as MAX_LIST_NAME_LENGTH } from '@shared/workLists'
import { useConfirm } from '../confirm'
import { useRouter } from '../router'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { titleOf } from '../util'
import { emptySummary, playbackInfo, useOwnedSummaries, useVideos, workPlayback } from '../videos'
import { useListPicker, useWorkListActions, useWorkLists } from '../workLists'
import { listNameDraft, listRowFacts, listsWithCode, moveCode, moveCodeTo, removeListConfirm } from '../workListsView'
import { Icon } from './Icon'

/** 카드·뷰어의 "목록에 넣기" 단추: 화면에 하나뿐인 작은 창을 이 단추 옆에 연다 */
export function ListAddButton({ code, label }: { code: string; label?: boolean }) {
  const { openPicker } = useWorkListActions()
  return (
    <button
      className={label ? 'btn small' : 'icon-btn'}
      title="내 목록에 넣기 (이름 붙인 목록, 한 작품을 여러 목록에)"
      aria-haspopup="dialog"
      onClick={(e) => {
        e.stopPropagation()
        openPicker(code, e.currentTarget)
      }}
    >
      <Icon name="list" size={label ? 15 : 17} />
      {label && ' 목록'}
    </button>
  )
}

/**
 * 목록에 넣기 창. 목록마다 체크로 넣고 빼며, 새 목록을 만들어 바로 넣을 수 있다.
 * 열려 있는 동안 키는 이 창만 받는다 (뷰어보다 먼저 걸어 둔 capture 구독, Esc는 이 창만 닫는다). 바깥을 누르면 닫힌다.
 */
export function ListPicker() {
  const target = useListPicker()
  const { lists, loaded, error } = useWorkLists()
  const { add, removeCodes, create, closePicker } = useWorkListActions()
  const { locked } = useApp()
  const { push } = useRouter()
  const ref = useRef<HTMLDivElement>(null)
  const open = useRef(false)
  useLayoutEffect(() => {
    open.current = !!target && !locked
  }, [target, locked])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!open.current) return
      // 뒤 화면(뷰어·카드·화면 이동)의 단축키가 받지 않게 한다. 글자 입력·체크 같은 기본 동작은 그대로
      e.stopImmediatePropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        closePicker()
      }
    }
    const onDown = (e: MouseEvent) => {
      if (open.current && ref.current && !ref.current.contains(e.target as Node)) closePicker()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
    }
  }, [closePicker])

  useEffect(() => {
    if (locked) closePicker()
  }, [locked, closePicker])

  // 단추 아래(자리가 없으면 위)에 두고 창 안으로 맞춘다
  useLayoutEffect(() => {
    const el = ref.current
    if (!target || !el) return
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.max(8, Math.min(target.anchor.left, innerWidth - w - 8))
    const below = target.anchor.bottom + 6
    const top = below + h + 8 <= innerHeight ? below : Math.max(8, target.anchor.top - h - 6)
    setPos({ left, top })
  }, [target, lists.length])

  const inLists = useMemo(() => (target ? listsWithCode(lists, target.code) : new Set<string>()), [lists, target])
  if (!target || locked) return null

  const toggle = async (id: string) => {
    setBusy(true)
    if (inLists.has(id)) await removeCodes(id, [target.code])
    else await add(id, [target.code])
    setBusy(false)
  }
  const makeAndAdd = async () => {
    const n = name.trim()
    if (!n) return
    setBusy(true)
    const made = await create(n)
    if (made) {
      await add(made.id, [target.code])
      setName('')
    }
    setBusy(false)
  }

  return (
    <div ref={ref} className="list-picker" role="dialog" aria-label={`${target.code} 목록에 넣기`} style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}>
      <div className="list-picker-head">
        <strong>{target.code}</strong> 목록에 넣기
        <button className="icon-btn tiny" title="닫기 (Esc)" aria-label="닫기" onClick={closePicker}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {error && <p className="err small">목록을 읽지 못했습니다: {error}</p>}
      {loaded && !lists.length && !error && <p className="muted small">아직 목록이 없습니다. 아래에서 이름을 붙여 만듭니다.</p>}
      {lists.length > 0 && (
        <ul className="list-picker-items">
          {lists.map((l) => (
            <li key={l.id}>
              <label>
                <input type="checkbox" checked={inLists.has(l.id)} disabled={busy} onChange={() => void toggle(l.id)} />
                <span className="list-picker-name">{l.name}</span>
                <em className="seg-count">{l.codes.length.toLocaleString()}</em>
              </label>
            </li>
          ))}
        </ul>
      )}
      <form
        className="list-picker-new"
        onSubmit={(e) => {
          e.preventDefault()
          void makeAndAdd()
        }}
      >
        <input value={name} maxLength={MAX_LIST_NAME_LENGTH} placeholder="새 목록 이름 (예: 주말)" onChange={(e) => setName(e.target.value)} disabled={busy} />
        <button className="btn small" type="submit" disabled={busy || !name.trim()}>
          <Icon name="plus" size={14} /> 만들어 넣기
        </button>
      </form>
      <button
        className="link small"
        onClick={() => {
          closePicker()
          push({ name: 'library', tab: 'lists' })
        }}
      >
        보관함 › 내 목록 열기
      </button>
    </div>
  )
}

/** 보관함 › 내 목록 화면 */
export function WorkListsView({ active }: { active: boolean }) {
  const scope = useTabScope()
  const confirm = useConfirm()
  const { lists, loaded, error } = useWorkLists()
  const { create, rename, remove, removeCodes, reorder } = useWorkListActions()
  const { settings, library, catalog } = useApp()
  const koTitles = useKoTitles()
  const { openViewer } = useViewerActions()
  const { owned, played, isOnline, playWork } = useVideos()
  const [selectedId, setSelectedId] = useTabValue(scope, 'list', '')
  const [newName, setNewName] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const selected = lists.find((l) => l.id === selectedId) ?? lists[0] ?? null
  const nameDraft = listNameDraft(renaming, selected?.id)
  const codes = useMemo(() => selected?.codes ?? [], [selected])
  const { map: summaries, loading } = useOwnedSummaries(codes, active)
  const items = useMemo(() => codes.map((c) => summaries.get(c) ?? emptySummary(c)), [codes, summaries])

  // 고른 목록이 지워졌으면 첫 목록으로 (기억한 번호도 고친다)
  useEffect(() => {
    if (loaded && selected && selected.id !== selectedId) setSelectedId(selected.id)
  }, [loaded, selected, selectedId, setSelectedId])

  const doing = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }
  const move = (codesNext: readonly string[]) => {
    if (!selected || codesNext === codes) return
    void doing(() => reorder(selected.id, codesNext))
  }

  return (
    <div className="work-lists">
      <aside className="wl-side">
        <form
          className="wl-new"
          onSubmit={(e) => {
            e.preventDefault()
            const n = newName.trim()
            if (!n) return
            void doing(async () => {
              const made = await create(n)
              if (made) {
                setNewName('')
                setSelectedId(made.id)
              }
            })
          }}
        >
          <input value={newName} maxLength={MAX_LIST_NAME_LENGTH} placeholder="새 목록 이름" onChange={(e) => setNewName(e.target.value)} disabled={busy} />
          <button className="btn small" type="submit" disabled={busy || !newName.trim()} title="이름 붙인 목록을 만듭니다">
            <Icon name="plus" size={14} /> 만들기
          </button>
        </form>
        {error && <p className="err small">목록을 읽지 못했습니다: {error}</p>}
        <nav className="wl-names" aria-label="내 목록">
          {lists.map((l) => (
            <button
              key={l.id}
              className={selected?.id === l.id ? 'on' : ''}
              onClick={() => {
                setRenaming(null)
                setSelectedId(l.id)
              }}
              title={l.name}
            >
              <span className="wl-name">{l.name}</span>
              <em className="seg-count">{l.codes.length.toLocaleString()}</em>
            </button>
          ))}
        </nav>
      </aside>

      <section className="wl-main">
        {!selected ? (
          <div className="empty">
            <p>{loaded ? '아직 목록이 없습니다.' : '목록을 읽는 중…'}</p>
            <p className="muted small">
              왼쪽에서 이름을 붙여 목록을 만들고(예: 주말, 다시 비교할 것), 표지 카드에 마우스를 올리면 보이는 <Icon name="list" size={13} /> 단추나 뷰어 아래의 "목록"으로 작품을
              넣습니다. 한 작품을 여러 목록에 넣을 수 있습니다.
            </p>
          </div>
        ) : (
          <>
            <div className="filterbar">
              {nameDraft !== null ? (
                <form
                  className="wl-rename"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void doing(async () => {
                      if (await rename(nameDraft.id, nameDraft.name)) setRenaming(null)
                    })
                  }}
                >
                  <input
                    autoFocus
                    value={nameDraft.name}
                    maxLength={MAX_LIST_NAME_LENGTH}
                    onChange={(e) => setRenaming({ id: nameDraft.id, name: e.target.value })}
                    disabled={busy}
                    aria-label="목록 이름"
                  />
                  <button className="btn small primary" type="submit" disabled={busy || !nameDraft.name.trim()}>
                    저장
                  </button>
                  <button className="btn small" type="button" onClick={() => setRenaming(null)}>
                    취소
                  </button>
                </form>
              ) : (
                <>
                  <h3 className="wl-title">{selected.name}</h3>
                  <span className="muted small">
                    {codes.length.toLocaleString()}편{loading && <span className="spinner" />}
                  </span>
                  <button className="btn small" onClick={() => setRenaming({ id: selected.id, name: selected.name })} disabled={busy}>
                    <Icon name="edit" size={14} /> 이름 바꾸기
                  </button>
                </>
              )}
              <div className="spacer" />
              <button
                className="btn small danger"
                disabled={busy}
                onClick={async () => {
                  if ((await confirm(removeListConfirm(selected))) !== true) return
                  void doing(() => remove(selected.id))
                }}
              >
                <Icon name="trash" size={14} /> 목록 지우기
              </button>
            </div>
            {!codes.length ? (
              <div className="empty small-empty">비어 있습니다. 표지 카드나 뷰어의 "목록" 단추로 작품을 넣습니다.</div>
            ) : (
              <ol className="wl-rows">
                {items.map((s, i) => {
                  const facts = listRowFacts(s.code, owned, played, library.get(s.code)?.note)
                  const title = titleOf(s, settings, koTitles)
                  const playback = facts.own === 'online' ? playbackInfo(workPlayback(owned.get(s.code), isOnline)) : null
                  return (
                    <li key={s.code} className="wl-row" data-code={s.code}>
                      <span className="wl-no">{i + 1}</span>
                      <button className="wl-cover" title="상세 정보 열기" onClick={() => openViewer(items, i)}>
                        <img src={coverSrc(s, 0, catalog?.importedAt ?? 0)} alt="" loading="lazy" draggable={false} />
                      </button>
                      <div className="wl-info">
                        <div className="wl-code">
                          <strong>{s.code}</strong>
                          <span className="wl-row-title" title={title ?? ''}>
                            {title ?? (s.id === null ? '작품 데이터에 없는 품번' : '')}
                          </span>
                        </div>
                        <div className="wl-facts">
                          <span className={`wl-own ${facts.own}`}>{facts.ownText}</span>
                          <span className={facts.playText === '안 봄' ? 'muted' : ''}>재생: {facts.playText}</span>
                        </div>
                        {facts.note && (
                          <p className="wl-note" title={facts.note}>
                            <Icon name="note" size={12} /> {facts.note}
                          </p>
                        )}
                      </div>
                      <div className="wl-row-actions">
                        {playback && (
                          <button className="icon-btn" title={playback.title} aria-label={`${s.code} 재생`} onClick={() => void playWork(s.code)}>
                            <Icon name="play" size={16} fill />
                          </button>
                        )}
                        <button className="icon-btn" title="맨 위로" aria-label={`${s.code} 맨 위로`} disabled={busy || i === 0} onClick={() => move(moveCodeTo(codes, i, 0))}>
                          <Icon name="top" size={16} />
                        </button>
                        <button className="icon-btn" title="위로" aria-label={`${s.code} 위로`} disabled={busy || i === 0} onClick={() => move(moveCode(codes, i, -1))}>
                          <Icon name="up" size={16} />
                        </button>
                        <button
                          className="icon-btn"
                          title="아래로"
                          aria-label={`${s.code} 아래로`}
                          disabled={busy || i === codes.length - 1}
                          onClick={() => move(moveCode(codes, i, 1))}
                        >
                          <Icon name="down" size={16} />
                        </button>
                        <button
                          className="icon-btn"
                          title="이 목록에서 빼기 (작품·파일·다른 목록은 그대로)"
                          aria-label={`${s.code} 목록에서 빼기`}
                          disabled={busy}
                          onClick={() => void doing(() => removeCodes(selected.id, [s.code]))}
                        >
                          <Icon name="close" size={16} />
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </>
        )}
      </section>
    </div>
  )
}
