import type { TermKind } from './types'

// 앱 내부 이미지 프로토콜. 메인 프로세스가 표지를 찾고 디스크에 저장해 두었다가 돌려준다.
export const IMG_SCHEME = 'cimg'

/**
 * 작품 표지: 데이터에 있으면 작품 번호, 없으면 품번으로 찾는다. retry를 바꾸면 다시 찾는다.
 * version은 작품 데이터를 새로 가져온 시각 (작품 번호가 바뀌므로 화면의 이미지 캐시를 피한다).
 */
export function coverSrc(item: { id: number | null; code: string }, retry = 0, version = 0): string {
  const p = new URLSearchParams()
  if (retry) p.set('r', String(retry))
  if (item.id !== null && version) p.set('v', String(version))
  const q = p.size ? `?${p}` : ''
  return item.id !== null ? `${IMG_SCHEME}://work/${item.id}${q}` : `${IMG_SCHEME}://code/${encodeURIComponent(item.code)}${q}`
}

function base64url(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** DMM 이미지 서버의 그림 (배우 사진, 샘플 이미지) */
export function imageSrc(url: string): string {
  return `${IMG_SCHEME}://url/${base64url(url)}`
}

/** 이미지 프로토콜로 받아 줄 서버 */
export const IMAGE_HOSTS = ['pics.dmm.co.jp', 'pics.dmm.com', 'awsimgsrc.dmm.co.jp', 'image.mgstage.com']

export const KIND_LABELS: Record<TermKind, string> = {
  actress: '배우',
  actor: '남배우',
  director: '감독',
  maker: '제작사',
  label: '레이블',
  series: '시리즈',
  genre: '장르',
}

export const SORT_LABELS: Record<string, string> = {
  date: '최신순',
  'date-asc': '오래된 순',
  code: '품번순',
  'code-desc': '품번 역순',
  taste: '취향순',
  scale: '대작순',
}

/** 정렬 단추에 마우스를 올리면 보이는 설명 (없는 것은 이름으로 충분) */
export const SORT_HINTS: Record<string, string> = {
  scale: '제작 규모 신호(단독작·유통 경로·다시 낸 판)로 추정한 순서. 판매량·인기 아님',
}
