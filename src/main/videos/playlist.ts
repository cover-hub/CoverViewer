// 이어서 재생: 재생목록(.m3u8, UTF-8)을 data\videos\playlists에 쓰고 영상과 같은 기본 플레이어(PotPlayer 등)로 연다.
// 플레이어 설정은 따로 두지 않는다: .mp4를 여는 프로그램을 윈도우 연결에서 읽어 그대로 쓴다.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export interface PlaylistEntry {
  file: string
  title: string
  /** 초 (모르면 -1) */
  duration: number | null
}

/** 확장 M3U: 제목·길이를 붙인다 */
export function buildPlaylist(entries: PlaylistEntry[]): string {
  const lines = ['#EXTM3U']
  for (const e of entries) {
    lines.push(`#EXTINF:${e.duration ? Math.round(e.duration) : -1},${e.title.replace(/[\r\n]+/g, ' ')}`)
    lines.push(e.file)
  }
  return lines.join('\r\n') + '\r\n'
}

/** 파일 이름에 쓸 수 없는 글자를 뺀다 */
export function playlistName(name: string): string {
  const clean = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return clean || '재생목록'
}

/** 재생목록을 쓴다 (같은 이름은 덮어쓴다). 오래된 재생목록은 30개만 남긴다. */
export function writePlaylist(dir: string, name: string, entries: PlaylistEntry[], ext: '.m3u8' | '.m3u' = '.m3u8'): string {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, playlistName(name) + ext)
  // BOM: 메모장이나 일부 플레이어가 .m3u를 UTF-8로 읽게
  fs.writeFileSync(file, '\ufeff' + buildPlaylist(entries), 'utf8')
  prune(dir, 30)
  return file
}

function prune(dir: string, keep: number): void {
  try {
    const list = fs
      .readdirSync(dir)
      .filter((n) => /\.m3u8?$/i.test(n))
      .map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.t - a.t)
    for (const { n } of list.slice(keep)) fs.rmSync(path.join(dir, n), { force: true })
  } catch {
    // 정리는 다음에
  }
}

function regQuery(key: string, value?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const args = ['query', key, ...(value ? ['/v', value] : ['/ve'])]
    execFile('reg', args, { windowsHide: true, timeout: 5000 }, (err, out) => {
      if (err) return resolve(null)
      const line = String(out)
        .split(/\r?\n/)
        .find((l) => /REG_(EXPAND_)?SZ/.test(l))
      resolve(line ? line.replace(/^.*?REG_(?:EXPAND_)?SZ\s+/, '').trim() : null)
    })
  })
}

/** 명령 줄에서 실행 파일 경로: "C:\...\PotPlayer64.exe" "%1" → C:\...\PotPlayer64.exe */
export function exeOfCommand(command: string): string | null {
  const m = /^\s*"([^"]+)"/.exec(command) ?? /^\s*(\S+\.exe)/i.exec(command)
  return m ? m[1] : null
}

/** .mp4를 여는 프로그램 (윈도우 연결). 못 찾으면 null */
export async function videoPlayer(): Promise<string | null> {
  for (const ext of ['.mp4', '.mkv']) {
    const progId = await regQuery(`HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ext}\\UserChoice`, 'ProgId')
    const ids = [progId, await regQuery(`HKCR\\${ext}`)].filter((x): x is string => !!x)
    for (const id of ids) {
      const command = await regQuery(`HKCR\\${id}\\shell\\open\\command`)
      const exe = command ? exeOfCommand(command) : null
      if (exe && /\.exe$/i.test(exe) && fs.existsSync(exe)) return exe
    }
  }
  return null
}

/** .m3u8을 여는 프로그램이 따로 정해져 있는지 */
async function hasM3u8Association(): Promise<boolean> {
  return !!((await regQuery('HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.m3u8\\UserChoice', 'ProgId')) || (await regQuery('HKCR\\.m3u8')))
}

/**
 * 재생목록을 연다: 영상을 여는 플레이어가 있으면 그것으로 (.m3u8),
 * 없으면 .m3u8 연결 프로그램, 그것도 없으면 .m3u로 다시 써서 윈도우가 정한 프로그램으로.
 */
export async function openPlaylist(dir: string, name: string, entries: PlaylistEntry[], openPath: (p: string) => Promise<string>): Promise<string> {
  const player = await videoPlayer()
  if (player) {
    const file = writePlaylist(dir, name, entries)
    spawn(player, [file], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
    return file
  }
  const ext = (await hasM3u8Association()) ? '.m3u8' : '.m3u'
  const file = writePlaylist(dir, name, entries, ext)
  const err = await openPath(file)
  if (err) throw new Error(`재생목록을 열 프로그램이 없습니다: ${err}`)
  return file
}
