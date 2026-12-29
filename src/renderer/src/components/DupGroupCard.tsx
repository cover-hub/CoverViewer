// 중복 묶음 하나: 남길 파일·둘 자리·남는 이름·평점·자막을 고르고 "정리"를 누른다.
// 기본값은 dups.ts의 규칙으로 미리 골라 두고(dupPlan.ts의 dupChoice), 고른 것만 바꾼다. 판이 다르거나 길이가 크게 다른 묶음은 남길 파일을 미리 고르지 않는다.
// 고른 것으로 만든 정리 계획의 글(카드와 확인 창이 같은 글)은 dupPlan.ts가 만든다.
// 품번 없는 영상 묶음은 표지 대신 장면 썸네일과 길이·해상도·크기를 나란히 보여 준다 ("비슷함"은 미리 고르지 않는다).
import { coverSrc } from '@shared/constants'
import { fileRating, splitExt } from '@shared/rating'
import type { WorkSummary } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { dedupeBlockedReason, dupChoice, makePlan, type DupChoice, type DupPlan } from '../dupPlan'
import { editionOf, lengthsDiffer, needsPick, type DupGroup } from '../dups'
import { formatBytes } from '../util'
import { formatDuration, placeOf, resLabel, useVideos } from '../videos'
import { Icon } from './Icon'
import { Rating } from './Rating'

