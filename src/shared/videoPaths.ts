// 영상 파일의 폴더 경로 도우미 (화면과 검증에서 함께 쓴다)
import type { VideoFile } from './videoTypes'

/**
 * 파일이 들어 있는 폴더 (영상 폴더 안의 경로). DVD는 그 DVD 폴더 자체가 한 항목이라 한 단계 위
 * (DVD1\VIDEO_TS 꼴이면 두 단계 위).
 */
export function dirOf(f: Pick<VideoFile, 'dir' | 'dvd'>): string {
  if (!f.dvd) return f.dir
  const parts = f.dir.split('\\').filter(Boolean)
  return parts.slice(0, /^VIDEO_TS$/i.test(parts[parts.length - 1] ?? '') ? -2 : -1).join('\\')
}

/** 폴더별 보기의 폴더 열쇠: "영상 폴더 번호|안의 경로" */
export function folderKey(root: string, rel: string): string {
  return `${root}|${rel}`
}
