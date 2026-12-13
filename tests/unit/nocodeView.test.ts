// 품번 없는 영상 보기 (nocodeView.ts): 이름 다듬기(사이트 꼬리·사본 번호·채널), 낱말 칩, 길이·가로세로, 폴더 카드.
// 이름 예시는 가짜 사이트(example)로 만든다 (저장소에 실제 사이트 주소를 적지 않는다).
import { describe, expect, it } from 'vitest'
import { channelKey, chipKeys, folderCards, hasChips, inLength, inShape, isPortrait, nameHints, tileTitle, titleWords, topChips } from '../../src/renderer/src/nocodeView'
import { file } from './viewFixture'

const nc = (name: string, p = {}) => file(name, { kind: 'none', code: null, ...p })

// 한 폴더의 이름들: 사이트 꼬리를 배우고(완전한 꼬리 "Example.com"), 두 번 넘게 나온 채널을 배운다
const names = [
  'Morning Ride - Amateur Babe NoFaceGirl - Example.com.mp4',
  'Sunday Fun - NoFaceGirl - Example.com.mp4',
  'Sunday Fun - NoFaceGirl - Example.com (1).mp4',
  'Beach Day - Amateur Couple Carry Light - Example.com.mp4',
  'Hotel Night - Amateur Couple CarryLight - Example.com.mp4',
  'Sloppy Shower! Amateur CarryLight - Example.com.mp4',
  'A very long title that the browser had to cut because it was much too long for a file - Exam.mp4',
  'Questions_ what do you think - Example.com.mp4',
  'Just a title - Video Preview - Example.com.mp4',
  'Bust Multiple Times -.mp4',
]
const files = names.map((n) => nc(n))
const hints = nameHints(files)

describe('nameHints · tileTitle', () => {
  it('목록에서 사이트 꼬리와 채널(두 번 넘게)을 배운다', () => {
    expect([...hints.sites]).toEqual(['example.com'])
    expect(hints.channels.get('nofacegirl')).toBe('NoFaceGirl')
    expect(hints.channels.has('carrylight')).toBe(true)
    // 한 번만 나온 마지막 조각은 채널로 보지 않는다
    expect(hints.channels.has('videopreview')).toBe(false)
  })

  it('사이트 꼬리·사본 번호를 떼고 채널을 가른다', () => {
    expect(tileTitle(files[0], hints)).toEqual({ title: 'Morning Ride', channel: 'NoFaceGirl', copy: null })
    expect(tileTitle(files[2], hints)).toEqual({ title: 'Sunday Fun', channel: 'NoFaceGirl', copy: 1 })
    // "Carry Light"와 "CarryLight"는 같은 채널
    expect(channelKey(tileTitle(files[3], hints).channel!)).toBe('carrylight')
    expect(tileTitle(files[3], hints).title).toBe('Beach Day')
  })

  it('제목 끝에 붙은 채널은 칩만 붙이고 제목은 그대로', () => {
    const t = tileTitle(files[5], hints)
    expect(t.title).toBe('Sloppy Shower! Amateur CarryLight')
    expect(channelKey(t.channel!)).toBe('carrylight')
  })

  it('잘린 꼬리(사이트 이름의 앞부분)는 이름이 길 때만 뗀다', () => {
    expect(tileTitle(files[6], hints).title).toBe('A very long title that the browser had to cut because it was much too long for a file')
    // 짧은 이름의 "- Exam"은 사이트 꼬리로 보지 않는다
    expect(tileTitle(nc('Final - Exam.mp4'), hints).title).toBe('Final - Exam')
  })

  it('남은 " -"를 떼고, 브라우저가 바꾼 _를 읽기 좋게', () => {
    expect(tileTitle(files[9], hints).title).toBe('Bust Multiple Times')
    expect(tileTitle(files[7], hints).title).toBe('Questions: what do you think')
    // 낱말 사이 밑줄과 끝의 화질 표시
    expect(tileTitle(nc('019 Gently Fuck_Someone_1080p.mp4'), hints).title).toBe('019 Gently Fuck Someone')
    expect(titleWords('Clip 1080p 720p')).toEqual(['clip'])
  })

  it('모르는 마지막 조각은 제목에 남긴다', () => {
    expect(tileTitle(files[8], hints)).toMatchObject({ title: 'Just a title - Video Preview', channel: null })
  })

  it('평점 ㅁ은 보이는 제목에서 뺀다', () => {
    expect(tileTitle(nc('Sunday Fun - NoFaceGirl - Example.com ㅁㅁ.mp4'), hints).title).toBe('Sunday Fun')
  })

  it('정보 파일(.info.json)의 제목·채널이 먼저다', () => {
    const f = nc('x.mp4', { info: { title: '진짜 제목', channel: 'Someone', cast: [], tags: ['pov'] } })
    expect(tileTitle(f, hints)).toEqual({ title: '진짜 제목', channel: 'Someone', copy: null })
    // 정보 파일의 채널은 한 번만 나와도 배운다
    expect(nameHints([f]).channels.get('someone')).toBe('Someone')
  })

  it('사이트 꼬리를 하나도 못 배웠으면 이름을 거의 그대로 보인다', () => {
    expect(tileTitle(nc('15.mp4'))).toEqual({ title: '15', channel: null, copy: null })
  })
})

