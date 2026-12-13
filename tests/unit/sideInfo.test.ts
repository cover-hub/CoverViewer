// 영상 옆 정보 파일(이름.info.json, @shared/sideInfo)과 훑기에서 읽기. 가짜 파일은 tests/.tmp에만 만든다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseSideInfo, SIDE_INFO_MAX_BYTES, sideInfoFileKey, sideInfoKey } from '@shared/sideInfo'
import { scanRoot } from '../../src/main/videos/scan'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)

describe('parseSideInfo', () => {
  it('VideoCatcher·yt-dlp 모양에서 제목·채널·출연·태그만 고른다', () => {
    const info = parseSideInfo(
      JSON.stringify({
        _type: 'video',
        title: '  Some   Title ',
        uploader: 'Chan',
        cast: ['A', { name: 'B' }, 'a'],
        tags: ['pov', 'POV', 'x'.repeat(61)],
        categories: ['Amateur'],
        formats: [{ url: 'https://example.invalid/v.mp4' }],
      }),
    )
    expect(info).toEqual({ title: 'Some Title', channel: 'Chan', cast: ['A', 'B'], tags: ['pov', 'Amateur'] })
  })

  it('알아볼 값이 없거나 JSON이 아니면 null', () => {
    expect(parseSideInfo('{}')).toBeNull()
    expect(parseSideInfo('[1]')).toBeNull()
    expect(parseSideInfo('not json')).toBeNull()
  })

  it('짝 이름: 평점 ㅁ을 바꿔도 같은 정보 파일', () => {
    expect(sideInfoKey('Title ㅁㅁ.mp4')).toBe('title.info.json')
    expect(sideInfoFileKey('Title.info.json')).toBe('title.info.json')
    expect(sideInfoFileKey('Title.json')).toBeNull()
  })
})

describe('훑기', () => {
  it('영상 옆 정보 파일을 읽어 목록에 붙인다 (너무 크거나 깨진 것은 무시)', () => {
    const dir = tmpDir('sideinfo')
    fs.writeFileSync(path.join(dir, 'Clip A ㅁ.mp4'), 'x')
    fs.writeFileSync(path.join(dir, 'Clip A.info.json'), JSON.stringify({ title: 'Clip A', uploader: 'Chan' }))
    fs.writeFileSync(path.join(dir, 'Clip B.mp4'), 'x')
    fs.writeFileSync(path.join(dir, 'Clip B.info.json'), '{broken')
    fs.writeFileSync(path.join(dir, 'Clip C.mp4'), 'x')
    fs.writeFileSync(path.join(dir, 'Clip C.info.json'), JSON.stringify({ title: 'x'.repeat(SIDE_INFO_MAX_BYTES) }))
    const r = scanRoot({ id: 'r', path: dir, rules: {} }, null, { assigned: {} })
    const by = new Map(r.files.map((f) => [f.name, f]))
    expect(by.get('Clip A ㅁ.mp4')?.info).toEqual({ title: 'Clip A', channel: 'Chan', cast: [], tags: [] })
    expect(by.get('Clip B.mp4')?.info).toBeUndefined()
    expect(by.get('Clip C.mp4')?.info).toBeUndefined()
    // 정보 파일 자체는 영상이 아니다
    expect(r.files).toHaveLength(3)
  })
})