export function DupGroupCard({
  g,
  summary,
  title,
  inActressFolder,
  picked,
  onPick,
  busy,
  onOpen,
  onRun,
  onNotDup,
}: {
  g: DupGroup
  summary: WorkSummary | undefined
  title: string | null
  inActressFolder: (f: VideoFile) => boolean
  /** 사용자가 고른 것만 (나머지는 정보가 들어올 때마다 기본값으로). 한꺼번에 정리도 같은 값을 쓰도록 목록(DupList)이 들고 있다 */
  picked: Partial<DupChoice>
  onPick(p: Partial<DupChoice>): void
  /** 정리 중인 묶음이 있음 (한 번에 하나씩). 그동안은 고르기도 막는다 (모두 정리가 처음 계획대로 보내는 중에 선택이 바뀌지 않게) */
  busy: boolean
  onOpen(): void
  onRun(g: DupGroup, c: DupChoice, plan: DupPlan): void
  onNotDup(g: DupGroup): void
}) {
  const { roots, play, reveal, isOnline, thumbSrc } = useVideos()
  const choice = dupChoice(g, picked, inActressFolder)
  const keepFile = g.files.find((f) => f.id === choice.keep) ?? null
  const plan = makePlan(g, choice, roots)
  const placeFile = g.files.find((f) => f.id === choice.place)!
  const spare = keepFile ? g.files.filter((f) => f !== keepFile).reduce((a, f) => a + f.size, 0) : 0
  const blocked = dedupeBlockedReason(g, keepFile, roots, isOnline)
  const unknownRes = g.files.some((f) => !f.width && !f.dvd)
  const durations = g.files.map((f) => f.duration).filter((d): d is number => !!d)
  const durGap = durations.length > 1 ? Math.max(...durations) - Math.min(...durations) : 0
  const canAdopt = !!keepFile && keepFile !== placeFile && !keepFile.subs && placeFile.subs > 0
  const namesDiffer = !!keepFile && keepFile !== placeFile && splitExt(keepFile.name)[0] !== splitExt(placeFile.name)[0]
  const set = onPick

  return (
    <section className={`dup-group${needsPick(g) ? ' editions' : ''}${g.nocode ? ' nocode' : ''}`}>
      {!g.nocode && (
        <button className="dup-cover" title="작품 보기" onClick={onOpen}>
          <img src={coverSrc(summary ?? { id: null, code: g.code })} alt="" loading="lazy" />
        </button>
      )}
      <div className="dup-body">
        <div className="dup-head">
          <strong>{g.nocode ? '품번 없는 영상' : g.code}</strong>
          {g.part ? <span className="tag-mini">{g.part}부</span> : null}
          {g.editions && (
            <span className="warn-tag" title="무수정(UC) 유출판·AI판·LTX·중국어 자막(-C)·자막 박힌 스트리밍판처럼 판이 다른 파일이 섞여 있습니다. 남길 파일을 미리 고르지 않습니다">
              판 다름
            </span>
          )}
          {lengthsDiffer(g.files) && (
            <span className="warn-tag" title="길이(모르면 크기)가 크게 다릅니다. 짧은 쪽이 광고·예고편이거나 잘린 파일일 수 있어 남길 파일을 미리 고르지 않습니다">
              길이 다름
            </span>
          )}
          {g.sameSize && (
            <span className="warn-tag" title="크기가 같은 파일이 있습니다. 같은 파일의 복사본일 가능성이 큽니다">
              크기까지 같음
            </span>
          )}
          {g.nocode === 'similar' && (
            <span className="warn-tag" title="크기는 다르지만 길이가 거의 같고 장면 썸네일이 닮았습니다. 같은 영상의 다른 인코딩일 수 있습니다">
              비슷함 — 확인 필요
            </span>
          )}
          {g.series && (
            <span className="warn-tag" title="이름이 숫자·편 표시만 다릅니다 (1편·2편, ①②, cd1·cd2). 다른 편일 수 있습니다">
              연번 이름
            </span>
          )}
          <span className="muted small dup-title" title={title ?? ''}>
            {title}
          </span>
          <div className="spacer" />
          {keepFile && <span className="muted small">정리하면 {formatBytes(spare)}</span>}
        </div>
        {g.nocode && (
          <div className="dup-thumbs">
            {g.files.map((f, i) => {
              const src = thumbSrc(f)
              const online = isOnline(f)
              return (
                <button
                  key={f.id}
                  className={`dup-thumb${f.id === choice.keep ? ' keep' : ''}`}
                  title={`${f.name}\n${online ? '눌러서 재생' : '드라이브가 연결돼 있지 않습니다'}`}
                  disabled={!online}
                  onClick={() => void play(f)}
                >
                  <div className="tile-thumb">
                    {src ? <img src={src} alt="" loading="lazy" draggable={false} /> : <Icon name="film" size={22} />}
                    <span className="tile-code">{String.fromCharCode(65 + i)}</span>
                    {f.duration ? <span className="tile-dur">{formatDuration(f.duration)}</span> : null}
                  </div>
                  <div className="dup-thumb-cap muted small">{[resLabel(f.width, f.height) ?? '해상도 ?', formatBytes(f.size)].join(' · ')}</div>
                </button>
              )
            })}
          </div>
        )}
        <ul className="dup-files dup-files-pick">
          {g.files.map((f) => {
            const online = isOnline(f)
            const keep = f.id === choice.keep
            const isPlace = f.id === choice.place
            const ed = editionOf(f.name, f.code)
            return (
              <li key={f.id} className={keep ? 'keep' : choice.keep ? 'leave' : ''}>
                <label className={`dup-pick${keep ? ' on' : ''}`} title="이 파일을 남깁니다">
                  <input type="radio" name={`keep:${g.key}`} checked={keep} disabled={busy} onChange={() => set({ keep: f.id })} />
                  남길
                </label>
                <label className={`dup-pick place${isPlace ? ' on' : ''}`} title="남길 파일을 이 파일이 있는 폴더에 둡니다">
                  <input type="radio" name={`place:${g.key}`} checked={isPlace} disabled={busy} onChange={() => set({ place: f.id })} />
                  자리
                </label>
                <span className="dup-res">
                  {g.nocode && <span className="dup-letter">{String.fromCharCode(65 + g.files.indexOf(f))}</span>}
                  {resLabel(f.width, f.height) ?? '?'}
                </span>
                <div className="dup-file">
                  <div className="dup-name" title={f.name}>
                    {ed && <span className="dup-ed">{ed}</span>}
                    {f.name}
                  </div>
                  <div className="muted small dup-meta">
                    {inActressFolder(f) && <span className="ok-tag">배우 폴더</span>}
                    {f.torrent && <span className="warn-tag">토렌트 폴더</span>}
                    <Rating value={fileRating(f)} />
                    <span>
                      {placeOf(f, roots)}
                      {f.duration ? ` · ${formatDuration(f.duration)}` : ''}
                      {f.subs ? ` · 자막 ${f.subs}` : ''} · {new Date(f.mtime).toLocaleDateString('ko-KR')}
                    </span>
                  </div>
                </div>
                <span className="dup-size">{formatBytes(f.size)}</span>
                <button className="icon-btn tiny" title={online ? '재생' : '드라이브가 연결돼 있지 않습니다'} disabled={!online} onClick={() => void play(f)}>
                  <Icon name="play" size={14} />
                </button>
                <button className="icon-btn tiny" title="폴더 열기" disabled={!online} onClick={() => void reveal(f)}>
                  <Icon name="folder" size={14} />
                </button>
              </li>
            )
          })}
        </ul>

        <div className="dup-plan">
          {keepFile && (
            <div className="dup-opts">
              {namesDiffer && (
                <div className="seg-group sub" title="남는 파일의 이름 (확장자는 남길 파일 것, 평점은 아래에서)">
                  <button className={choice.name === 'place' ? 'on' : ''} disabled={busy} onClick={() => set({ name: 'place' })}>
                    자리 파일 이름
                  </button>
                  <button className={choice.name === 'keep' ? 'on' : ''} disabled={busy} onClick={() => set({ name: 'keep' })}>
                    남길 파일 이름
                  </button>
                </div>
              )}
              <span className="dup-opt">
                평점 <Rating value={choice.rating} busy={busy} onSet={(n) => set({ rating: n })} />
              </span>
              {canAdopt && (
                <label className="check" title="남길 파일에 자막이 없을 때 자리 파일의 자막을 새 이름으로 옮겨 씁니다">
                  <input type="checkbox" checked={choice.adopt} disabled={busy} onChange={(e) => set({ adopt: e.target.checked })} /> 자리 파일의 자막 {placeFile.subs}개 데려오기
                  {durGap > 2 && <span className="warn-tag">길이가 {Math.round(durGap)}초 달라 싱크가 안 맞을 수 있음</span>}
                </label>
              )}
              {plan && (
                <span className="dup-final" title="정리한 뒤 남는 파일 이름">
                  {plan.finalName}
                </span>
              )}
            </div>
          )}
          {plan && !blocked && (
            <ul className="dup-plan-lines muted small">
              {plan.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          <div className="dup-actions">
            {blocked && <span className="muted small">{blocked}</span>}
            {unknownRes && !blocked && <span className="muted small">해상도를 읽는 중인 파일이 있습니다</span>}
            <div className="spacer" />
            <button className="btn small" disabled={busy} title="이 묶음을 중복 목록에서 뺍니다 (파일이 바뀌면 다시 보입니다)" onClick={() => onNotDup(g)}>
              중복 아님
            </button>
            <button className="btn small primary" disabled={busy || !!blocked || !plan} onClick={() => plan && onRun(g, choice, plan)}>
              <Icon name="trash" size={14} /> 정리
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
