// 켤 때 알림: 읽지 못한 기록 파일(데이터 폴더 + 직접 고친 번역 제목의 사본 + 내 영상)을 모아 한 번만 화면 알림으로 보내는 글과 모으기,
// 되찾기 중 videos.log에만 남던 임시 복사본 정리의 알림, videos.log의 크기 상한, 새 판으로 바꾸지 못했다는 알림 글.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { LOG_MAX, VIDEOS_LOG_MAX } from '../../src/main/appLog'
import { DATA } from '../../src/main/dataFiles'
import { StartupNotices, failedUpdateNotice, unreadableNotice } from '../../src/main/startupNotices'
import { openStores } from '../../src/main/stores'
import { TitleStore } from '../../src/main/translate/store'
import { VideoStore } from '../../src/main/videos/store'
import { R, setup, touch, videosLog } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'
import { makeService } from './videoFixture'

// 창 위치 기록(windowState)이 electron의 screen을 가져온다. 이 테스트는 창을 띄우지 않는다.
vi.mock('electron', () => ({ screen: { getAllDisplays: () => [] } }))

afterAll(() => cleanTmp())
afterEach(() => vi.restoreAllMocks())

/** 그 파일만 읽을 수 없게 한다 (EBUSY는 1초쯤 다시 읽으므로 바로 실패하는 EIO) */
function unreadable(...files: string[]) {
  const real = fs.readFileSync
  return vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, o?: never) => {
    if (typeof p === 'string' && files.includes(p)) throw Object.assign(new Error('EIO: 흉내'), { code: 'EIO' })
    return real(p, o)
  }) as typeof fs.readFileSync)
}

describe('읽지 못한 기록 파일 알림 글', () => {
  it('없으면 알리지 않는다', () => {
    expect(unreadableNotice([])).toBeNull()
  })

  it('파일 이름과 무슨 일이 일어났는지(기본값으로 시작, 덮어쓰지 않음, 저장 안 됨)와 할 일(다시 켜기)을 한국어로 알린다', () => {
    const msg = unreadableNotice(['library.json'])!
    expect(msg).toContain('기록 파일을 읽지 못해 기본값으로 시작했습니다: library.json')
    expect(msg).toContain('이 파일은 덮어쓰지 않')
    expect(msg).toContain('저장되지 않습니다')
    expect(msg).toContain('앱을 다시 켜 보세요')
  })

  it('같은 이름은 한 번만, 여러 개는 쉼표로, 많으면 앞의 넷만 보이고 나머지는 개수로', () => {
    expect(unreadableNotice(['a.json', 'b.json', 'a.json'])).toContain(': a.json, b.json.')
    const many = unreadableNotice(['1.json', '2.json', '3.json', '4.json', '5.json', '6.json'])!
    expect(many).toContain(': 1.json, 2.json, 3.json, 4.json 외 2개.')
    expect(many).not.toContain('5.json')
  })
})

describe('새 판으로 바꾸지 못한 알림 글', () => {
  const build = { commit: 'abc1234', dirty: false, builtAt: new Date(2026, 9, 12, 14, 40).toISOString() }

  it('새 판의 커밋·빌드 시각과, 다시 켜도 다시 시도하지 않으니 npm run dist를 다시 하라는 것과, 이유가 있는 곳(update.log)을 알린다', () => {
    const msg = failedUpdateNotice(build)
    expect(msg).toBe(
      '새 판으로 바꾸지 못했습니다 (빌드 abc1234 · 2026-10-12 14:40). 지금 켜진 것은 옛 판이거나 일부만 바뀐 판일 수 있습니다. 앱을 다시 켜도 자동으로 다시 시도하지 않으니 npm run dist를 다시 하세요 (이유는 로그 폴더의 update.log에 있습니다)',
    )
    // 거짓말을 하지 않는다: 켜면 다시 시도한다는 말은 없다
    expect(msg).not.toContain('다시 시도합니다')
    expect(failedUpdateNotice({ ...build, dirty: true })).toContain('(빌드 abc1234-dirty · 2026-10-12 14:40)')
  })

  it('빌드 정보를 모르면(옛 판이 만든 ready.json) 괄호 없이 알린다', () => {
    const msg = failedUpdateNotice(null)
    expect(msg).toMatch(/^새 판으로 바꾸지 못했습니다\. 지금 켜진 것은/)
    expect(msg).toContain('update.log')
  })
})