describe('낱말 칩', () => {
  it('제목 낱말: 영문 4글자 이상, 기능어·숫자 빼고, 한글은 2글자 이상', () => {
    expect(titleWords("Morning ride with your GIRLFRIEND's 2024 국산 커플")).toEqual(['morning', 'ride', 'girlfriend', '국산', '커플'])
  })

  it('채널 칩을 먼저, 모든 파일에 있는 낱말은 빼고 센다', () => {
    const keys = new Map(files.map((f) => [f.id, chipKeys(f, hints)]))
    const chips = topChips(
      files,
      (f) => keys.get(f.id)!,
      hints,
      () => null,
      30,
      2,
    )
    expect(chips[0]).toMatchObject({ kind: 'channel', key: 'carrylight', count: 3 })
    expect(chips.some((c) => c.kind === 'word' && c.key === 'sunday')).toBe(true)
    expect(hasChips(keys.get(files[1].id)!, ['channel:nofacegirl', 'word:sunday'])).toBe(true)
    expect(hasChips(keys.get(files[0].id)!, ['channel:nofacegirl', 'word:sunday'])).toBe(false)
  })
})

describe('길이·가로세로·폴더 카드', () => {
  it('길이 칸과 가로세로 (모르면 전체에만)', () => {
    expect(inLength({ duration: 120 }, 'short')).toBe(true)
    expect(inLength({ duration: 600 }, 'mid')).toBe(true)
    expect(inLength({ duration: 1200 }, 'long')).toBe(true)
    expect(inLength({ duration: null }, 'short')).toBe(false)
    expect(inLength({ duration: null }, 'all')).toBe(true)
    expect(inShape({ width: 720, height: 1280 }, 'portrait')).toBe(true)
    expect(inShape({ width: 1280, height: 720 }, 'portrait')).toBe(false)
    expect(inShape({ width: null, height: null }, 'landscape')).toBe(false)
    expect(isPortrait({ width: 720, height: 1280 })).toBe(true)
  })

  it('실제 폴더마다 카드: 수·안 본 수·크기, 썸네일 있는 것 4개까지', () => {
    const list = [nc('a.mp4', { dir: 'west\\A', size: 10, thumb: true }), nc('b.mp4', { dir: 'west\\A', size: 20, thumb: true }), nc('c.mp4', { dir: 'west\\B', size: 5 })]
    const cards = folderCards(list, (f) => f.name === 'a.mp4')
    expect(cards.map((c) => [c.dir, c.count, c.unplayed, c.bytes, c.preview.length])).toEqual([
      ['west\\A', 2, 1, 30, 2],
      ['west\\B', 1, 1, 5, 0],
    ])
  })
})
