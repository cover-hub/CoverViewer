// 내 영상 기록 파일 이름: 실제 파일 이름은 그대로인지, data\videos 안의 이름이 dataFiles.ts의 표에만 있는지,
// 손으로 쌓는 기록(videos.json·played.json·plays.jsonl·potplayer.json·trashed.json)은 모두 하루 백업(BACKUP_FILES)에 들고 다시 만들 수 있는 것은 빠져 있는지.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { BACKUP_FILES, DATA } from '../../src/main/dataFiles'
import { openedJsonStores } from '../../src/main/jsonStore'
import { cleanTmp, tmpDir } from './tmp'
import { makeService } from './videoFixture'

afterAll(() => cleanTmp())

/** 데이터 폴더 기준 이름 ('/'로 적는다. dataFiles.ts의 표와 같은 모양) */
const rel = (data: string, file: string) => path.relative(data, file).split(path.sep).join('/')

/** 시험용 서비스를 켜고, 그것이 연 기록 파일(data 기준 이름)과 서비스를 돌려준다 */
function boot(prefix: string) {
  const dir = tmpDir(prefix)
  const data = path.join(dir, 'data')
  const svc = makeService(dir, { catalog: { isReady: false, busy: false, dbFile: '' } })
  const opened = openedJsonStores()
    .map((s) => s.path)
    .filter((p) => path.resolve(p).startsWith(path.resolve(data) + path.sep))
    .map((p) => rel(data, p))
    .sort()
  return { data, svc, opened }
}

describe('내 영상 기록 파일의 실제 이름 (바뀌면 소유자의 기록을 못 찾는다)', () => {
  it('서비스를 켜면 예전과 똑같은 이름의 파일·폴더를 연다', async () => {
    const { data, svc, opened } = boot('vfiles-names-')
    try {
      expect(opened).toEqual([
        'videos/index.json',
        'videos/media.json',
        'videos/played.json',
        'videos/potplayer.json',
        DATA.subtitleHistory,
        'videos/thumbs.json',
        'videos/trashed.json',
        'videos/videos.json',
      ])
      expect(fs.statSync(path.join(data, 'videos', 'thumbs')).isDirectory()).toBe(true)
      // 재생 로그는 처음 쓸 때 만들어진다
      expect(fs.existsSync(path.join(data, 'videos', 'plays.jsonl'))).toBe(false)
      svc.recordPlaylist('이름', 2)
      expect(fs.readFileSync(path.join(data, 'videos', 'plays.jsonl'), 'utf8')).toMatch(/^\{"kind":"playlist","at":\d+,"name":"이름","count":2\}\n$/)
    } finally {
      await svc.close()
    }
  })

  it('dataFiles.ts의 표 값도 예전과 똑같다', () => {
    expect(DATA.videos).toBe('videos/videos.json')
    expect(DATA.played).toBe('videos/played.json')
    expect(DATA.plays).toBe('videos/plays.jsonl')
    expect(DATA.videosDir).toBe('videos')
    expect(DATA.videosLog).toBe('logs/videos.log')
  })
})

describe('손으로 쌓는 내 영상 기록은 모두 BACKUP_FILES에 있다', () => {
  it('videos.json·played.json은 저장소가 여는 경로, plays.jsonl은 재생 로그가 쓰는 경로가 백업 목록의 것과 같다', async () => {
    const { data, svc, opened } = boot('vfiles-backup-')
    try {
      svc.recordPlaylist('이름', 1)
      // 자막 전달 시각도 다시 만들 수 없어 기존 재생·설정 기록과 함께 백업한다.
      expect(opened.filter((f) => BACKUP_FILES.includes(f))).toEqual([DATA.played, DATA.potplayer, DATA.subtitleHistory, DATA.trashed, DATA.videos].sort())
      // 재생 로그: 서비스가 실제로 쓴 파일이 백업 목록에 있다
      const logs = fs.readdirSync(path.join(data, 'videos')).filter((n) => n.endsWith('.jsonl'))
      expect(logs.map((n) => `${DATA.videosDir}/${n}`)).toEqual([DATA.plays])
      expect(BACKUP_FILES).toContain(DATA.plays)
    } finally {
      await svc.close()
    }
  })

  it('다시 만들 수 있는 것(훑은 목록·영상 정보·썸네일 기록)은 지금처럼 백업하지 않는다', () => {
    const { opened } = boot('vfiles-regen-')
    const regenerable = opened.filter((f) => !BACKUP_FILES.includes(f))
    expect(regenerable).toEqual(['videos/index.json', 'videos/media.json', 'videos/thumbs.json'])
    for (const f of regenerable) expect(Object.values(DATA), f).toContain(f)
  })

  it('서비스가 연 모든 기록 파일 이름은 DATA 표에 있다', () => {
    const { opened } = boot('vfiles-table-')
    for (const f of opened) expect(Object.values(DATA), f).toContain(f)
  })
})

describe('이름은 dataFiles.ts에만 쓴다 (AGENTS: 기록 파일 이름은 dataFiles.ts에만)', () => {
  /** src/main 아래 .ts 파일 (dataFiles.ts 빼고) */
  function sources(dir = path.resolve('src/main')): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) return sources(p)
      return e.name.endsWith('.ts') && e.name !== 'dataFiles.ts' ? [p] : []
    })
  }
  /** 글자로 쓴 내 영상 기록 파일·폴더 이름 (따옴표로 감싼 것). 주석 속 설명은 따옴표가 없어 걸리지 않는다 */
  const LITERAL =
    /['"`](?:videos\.json|index\.json|played\.json|plays\.jsonl|potplayer\.json|potplayer-read\.reg|media\.json|thumbs\.json)['"`]|path\.join\([^)]*['"`](?:thumbs|playlists|autosubtitle)['"`]/

  it('src/main의 다른 파일은 내 영상 기록 파일 이름을 글자로 쓰지 않는다', () => {
    const found = sources()
      .filter((f) => LITERAL.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(path.resolve('src/main'), f).split(path.sep).join('/'))
    expect(found).toEqual([])
  })
})
