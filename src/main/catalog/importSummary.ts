// 데이터 가져오기가 끝났을 때 화면에 보이는 상태 글 (service.ts의 runImport가 CatalogJob.message로 보낸다). 순수 함수라 테스트가 직접 확인한다.

/** 천 단위로 끊은 글 (실행 환경의 언어와 상관없이 같은 글이 나오게 ko-KR로 못박는다) */
const num = (n: number) => n.toLocaleString('ko-KR')

/** 이전 데이터와의 차이: "+1,234편" / "−1,111편" (빼기 기호 U+2212) / "변화 없음". 이전 데이터가 없으면(0편 이하·모름) null */
function diffText(works: number, before: number): string | null {
  if (!(before > 0)) return null
  const d = works - before
  if (d === 0) return '변화 없음'
  return d > 0 ? `+${num(d)}편` : `−${num(-d)}편`
}

/**
 * 가져온 뒤의 글: "작품 312,345편을 넣었습니다 (+1,234편, 2026-10-05 데이터, 12초)".
 * works: 넣은 작품 수, before: 바꾸기 전에 열려 있던 데이터의 작품 수 (없었으면 0), secs: 걸린 시간(초).
 */
export function importDoneText(p: { works: number; before: number; dumpDate: string | null; secs: number }): string {
  const parts = [diffText(p.works, p.before), `${p.dumpDate || '날짜 모름'} 데이터`, `${p.secs}초`].filter((x): x is string => x !== null)
  return `작품 ${num(p.works)}편을 넣었습니다 (${parts.join(', ')})`
}
