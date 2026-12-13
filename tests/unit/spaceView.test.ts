// 드라이브 남은 공간 글과 qBittorrent 설정 읽음 글 (spaceView.ts), 남은 공간 재기 (main/videos/space.ts), qBittorrent 설정 읽기 결과 (qbit.ts).
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { DriveSpace } from '@shared/videoTypes'
import { readQbitInfo, readQbitPaths } from '../../src/main/videos/qbit'
import { driveSpaces } from '../../src/main/videos/space'
import { RESERVE } from '../../src/main/videos/move'
import { qbitLine, spaceLine } from '../../src/renderer/src/spaceView'
import { cleanTmp, tmpDir } from './tmp'

const GB = 1024 ** 3
const ds = (p: Partial<DriveSpace>): DriveSpace => ({ root: 'r', label: 'L', free: 500 * GB, total: 2048 * GB, reserve: RESERVE, ...p })

afterAll(cleanTmp)

describe('드라이브 남은 공간', () => {
  it('연결된 폴더만 재고, 옮기기의 10GB 여유를 함께 알린다', () => {
    const asked: string[] = []
    const r = driveSpaces(
      [
        { id: 'a', label: 'A', current: path.resolve('a-dir') },
        { id: 'b', label: 'B', current: null },
      ],
      (d) => (asked.push(d), 123),
      () => 456,
    )
    expect(asked).toEqual([path.resolve('a-dir')])
    expect(r).toEqual([
      { root: 'a', label: 'A', free: 123, total: 456, reserve: 10 * GB },
      { root: 'b', label: 'B', free: null, total: null, reserve: 10 * GB },
    ])
    expect(RESERVE).toBe(10 * GB)
  })

  it('글: 남은 공간·전체·옮길 수 있는 공간', () => {
    const l = spaceLine(ds({ free: 110 * GB, total: 2048 * GB }))
    expect(l).toMatchObject({ level: 'ok', free: 110 * GB })
    expect(l.text).toBe('남은 공간 110.00 GB / 전체 2.00 TB')
    expect(l.note).toBe('옮기기로 채울 수 있는 공간 100.00 GB (옮기기는 10.00 GB를 남깁니다)')
  })

  it('여유보다 적으면 옮길 수 없다고, 모르면 모른다고', () => {
    const low = spaceLine(ds({ free: 4 * GB }))
    expect(low.level).toBe('low')
    expect(low.note).toContain('옮길 수 없습니다')
    expect(spaceLine(ds({ free: 10 * GB })).level).toBe('ok')
    expect(spaceLine(ds({ free: null }))).toMatchObject({ level: 'unknown', free: 0 })
    expect(spaceLine(ds({ total: null })).text).toBe('남은 공간 500.00 GB')
  })
})

describe('qBittorrent 설정 읽음', () => {
  // 실제 qBittorrent.ini 모양: 키에 \ 하나, 값의 \는 두 개씩 (Qt)
  const ini = ['[BitTorrent]', 'Session\\TempPathEnabled=true', 'Session\\TempPath=Dl\\\\temp', 'Session\\DefaultSavePath=Dl', ''].join('\r\n')
  const appData = () => {
    const d = tmpDir('qb-')
    fs.mkdirSync(path.join(d, 'qBittorrent'))
    return d
  }

  it('설정을 읽으면 저장·받는 중 폴더와 읽음', () => {
    const d = appData()
    fs.writeFileSync(path.join(d, 'qBittorrent', 'qBittorrent.ini'), ini)
    const i = readQbitInfo(d)
    expect(i).toMatchObject({ state: 'read', save: path.normalize('Dl'), temp: path.normalize('Dl\\temp'), error: null })
    expect(readQbitPaths(d)).toEqual({ save: i.save, temp: i.temp, categories: [] })
    const l = qbitLine(i)
    expect(l.ok).toBe(true)
    expect(l.text).toContain('읽음 (저장 폴더')
    expect(l.effect).toBeNull()
  })

  it('저장 폴더가 없으면 읽었어도 못 읽음 (경고가 꺼진다)', () => {
    const d = appData()
    fs.writeFileSync(path.join(d, 'qBittorrent', 'qBittorrent.ini'), '[Core]\r\nx=1\r\n')
    const i = readQbitInfo(d)
    expect(i.state).toBe('nosave')
    expect(qbitLine(i)).toMatchObject({ ok: false })
    expect(qbitLine(i).effect).toContain('꺼져 있습니다')
  })

  it('파일이 없거나 읽지 못하거나 APPDATA를 모르면 이유와 함께 못 읽음', () => {
    const d = tmpDir('qb-')
    expect(readQbitInfo(d)).toMatchObject({ state: 'missing', save: null, temp: null })
    expect(qbitLine(readQbitInfo(d)).text).toContain('설정 파일이 없습니다')
    const err = readQbitInfo(d, () => {
      throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
    })
    expect(err.state).toBe('error')
    expect(qbitLine(err).text).toContain('EACCES')
    expect(readQbitInfo('', () => '').state).toBe('noappdata')
    expect(readQbitPaths(d)).toEqual({ save: null, temp: null, categories: undefined })
  })
})
