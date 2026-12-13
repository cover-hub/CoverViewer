// 품번 주소 버튼의 주소 틀 (shared/codeUrl.ts). 시험 값은 .invalid 가짜 주소만 쓴다 (저장소에 사이트 주소를 적지 않는다).
import { describe, expect, it } from 'vitest'
import { buildCodeUrl, cleanCodeUrl, cleanCodeUrls, codeUrlFor, codeUrlLabel, parseCodeUrlLines, CODE_URL_MAX } from '../../src/shared/codeUrl'
import { defaultSettings, sanitizeSettings } from '../../src/main/settings'

describe('cleanCodeUrl', () => {
  it('{code}가 든 http(s) 주소만 받는다', () => {
    expect(cleanCodeUrl(' https://example.invalid/work/{code} ')).toBe('https://example.invalid/work/{code}')
    expect(cleanCodeUrl('https://example.invalid/search?q={code}&x=1')).toBe('https://example.invalid/search?q={code}&x=1')
    expect(cleanCodeUrl('http://example.invalid/{code}')).toBe('http://example.invalid/{code}')
  })
  it('{code}가 없거나 http(s)가 아니거나 길면 거절한다', () => {
    for (const bad of ['https://example.invalid/', 'ftp://example.invalid/{code}', 'file:///c:/{code}', 'javascript:alert({code})', '{code}', '', '  ', 'example.invalid/{code}']) {
      expect(cleanCodeUrl(bad), bad).toBeNull()
    }
    expect(cleanCodeUrl('https://example.invalid/{code}' + 'a'.repeat(500))).toBeNull()
    expect(cleanCodeUrl(42)).toBeNull()
  })
  it('사이트 이름 자리에 {code}가 있으면 거절한다', () => {
    expect(cleanCodeUrl('https://{code}.example.invalid/')).toBeNull()
    expect(cleanCodeUrl('https://example.invalid@{code}/')).toBeNull()
    expect(cleanCodeUrl('https://{code}/')).toBeNull()
  })
})

describe('cleanCodeUrls', () => {
  it('쓸 수 없는 것과 겹치는 것을 빼고 개수를 자른다', () => {
    const a = 'https://a.example.invalid/{code}'
    expect(cleanCodeUrls([a, a, 'nope', 3, null, ` ${a} `])).toEqual([a])
    const many = Array.from({ length: 20 }, (_, i) => `https://h${i}.example.invalid/{code}`)
    expect(cleanCodeUrls(many)).toHaveLength(CODE_URL_MAX)
    expect(cleanCodeUrls('x')).toEqual([])
  })
})

describe('buildCodeUrl', () => {
  it('품번을 모든 {code} 자리에 넣는다', () => {
    expect(buildCodeUrl('https://example.invalid/{code}/x?c={code}', 'SSIS-001')).toBe('https://example.invalid/SSIS-001/x?c=SSIS-001')
  })
  it('품번을 주소용으로 인코딩해 넣는다', () => {
    expect(buildCodeUrl('https://example.invalid/?q={code}', 'A B&C#1')).toBe('https://example.invalid/?q=A%20B%26C%231')
  })
  it('쓸 수 없는 틀이나 빈 품번이면 null', () => {
    expect(buildCodeUrl('https://example.invalid/', 'SSIS-001')).toBeNull()
    expect(buildCodeUrl('https://example.invalid/{code}', '')).toBeNull()
  })
})

describe('codeUrlLabel', () => {
  it('사이트 이름(www. 뺌)을 버튼 이름으로 쓴다', () => {
    expect(codeUrlLabel('https://www.example.invalid/a/{code}')).toBe('example.invalid')
    expect(codeUrlLabel('https://sub.example.invalid:8080/{code}')).toBe('sub.example.invalid')
  })
})

describe('설정의 codeUrls', () => {
  const d = defaultSettings('x')
  it('기본은 빈 목록이고 저장된 값은 걸러 읽는다', () => {
    expect(d.codeUrls).toEqual([])
    const s = sanitizeSettings({ codeUrls: ['https://a.example.invalid/{code}', 'bad', 'https://a.example.invalid/{code}'] }, d)
    expect(s.codeUrls).toEqual(['https://a.example.invalid/{code}'])
  })
  it('없으면 기본값(예전 설정 파일)', () => {
    expect(sanitizeSettings({}, { ...d, codeUrls: ['https://b.example.invalid/{code}'] }).codeUrls).toEqual(['https://b.example.invalid/{code}'])
  })
})

describe('parseCodeUrlLines (설정 입력 칸)', () => {
  it('빈 줄은 건너뛰고 쓸 수 없는 줄은 번호(1부터)로 알린다', () => {
    const text = ['https://a.example.invalid/{code}', '', 'nope', 'https://a.example.invalid/{code}', 'https://b.example.invalid/{code}'].join('\n')
    const r = parseCodeUrlLines(text.replace('nope\n', 'nope\r\n'))
    expect(r).toEqual({ urls: ['https://a.example.invalid/{code}', 'https://b.example.invalid/{code}'], bad: [3], tooMany: false })
  })
  it('CODE_URL_MAX개를 넘으면 tooMany', () => {
    const lines = Array.from({ length: CODE_URL_MAX + 1 }, (_, i) => `https://h${i}.example.invalid/{code}`).join('\n')
    expect(parseCodeUrlLines(lines).tooMany).toBe(true)
  })
})

describe('codeUrlFor', () => {
  it('틀 번호와 품번을 확인해 주소를 만든다', () => {
    const t = ['https://a.example.invalid/{code}']
    expect(codeUrlFor(t, 0, 'ssis001')).toBe('https://a.example.invalid/SSIS-001')
    expect(codeUrlFor(t, 1, 'ssis001')).toBeNull()
    expect(codeUrlFor(t, 0, '../../x')).toBeNull()
  })
})
