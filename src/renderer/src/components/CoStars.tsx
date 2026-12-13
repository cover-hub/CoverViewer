// 배우 머리말 아래의 "함께 출연": 펼칠 때만 받는다. 상대 배우·공동 작품 수·그중 보유 수, 누르면 두 배우 검색.
// 사진은 붙이지 않는다 (펼칠 때마다 수십 장의 이미지 요청이 생기지 않게).
import { useEffect, useState } from 'react'
import type { CoStars as CoStarsData } from '@shared/types'
import { coStarCount, coStarsNote, coStarTerms } from '../coStarsView'
import { useRouter } from '../router'
import { useApp } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { errMsg, personLabel } from '../util'
import { useVideos } from '../videos'

export function CoStars({ actress, active }: { actress: { id: number; name: string }; active: boolean }) {
  const { settings, names, catalog } = useApp()
  const { ownedSig } = useVideos()
  const { searchFor } = useRouter()
  const scope = useTabScope()
  const [open, setOpen] = useTabValue(scope, 'coStarsOpen', false)
  const [data, setData] = useState<{ value: CoStarsData | null; error: string | null } | null>(null)
  const [retry, setRetry] = useState(0)
  const catalogKey = `${catalog?.ready}:${catalog?.importedAt}`
  useEffect(() => {
    if (!open || !active) return
    let alive = true
    window.api.coStars(actress.id).then(
      (value) => alive && setData({ value, error: null }),
      (e) => alive && setData({ value: null, error: errMsg(e) }),
    )
    return () => {
      alive = false
    }
    // 보유 수는 내 영상 목록이 바뀌면 다시 센다 (가려진 화면은 다시 보일 때)
  }, [open, active, actress.id, catalogKey, ownedSig, retry])
  const value = data?.value && data.value.actressId === actress.id ? data.value : null
  return (
    <section className="co-stars">
      <button className={`chip-toggle${open ? ' on' : ''}`} onClick={() => setOpen((v) => !v)} title="이 배우의 작품에 함께 이름이 오른 배우 (작품 데이터의 배우만)">
        함께 출연 {open ? '접기' : '보기'}
      </button>
      {open &&
        (data?.error ? (
          <p className="small">
            함께 출연한 배우를 읽지 못했습니다: {data.error}{' '}
            <button className="btn small" onClick={() => setRetry((n) => n + 1)}>
              다시 시도
            </button>
          </p>
        ) : !value ? (
          <p className="muted small">세는 중…</p>
        ) : !value.items.length ? (
          <p className="muted small">함께 나온 배우가 없습니다. {coStarsNote(value)}</p>
        ) : (
          <>
            <div className="co-star-list">
              {value.items.map((c) => {
                const label = personLabel('actress', c, settings, names, true)
                return (
                  <button
                    key={c.id}
                    className="co-star"
                    title={[c.name, coStarCount(c)].join(' · ')}
                    onClick={() => searchFor({ terms: coStarTerms(actress, { id: c.id, name: label }) })}
                  >
                    <span className="co-star-name">{label}</span>
                    <span className="co-star-count">{coStarCount(c)}</span>
                  </button>
                )
              })}
            </div>
            <p className="muted small">{coStarsNote(value)}</p>
          </>
        ))}
    </section>
  )
}
