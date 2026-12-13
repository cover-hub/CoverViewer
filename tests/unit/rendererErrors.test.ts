// 화면(렌더러) 오류를 app.log로: 창의 console-message 중 어떤 것을 어떤 글로 남기고 얼마나 남길지 (같은 글은 한 번, 분당·전체 상한, 길이 상한).
// Electron 44의 console-message는 이벤트 객체에 level('error' 등 글자)·message·lineNumber·sourceId가 들어 있다 (예전 인수 4개 모양이 아니다).
import { describe, expect, it } from 'vitest'
import { IMG_SCHEME } from '@shared/constants'
import { describeRendererError, isErrorLevel, RendererErrorLog, type RendererLogLimits } from '../../src/main/rendererErrors'

const MIN = 60_000

/** 가짜 시계와 쓴 줄 모음. limits로 상한을 줄여 작게 시험한다 */
function make(limits?: Partial<RendererLogLimits>) {
  const lines: string[] = []
  let t = 1_000_000
  const log = new RendererErrorLog(
    (l) => lines.push(l),
    () => t,
    { perMinute: 10, total: 200, maxLength: 2000, remember: 100, ...limits },
  )
  const err = (message: string, extra: object = {}) => log.accept({ level: 'error', message, ...extra })
  return { lines, log, err, advance: (ms: number) => (t += ms) }
}

describe('오류 수준 알아보기', () => {
  it('Electron 44의 level 글자 "error"만 오류다 (info·warning·debug는 아니다). 예전의 숫자 3도 오류로 본다', () => {
    expect(isErrorLevel('error')).toBe(true)
    for (const level of ['info', 'warning', 'debug', 'verbose', '', 'ERROR']) expect(isErrorLevel(level)).toBe(false)
    expect(isErrorLevel(3)).toBe(true)
    for (const level of [0, 1, 2, undefined, null, {}]) expect(isErrorLevel(level)).toBe(false)
  })
})

describe('남길 글 만들기', () => {
  it('글 앞뒤 공백을 떼고 위치(파일 이름:줄)를 덧붙인다. 파일 경로와 ?뒤는 버린다', () => {
    const d = describeRendererError(
      {
        level: 'error',
        message: '  Uncaught TypeError: x is not a function\n',
        sourceId: 'file:///C:/CoverViewer/dist/win-unpacked/resources/app/out/renderer/assets/index-Dq3.js?v=1',
        lineNumber: 12,
      },
      2000,
    )
    expect(d?.text).toBe('Uncaught TypeError: x is not a function (index-Dq3.js:12)')
  })

  it('위치를 모르면 글만 남긴다 (sourceId가 비었거나 줄 번호가 없음/0)', () => {
    expect(describeRendererError({ level: 'error', message: 'boom' }, 2000)?.text).toBe('boom')
    expect(describeRendererError({ level: 'error', message: 'boom', sourceId: '', lineNumber: 5 }, 2000)?.text).toBe('boom')
    expect(describeRendererError({ level: 'error', message: 'boom', sourceId: 'http://localhost:5173/src/main.tsx', lineNumber: 0 }, 2000)?.text).toBe('boom (main.tsx)')
    expect(describeRendererError({ level: 'error', message: 'boom', sourceId: 'C:\\x\\y\\app.js', lineNumber: 3 }, 2000)?.text).toBe('boom (app.js:3)')
  })

  it('긴 글은 상한에서 자르고 몇 글자를 잘랐는지 적는다 (스택이 길어도 한 번에 app.log를 채우지 않게)', () => {
    const d = describeRendererError({ level: 'error', message: 'x'.repeat(2500) }, 2000)!
    expect(d.text).toBe(`${'x'.repeat(2000)}…(500자 더 있음)`)
  })

  it('오류가 아니거나 글이 비었거나 글이 아니면 null', () => {
    expect(describeRendererError({ level: 'warning', message: 'w' }, 2000)).toBeNull()
    expect(describeRendererError({ level: 'error', message: '   ' }, 2000)).toBeNull()
    expect(describeRendererError({ level: 'error', message: 42 }, 2000)).toBeNull()
    expect(describeRendererError({ level: 'error' }, 2000)).toBeNull()
  })

  it('화면 <img>가 쓰는 그림 프로토콜의 "Failed to load resource"는 남기지 않는다 (표지가 없으면 정상적으로 404를 돌려준다). 다른 주소의 같은 오류는 남긴다', () => {
    const failed = 'Failed to load resource: the server responded with a status of 404 ()'
    expect(describeRendererError({ level: 'error', message: failed, sourceId: `${IMG_SCHEME}://work/12`, lineNumber: 0 }, 2000)).toBeNull()
    expect(describeRendererError({ level: 'error', message: failed, sourceId: 'file:///app/out/renderer/assets/index.js' }, 2000)).not.toBeNull()
    // 그림 프로토콜이어도 다른 오류는 남긴다
    expect(describeRendererError({ level: 'error', message: 'Uncaught Error: x', sourceId: `${IMG_SCHEME}://work/12` }, 2000)).not.toBeNull()
  })
})

