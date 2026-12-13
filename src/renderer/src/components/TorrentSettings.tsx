import { useState } from 'react'
import { useRouter } from '../router'
import { useApp } from '../store'
import { torrentDate } from '../torrentView'
import { errMsg } from '../util'

export function TorrentSettings() {
  const { settings, updateSettings, torrents, toast } = useApp()
  const { push } = useRouter()
  const [pending, setPending] = useState(false)
  const busy = pending || torrents.busy
  const run = async (action: 'chooseFolder' | 'refresh' | 'clearFolder') => {
    setPending(true)
    try {
      const s = await window.api.torrents[action]()
      if (s?.error) toast(s.error)
    } catch (e) {
      toast(errMsg(e))
    } finally {
      setPending(false)
    }
  }
  return (
    <section className="card-box" data-torrent-settings>
      <h3>받은 토렌트</h3>
      <p className="muted small">.torrent 파일의 이름에서 품번을 읽습니다. 이름에 없으면 파일 안의 이름(info.name)만 확인합니다. 파일 날짜는 수정 날짜 기준입니다.</p>
      <div className="row">
        <label>토렌트 폴더</label>
        <div className="row-value column grow">
          <span className="small" style={{ overflowWrap: 'anywhere' }}>
            {settings.torrentDir || '고른 폴더 없음'}
          </span>
          <div className="row-value">
            <button className="btn small" disabled={busy} onClick={() => void run('chooseFolder')}>
              폴더 선택
            </button>
            <button className="btn small" disabled={busy || !settings.torrentDir} onClick={() => void run('refresh')}>
              {busy ? '읽는 중…' : '다시 읽기'}
            </button>
            <button className="btn small ghost" disabled={busy || !settings.torrentDir} onClick={() => void run('clearFolder')}>
              폴더 해제
            </button>
          </div>
          {torrents.scannedAt !== null && (
            <span className="muted small">
              파일 {torrents.files.toLocaleString()}개 · 품번 {torrents.entries.length.toLocaleString()}개 · 품번 못 찾음 {torrents.unmatched.toLocaleString()}개 · 마지막 읽기{' '}
              {torrentDate(torrents.scannedAt)}
            </span>
          )}
          {torrents.error && <span className="err small">{torrents.error} 마지막 정상 결과를 유지합니다.</span>}
          <span className="muted small">앱을 켤 때 다시 읽습니다. 새 파일을 넣었으면 ‘다시 읽기’를 누르세요. 받은 작품은 추천에서 기본으로 숨깁니다.</span>
        </div>
      </div>
      <div className="row">
        <label>취향에 반영</label>
        <label className="check">
          <input type="checkbox" checked={settings.torrentTaste} onChange={(e) => void updateSettings({ torrentTaste: e.target.checked })} />
          받은 토렌트를 취향에 약하게 더하기 (단순 보유의 1/4, 보유·즐겨찾기와 중복하지 않음)
        </label>
      </div>
      <button className="btn small" onClick={() => push({ name: 'picks', tab: 'torrents' })}>
        받았는데 내 영상에 없는 것 보기
      </button>
    </section>
  )
}
