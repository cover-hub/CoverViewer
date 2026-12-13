// 내 영상 › 폴더 관리·통계에 보일 드라이브 남은 공간과 qBittorrent 설정 읽음 글. 화면과 상관없는 순수 함수.
import type { DriveSpace, QbitInfo } from '@shared/videoTypes'
import { formatBytes } from './util'

export interface SpaceLine {
  /** 한 줄 요약: "남은 공간 1.20 TB / 전체 5.46 TB" */
  text: string
  /** 옮기기와의 관계: 채울 수 있는 공간, 모자라면 옮기기가 시작하지 않는다는 글 */
  note: string
  /** low: 남은 공간이 옮기기의 여유보다 적음 (이 드라이브로는 옮길 수 없다) */
  level: 'ok' | 'low' | 'unknown'
  /** 막대로 그릴 값 (모르면 0) */
  free: number
}

/** 드라이브 남은 공간 글. 옮기기는 옮길 곳 드라이브에 reserve(10GB)를 남기므로 그만큼을 뺀 공간이 실제로 옮길 수 있는 양이다. */
export function spaceLine(s: DriveSpace): SpaceLine {
  if (s.free === null) return { text: '남은 공간을 알 수 없습니다', note: '', level: 'unknown', free: 0 }
  const text = `남은 공간 ${formatBytes(s.free)}${s.total ? ` / 전체 ${formatBytes(s.total)}` : ''}`
  const usable = Math.max(0, s.free - s.reserve)
  if (s.free < s.reserve) return { text, note: `여유 ${formatBytes(s.reserve)}를 남기는 규칙 때문에 이 드라이브로는 옮길 수 없습니다`, level: 'low', free: s.free }
  return { text, note: `옮기기로 채울 수 있는 공간 ${formatBytes(usable)} (옮기기는 ${formatBytes(s.reserve)}를 남깁니다)`, level: 'ok', free: s.free }
}

export interface QbitLine {
  ok: boolean
  /** "읽음 (저장 폴더 …)" / "못 읽음 (이유)" */
  text: string
  /** 못 읽었을 때 꺼져 있는 것 */
  effect: string | null
}

const OFF = '"토렌트 폴더" 경고(이름 바꾸기·옮기기·평점 전)와 받는 중 폴더 건너뛰기가 꺼져 있습니다. 공유 중인 파일을 바꾸기 전에 qBittorrent에서 먼저 확인하세요.'

/** qBittorrent 설정을 읽었는지: 못 읽으면 소리 없이 꺼지던 경고·건너뛰기가 꺼졌다는 것을 알린다 */
export function qbitLine(i: QbitInfo): QbitLine {
  switch (i.state) {
    case 'read':
      return {
        ok: !i.categoryError,
        text: `읽음 (저장 폴더 ${i.save ?? '없음'}${i.categories?.length ? ` · 분류별 저장 폴더 ${i.categories.length}개: ${i.categories.join(' · ')}` : ''}${i.temp ? ` · 받는 중 폴더 ${i.temp}` : ' · 받는 중 폴더를 따로 쓰지 않음'})`,
        effect: i.categoryError
          ? `분류별 저장 폴더를 읽지 못했습니다: ${i.categoryError}. 기본 저장 폴더·받는 중 폴더 보호는 유지합니다. 분류 파일을 바꾸기 전에 qBittorrent에서 확인하세요.`
          : null,
      }
    case 'nosave':
      return { ok: false, text: `못 읽음 (설정 파일은 있으나 기본 저장 폴더(Session\\DefaultSavePath)가 없습니다${i.file ? `: ${i.file}` : ''})`, effect: OFF }
    case 'missing':
      return { ok: false, text: `못 읽음 (설정 파일이 없습니다: ${i.file ?? ''}. qBittorrent를 쓰지 않거나 설정이 다른 곳에 있습니다)`, effect: OFF }
    case 'error':
      return { ok: false, text: `못 읽음 (${i.error ?? '알 수 없는 오류'}${i.file ? `: ${i.file}` : ''})`, effect: OFF }
    case 'noappdata':
      return { ok: false, text: '못 읽음 (APPDATA 위치를 알 수 없습니다)', effect: OFF }
  }
}
