import { useEffect, useMemo } from 'react'
import { OPERATION_LIMIT } from '@shared/operations'
import { Pagination } from '../components/Pagination'
import { canReadOperations, filterOperations, operationRoute, OPERATION_LABELS, type OperationFilter } from '../operationView'
import { useOperations } from '../operations'
import { useRouter } from '../router'
import { useApp } from '../store'
import { useTabPage, useTabScope, useTabValue } from '../tabState'
import { restoredChoice } from '../tabStateView'
import { errMsg } from '../util'

export function OperationsPage({ active }: { active: boolean }) {
  const { entries, issues, error, markSeen, refresh } = useOperations()
  const { push } = useRouter()
  const { toast, locked } = useApp()
  const scope = useTabScope()
  const [query, setQuery] = useTabValue(scope, 'query', '')
  const [filter, setFilter] = useTabValue<OperationFilter>(scope, 'filter', 'all', (raw, fallback) => restoredChoice(raw, ['all', 'info', 'success', 'warning', 'error'], fallback))
  const [selected, setPage] = useTabPage(scope, JSON.stringify([query, filter]))
  const matched = useMemo(() => filterOperations(entries, filter, query), [entries, filter, query])
  const pages = Math.max(1, Math.ceil(matched.length / 50))
  const page = Math.min(selected, pages)
  useEffect(() => {
    if (canReadOperations(active, locked)) markSeen()
  }, [active, locked, markSeen])

  return (
    <div className="page operations-page">
      <div className="operations-heading">
        <h1>로그</h1>
        <button className="btn small" onClick={refresh}>
          다시 읽기
        </button>
        <button className="btn small" onClick={() => void window.api.app.openFolder('logs').catch((e) => toast(errMsg(e)))}>
          원문 로그 폴더
        </button>
      </div>
      <p className="muted">중요한 작업 결과 최근 {OPERATION_LIMIT.toLocaleString()}건을 남깁니다. 다시 시도하려면 작업 화면에서 대상을 고르고 확인하세요.</p>
      {error && (
        <div className="operations-problem" role="alert">
          로그를 읽지 못했습니다: {error}{' '}
          <button className="btn small" onClick={refresh}>
            다시 읽기
          </button>
        </div>
      )}
      {!!issues.length && (
        <section className="operations-problems" aria-label="현재 문제">
          <h2>현재 해결되지 않은 문제 {issues.length}건</h2>
          {issues.map((issue) => (
            <article className="operations-problem" key={issue.key}>
              <b>{issue.source}</b>
              <p>{issue.message}</p>
            </article>
          ))}
        </section>
      )}
      <div className="operations-filters">
        <input aria-label="로그 찾기" placeholder="작업·파일 이름·실패 이유 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="로그 종류" value={filter} onChange={(e) => setFilter(e.target.value as OperationFilter)}>
          <option value="all">모든 결과</option>
          {Object.entries(OPERATION_LABELS).map(([level, label]) => (
            <option value={level} key={level}>
              {label}
            </option>
          ))}
        </select>
        <span className="muted">{matched.length.toLocaleString()}건</span>
      </div>
      {!matched.length && <p className="empty">{entries.length ? '조건에 맞는 작업 결과가 없습니다.' : '아직 기록한 작업 결과가 없습니다.'}</p>}
      <div className="operation-list">
        {matched.slice((page - 1) * 50, page * 50).map((entry) => (
          <article className={`operation-entry operation-${entry.level}`} key={entry.id}>
            <header>
              <b>{entry.source}</b>
              <span className="operation-level">{OPERATION_LABELS[entry.level]}</span>
              <time dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleString('ko-KR')}</time>
            </header>
            <p>{entry.message}</p>
            {entry.target && (
              <button className="btn small" onClick={() => push(operationRoute(entry.target!))}>
                작업 화면 열기
              </button>
            )}
          </article>
        ))}
      </div>
      <Pagination page={page} pages={pages} onPage={setPage} />
    </div>
  )
}
