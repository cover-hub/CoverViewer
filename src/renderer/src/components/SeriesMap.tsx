// 시리즈 머리말 아래의 수집 지도: "전체 52 · 보유 12 · 재생 7"과 작품마다 상태 칸 (발매일 옛것부터, 같은 작품의 판은 한 칸).
// 목록은 시리즈가 바뀌거나 작품 데이터가 바뀔 때만 다시 받고, 보유·재생은 내 영상 상태로 화면에서 견준다 (seriesMapView.ts).
import { useEffect, useMemo, useState } from 'react'
import type { SeriesMap as SeriesMapData } from '@shared/types'
import { seriesCellLabel, seriesCells, seriesCellTone, seriesCountLine, seriesCounts, seriesVisible, type SeriesCell } from '../seriesMapView'
import { useApp, useViewerActions } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { errMsg } from '../util'
import { useVideos } from '../videos'
import { Icon } from './Icon'

export function SeriesMap({ seriesId, active }: { seriesId: number; active: boolean }) {
  const { catalog } = useApp()
  const { openViewer } = useViewerActions()
  const { owned, played } = useVideos()
  const scope = useTabScope()
  const [open, setOpen] = useTabValue(scope, 'seriesMapOpen', false)
  const [missingOnly, setMissingOnly] = useTabValue(scope, 'seriesMapMissing', false)
  const [data, setData] = useState<{ value: SeriesMapData | null; error: string | null } | null>(null)
  const [retry, setRetry] = useState(0)
  const catalogKey = `${catalog?.ready}:${catalog?.importedAt}`
  useEffect(() => {
    if (!active) return
    let alive = true
    window.api.seriesMap(seriesId).then(
      (value) => alive && setData({ value, error: null }),
      (e) => alive && setData({ value: null, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
    // 가려진 화면은 다시 보일 때 받는다 (작품 데이터가 바뀌면 다시)
  }, [seriesId, catalogKey, retry, active])
  const map = data?.value && data.value.seriesId === seriesId ? data.value : null
  const cells = useMemo(() => (map ? seriesCells(map.items, owned, played) : []), [map, owned, played])
  const counts = useMemo(() => seriesCounts(cells), [cells])
  const visible = useMemo(() => seriesVisible(cells, missingOnly), [cells, missingOnly])

  const openAt = async (cell: SeriesCell) => {
    // 지금 보이는 칸들을 순서대로 뷰어에 넣는다 (←/→로 이어 본다)
    const codes = visible.map((c) => c.item.code)
    const items = await window.api.byCodes(codes)
    const index = items.findIndex((w) => w.code === cell.item.code)
    if (index >= 0) openViewer(items, index)
  }

  if (data?.error)
    return (
      <div className="notice error">
        수집 지도를 읽지 못했습니다: {data.error}
        <button className="btn small" onClick={() => setRetry((n) => n + 1)}>
          다시 시도
        </button>
      </div>
    )
  if (!map || !cells.length) return null
  return (
    <section className="series-map">
      <div className="series-map-head">
        <Icon name="grid" size={15} />
        <strong>수집 지도</strong>
        <span title="같은 작품의 다른 판(한정판·렌탈판 …)은 한 편으로 셉니다 (머리말 작품 수와 같음). 가리기에 걸린 작품과 발매 예정도 넣어 검색 결과 수와 다를 수 있습니다. 보유는 연결 안 된 영상 폴더의 파일과 다른 판으로 가진 것도 셉니다">
          {seriesCountLine(counts)}
        </span>
        <button
          className={`chip-toggle${missingOnly ? ' on' : ''}`}
          onClick={() => {
            setMissingOnly((v) => !v)
            setOpen(true)
          }}
          title="같은 작품의 어느 판도 내 영상에 없는 작품만 (재생한 적이 있어도 지금 없으면 보인다)"
        >
          없는 작품만 보기 <em className="seg-count">{counts.missing.toLocaleString()}</em>
        </button>
        <button className="btn small" onClick={() => setOpen((v) => !v)}>
          {open ? '접기' : '펼치기'}
        </button>
      </div>
      {open && (
        <>
          <div className="series-map-cells">
            {visible.map((c) => {
              const label = seriesCellLabel(c)
              return (
                <button
                  key={c.item.id}
                  className={`sm-cell tone-${seriesCellTone(c)}`}
                  title={[
                    `${c.item.code} · ${c.item.date ?? '발매일 모름'} · ${label}`,
                    c.item.titleJa,
                    c.item.codes.length > 1 ? `같은 작품의 판: ${c.item.codes.join(', ')}` : null,
                  ]
                    .filter(Boolean)
                    .join('\n')}
                  onClick={() => void openAt(c)}
                >
                  <span className="sm-code">{c.item.code}</span>
                  <span className="sm-date">{c.item.date ?? '날짜 모름'}</span>
                  <span className="sm-state">{label}</span>
                </button>
              )
            })}
            {!visible.length && <p className="muted small">없는 작품이 없습니다. 이 시리즈의 작품을 모두 가지고 있습니다.</p>}
          </div>
          <p className="muted small">
            발매일 옛것부터 늘어놓은 순서이며 실제 회차 번호가 아닙니다. 가리기에 걸린 작품과 발매 예정도 넣습니다. 칸을 누르면 지금 보이는 칸들을 순서대로 뷰어에 엽니다.
          </p>
        </>
      )}
    </section>
  )
}
