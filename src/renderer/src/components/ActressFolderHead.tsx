// 폴더별 보기의 배우 폴더 머리말: 배우 사진·이름, "보유 m편 · 다른 폴더 k편", 다른 폴더에 있는 작품과 그 위치.
// "배우 폴더로 옮기기"는 옮기기 창(MoveDialog)을 이 배우 폴더를 옮길 곳으로 열기만 한다 (계획을 보고 고른 파일만, 같은 옮기기 길로 옮긴다)
import { useEffect, useState } from 'react'
import { imageSrc } from '@shared/constants'
import type { WorkSummary } from '@shared/types'
import type { VideoFile } from '@shared/videoTypes'
import { outsideFiles, type ActressFolder } from '../actressFolders'
import { useRouter } from '../router'
import { useApp, useKoTitles } from '../store'
import { useTabScope, useTabValue } from '../tabState'
import { personLabel, titleOf } from '../util'
import { dirOf, folderKey, placeLabel, placeOf, playlistIds, useActressFolders, useVideos } from '../videos'
import { Icon } from './Icon'
import { openMove } from './MoveDialog'

export function ActressFolderHead({ af, summaries, onOpenFolder }: { af: ActressFolder; summaries: Map<string, WorkSummary>; onOpenFolder(key: string): void }) {
  const scope = useTabScope()
  const { settings, names } = useApp()
  const { searchFor } = useRouter()
  const { owned, isOnline, playAll, roots } = useVideos()
  const here = roots.get(af.root)
  const [image, setImage] = useState<string | null>(null)
  const [openFolders, setOpenFolders] = useTabValue<string[]>(scope, 'actressOpen', [], (v, f) =>
    Array.isArray(v) ? v.filter((key): key is string => typeof key === 'string') : f,
  )
  const open = openFolders.includes(af.key)
  const toggleOpen = () => setOpenFolders((current) => (current.includes(af.key) ? current.filter((key) => key !== af.key) : [...current, af.key]))
  const label = personLabel('actress', af.actress, settings, names)

  useEffect(() => {
    let alive = true
    window.api.entity('actress', af.actress.id).then(
      (e) => alive && setImage(e?.image ?? null),
      () => {},
    )
    return () => {
      alive = false
    }
  }, [af.actress.id])

  return (
    <div className="actress-folder">
      <div className="af-head">
        {image ? (
          <img src={imageSrc(image)} alt="" />
        ) : (
          <span className="af-noimg">
            <Icon name="user" size={22} />
          </span>
        )}
        <div className="af-text">
          <div className="muted small">배우 폴더{af.how === 'content' ? ' · 폴더 작품으로 짐작' : ''}</div>
          <strong>{label}</strong>
          <div className="small">
            보유 {af.owned.toLocaleString()}편 · <span className={af.outside.length ? 'warn-text' : 'muted'}>다른 폴더 {af.outside.length.toLocaleString()}편</span>
            {af.shared.length > 0 && <span className="muted"> · 함께 나온 배우의 폴더 {af.shared.length.toLocaleString()}편</span>}
          </div>
        </div>
        <div className="spacer" />
        <button className="btn small" onClick={() => searchFor({ terms: [{ kind: 'actress', id: af.actress.id, name: label }], text: '' })}>
          <Icon name="search" size={14} /> 이 배우 작품
        </button>
        <button
          className="btn small"
          title="이 배우의 가진 작품을 발매일 순으로 이어서 재생합니다 (다른 폴더에 있는 것도)"
          onClick={() => void playAll(playlistIds(af.codes, owned, isOnline), label)}
        >
          <Icon name="play" size={14} /> 이어서 재생
        </button>
        {af.outside.length + af.shared.length > 0 && (
          <button className="btn small" onClick={toggleOpen}>
            {open ? '접기' : af.outside.length ? `다른 폴더 ${af.outside.length}편 보기` : '어디 있는지 보기'}
          </button>
        )}
        {af.outside.length > 0 && (
          <button
            className="btn small"
            disabled={!here?.online}
            title={
              here?.online
                ? `다른 폴더에만 있는 이 배우 작품 ${af.outside.length}편을 이 배우 폴더로 옮깁니다. 옮기기 창에서 계획을 보고 고른 파일만 옮깁니다 (잘라내기)`
                : `${here?.label ?? '이 영상 폴더'}이(가) 연결돼 있지 않아 옮길 수 없습니다`
            }
            onClick={() => openMove(outsideFiles(af), `${label} 폴더로 (다른 폴더 ${af.outside.length}편)`, { root: af.root, dir: af.rel })}
          >
            <Icon name="move" size={14} /> 배우 폴더로 옮기기
          </button>
        )}
      </div>
      {open && (
        <>
          <ul className="af-outside">
            {af.outside.map((o) => (
              <PlaceRow key={o.code} code={o.code} files={o.files} summaries={summaries} onOpenFolder={onOpenFolder} />
            ))}
            {af.shared.length > 0 && <li className="af-sub muted small">함께 나온 배우의 폴더에 있음 (정리하지 않아도 됩니다)</li>}
            {af.shared.map((o) => (
              <PlaceRow key={o.code} code={o.code} files={o.files} summaries={summaries} onOpenFolder={onOpenFolder} dim />
            ))}
          </ul>
          <p className="muted small">
            "배우 폴더로 옮기기"를 누르면 옮기기 창이 이 배우 폴더를 옮길 곳으로 열립니다. 계획을 보고 고른 파일만 옮기고, 옮긴 기록에서 되돌릴 수 있습니다. 탐색기에서 옮겨도 다시
            훑으면 직접 정한 품번이 따라갑니다.
          </p>
        </>
      )}
    </div>
  )
}

