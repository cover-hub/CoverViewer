// 뷰어의 "비슷한 작품". 정보 패널 아래의 작은 목록(SimilarList)과 오른쪽 패널(SimilarPanel)이 같은 조회·기준 버튼을 쓴다.
// 기준(종합·같은 시리즈·같은 배우…)은 설정에 남아 다른 작품을 볼 때도 이어진다.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  SIMILAR_MODES,
  SIMILAR_ORDERS,
  type CardSize,
  type SimilarDated,
  type SimilarMode,
  type SimilarOrder,
  type SimilarReason,
  type SimilarWork,
  type WorkDetail,
  type WorkSummary,
} from '@shared/types'
import { datedLine, datedNotes, ORDER_LABEL } from '../similarView'
import { datedPaging, toViewerPaging, type ViewerPaging } from '../viewerPaging'
import { loadSimilar, loadSimilarDated, useApp } from '../store'
import { CoverGrid } from './CoverCard'
import { Icon } from './Icon'

const MODE_LABEL: Record<SimilarMode, string> = {
  all: '종합',
  series: '같은 시리즈',
  actress: '같은 배우',
  title: '비슷한 제목',
  director: '같은 감독',
  label: '같은 레이블',
}

const MODE_TITLE: Record<SimilarMode, string> = {
  all: '시리즈·배우·감독·제목 주제어·레이블·장르를 모두 따져 점수가 높은 순',
  series: '같은 시리즈 작품을 발매일 순(최신 먼저)으로',
  actress: '같은 배우가 나온 작품을 비슷한 순으로',
  title: '제목에 같은 주제어(同窓会 같은 드문 말)가 들어간 작품. 다른 제작사의 같은 소재물도 나온다',
  director: '같은 감독의 작품을 비슷한 순으로',
  label: '같은 레이블에서 발매일이 가까운 작품을 비슷한 순으로',
}

const ORDER_TITLE: Record<SimilarOrder, string> = {
  score: '그 기준에 맞는 작품 중 비슷한(가까운) 것부터 24편',
  new: '그 기준의 작품 모두를 발매일 새것부터. 보는 작품이 몇 번째인지 보이고, 많으면 보는 작품 둘레만',
  old: '그 기준의 작품 모두를 발매일 옛것부터. 보는 작품이 몇 번째인지 보이고, 많으면 보는 작품 둘레만',
}

const REASON_LABEL: Record<SimilarReason, string> = {
  series: '같은 시리즈',
  actress: '같은 배우',
  director: '같은 감독',
  title: '비슷한 제목',
  number: '가까운 번호',
  label: '같은 레이블',
  maker: '같은 제작사',
  genre: '비슷한 장르',
}

const NONE: SimilarWork[] = []

/** 카드 아래 한 줄: 고른 기준 말고 다른 까닭 두 개까지 (제목 주제어는 그 낱말로) */
function noteOf(s: SimilarWork, mode: SimilarMode): string {
  return s.reasons
    .filter((r) => r !== mode)
    .slice(0, 2)
    .map((r) => (r === 'title' && s.theme ? `「${s.theme}」` : REASON_LABEL[r]))
    .join(' · ')
}

export interface Similar {
  mode: SimilarMode
  /** 이 기준 안의 순서 (종합은 늘 비슷한 순) */
  order: SimilarOrder
  /** 작품·기준·순서 (바뀌면 목록을 맨 위로) */
  key: string
  /** null이면 찾는 중 */
  items: WorkSummary[] | null
  notes: Map<string, string>
  /** 목록 위 한 줄 (발매일순: 보는 작품이 그 기준에서 몇 번째인지) */
  line: string | null
  /** 머리말의 작품 수 (발매일순은 그 기준의 모든 작품 수) */
  count: number
  paging?: ViewerPaging
}

type Loaded = { key: string; list: SimilarWork[] } | { key: string; dated: SimilarDated }

