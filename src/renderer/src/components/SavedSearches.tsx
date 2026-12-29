import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SavedSearch } from '@shared/savedSearches'
import { useConfirm } from '../confirm'
import { Icon } from './Icon'
import type { SearchRoute } from '../router'
import { overwriteSavedText, savedSearchStatus } from '../savedSearchView'
import { useApp } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { useSearchAlerts } from '../searchAlerts'
import { SavedSearchNews } from './SavedSearchNews'
import { errMsg } from '../util'

/** 탭 기록의 연 검색 이름 (글자가 아니면 없음) */
const restoredOpened = (raw: unknown, fallback: string) => (typeof raw === 'string' ? raw.slice(0, 100) : fallback)

/** expanded: 저장·열기·지우기·알림 켜기를 편다 (검색창 옆 "저장한 검색"). 접혀 있어도 새 결과·연 검색의 상태·오류는 보인다 */
export function SavedSearches({ route, active, expanded, onOpen }: { route: SearchRoute; active: boolean; expanded: boolean; onOpen(route: SearchRoute): void }) {
  const current = useRef(route)
  useLayoutEffect(() => {
    current.current = route
  }, [route])
  const confirm = useConfirm()
  const { toast } = useApp()
  const { alerts, setAlerts, error: alertError } = useSearchAlerts(active)
  const [items, setItems] = useState<SavedSearch[]>([])
  const [name, setName] = useState('')
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  // 마지막으로 열었거나 저장한 검색의 이름: 지금 조건이 그것과 같은지 보이고, 바뀌었으면 그 저장본을 고칠 수 있다
  const [opened, setOpened] = useTabValue(useTabScope(), 'savedOpened', '', restoredOpened)
  const status = savedSearchStatus(opened, items, route)
  const [newsName, setNewsName] = useTabValue(useTabScope(), 'searchNews', '')
  const selectedAlert = alerts.find((a) => a.name === selected)
  const news = alerts.find((a) => a.name === newsName)
  useEffect(() => {
    if (!active) return
    let alive = true
    window.api.savedSearches.list().then(
      (list) => {
        if (!alive) return
        setItems(list)
        setError('')
      },
      (e) => alive && setError(errMsg(e)),
    )
    return () => {
      alive = false
    }
  }, [active, retry])
  useEffect(() => {
    if (!active) return
    return window.api.savedSearches.onChanged(() => setRetry((n) => n + 1))
  }, [active])
  /** 지금 조건을 이 이름으로 저장한다. 같은 이름이 있으면 확인 창을 거친다 (기다리는 동안 검색이 바뀌면 그만둔다) */
  const write = async (label: string, done: string): Promise<boolean> => {
    const snapshot = route
    setBusy(true)
    try {
      if (items.some((s) => s.name === label) && (await confirm(overwriteSavedText(label), () => current.current === snapshot)) !== true) return false
      if (current.current !== snapshot) return false
      setItems(await window.api.savedSearches.save({ name: label, text: snapshot.text, terms: snapshot.terms, filters: snapshot.filters, sort: snapshot.sort }))
      setSelected(label)
      setOpened(label)
      setError('')
      toast(done)
      return true
    } catch (e) {
      setError(errMsg(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    const label = name.trim()
    if (!label || busy) return
    if (await write(label, '검색 조건을 저장했습니다')) setName('')
  }
  const update = () => {
    if (!status?.changed || busy) return
    void write(status.name, `“${status.name}” 검색을 현재 조건으로 바꿨습니다`)
  }
  const remove = async () => {
    if (!selected || busy) return
    setBusy(true)
    try {
      if ((await confirm(`“${selected}” 저장한 검색을 지울까요?`)) !== true) return
      setItems(await window.api.savedSearches.remove(selected))
      setSelected('')
      setError('')
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const editor = (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <input aria-label="저장할 검색 이름" placeholder="현재 검색에 이름 붙이기" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
        <button className="btn small" disabled={!name.trim() || busy}>
          검색 저장
        </button>
      </form>
      <select aria-label="저장한 검색" value={selected} onChange={(e) => setSelected(e.target.value)} disabled={busy}>
        <option value="">저장한 검색 ({items.length})</option>
        {items.map((s) => (
          <option key={s.name} value={s.name}>
            {s.name}
            {alerts.find((a) => a.name === s.name)?.fresh.length ? ` · 새 결과 ${alerts.find((a) => a.name === s.name)!.fresh.length}` : ''}
          </option>
        ))}
      </select>
      <button
        className="btn small"
        disabled={!selected || busy}
        onClick={() => {
          const entry = items.find((s) => s.name === selected)
          if (!entry) return
          setOpened(entry.name)
          onOpen({ name: 'search', text: entry.text, terms: entry.terms, filters: entry.filters, sort: entry.sort, page: 1 })
        }}
      >
        열기
      </button>
      <button className="btn small" disabled={!selected || busy} onClick={() => void remove()}>
        지우기
      </button>
      <label className="check search-alert-toggle" title="고른 검색은 작품 데이터 갱신 전후로 새 결과를 확인합니다 (10개까지, 검색당 50,000편 이하)">
        <input
          type="checkbox"
          aria-label="저장 검색 새 결과 알림"
          disabled={!selected || busy}
          checked={!!selectedAlert}
          onChange={async (e) => {
            const enabled = e.target.checked
            setBusy(true)
            try {
              setAlerts(await window.api.savedSearches.setAlert(selected, enabled))
              setError('')
            } catch (err) {
              setError(errMsg(err))
            } finally {
              setBusy(false)
            }
          }}
        />{' '}
        새 결과 알림
      </label>
      {selectedAlert?.error && (
        <span role="alert" className="error">
          {selectedAlert.error}
        </span>
      )}
    </>
  )
  // 보일 것이 없으면 줄을 두지 않는다
  if (!expanded && !alertError && !error && !status && !alerts.some((a) => a.fresh.length > 0)) return null
  return (
    <>
      <div className="saved-searches">
        {expanded && editor}
        {alertError && (
          <span role="alert" className="error">
            알림을 읽지 못했습니다: {alertError}
          </span>
        )}
        {alerts
          .filter((a) => a.fresh.length > 0)
          .map((a) => (
            <button key={a.name} className="btn small" onClick={() => setNewsName(newsName === a.name ? '' : a.name)}>
              {a.name} · 새 결과 {a.fresh.length.toLocaleString()}편
            </button>
          ))}
        {news && news.fresh.length > 0 && (
          <button
            className="btn small"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                setAlerts(await window.api.savedSearches.seenAlerts(news.name))
              } catch (err) {
                setError(errMsg(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            “{news.name}” 새 결과 확인함
          </button>
        )}
        {status && (
          <span
            className={`saved-status${status.changed ? ' changed' : ''}`}
            title={status.changed ? '저장한 뒤 검색어·조건·필터·정렬이 바뀌었습니다' : '저장한 검색과 같은 조건입니다'}
          >
            {status.text}
            {status.changed && (
              <button className="btn small" disabled={busy} onClick={update} title={`“${status.name}” 저장본을 지금 조건으로 바꿉니다 (확인 후)`}>
                현재 조건으로 업데이트
              </button>
            )}
            <button className="icon-btn tiny" title="저장한 검색과 잇지 않기" onClick={() => setOpened('')}>
              <Icon name="close" size={12} />
            </button>
          </span>
        )}
        {error && (
          <span className="error">
            {error}{' '}
            <button className="btn small" onClick={() => setRetry((n) => n + 1)}>
              목록 다시 읽기
            </button>
          </span>
        )}
      </div>
      {news && news.fresh.length > 0 && <SavedSearchNews alert={news} active={active} />}
    </>
  )
}
