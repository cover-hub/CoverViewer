// CSV 읽기·쓰기. ShowCover 보관함 CSV(품번, 즐겨찾기, 확인 완료, 메모, 페이지)와 형식을 맞춘다.

/** 엑셀이 수식으로 읽지 않게 =,+,-,@로 시작하는 칸 앞에 '를 붙인다 (ShowCover와 같음). */
export function toCsv(rows: unknown[][]): string {
  const cell = (value: unknown) => {
    let text = String(value ?? '')
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text
    return `"${text.replace(/"/g, '""')}"`
  }
  return '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n')
}

/** RFC 4180 CSV. 따옴표 안의 줄바꿈·쉼표를 지원한다. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"'
          i++
        } else quoted = false
      } else cell += ch
      continue
    }
    if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

/** toCsv가 붙인 ' 를 뗀다. */
export function unescapeCell(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value
}
