// 뷰어의 제작 규모 점수 내역 글 (window.api를 읽지 않는 순수 함수). 점수·기준값은 main(catalog/rank.ts의 RANK_RULES·rankParts)이
// 보낸 그대로 쓰고 여기서는 다시 계산하지 않는다. 판매·인기 자료가 아니라는 안내도 여기에 둔다.
import type { RankDetail, RankEdition, RankPart } from '@shared/types'

const SERVICE_LABEL: Record<string, string> = { digital: '배포', mono: 'DVD', rental: '렌탈' }

/** +3 · 0 · −5 */
export function rankPoints(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0'
}

/** 내역 한 줄의 이름 */
export function rankPartLabel(p: RankPart): string {
  switch (p.rule) {
    case 'single':
      return '단체작품(単体作品) 장르'
    case 'service':
      return `유통 경로 ${p.count ?? 0}개${p.items?.length ? ` (${p.items.map((s) => SERVICE_LABEL[s] ?? s).join('·')})` : ''} · 하나 더마다 더함, ${p.limit}까지`
    case 'reissue':
      return `다시 낸 판 (대표보다 ${p.limit}일 이상 늦게): ${p.items?.join(', ') ?? ''}`
    case 'limited':
      return `한정판·특전판 (${p.limit}일 안 또는 날짜 모름): ${p.items?.join(', ') ?? ''}`
    case 'best':
      return '총집편 장르'
    case 'outlet':
      return '아울렛 장르'
    case 'crowd':
      return `출연 ${p.count}명 (${p.limit}명 이상)`
    case 'noCast':
      return '출연 정보 없음'
    case 'long':
      return `수록 시간 ${p.count}분 (${p.limit}분 이상)`
  }
}

/** 합계: "규모 8" · "규모 −12" */
export function rankScoreText(n: number): string {
  return `규모 ${n < 0 ? `−${-n}` : n}`
}

export function rankRows(d: RankDetail): { label: string; value: string }[] {
  return d.parts.map((p) => ({ label: rankPartLabel(p), value: rankPoints(p.points) }))
}

const KIND_LABEL = { reissue: '다시 낸 판', limited: '한정판·특전판' } as const

/** 판 한 줄: "GKABP-001 · 2026-01-01 · 대표보다 610일 뒤 · 다시 낸 판" */
export function rankEditionText(e: RankEdition): string {
  const gap = e.days === null ? '날짜 차이 모름' : e.days > 0 ? `대표보다 ${e.days}일 뒤` : e.days < 0 ? `대표보다 ${-e.days}일 앞` : '대표와 같은 날'
  return [e.code, e.date ?? '날짜 모름', gap, e.kind ? KIND_LABEL[e.kind] : '판 점수 없음 (렌탈판·번호 뒤 접미사 판)'].join(' · ')
}

export const RANK_NOTE =
  '판매량·인기 자료가 아닙니다. 덤프에 그런 자료가 없어 단체작품·유통 경로·다시 낸 판 같은 제작 규모 신호로 추정한 점수이며, 검색의 대작순이 이 점수로 정렬합니다. 판 점수는 같은 작품의 모든 판에 같이 붙습니다.'
