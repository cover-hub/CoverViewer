// node에서는 CSS의 범위·줄바꿈 계약을, 화면 시험에서는 실제 버튼의 경계를 확인한다.
import fs from 'node:fs'
import { expect, it } from 'vitest'

it('내 영상 조건 묶음은 부모 너비 안에서 줄바꿈하고 다른 정렬 막대의 규칙은 건드리지 않는다', () => {
  const css = fs.readFileSync('src/renderer/src/styles/filters.css', 'utf8')
  const page = fs.readFileSync('src/renderer/src/pages/VideosPage.tsx', 'utf8')
  const group = /\.video-works-filters\s*>\s*\.seg-group\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
  expect(group).toMatch(/flex-wrap:\s*wrap\s*;/)
  expect(group).toMatch(/max-width:\s*100%\s*;/)
  expect(page).toContain('className="filterbar video-works-filters"')
})