describe('켤 때 알림 모으기', () => {
  it('모아 두었다가 한 번 가져가면 비운다 (빈 글은 모으지 않는다)', () => {
    const n = new StartupNotices()
    expect(n.take()).toEqual([])
    n.add('하나')
    n.add(null)
    n.add('')
    n.add('둘')
    expect(n.take()).toEqual(['하나', '둘'])
    expect(n.take()).toEqual([])
  })
})

describe('읽지 못한 기록을 알림으로 모은다 (데이터 폴더 + 번역 제목 사본 + 내 영상)', () => {
  it('데이터 폴더의 기록: 못 읽은 파일 이름이 알림에 들어가고, 읽은 파일은 들어가지 않는다', () => {
    const data = tmpDir('notice-stores-')
    const library = path.join(data, DATA.library)
    const settings = path.join(data, DATA.settings)
    fs.writeFileSync(library, '[]')
    fs.writeFileSync(settings, '{}')
    unreadable(library)
    const s = openStores(data, path.join(data, 'save'))
    const msg = unreadableNotice(s.readFailures())!
    expect(msg).toContain(DATA.library)
    expect(msg).not.toContain(DATA.settings)
    expect(fs.readFileSync(settings, 'utf8')).toBe('{}')
  })

  it('직접 고친 번역 제목의 사본(translate/manual-titles.json): 못 읽은 것을 data 기준 이름으로 알리고, 그 파일은 덮어쓰지 않는다', () => {
    // 이 사본은 BACKUP_FILES에 든 소유자 기록인데 데이터 폴더 바로 아래가 아니라 stores.readFailures()가 보지 못한다
    const dir = tmpDir('notice-titles-')
    const manualFile = path.join(dir, DATA.manualTitles)
    fs.mkdirSync(path.dirname(manualFile), { recursive: true })
    const original = '{"AAA-001":{"ko":"남편이 모르는 비밀","h":11,"at":1}}'
    fs.writeFileSync(manualFile, original)
    const titlesDb = path.join(dir, DATA.translateDir, 'titles.db')

    // 정상이면 알릴 것이 없다. 사본을 안 쓰는 저장소도 없다
    const ok = new TitleStore(titlesDb, manualFile)
    expect(ok.readFailures()).toEqual([])
    ok.close()
    const bare = new TitleStore(path.join(dir, 'bare', 'titles.db'))
    expect(bare.readFailures()).toEqual([])
    bare.close()

    const spy = unreadable(manualFile)
    const titles = new TitleStore(titlesDb, manualFile)
    spy.mockRestore()
    expect(titles.readFailures()).toEqual([path.join(DATA.translateDir, 'manual-titles.json')])
    // 데이터 폴더의 기록과 한 알림으로 합친다
    const msg = unreadableNotice(['library.json', ...titles.readFailures()])!
    expect(msg).toContain(`library.json, ${path.join('translate', 'manual-titles.json')}`)

    // 고쳐서 내려도 진짜 사본은 그대로다 (읽기 실패 저장소는 파일을 쓰지 않는다)
    titles.put({ code: 'BBB-001', h: 7, ko: '새로 고친 제목', how: 4 })
    titles.close()
    expect(fs.readFileSync(manualFile, 'utf8')).toBe(original)
  })

  it('내 영상 기록(videos.json·index.json·played.json): 못 읽은 것을 data 기준 이름으로 알리고, 그 파일은 덮어쓰지 않는다', async () => {
    const dir = tmpDir('notice-videos-')
    const videos = path.join(dir, 'data', 'videos')
    fs.mkdirSync(videos, { recursive: true })
    const files = { 'videos.json': '{"roots":[]}', 'index.json': '{}', 'played.json': '{"A-1":{"last":1,"count":1}}' }
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(videos, name), text)

    // 아무것도 안 읽히는 건 아니다: 정상이면 알릴 것이 없다
    const ok = new VideoStore(videos)
    expect(ok.readFailures()).toEqual([])

    const spy = unreadable(path.join(videos, 'videos.json'), path.join(videos, 'played.json'))
    const svc = makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
    spy.mockRestore()
    expect(svc.readFailures()).toEqual([path.join('videos', 'videos.json'), path.join('videos', 'played.json')])
    // 데이터 폴더의 기록과 한 알림으로 합친다
    const msg = unreadableNotice(['library.json', ...svc.readFailures()])!
    expect(msg).toContain(`library.json, ${path.join('videos', 'videos.json')}, ${path.join('videos', 'played.json')}`)
    expect(msg).not.toContain('index.json')

    // 바꾸고 내려도 진짜 파일은 그대로다 (읽기 실패 저장소는 파일을 쓰지 않는다)
    svc.setOptions({ staleMinutes: 99 })
    await svc.close()
    for (const [name, text] of Object.entries(files)) expect(fs.readFileSync(path.join(videos, name), 'utf8')).toBe(text)
  })
})

