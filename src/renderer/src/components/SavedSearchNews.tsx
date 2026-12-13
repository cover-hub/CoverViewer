import type { SearchAlertStatus } from '@shared/searchAlerts'
import { useSearchAlerts } from '../searchAlerts'
import { useApp } from '../store'
import { useTabPage, useTabScope } from '../tabState'
import { useOwnedSummaries } from '../videos'
import { emptySummary } from '../videoFormat'
import { CoverGrid } from './CoverCard'
import { Pagination } from './Pagination'

export function SearchAlertBadge() {
  const { locked } = useApp()
  const { alerts, error } = useSearchAlerts(!locked)
  const count = new Set(alerts.flatMap((a) => a.fresh)).size
  if (error || alerts.some((a) => a.error)) return <em className="nav-dot" title="저장 검색의 새 결과 알림을 확인하세요" />
  return count ? (
    <em className="nav-count fresh" title={`저장 검색의 새 결과 ${count.toLocaleString()}편`}>
      {count > 99 ? '99+' : count}
    </em>
  ) : null
}

export function SavedSearchNews({ alert, active }: { alert: SearchAlertStatus; active: boolean }) {
  const [page, setPage] = useTabPage(`${useTabScope()}:search-news`, JSON.stringify([alert.name, alert.fresh]))
  const pages = Math.max(1, Math.ceil(alert.fresh.length / 48))
  const current = Math.min(page, pages)
  const codes = alert.fresh.slice((current - 1) * 48, current * 48)
  const { map, loading } = useOwnedSummaries(codes, active)
  return (
    <section className="saved-search-news">
      <p className="muted small">
        “{alert.name}” 새 결과 {alert.fresh.length.toLocaleString()}편{loading ? ' · 읽는 중…' : ''} · 목록을 여는 것만으로 확인 처리하지 않습니다.
      </p>
      <CoverGrid items={codes.map((c) => map.get(c) ?? emptySummary(c))} active={active} />
      <Pagination page={current} pages={pages} onPage={setPage} />
    </section>
  )
}
