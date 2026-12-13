// 내 영상 › 한 편 뽑기: 조건을 정하고 "한 편 뽑기"를 누르면 한 장만 보이고 "다시 뽑기"로 바꾼다.
// 자동으로 재생하지 않는다. 뽑은 작품은 기존 길(카드·재생 단추·상세 열기)로 재생하거나 연다. 조건 계산은 pickOneView.ts.
import { useMemo, useState } from 'react'
import { isNonDmmCode } from '@shared/videoNames'
import { playKey } from '@shared/videoTypes'
import { useViewerActions } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { restoredChoice, restoredValue } from '../tabStateView'
import { DEFAULT_PICK, PICK_MINUTES, pickFilePool, pickLength, pickOne, pickPool, poolText, rateRangeText, restoredPickConditions, type PickConditions } from '../pickOneView'
import { VideoTile } from './VideoTile'
import { playedText } from '../compareView'
import { emptySummary, formatDuration, isCardWork, playbackInfo, useOwnedSummaries, useVideos, workPlayback, workRating } from '../videos'
import { CoverGrid } from './CoverCard'
import { Icon } from './Icon'
import { Rating } from './Rating'

const RATES = [0, 1, 2, 3, 4] as const
const rateLabel = (n: number) => (n === 0 ? '평점 없음' : `${'■'.repeat(n)} ${n}점`)

