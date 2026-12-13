// 화면 쪽 순수 함수 시험의 공용 도구: 가짜 영상 파일·영상 폴더 기록 (디스크는 건드리지 않는다). 내 영상 서비스 시험의 도구는 videoFixture.ts.
// file()은 dups.test.ts의 것과 같은 모양이다.
import type { VideoFile, VideoRootInfo } from '@shared/videoTypes'

let n = 0

export const file = (name: string, p: Partial<VideoFile> = {}): VideoFile => ({
  id: `f${++n}`,
  root: 'r',
  rel: name,
  name,
  dir: '',
  size: 100,
  mtime: 1,
  kind: 'catalog',
  code: 'SSIS-001',
  how: 'name',
  part: null,
  subs: 0,
  dvd: false,
  review: null,
  ...p,
})

export const root = (id: string, p: Partial<VideoRootInfo> = {}): VideoRootInfo => ({
  id,
  path: `${id}:\\`,
  label: id,
  online: true,
  current: null,
  volume: null,
  lastScan: null,
  rules: {},
  files: 0,
  bytes: 0,
  error: null,
  ...p,
})

/** 영상 폴더 목록 → 번호로 찾는 표 (화면의 roots와 같은 모양) */
export const rootMap = (...list: VideoRootInfo[]): Map<string, VideoRootInfo> => new Map(list.map((r) => [r.id, r]))