describe('되찾기 중 임시 복사본 정리도 화면 알림으로 간다', () => {
  const temp = 'x/SSIS-001.mp4.cv-abc123.tmp'

  it('버린 옮기기 기록의 임시 복사본이 드라이브가 다시 연결돼 지워지면 videos.log와 켤 때 알림(takeNotices)에 남는다', async () => {
    const t = await setup(
      'notice-leftover',
      (_lib, lib2) => {
        touch(lib2, temp, 3)
        // 앱이 만든 임시 이름이 아닌 것은 목록에서만 빠지고 지우지 않는다
        touch(lib2, 'x/mine.mp4', 5)
      },
      {
        state: {
          moveLeftovers: [
            ['r2', R(temp)],
            ['r2', R('x/mine.mp4')],
          ],
        },
      },
    )
    try {
      expect(fs.existsSync(path.join(t.lib2, R(temp)))).toBe(false)
      expect(fs.existsSync(path.join(t.lib2, 'x', 'mine.mp4'))).toBe(true)
      expect(videosLog(t)).toMatch(/버린 옮기기 기록의 임시 복사본을 지웠습니다/)
      const notes = t.svc.takeNotices()
      expect(notes).toHaveLength(1)
      expect(notes[0]).toContain('임시 복사본 1개를 정리했습니다')
      // 한 번 가져가면 비운다. 다시 켜도 같은 알림이 또 나오지 않는다 (기록에서 빠졌다)
      expect(t.svc.takeNotices()).toEqual([])
      t.svc.flush()
      expect(t.saved().moveLeftovers).toEqual([])
    } finally {
      await t.close()
    }
  }, 30_000)

  it('드라이브가 아직 연결되지 않았으면 지우지도 알리지도 않고 기록을 남겨 둔다', async () => {
    const t = await setup('notice-leftover-off', () => {}, { lib2Offline: true, state: { moveLeftovers: [['r2', R(temp)]] } })
    try {
      expect(t.svc.takeNotices()).toEqual([])
      expect(videosLog(t)).toBe('')
      t.svc.flush()
      expect(t.saved().moveLeftovers).toEqual([['r2', R(temp)]])
    } finally {
      await t.close()
    }
  }, 30_000)
})

