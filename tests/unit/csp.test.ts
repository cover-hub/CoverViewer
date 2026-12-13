// 배포판 CSP 조이기와 권한 허락 목록: 개발 서버용 조각만 빼고, 모르는 모양이면 빌드를 멈춘다.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { tightenCsp } from '../../scripts/csp.mjs'
import { appUrlMatcher } from '../../src/main/ipc/args'
import { permissionAllowed } from '../../src/main/permissions'

const html = fs.readFileSync(path.resolve('src/renderer/index.html'), 'utf8')

describe('tightenCsp', () => {
  it('배포판: 인라인 스크립트와 웹소켓을 빼고 나머지 정책은 그대로 둔다', () => {
    const out = tightenCsp(html)
    expect(out).toContain("script-src 'self';")
    expect(out).not.toContain("script-src 'self' 'unsafe-inline'")
    expect(out).toContain("connect-src 'self' cimg:\"")
    expect(out).not.toContain('ws://')
    // 그 밖의 조각은 그대로 (표지·샘플 영상·스타일)
    for (const keep of ["default-src 'self'", "img-src 'self' cimg: data: blob:", 'media-src https://*.dmm.co.jp https://*.dmm.com', "style-src 'self' 'unsafe-inline'"])
      expect(out).toContain(keep)
  })

  it('개발용 index.html은 그대로 둔다 (소스는 바뀌지 않는다)', () => {
    expect(html).toContain("script-src 'self' 'unsafe-inline'")
    expect(html).toContain('ws://localhost:*')
  })

  it('정책이 예상과 다르면 조용히 넘어가지 않고 멈춘다', () => {
    expect(() => tightenCsp('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">')).toThrow('Content-Security-Policy')
  })
})

describe('permissionAllowed', () => {
  const isApp = appUrlMatcher('file:///C:/app/out/renderer/index.html', undefined, true)
  it('앱 화면의 전체 화면 요청만 허락한다', () => {
    expect(permissionAllowed('fullscreen', 'file:///C:/app/out/renderer/index.html#/videos', isApp)).toBe(true)
    for (const p of ['media', 'geolocation', 'notifications', 'clipboard-read', 'openExternal', 'midi'])
      expect(permissionAllowed(p, 'file:///C:/app/out/renderer/index.html', isApp)).toBe(false)
  })
  it('앱 화면이 아닌 곳의 요청은 거절한다', () => {
    expect(permissionAllowed('fullscreen', 'file:///C:/other.html', isApp)).toBe(false)
    expect(permissionAllowed('fullscreen', 'https://example.com/', isApp)).toBe(false)
  })
})