export function PickOne({ active }: { active: boolean }) {
  const scope = useTabScope()
  const { owned, played, isOnline, playWork, listing } = useVideos()
  const { openViewer } = useViewerActions()
  const [cond, setCond] = useTabValue<PickConditions>(scope, 'cond', DEFAULT_PICK, restoredPickConditions)
  const [picked, setPicked] = useTabValue(scope, 'picked', '', restoredValue)
  /** 무엇에서 뽑나: 작품(표지 카드) 또는 품번 없는 영상(파일 하나) */
  const [from, setFrom] = useTabValue<'works' | 'files'>(scope, 'from', 'works', (v, f) => restoredChoice(v, ['works', 'files'], f))
  const [pickedFile, setPickedFile] = useTabValue(scope, 'pickedFile', '', restoredValue)
  const [editing, setEditing] = useState<string | null>(null)

  // FC2·무수정처럼 표지 카드가 아닌 작품은 작품 탭과 같이 뺀다
  const codes = useMemo(() => [...owned.entries()].filter(([c, o]) => isCardWork(c, o)).map(([c]) => c), [owned])
  // 품번 없는 영상 (품번 없음 탭과 같은 것)
  const files = useMemo(() => (listing?.files ?? []).filter((f) => (f.kind === 'none' && !f.review) || (f.kind === 'outside' && isNonDmmCode(f.code))), [listing])
  const pool = useMemo(
    () => (from === 'files' ? pickFilePool(files, played, cond, isOnline) : pickPool(codes, owned, played, cond, isOnline)),
    [from, files, codes, owned, played, cond, isOnline],
  )
  const mine = from === 'works' && picked ? owned.get(picked) : undefined
  const current = mine ? picked : ''
  const file = from === 'files' && pickedFile ? files.find((f) => f.id === pickedFile) : undefined
  const { map: summaries } = useOwnedSummaries(current ? [current] : [], active)
  const item = current ? (summaries.get(current) ?? emptySummary(current)) : null
  const items = useMemo(() => (item ? [item] : []), [item])

  const set = (patch: Partial<PickConditions>) => setCond((c) => restoredPickConditions({ ...c, ...patch }, c))
  const shownId = from === 'files' ? (file?.id ?? '') : current
  /** 버튼을 누를 때만 고른다 (그릴 때 무작위로 바꾸지 않는다) */
  const draw = () => {
    const next = pickOne(pool.candidates, Math.random(), shownId || null) ?? ''
    if (from === 'files') setPickedFile(next)
    else setPicked(next)
  }

  const length = mine ? pickLength(mine, cond, isOnline) : null
  const rating = workRating(mine)
  const playback = mine?.online ? playbackInfo(workPlayback(mine, isOnline)) : null
  const outOfPool = !!shownId && !pool.candidates.includes(shownId)

  if (!codes.length && !files.length)
    return (
      <div className="empty">
        <p>아직 연결된 작품이 없습니다.</p>
        <p className="muted small">"폴더 관리" 탭에서 영상 폴더를 추가하면 파일 이름의 품번으로 작품과 잇습니다.</p>
      </div>
    )

  return (
    <div className="pick-one">
      <div className="filterbar pick-one-conds">
        <div className="seg-group sub">
          <button className={from === 'works' ? 'on' : ''} onClick={() => setFrom('works')} title="품번으로 이은 작품(표지 카드)에서">
            작품
          </button>
          <button className={from === 'files' ? 'on' : ''} onClick={() => setFrom('files')} title="품번 없는 영상(서양·개인 영상 등)에서 파일 하나">
            품번 없는 영상
          </button>
        </div>
        <label className="check" title="지금 연결된 드라이브에 파일이 있는 작품만">
          <input type="checkbox" checked={cond.online} onChange={(e) => set({ online: e.target.checked })} /> 연결된 것만
        </label>
        <label className="check" title="한 번도 재생하지 않은 작품만 (이 앱에서 연 것과 PotPlayer에서 바로 연 것으로 셉니다)">
          <input type="checkbox" checked={cond.unplayed} onChange={(e) => set({ unplayed: e.target.checked })} /> 재생 안 한 것만
        </label>
        <select
          value={cond.maxMinutes ?? ''}
          onChange={(e) => set({ maxMinutes: e.target.value ? Number(e.target.value) : null })}
          title="파일 길이 (재생 단추가 고르는 파일, 분할은 부마다 더함)"
          aria-label="파일 길이"
        >
          <option value="">길이 상관없음</option>
          {PICK_MINUTES.map((m) => (
            <option key={m} value={m}>
              {m}분 이하
            </option>
          ))}
        </select>
        {cond.maxMinutes !== null && (
          <select
            value={cond.unknownLength}
            onChange={(e) => set({ unknownLength: e.target.value === 'include' ? 'include' : 'skip' })}
            title="영상 정보를 아직 읽지 못해 길이를 모르는 작품"
            aria-label="길이 모르는 작품"
          >
            <option value="skip">길이 모르는 것 빼기</option>
            <option value="include">길이 모르는 것도 넣기</option>
          </select>
        )}
        <span className="pick-one-rate" title="내 평점 범위 (파일 이름의 ㅁ, 파일이 여럿이면 가장 높은 것)">
          <select value={cond.rateMin} onChange={(e) => set({ rateMin: Number(e.target.value), rateMax: Math.max(Number(e.target.value), cond.rateMax) })} aria-label="평점 최소">
            {RATES.map((n) => (
              <option key={n} value={n}>
                {rateLabel(n)}
              </option>
            ))}
          </select>
          ~
          <select value={cond.rateMax} onChange={(e) => set({ rateMax: Number(e.target.value), rateMin: Math.min(Number(e.target.value), cond.rateMin) })} aria-label="평점 최대">
            {RATES.map((n) => (
              <option key={n} value={n}>
                {rateLabel(n)}
              </option>
            ))}
          </select>
        </span>
        <button className="btn small" onClick={() => setCond(DEFAULT_PICK)} title="조건을 처음으로 (연결된 것·재생 안 한 것, 길이·평점 상관없음)">
          조건 초기화
        </button>
      </div>
      <p className="muted small">
        {poolText(pool, cond, from === 'files')} · {rateRangeText(cond.rateMin, cond.rateMax)}
      </p>

      <div className="pick-one-draw">
        <button className="btn primary" disabled={!pool.candidates.length || (pool.candidates.length === 1 && pool.candidates[0] === shownId)} onClick={draw}>
          <Icon name="refresh" size={16} /> {shownId ? '다시 뽑기' : '한 편 뽑기'}
        </button>
        <span className="muted small">뽑기만 합니다. 재생은 직접 누릅니다.</span>
      </div>

      {!pool.candidates.length && !shownId && <div className="empty small-empty">조건에 맞는 {from === 'files' ? '영상' : '작품'}이 없습니다. 조건을 풀어 보세요.</div>}

      {file && (
        <div className="pick-one-result">
          <div className="tiles pick-one-tile">
            <VideoTile f={file} editing={editing === file.id} onEdit={setEditing} />
          </div>
          <div className="pick-one-info">
            {outOfPool && <p className="warn small">지금 조건에는 맞지 않는 영상입니다 (조건을 바꾸기 전에 뽑은 것). "다시 뽑기"로 바꿉니다.</p>}
            <dl className="pick-one-facts">
              <dt>파일 길이</dt>
              <dd>{file.duration ? formatDuration(file.duration) : '길이 모름 (영상 정보를 아직 읽지 못함)'}</dd>
              <dt>재생</dt>
              <dd>{playedText(played.get(playKey(file))) ?? '안 봄'}</dd>
            </dl>
            <p className="muted small">썸네일을 누르면 재생합니다.</p>
          </div>
        </div>
      )}

      {item && mine && (
        <div className="pick-one-result">
          <CoverGrid items={items} active={active} size="large" className="pick-one-grid" />
          <div className="pick-one-info">
            {outOfPool && <p className="warn small">지금 조건에는 맞지 않는 작품입니다 (조건을 바꾸기 전에 뽑은 것). "다시 뽑기"로 바꿉니다.</p>}
            <dl className="pick-one-facts">
              <dt>파일 길이</dt>
              <dd>{length === null ? '길이 모름 (영상 정보를 아직 읽지 못함)' : formatDuration(length)}</dd>
              <dt>내 평점</dt>
              <dd>{rating ? <Rating value={rating} /> : '없음'}</dd>
              <dt>재생</dt>
              <dd>{playedText(played.get(current)) ?? '안 봄'}</dd>
              <dt>파일</dt>
              <dd>
                {mine.files.length}개{mine.online ? '' : ' · 드라이브 빠짐 (연결하면 재생할 수 있습니다)'}
              </dd>
            </dl>
            <div className="row-btns">
              {playback && (
                <button className="btn small" title={playback.title} onClick={() => void playWork(current)}>
                  <Icon name="play" size={14} fill /> 재생
                </button>
              )}
              <button className="btn small" onClick={() => openViewer(items, 0)}>
                <Icon name="info" size={14} /> 상세 열기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