/** 작품 하나와 그 파일이 있는 폴더들 (누르면 폴더별 보기의 그 폴더) */
function PlaceRow({
  code,
  files,
  summaries,
  onOpenFolder,
  dim,
}: {
  code: string
  files: VideoFile[]
  summaries: Map<string, WorkSummary>
  onOpenFolder(key: string): void
  dim?: boolean
}) {
  const { settings } = useApp()
  const koTitles = useKoTitles()
  const { roots } = useVideos()
  const s = summaries.get(code)
  const title = s ? titleOf(s, settings, koTitles) : null
  const places = [...new Map(files.map((f) => [folderKey(f.root, dirOf(f)), f])).entries()]
  return (
    <li className={dim ? 'dim' : ''}>
      <strong>{code}</strong>
      <span className="af-title" title={title ?? ''}>
        {title}
      </span>
      <span className="af-places">
        {places.map(([key, f]) => (
          <button key={key} className="link" title="폴더별 보기로 이 폴더 열기" onClick={() => onOpenFolder(key)}>
            {placeOf(f, roots)}
          </button>
        ))}
      </span>
    </li>
  )
}

/** 중복 탭 위: 배우 폴더 밖에 있는 작품이 있는 배우 폴더 목록 (누르면 폴더별 보기의 그 폴더) */
export function ActressFolderSummary({ active }: { active: boolean }) {
  const scope = useTabScope()
  const { settings, names } = useApp()
  const { push } = useRouter()
  const { roots } = useVideos()
  const { folders } = useActressFolders(active)
  const [open, setOpen] = useTabValue(scope, 'actressSummaryOpen', false)
  const messy = folders.filter((f) => f.outside.length > 0).sort((a, b) => b.outside.length - a.outside.length)
  if (!folders.length) return null
  const total = new Set(messy.flatMap((f) => f.outside.map((o) => o.code))).size
  return (
    <section className="af-summary">
      <div className="af-summary-head">
        <Icon name="user" size={16} />
        <span>
          배우 폴더 정리: 배우 폴더 {folders.length}개 중 {messy.length}개의 배우 작품 {total.toLocaleString()}편이 다른 폴더에 있습니다
        </span>
        <div className="spacer" />
        {messy.length > 0 && (
          <button className="btn small" onClick={() => setOpen((v) => !v)}>
            {open ? '접기' : '목록 보기'}
          </button>
        )}
      </div>
      {open && (
        <ul className="af-list">
          {messy.map((f) => (
            <li key={f.key}>
              <button className="link" onClick={() => push({ name: 'videos', tab: 'browse', folder: f.key })} title="폴더별 보기로 이 배우 폴더 열기">
                <strong>{personLabel('actress', f.actress, settings, names)}</strong>
              </button>
              <span className="muted small">
                {placeLabel(roots, f.root, f.rel)}
                {f.how === 'content' ? ' (폴더 작품으로 짐작)' : ''}
              </span>
              <div className="spacer" />
              <span className="small">
                보유 {f.owned}편 · <span className="warn-text">다른 폴더 {f.outside.length}편</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