describe('RendererErrorLog 상한', () => {
  it('오류 수준만 남긴다 (경고·정보는 무시)', () => {
    const { lines, log } = make()
    log.accept({ level: 'warning', message: 'w' })
    log.accept({ level: 'info', message: 'i' })
    log.accept({ level: 'debug', message: 'd' })
    log.accept({ level: 'error', message: 'e' })
    expect(lines).toEqual(['e'])
  })

  it('같은 글은 한 번만 남긴다. 위치만 다른 같은 글도 한 번이다. 10번째·100번째·1000번째 반복에는 몇 번째인지 한 줄', () => {
    const { lines, err } = make({ perMinute: 100 })
    err('Uncaught Error: 같은 오류', { sourceId: 'a.js', lineNumber: 1 })
    expect(lines).toEqual(['Uncaught Error: 같은 오류 (a.js:1)'])
    for (let i = 2; i <= 9; i++) err('Uncaught Error: 같은 오류', { sourceId: 'b.js', lineNumber: i })
    expect(lines).toHaveLength(1)
    err('Uncaught Error: 같은 오류')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe('같은 화면 오류가 10번째 반복됩니다: Uncaught Error: 같은 오류')
    for (let i = 11; i <= 99; i++) err('Uncaught Error: 같은 오류')
    expect(lines).toHaveLength(2)
    err('Uncaught Error: 같은 오류')
    expect(lines[2]).toBe('같은 화면 오류가 100번째 반복됩니다: Uncaught Error: 같은 오류')
    // 다른 글은 따로 센다
    err('다른 오류')
    expect(lines[3]).toBe('다른 오류')
  })

  it('분당 상한을 넘으면 그 1분은 안내 한 줄만 남기고 버린다. 1분이 지나면 다시 남긴다', () => {
    const { lines, err, advance } = make({ perMinute: 3 })
    for (let i = 1; i <= 8; i++) err(`오류 ${i}`)
    expect(lines).toEqual(['오류 1', '오류 2', '오류 3', '화면 오류가 1분에 3줄을 넘어 이 1분 동안은 더 남기지 않습니다'])
    // 같은 1분 안에는 안내도 다시 내지 않는다
    advance(MIN - 1)
    err('오류 9')
    expect(lines).toHaveLength(4)
    advance(1)
    err('오류 10')
    err('오류 11')
    expect(lines.slice(4)).toEqual(['오류 10', '오류 11'])
    // 버린 글도 "본 글"로 센다: 다음 1분에 다시 와도 한 번만 남기는 규칙은 그대로다
    err('오류 5')
    expect(lines.at(-1)).toBe('오류 5')
    err('오류 5')
    expect(lines.filter((l) => l === '오류 5')).toHaveLength(1)
  })

  it('앱을 켠 동안의 전체 상한에 이르면 한 줄 알리고 그 뒤로는 영영 남기지 않는다 (몇 분이 지나도)', () => {
    const { lines, err, advance } = make({ perMinute: 1000, total: 5 })
    for (let i = 1; i <= 10; i++) err(`오류 ${i}`)
    expect(lines).toEqual(['오류 1', '오류 2', '오류 3', '오류 4', '화면 오류 기록이 5줄에 이르러 이번에 켠 동안은 더 남기지 않습니다'])
    advance(10 * MIN)
    err('새 오류')
    expect(lines).toHaveLength(5)
  })

  it('분당 안내 줄도 전체 상한에 센다 (계속 넘치는 앱이 app.log를 채우지 못한다)', () => {
    const { lines, err, advance } = make({ perMinute: 1, total: 4 })
    for (let minute = 0; minute < 6; minute++) {
      err(`가 ${minute}`)
      err(`나 ${minute}`)
      advance(MIN)
    }
    expect(lines.length).toBeLessThanOrEqual(4)
    expect(lines.at(-1)).toMatch(/이번에 켠 동안은 더 남기지 않습니다/)
  })

  it('기억하는 글은 remember개까지다 (오래된 글부터 잊어 메모리가 늘지 않고, 잊은 글이 다시 오면 다시 남긴다)', () => {
    const { lines, err, advance } = make({ perMinute: 1000, total: 1000, remember: 3 })
    for (const name of ['a', 'b', 'c', 'd']) err(name)
    expect(lines).toEqual(['a', 'b', 'c', 'd'])
    err('d')
    err('c')
    expect(lines).toHaveLength(4)
    // 'a'는 잊었다
    err('a')
    expect(lines.at(-1)).toBe('a')
    advance(1)
    err('c')
    expect(lines).toHaveLength(5)
  })

  it('글이 길어도 key는 앞부분만 본다 (끝이 매번 다른 긴 글이 메모리를 채우지 않게)', () => {
    const { lines, err } = make({ perMinute: 1000 })
    const head = 'y'.repeat(400)
    err(`${head}1`)
    err(`${head}2`)
    expect(lines).toHaveLength(1)
  })
})
