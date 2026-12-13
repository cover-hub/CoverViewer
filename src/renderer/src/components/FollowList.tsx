// 보관함 → 팔로우: 팔로우한 배우·시리즈·감독·레이블과, 확인한 뒤로 작품 데이터에 들어온 새 작품 (발매 예정 포함).
// 작품 데이터(매주 받는 덤프)만 보고 사이트에는 묻지 않는다.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { imageSrc, KIND_LABELS } from '@shared/constants'
import { followKey } from '@shared/followKey'
import type { FollowInfo, FollowNews } from '@shared/types'
import { useConfirm } from '../confirm'
import { followLabel, followSub, orderNews } from '../followView'
import { useRouter } from '../router'
import { useApp, useKoTitles, useViewerActions } from '../store'
import { followViewerItems } from '../viewerPaging'
import { errMsg } from '../util'
import { useTabScope, useTabValue } from '../tabState'
import { restoredFollowCollapsed } from '../tabStateView'
import { CoverGrid } from './CoverCard'
import { Icon } from './Icon'

const EMPTY_FOLLOWS: FollowInfo[] = []

export function FollowList({ active }: { active: boolean }) {
  const { openViewer } = useViewerActions()
  const confirm = useConfirm()
  const { follows, settings, names, toast, setFollow } = useApp()
  const koTitles = useKoTitles()
  const { searchFor } = useRouter()
  const [news, setNews] = useState<FollowNews[]>([])
  const [busy, setBusy] = useState(false)
  const scope = useTabScope()
  const newsId = useId()
  const [collapsed, setCollapsed] = useTabValue<string[]>(scope, 'collapsedNews', [], restoredFollowCollapsed)
  const anchor = useRef<{ head: HTMLElement; route: HTMLElement; top: number } | null>(null)
  useLayoutEffect(() => {
    const held = anchor.current
    anchor.current = null
    if (held?.head.isConnected) held.route.scrollTop += held.head.getBoundingClientRect().top - held.top
  }, [collapsed])
  const list = follows?.list ?? EMPTY_FOLLOWS
  const fresh = follows?.fresh ?? 0

  // 팔로우 상태가 바뀌면(확인·새 데이터) 새 작품을 다시 읽는다
  useEffect(() => {
    if (!active) return
    let alive = true
    window.api.follows.news().then(
      (n) => alive && setNews(n),
      (e) => toast(errMsg(e)),
    )
    return () => {
      alive = false
    }
  }, [active, follows, toast])

  const label = (p: FollowInfo) => followLabel(p, settings, names, koTitles)
  // 위 목록과 같은 순서로
  const groups = useMemo(() => orderNews(news, list), [news, list])
  const viewerItems = useMemo(
    () => followViewerItems(groups.filter((g) => !collapsed.includes(followKey(g.news.kind ?? 'actress', g.news.id))).map((g) => g.news)),
    [groups, collapsed],
  )

  const seen = async (keys?: string[]) => {
    setBusy(true)
    try {
      await window.api.follows.seen(keys)
      toast(keys ? '확인했습니다' : '새 작품을 모두 확인했습니다')
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const open = (p: FollowInfo) => searchFor({ terms: [{ kind: p.kind, id: p.id, name: label(p) }], text: '' })

  if (!list.length) {
    return (
      <div className="empty">
        <p>팔로우한 것이 없습니다.</p>
        <p className="muted small">배우·시리즈·감독·레이블을 검색해 이름 옆의 "팔로우"를 누르면, 매주 작품 데이터를 새로 받을 때 그 새 작품(발매 예정 포함)이 여기에 모입니다.</p>
      </div>
    )
  }

  return (
    <div className="follows">
      <div className="filterbar">
        <span className="muted small">
          {list.length}개 팔로우 · 새 작품 {fresh.toLocaleString()}편
        </span>
        <div className="spacer" />
        <button className="btn small primary" disabled={busy || !fresh} onClick={() => seen()}>
          <Icon name="check" size={15} /> 모두 확인
        </button>
      </div>

      <ul className="follow-people">
        {list.map((p) => (
          <li key={followKey(p.kind, p.id)} className={p.fresh ? 'has-new' : ''}>
            <button className="fp-main" onClick={() => open(p)} title="작품 보기">
              {p.image ? (
                <img src={imageSrc(p.image)} alt="" loading="lazy" />
              ) : (
                <span className="fp-noimg">
                  <Icon name={p.kind === 'actress' || p.kind === 'director' ? 'user' : 'grid'} size={20} />
                </span>
              )}
              <span className="fp-text">
                <strong>{label(p)}</strong>
                <span className="muted small">{followSub(p)}</span>
              </span>
              {p.fresh > 0 && <em className="fp-new">새 {p.fresh}</em>}
            </button>
            <button
              className="icon-btn tiny"
              title="팔로우 끊기"
              onClick={async () => {
                if (await confirm(`${label(p)} 팔로우를 끊을까요?`)) void setFollow(p.kind, p.id, label(p), false)
              }}
            >
              <Icon name="close" size={13} />
            </button>
          </li>
        ))}
      </ul>

      {groups.length === 0 ? (
        <div className="empty small-empty">
          <p>새 작품이 없습니다.</p>
          <p className="muted small">작품 데이터는 매주 새로 나옵니다 (설정 → 작품 데이터에서 받기).</p>
        </div>
      ) : (
        groups.map(({ info, news: g }) => {
          const p = list[info]
          const key = followKey(p.kind, p.id)
          const folded = collapsed.includes(key)
          const bodyId = `${newsId}-${p.kind}-${p.id}`
          return (
            <section key={key} className="follow-news">
              <div className="follow-news-head">
                <button
                  className="btn small"
                  aria-expanded={!folded}
                  aria-controls={bodyId}
                  aria-label={`${label(p)} 새 작품 ${folded ? '펼치기' : '접기'}`}
                  onClick={(e) => {
                    const head = e.currentTarget.closest<HTMLElement>('.follow-news-head')
                    const route = head?.closest<HTMLElement>('.route')
                    if (head && route) anchor.current = { head, route, top: head.getBoundingClientRect().top }
                    setCollapsed((prev) => (folded ? prev.filter((s) => s !== key) : [key, ...prev].slice(0, 300)))
                  }}
                >
                  {folded ? '펼치기' : '접기'}
                </button>
                <button className="link" onClick={() => open(p)}>
                  <strong>{label(p)}</strong>
                </button>
                <span className="muted">
                  {p.kind === 'actress' ? '' : `${KIND_LABELS[p.kind]} · `}새 작품 {g.items.length}편
                </span>
                <div className="spacer" />
                <button className="btn small" disabled={busy} onClick={() => seen([followKey(p.kind, p.id)])}>
                  <Icon name="check" size={15} /> 확인
                </button>
              </div>
              <div id={bodyId} hidden={folded}>
                <CoverGrid
                  items={g.items}
                  active={active && !folded}
                  onOpen={(i) =>
                    openViewer(
                      viewerItems,
                      viewerItems.findIndex((w) => w.code === g.items[i].code),
                    )
                  }
                />
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}