/** 지금 작품의 비슷한 작품. workId가 null(작품 데이터에 없는 품번)이면 찾지 않는다 */
export function useSimilar(workId: number | null): Similar {
  const { settings } = useApp()
  const mode = settings.similarMode
  const order: SimilarOrder = mode === 'all' ? 'score' : settings.similarOrder
  // 결과를 작품·기준·순서와 함께 기억한다 (바뀌면 저절로 "찾는 중")
  const key = `${workId}:${mode}:${order}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const got: Loaded | null = workId === null ? { key, list: NONE } : loaded?.key === key ? loaded : null

  useEffect(() => {
    if (workId === null) return
    let alive = true
    const k = `${workId}:${mode}:${order}`
    // 발매일순은 비슷한 순 목록(가까운 것만 잘라 고름)을 다시 늘어놓지 않고 그 기준의 작품을 따로 읽는다
    const p: Promise<Loaded> =
      order === 'score' ? loadSimilar(workId, mode).then((list) => ({ key: k, list })) : loadSimilarDated(workId, mode, order).then((dated) => ({ key: k, dated }))
    p.then(
      (v) => alive && setLoaded(v),
      () => alive && setLoaded({ key: k, list: [] }),
    )
    return () => {
      alive = false
    }
  }, [workId, mode, order])

  const list = got && 'list' in got ? got.list : null
  const dated = got && 'dated' in got ? got.dated : null
  const items = useMemo(() => (dated ? dated.items : list ? list.map((s) => s.work) : null), [dated, list])
  const notes = useMemo(() => {
    if (dated) return datedNotes(dated, workId)
    const m = new Map<string, string>()
    for (const s of list ?? []) {
      const n = noteOf(s, mode)
      if (n) m.set(s.work.code, n)
    }
    return m
  }, [dated, list, mode, workId])
  const line = dated && order !== 'score' ? datedLine(dated, order, MODE_LABEL[mode]) : null

  const paging = useMemo(() => {
    if (!dated || workId === null || order === 'score') return undefined
    const span = datedPaging(dated.total, dated.offset, dated.items.length)
    if (!span) return undefined
    return toViewerPaging(
      {
        key: `similar:${key}`,
        page: span.page,
        pages: span.pages,
        load: async (page) => {
          const range = span.range(page)
          const result = await window.api.similarDated(workId, mode, order, range.offset)
          return result.items.slice(0, range.limit)
        },
      },
      dated.items,
    )
  }, [dated, workId, order, mode, key])
  return { mode, order, key, items, notes, line, count: dated ? dated.total : (list?.length ?? 0), paging }
}

/**
 * 찾는 중·없음 안내 또는 카드 목록. 뷰어는 확대·끌기마다 다시 그려지므로 카드 목록은 결과가 바뀔 때만 새로 만든다
 * (onOpen은 ref로 넘겨서 함수가 바뀌어도 카드를 다시 그리지 않는다).
 */
export function useSimilarBody(s: Similar, onOpen: (items: WorkSummary[], index: number, paging?: ViewerPaging) => void, size: CardSize, className: string): ReactNode {
  const openRef = useRef(onOpen)
  useEffect(() => {
    openRef.current = onOpen
  })
  const { mode, items, notes, line, paging } = s
  return useMemo(() => {
    if (items === null) return <p className="muted small">찾는 중…</p>
    if (items.length === 0) return <p className="muted small">{line ?? (mode === 'all' ? '비슷한 작품을 찾지 못했습니다' : `${MODE_LABEL[mode]} 작품이 없습니다`)}</p>
    return (
      <>
        {line && <p className="muted small similar-pos">{line}</p>}
        <CoverGrid items={items} notes={notes} size={size} className={className} onOpen={(i) => openRef.current(items, i, paging)} />
      </>
    )
  }, [mode, items, notes, line, paging, size, className])
}

/** 기준 버튼. 작품 정보에 없는 기준은 누를 수 없게 (시리즈가 없는 작품의 "같은 시리즈" 등) */
export function SimilarModes({ detail }: { detail: WorkDetail | null }) {
  const { settings, updateSettings } = useApp()
  const available = (m: SimilarMode) => {
    if (!detail) return true
    if (m === 'series') return !!detail.series
    if (m === 'actress') return detail.people.length > 0
    if (m === 'director') return detail.directors.length > 0
    if (m === 'label') return !!detail.label
    return true
  }
  return (
    <>
      <div className="seg-group sub similar-modes">
        {SIMILAR_MODES.map((m) => (
          <button key={m} className={m === settings.similarMode ? 'on' : ''} disabled={!available(m)} title={MODE_TITLE[m]} onClick={() => void updateSettings({ similarMode: m })}>
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>
      {/* 기준을 고르면 그 안의 순서: 비슷한 순 / 발매일순 (설정에 남는다) */}
      {settings.similarMode !== 'all' && (
        <div className="seg-group sub similar-modes similar-order">
          {SIMILAR_ORDERS.map((o) => (
            <button key={o} className={o === settings.similarOrder ? 'on' : ''} title={ORDER_TITLE[o]} onClick={() => void updateSettings({ similarOrder: o })}>
              {ORDER_LABEL[o]}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/** 정보 패널 아래의 작은 목록. onExpand: 오른쪽 패널로 크게 보기 */
export function SimilarList({
  workId,
  detail,
  onOpen,
  onExpand,
}: {
  workId: number
  detail: WorkDetail | null
  onOpen(items: WorkSummary[], index: number, paging?: ViewerPaging): void
  onExpand?(): void
}) {
  const s = useSimilar(workId)
  const body = useSimilarBody(s, onOpen, 'small', 'similar-grid')
  return (
    <section className="similar">
      <h4>
        비슷한 작품
        {onExpand && (
          <button className="btn small" title="오른쪽 패널에서 크게 보기 (R)" onClick={onExpand}>
            <Icon name="grid" size={14} /> 옆에 크게 보기
          </button>
        )}
      </h4>
      <SimilarModes detail={detail} />
      {body}
    </section>
  )
}
