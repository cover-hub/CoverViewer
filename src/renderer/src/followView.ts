// 보관함 › 팔로우의 표시 계산 (window.api를 읽지 않아 단위 테스트가 직접 부른다): 이름, 둘째 줄, 새 작품 묶음의 순서.
// 설정 › 제목 번역의 팔로우 미리 번역 상태 글도 여기 둔다.
import { KIND_LABELS } from '@shared/constants'
import { followKey } from '@shared/followKey'
import { seriesKey } from '@shared/titleKo'
import type { FollowInfo, FollowNews, Settings, TranslateStatus } from '@shared/types'
import { personLabel } from './util'

/** 화면에 보일 이름: 배우·감독은 한글 이름(고친 이름 먼저), 시리즈는 한국어 제목이면 번역한 이름, 레이블은 그대로 */
export function followLabel(
  p: Pick<FollowInfo, 'kind' | 'id' | 'name' | 'ko'>,
  settings: Pick<Settings, 'nameKorean' | 'titleLang'>,
  names: Map<string, string>,
  koTitles: Map<string, string | null>,
): string {
  if (p.kind === 'actress' || p.kind === 'director') return personLabel(p.kind, p, settings, names)
  if (p.kind === 'series' && settings.titleLang === 'ko') return koTitles.get(seriesKey(p.id)) || p.ko || p.name
  return p.name
}

/** 이름 아래 줄: "312편", 배우가 아니면 종류를 앞에 ("시리즈 · 24편") */
export function followSub(p: Pick<FollowInfo, 'kind' | 'works' | 'missing'>): string {
  if (p.missing) return '작품 데이터에 없음'
  const works = `${p.works.toLocaleString()}편`
  return p.kind === 'actress' ? works : `${KIND_LABELS[p.kind]} · ${works}`
}

/** 설정 › 제목 번역: 팔로우한 배우의 작품 미리 번역 상태 글 */
export function followedLine(t: Pick<TranslateStatus, 'followed' | 'owned'>): string {
  const { total, left } = t.followed
  const parts = [`${(total - left).toLocaleString()} / ${total.toLocaleString()}편 번역됨`]
  if (!left) parts.push('모두 번역했습니다. 새로 들어온 작품도 알아서 번역합니다')
  else {
    parts.push(`${left.toLocaleString()}편 남음`)
    if (t.owned.paused) parts.push('번역 서버를 꺼서 쉬는 중 (서버를 다시 켜면 이어서)')
  }
  return parts.join(' · ')
}

/** 새 작품 묶음을 팔로우 목록과 같은 순서로 (목록에 없는 묶음은 뺀다. kind가 없는 묶음은 배우) */
export function orderNews(news: FollowNews[], list: Pick<FollowInfo, 'kind' | 'id'>[]): { info: number; news: FollowNews }[] {
  const order = new Map(list.map((p, i) => [followKey(p.kind, p.id), i]))
  return news
    .map((n) => ({ info: order.get(followKey(n.kind ?? 'actress', n.id)) ?? -1, news: n }))
    .filter((g) => g.info >= 0)
    .sort((a, b) => a.info - b.info)
}
