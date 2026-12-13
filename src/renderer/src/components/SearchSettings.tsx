// 설정 › 검색 기본값(켤 때의 필터, 늘 빼는 장르)과 가리기(패키지·세트, 단체작·총집편, 이미지 비디오).
// 기본값을 검색에 붙이는 곳은 router.tsx의 applyDefaultFilters, 가리기 규칙은 @shared/hideRules 하나다.
import { useEffect, useRef, useState } from 'react'
import { genreKo } from '@shared/genreKo'
import { GROUP_CAST, HIDE_LABEL } from '@shared/hideRules'
import type { OwnedFilter, SearchDefaults, Suggestion } from '@shared/types'
import { useApp } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { Icon } from './Icon'

/** 늘 빼는 장르 고르기: 장르 이름(한국어도 됨)을 치면 장르만 보이고, 누르면 목록에 더한다 */
function GenrePicker({ onPick }: { onPick(g: { id: number; name: string }): void }) {
  const { settings } = useApp()
  const [text, setText] = useTabValue(useTabScope(), 'defaultGenreText', '')
  const [items, setItems] = useState<Suggestion[]>([])
  const seq = useRef(0)
  useEffect(() => {
    const t = text.trim()
    const id = ++seq.current
    if (!t) return
    const timer = setTimeout(() => {
      window.api.suggest(t).then(
        (r) => id === seq.current && setItems(r.items.filter((s) => s.kind === 'genre' && s.id !== undefined).slice(0, 8)),
        () => {},
      )
    }, 140)
    return () => clearTimeout(timer)
  }, [text])
  const shown = text.trim() ? items : []
  return (
    <div className="genre-picker">
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="장르 이름 (예: VR, 総集編, 거유)" spellCheck={false} />
      {shown.length > 0 && (
        <div className="genre-picks">
          {shown.map((s) => (
            <button
              key={s.id}
              className="btn small"
              onClick={() => {
                onPick({ id: s.id!, name: s.label })
                setText('')
              }}
            >
              <Icon name="plus" size={12} /> {settings.genreKorean ? (genreKo(s.label) ?? s.label) : s.label}
              {s.count !== undefined && <span className="muted small"> {s.count.toLocaleString()}편</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function SearchDefaultsSection() {
  const { settings: s, updateSettings: set } = useApp()
  const d = s.searchDefaults
  const save = (next: SearchDefaults) => void set({ searchDefaults: next })
  const setFilter = (patch: Partial<SearchDefaults['filters']>) => save({ ...d, filters: { ...d.filters, ...patch } })
  const check = (key: 'upcoming' | 'hideChecked' | 'hideViewed', label: string) => (
    <label className="check">
      <input type="checkbox" checked={!!d.filters[key]} onChange={(e) => setFilter({ [key]: e.target.checked })} /> {label}
    </label>
  )
  const genreName = (name: string) => (s.genreKorean ? (genreKo(name) ?? name) : name)
  return (
    <section className="card-box">
      <h3>검색 기본값</h3>
      <div className="row">
        <label>기본 필터</label>
        <div className="row-value">
          {check('upcoming', '발매 예정 포함')}
          {check('hideChecked', '확인한 작품 숨기기')}
          {check('hideViewed', '표지를 열어 본 작품 숨기기')}
          <label className="check">
            <input type="checkbox" checked={!d.filters.allEditions} onChange={(e) => setFilter({ allEditions: e.target.checked ? undefined : true })} /> 다른 판 묶기
          </label>
          <select
            value={d.filters.owned ?? ''}
            onChange={(e) => setFilter({ owned: (e.target.value || undefined) as OwnedFilter | undefined })}
            title="내 영상 기준 (영상 폴더를 등록했을 때)"
          >
            <option value="">내 영상: 모두</option>
            <option value="have">가진 작품만</option>
            <option value="lack">없는 작품만</option>
          </select>
        </div>
      </div>
      <div className="row">
        <label>늘 빼는 장르</label>
        <div className="row-value column grow">
          {d.exclude.length > 0 && (
            <div className="chips-line">
              {d.exclude.map((g) => (
                <span key={g.id} className="qchip kind-genre neg">
                  <span className="qchip-body">
                    <span className="qchip-minus">제외</span>
                    {genreName(g.name)}
                  </span>
                  <button className="qchip-x" title="빼기" onClick={() => save({ ...d, exclude: d.exclude.filter((x) => x.id !== g.id) })}>
                    <Icon name="close" size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <GenrePicker onPick={(g) => !d.exclude.some((x) => x.id === g.id) && save({ ...d, exclude: [...d.exclude, g] })} />
        </div>
      </div>
      <p className="muted small">
        앱을 다시 켜면 마지막 검색 상태를 그대로 엽니다. 기록이 없으면 기본 필터로 시작합니다 (다른 화면에서 배우·장르를 눌러 연 새 검색은 지금 검색의 필터를 이어받습니다). 늘 빼는
        장르는 새 검색에 "제외" 칩으로 붙습니다. 검색창에서 그 칩을 누르거나 ×로 지우면 그 검색에서만 바뀝니다. 품번·범위를 직접 치면 제외 칩과 상관없이 그 품번이 보입니다.
      </p>
    </section>
  )
}

export function HideSection() {
  const { settings: s, updateSettings: set } = useApp()
  const h = s.hide
  const save = (patch: Partial<typeof h>) => void set({ hide: { ...h, ...patch } })
  const casts: number[] = [3, 4, 5, 6, 8, 10, 12, 15, 20, 30].filter((n) => n >= GROUP_CAST.min && n <= GROUP_CAST.max)
  return (
    <section className="card-box">
      <h3>가리기</h3>
      <p className="muted small">
        검색·추천·팔로우 소식·비슷한 작품에서 숨깁니다. 내 영상과 품번을 직접 친 검색(품번·범위·목록·계열)은 그대로 보이고, 검색 화면의 "가린 것 보기"로 그 검색에서만 볼 수
        있습니다. 비슷한 작품은 보고 있는 작품과 같은 종류(총집편을 보는 중의 다른 총집편 등)는 가리지 않습니다.
      </p>
      <div className="row">
        <label>{HIDE_LABEL.set}</label>
        <label className="check">
          <input type="checkbox" checked={h.set} onChange={(e) => save({ set: e.target.checked })} />
          장르 セット商品·福袋·10枚組, 제목의 3枚組 이상 (2枚組·BOX·セット販売·コンプリート·まとめ는 4시간 이상일 때)
        </label>
      </div>
      <div className="row">
        <label>{HIDE_LABEL.group}</label>
        <label className="check">
          <input type="checkbox" checked={h.group} onChange={(e) => save({ group: e.target.checked })} />
          출연 배우
          <select value={h.groupCast} disabled={!h.group} onChange={(e) => save({ groupCast: Number(e.target.value) })}>
            {(casts.includes(h.groupCast) ? casts : [...casts, h.groupCast].sort((a, b) => a - b)).map((n) => (
              <option key={n} value={n}>
                {n}명
              </option>
            ))}
          </select>
          이상, 장르 ベスト・総集編·女優ベスト・総集編
        </label>
      </div>
      <div className="row">
        <label>{HIDE_LABEL.image}</label>
        <label className="check">
          <input type="checkbox" checked={h.image} onChange={(e) => save({ image: e.target.checked })} />
          장르 イメージビデオ (アイドル・芸能人은 가리지 않습니다)
        </label>
      </div>
    </section>
  )
}