describe('videos.log 크기 상한 (500MB: 원본을 지운 기록 같은 감사 기록이 돌리기로 사라지지 않게)', () => {
  /** 그 파일의 크기만 size로 보이게 한다 (큰 파일을 실제로 만들지 않는다) */
  function fakeSize(file: string, size: number) {
    const real = fs.statSync
    return vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: never) => {
      const st = real(p, o) as fs.Stats
      if (p === file) st.size = size
      return st
    }) as typeof fs.statSync)
  }
  const temp = 'x/SSIS-001.mp4.cv-abc123.tmp'
  /** 켤 때 되찾기가 videos.log에 한 줄 남기게 하면서, 그 로그가 size 바이트인 것처럼 한다 */
  const boot = (name: string, size: number) =>
    setup(
      name,
      (lib, lib2) => {
        touch(lib2, temp, 3)
        const log = path.join(path.dirname(lib), 'data', 'logs', 'videos.log')
        fs.mkdirSync(path.dirname(log), { recursive: true })
        fs.writeFileSync(log, 'older line\n')
        fs.writeFileSync(`${log}.1`, 'older')
        fakeSize(log, size)
      },
      { state: { moveLeftovers: [['r2', R(temp)]] } },
    )

  it('상한은 500MB다. app.log·update.log의 상한(LOG_MAX)은 100MB다 (둘 다 소유자 결정 2026-10-12)', () => {
    expect(VIDEOS_LOG_MAX).toBe(500 * 1024 * 1024)
    expect(LOG_MAX).toBe(100 * 1024 * 1024)
    expect(VIDEOS_LOG_MAX).toBeGreaterThan(LOG_MAX)
  })

  it('app.log의 상한(100MB)을 넘어도 돌리지 않고 이어 쓴다 (예전 videos.log.1도 그대로)', async () => {
    const t = await boot('notice-videolog-1mb', LOG_MAX * 4)
    try {
      const log = path.join(t.dir, 'data', 'logs', 'videos.log')
      expect(fs.readFileSync(`${log}.1`, 'utf8')).toBe('older')
      expect(fs.readFileSync(log, 'utf8')).toMatch(/^older line\n\d{4}-\d\d-\d\dT[\d:.]+Z 버린 옮기기 기록의 임시 복사본을 지웠습니다: .*\n$/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('정확히 상한이면 돌리지 않는다 (넘었을 때만)', async () => {
    const t = await boot('notice-videolog-edge', VIDEOS_LOG_MAX)
    try {
      const log = path.join(t.dir, 'data', 'logs', 'videos.log')
      expect(fs.readFileSync(`${log}.1`, 'utf8')).toBe('older')
      expect(fs.readFileSync(log, 'utf8')).toMatch(/^older line\n/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('500MB를 넘으면 videos.log.1로 돌리고(예전 .1은 지운다) 새 파일에 이어 쓴다', async () => {
    const t = await boot('notice-videolog-over', VIDEOS_LOG_MAX + 1)
    try {
      const log = path.join(t.dir, 'data', 'logs', 'videos.log')
      expect(fs.readFileSync(`${log}.1`, 'utf8')).toBe('older line\n')
      expect(fs.readFileSync(log, 'utf8')).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z 버린 옮기기 기록의 임시 복사본을 지웠습니다: .*\n$/)
    } finally {
      await t.close()
    }
  }, 30_000)

  it('로그 폴더를 만들 수 없어도 앱은 돈다', async () => {
    const temp = 'x/SSIS-001.mp4.cv-abc123.tmp'
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = await setup(
      'notice-videolog-bad',
      (lib, lib2) => {
        touch(lib2, temp, 3)
        // logs 자리에 파일이 있어 폴더를 만들 수 없다
        fs.mkdirSync(path.join(path.dirname(lib), 'data'), { recursive: true })
        fs.writeFileSync(path.join(path.dirname(lib), 'data', 'logs'), '')
      },
      { state: { moveLeftovers: [['r2', R(temp)]] } },
    )
    try {
      // 기록은 못 남겨도 임시 복사본은 정리했고 알림은 간다
      expect(fs.existsSync(path.join(t.lib2, R(temp)))).toBe(false)
      expect(t.svc.takeNotices()).toHaveLength(1)
    } finally {
      await t.close()
    }
  }, 30_000)
})
