// 중복 정리 계획의 글 (dupPlan.ts): 영상을 옮기거나 휴지통으로 보내기 전에 소유자가 읽는 글이라 글자까지 그대로 확인한다.
import { describe, expect, it } from 'vitest'
import type { DedupeEntry, DedupeResult, VideoFile } from '@shared/videoTypes'
import { dedupeBlockedReason, dedupeConfirmText, dedupeDoneText, makePlan, undoDedupeConfirmText, type DupChoice } from '../../src/renderer/src/dupPlan'
import type { DupGroup } from '../../src/renderer/src/dups'
import { file, root, rootMap } from './viewFixture'

const GB = 1024 ** 3

const group = (files: VideoFile[], p: Partial<DupGroup> = {}): DupGroup => ({
  key: 'SSIS-001|0',
  code: 'SSIS-001',
  part: null,
  files,
  signature: 'sig',
  editions: false,
  sameSize: false,
  ...p,
})

const choice = (p: Partial<DupChoice>): DupChoice => ({ keep: null, place: '', name: 'place', rating: 0, adopt: false, ...p })

const roots = rootMap(
  root('e1', { label: 'My Book (E:)', current: 'E:\\Videos', volume: 1111 }),
  // 드라이브 문자가 달라도 일련번호가 같으면 같은 드라이브
  root('e2', { label: 'Elements (G:)', current: 'G:\\Other', volume: 1111 }),
  root('f', { label: 'Backup (F:)', current: 'F:\\', volume: 2222 }),
  // 일련번호가 없으면 경로의 드라이브 문자 (대소문자 무시)
  root('h1', { label: 'H1', current: 'h:\\a', volume: null }),
  root('h2', { label: 'H2', current: 'H:\\b', volume: null }),
  root('i', { label: 'I', current: 'I:\\c', volume: null }),
  // 일련번호 0은 없는 것으로 본다
  root('z', { label: 'Z', current: 'H:\\zero', volume: 0 }),
  // 일련번호가 없는 E: (일련번호가 있는 E:와는 드라이브 문자로 견준다: 같은 드라이브)
  root('e3', { label: 'E3', current: 'E:\\Third', volume: null }),
  // 일련번호 0인 소문자 e:
  root('e4', { label: 'E4', current: 'e:\\Fourth', volume: 0 }),
  // 같은 E: 안이지만 일련번호가 다름 (폴더에 붙인 다른 하드)
  root('m', { label: 'Mounted', current: 'E:\\Mounted', volume: 3333 }),
  // 네트워크 폴더는 \\서버\공유 까지 (대소문자 무시)
  root('u1', { label: 'NAS movies', current: '\\\\nas\\share\\movies', volume: null }),
  root('u2', { label: 'NAS other', current: '\\\\NAS\\SHARE\\other', volume: null }),
  root('u3', { label: 'NAS 2', current: '\\\\nas\\other\\x', volume: null }),
  // 일련번호가 있는 같은 공유
  root('u4', { label: 'NAS vol', current: '\\\\NAS\\share\\vol', volume: 4444 }),
  // 연결 안 됨 (경로를 모른다)
  root('o1', { label: 'Off1', current: null, volume: null, online: false }),
  root('o2', { label: 'Off2', current: null, volume: null, online: false }),
  // 연결 안 됨: 처음 등록한 경로만 안다
  root('k', { label: 'K', path: 'K:\\Old', current: null, volume: 5555, online: false }),
  // Windows 경로가 아님 (폴더 이름의 대소문자를 구별한다)
  root('px', { label: 'Posix', path: '/mnt/videos', current: '/mnt/videos', volume: null }),
)

/** 남길 파일 keep을 자리 place로 옮기는 계획의 첫 줄 */
const firstLine = (keep: VideoFile, place: VideoFile, c: Partial<DupChoice> = {}) =>
  makePlan(group([keep, place]), choice({ keep: keep.id, place: place.id, ...c }), roots)!.lines[0]

describe('정리 계획: 고를 수 없으면 없음', () => {
  it('남길 파일을 안 골랐거나 묶음에 없으면 null', () => {
    const a = file('SSIS-001.mp4')
    const b = file('SSIS-001 (1).mp4')
    expect(makePlan(group([a, b]), choice({ keep: null, place: a.id }), roots)).toBeNull()
    expect(makePlan(group([a, b]), choice({ keep: 'nope', place: a.id }), roots)).toBeNull()
  })

  it('자리가 묶음에 없으면 남길 파일 자리 그대로', () => {
    const a = file('SSIS-001.mp4', { root: 'e1', dir: 'x' })
    const b = file('SSIS-001 (1).mp4', { root: 'f', dir: 'y' })
    const plan = makePlan(group([a, b]), choice({ keep: a.id, place: 'nope', name: 'place', rating: 0 }), roots)!
    expect(plan.place).toBe(a)
    expect(plan.finalName).toBe('SSIS-001.mp4')
    expect(plan.lines[0]).toBe('남길 파일은 그대로 둡니다')
  })
})

describe('정리 계획: 남길 파일을 어디에 두는지', () => {
  it('같은 자리, 이름 그대로', () => {
    const keep = file('SSIS-001.mp4', { root: 'e1', dir: '배우\\A', size: 3 * GB })
    const other = file('SSIS-001 (1).mp4', { root: 'f', dir: 'new', size: GB })
    const plan = makePlan(group([keep, other]), choice({ keep: keep.id, place: keep.id }), roots)!
    expect(plan).toEqual({
      keep,
      place: keep,
      finalName: 'SSIS-001.mp4',
      lines: ['남길 파일은 그대로 둡니다', '휴지통으로 (되살릴 수 있음): SSIS-001 (1).mp4 (1.00 GB)'],
      torrent: false,
      copies: false,
      moves: false,
      adopts: false,
    })
  })

  it('같은 자리, 평점만 바뀜 (자리가 같으면 "자리 파일 이름"을 골라도 남길 파일 이름)', () => {
    const keep = file('SSIS-001ㅁ.mp4', { root: 'e1', dir: 'x' })
    const other = file('site800.com@SSIS-001.mp4', { root: 'e1', dir: 'y' })
    const plan = makePlan(group([keep, other]), choice({ keep: keep.id, place: keep.id, name: 'place', rating: 3 }), roots)!
    expect(plan.finalName).toBe('SSIS-001ㅁㅁㅁ.mp4')
    expect(plan.lines[0]).toBe('남길 파일은 그 폴더에서 이름만 "SSIS-001ㅁㅁㅁ.mp4"(으)로 바꿉니다')
  })

  it('같은 폴더의 다른 파일 자리: 이름만 바꾼다 (확장자는 남길 파일 것)', () => {
    const keep = file('a.mkv', { root: 'e1', dir: '배우\\A' })
    const place = file('SSIS-001.mp4', { root: 'e1', dir: '배우\\A' })
    expect(firstLine(keep, place, { name: 'place' })).toBe('남길 파일은 그 폴더에서 이름만 "SSIS-001.mkv"(으)로 바꿉니다')
    expect(firstLine(keep, place, { name: 'keep' })).toBe('남길 파일은 그대로 둡니다')
    expect(firstLine(keep, place, { name: 'keep', rating: 1 })).toBe('남길 파일은 그 폴더에서 이름만 "aㅁ.mkv"(으)로 바꿉니다')
  })

  it('Windows 경로면 폴더 이름의 대소문자를 무시한다 (main도 같은 자리를 소문자로 견준다: 옮기지 않는다)', () => {
    const keep = file('a.mp4', { root: 'e1', dir: '배우\\Folder' })
    const place = file('b.mp4', { root: 'e1', dir: '배우\\folder' })
    expect(firstLine(keep, place, { name: 'keep' })).toBe('남길 파일은 그대로 둡니다')
    expect(firstLine(keep, place, { name: 'place' })).toBe('남길 파일은 그 폴더에서 이름만 "b.mp4"(으)로 바꿉니다')
    // 소문자 드라이브 문자, 네트워크 폴더
    expect(firstLine(file('a.mp4', { root: 'h1', dir: 'ABC' }), file('b.mp4', { root: 'h1', dir: 'abc' }), { name: 'keep' })).toBe('남길 파일은 그대로 둡니다')
    expect(firstLine(file('a.mp4', { root: 'u1', dir: 'X\\Y' }), file('b.mp4', { root: 'u1', dir: 'x\\y' }), { name: 'keep' })).toBe('남길 파일은 그대로 둡니다')
    // 연결 안 된 영상 폴더는 처음 등록한 경로로 본다
    expect(firstLine(file('a.mp4', { root: 'k', dir: 'A' }), file('b.mp4', { root: 'k', dir: 'a' }), { name: 'keep' })).toBe('남길 파일은 그대로 둡니다')
    // 대소문자 말고 글자가 다르면 다른 폴더
    expect(firstLine(keep, file('b.mp4', { root: 'e1', dir: '배우\\Folder2' }), { name: 'keep' })).toBe('남길 파일을 My Book (E:) › 배우 › Folder2(으)로 옮겨 "a.mp4"(으)로 둡니다')
  })

  it('Windows 경로가 아니거나 경로를 모르면 대소문자를 구별한다, 다른 영상 폴더는 안쪽 경로가 같아도 다른 폴더', () => {
    expect(firstLine(file('a.mp4', { root: 'px', dir: 'Folder' }), file('b.mp4', { root: 'px', dir: 'folder' }), { name: 'keep' })).toBe(
      '남길 파일을 Posix › folder(으)로 옮겨 "a.mp4"(으)로 둡니다',
    )
    expect(firstLine(file('a.mp4', { root: 'gone', dir: 'Folder' }), file('b.mp4', { root: 'gone', dir: 'folder' }), { name: 'keep' })).toBe(
      '남길 파일을 ? › folder(으)로 옮겨 "a.mp4"(으)로 둡니다',
    )
    // 영상 폴더끼리는 겹칠 수 없다 (등록할 때 막는다)
    expect(firstLine(file('a.mp4', { root: 'e1', dir: 'x' }), file('b.mp4', { root: 'e2', dir: 'x' }), { name: 'keep' })).toBe(
      '남길 파일을 Elements (G:) › x(으)로 옮겨 "a.mp4"(으)로 둡니다',
    )
  })

  it('같은 드라이브의 다른 폴더: 옮긴다', () => {
    const keep = file('site800.com@SSIS-001.mp4', { root: 'e1', dir: 'new' })
    const place = file('SSIS-001.mp4', { root: 'e1', dir: '배우\\미카미 유아' })
    expect(firstLine(keep, place, { name: 'place' })).toBe('남길 파일을 My Book (E:) › 배우 › 미카미 유아(으)로 옮겨 "SSIS-001.mp4"(으)로 둡니다')
    // 영상 폴더 맨 위
    expect(firstLine(keep, file('x.mp4', { root: 'e1', dir: '' }), { name: 'keep' })).toBe('남길 파일을 My Book (E:)(으)로 옮겨 "site800.com@SSIS-001.mp4"(으)로 둡니다')
  })

  it('같은 드라이브: 일련번호가 같으면 드라이브 문자가 달라도', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x' })
    const place = file('b.mp4', { root: 'e2', dir: 'y' })
    expect(firstLine(keep, place, { name: 'keep' })).toBe('남길 파일을 Elements (G:) › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
  })

  it('같은 드라이브: 일련번호가 없으면 드라이브 문자 (대소문자 무시), 일련번호 0도 없는 것', () => {
    const keep = file('a.mp4', { root: 'h1', dir: 'x' })
    expect(firstLine(keep, file('b.mp4', { root: 'h2', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 H2 › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
    expect(firstLine(keep, file('b.mp4', { root: 'z', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 Z › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
  })

  it('같은 드라이브: 한쪽만 일련번호가 있으면 드라이브 문자로 (일련번호 0도 없는 것, 대소문자 무시)', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x' })
    expect(firstLine(keep, file('b.mp4', { root: 'e3', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 E3 › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
    expect(firstLine(keep, file('b.mp4', { root: 'e4', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 E4 › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
    // 거꾸로 (일련번호가 없는 쪽이 남길 파일)
    expect(firstLine(file('a.mp4', { root: 'e3', dir: 'y' }), file('b.mp4', { root: 'e1', dir: 'x' }), { name: 'keep' })).toBe(
      '남길 파일을 My Book (E:) › x(으)로 옮겨 "a.mp4"(으)로 둡니다',
    )
    // 네트워크 폴더: 같은 서버·같은 공유
    expect(firstLine(file('a.mp4', { root: 'u1', dir: 'x' }), file('b.mp4', { root: 'u4', dir: 'y' }), { name: 'keep' })).toBe(
      '남길 파일을 NAS vol › y(으)로 옮겨 "a.mp4"(으)로 둡니다',
    )
  })

  it('같은 드라이브: 네트워크 폴더는 같은 서버·같은 공유 (대소문자 무시)', () => {
    const keep = file('a.mp4', { root: 'u1', dir: 'x' })
    expect(firstLine(keep, file('b.mp4', { root: 'u2', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 NAS other › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
  })

  it('같은 드라이브: 연결 안 된 영상 폴더끼리는 경로를 몰라 같은 것으로 본다 (지금 동작, 화면은 연결해야 정리하게 막는다)', () => {
    const keep = file('a.mp4', { root: 'o1', dir: 'x' })
    expect(firstLine(keep, file('b.mp4', { root: 'o2', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 Off2 › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
    // 목록에 없는 영상 폴더는 이름이 ?
    expect(firstLine(keep, file('b.mp4', { root: 'gone', dir: 'y' }), { name: 'keep' })).toBe('남길 파일을 ? › y(으)로 옮겨 "a.mp4"(으)로 둡니다')
  })

  it('다른 드라이브: 복사하고 비교한 뒤 원본은 휴지통 (크기를 알린다)', () => {
    const keep = file('SSIS-001.mp4', { root: 'e1', dir: 'new', size: 3 * GB })
    const copy = (p: Partial<VideoFile>) => firstLine(keep, file('b.mp4', { dir: '모음', ...p }), { name: 'keep' })
    const line = (label: string) =>
      `다른 드라이브라 ${label} › 모음에 복사하고 끝까지 비교한 뒤 "SSIS-001.mp4"(으)로 둡니다. 원본은 휴지통으로 보냅니다 (3.00 GB, 몇 분 걸릴 수 있습니다)`
    // 일련번호가 다름
    expect(copy({ root: 'f' })).toBe(line('Backup (F:)'))
    // 일련번호가 있는 E:와 없는 I: (한쪽만 있으면 드라이브 문자로)
    expect(copy({ root: 'i' })).toBe(line('I'))
    // 같은 E:라도 둘 다 일련번호가 있고 다르면 (폴더에 붙인 다른 하드)
    expect(copy({ root: 'm' })).toBe(line('Mounted'))
    // 드라이브 문자가 다름
    expect(firstLine(file('a.mp4', { root: 'h1', size: 3 * GB }), file('b.mp4', { root: 'i', dir: '모음' }), { name: 'keep' })).toBe(
      `다른 드라이브라 I › 모음에 복사하고 끝까지 비교한 뒤 "a.mp4"(으)로 둡니다. 원본은 휴지통으로 보냅니다 (3.00 GB, 몇 분 걸릴 수 있습니다)`,
    )
    // 같은 서버의 다른 공유
    expect(firstLine(file('a.mp4', { root: 'u1', size: 512 }), file('b.mp4', { root: 'u3', dir: '' }), { name: 'place', rating: 2 })).toBe(
      `다른 드라이브라 NAS 2에 복사하고 끝까지 비교한 뒤 "bㅁㅁ.mp4"(으)로 둡니다. 원본은 휴지통으로 보냅니다 (512 B, 몇 분 걸릴 수 있습니다)`,
    )
  })

  it('DVD는 그 DVD 폴더가 있는 곳을 폴더로 본다', () => {
    const keep = file('DVD1', { root: 'e1', dir: '모음\\DVD1\\VIDEO_TS', dvd: true })
    const place = file('x.mp4', { root: 'e1', dir: '모음' })
    expect(firstLine(keep, place, { name: 'keep' })).toBe('남길 파일은 그대로 둡니다')
  })
})

describe('정리 계획: 자막과 휴지통', () => {
  it('남길 파일의 자막은 함께 가고, 자리 파일의 자막은 휴지통 줄에 적는다 (데려오기를 골라도)', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', subs: 2, size: 10 })
    const place = file('b.mp4', { root: 'e1', dir: 'y', subs: 1, size: 20 })
    const plan = makePlan(group([keep, place]), choice({ keep: keep.id, place: place.id, name: 'keep', adopt: true }), roots)!
    expect(plan.lines).toEqual([
      '남길 파일을 My Book (E:) › y(으)로 옮겨 "a.mp4"(으)로 둡니다',
      '남길 파일의 자막 2개가 함께 갑니다',
      '휴지통으로 (되살릴 수 있음): b.mp4 (20 B, 자막 1개)',
    ])
  })

  it('자리 파일의 자막 데려오기: 휴지통 줄에서 그 자막은 뺀다', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', size: 10 })
    const place = file('b.mp4', { root: 'e1', dir: 'y', subs: 3, size: 20 })
    const other = file('c.mp4', { root: 'f', dir: 'z', subs: 1, size: 30 })
    const plan = makePlan(group([place, keep, other]), choice({ keep: keep.id, place: place.id, name: 'place', adopt: true }), roots)!
    expect(plan.finalName).toBe('b.mp4')
    expect(plan.lines).toEqual([
      '남길 파일을 My Book (E:) › y(으)로 옮겨 "b.mp4"(으)로 둡니다',
      '자리 파일의 자막 3개를 새 이름으로 데려옵니다',
      // 묶음 순서대로, 남길 파일은 빼고
      '휴지통으로 (되살릴 수 있음): b.mp4 (20 B), c.mp4 (30 B, 자막 1개)',
    ])
  })

  it('데려오기를 안 고르면 자리 파일의 자막도 휴지통으로', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', size: 10 })
    const place = file('b.mp4', { root: 'e1', dir: 'y', subs: 3, size: 20 })
    const plan = makePlan(group([keep, place]), choice({ keep: keep.id, place: place.id, name: 'keep', adopt: false }), roots)!
    expect(plan.lines).toEqual(['남길 파일을 My Book (E:) › y(으)로 옮겨 "a.mp4"(으)로 둡니다', '휴지통으로 (되살릴 수 있음): b.mp4 (20 B, 자막 3개)'])
  })

  it('같은 이름 자막을 함께 쓰는 사본: 그 자막은 남길 파일과 함께 가므로 휴지통 줄에 붙이지 않는다', () => {
    // ssis-001.mp4·ssis-001.srt·SSIS-001.mkv: main은 남길 파일의 자막을 휴지통 목록에서 뺀다 (2026-10-12 화면에서 재현)
    const keep = file('ssis-001.mp4', { root: 'e1', dir: 'x', subs: 1, size: 10 })
    const twin = file('SSIS-001.mkv', { root: 'e1', dir: 'x', subs: 1, size: 20 })
    const plan = makePlan(group([keep, twin]), choice({ keep: keep.id, place: keep.id }), roots)!
    expect(plan.lines).toEqual(['남길 파일은 그대로 둡니다', '남길 파일의 자막 1개가 함께 갑니다', '휴지통으로 (되살릴 수 있음): SSIS-001.mkv (20 B)'])
  })

  it('이름이 같아도 폴더가 다르거나 이름이 다르면 그 사본의 자막은 휴지통으로 간다', () => {
    const keep = file('ssis-001.mp4', { root: 'e1', dir: 'x', subs: 1, size: 10 })
    const otherDir = file('SSIS-001.mkv', { root: 'e1', dir: 'y', subs: 1, size: 20 })
    const otherName = file('ssis-001.fhd.mkv', { root: 'e1', dir: 'x', subs: 2, size: 30 })
    const plan = makePlan(group([keep, otherDir, otherName]), choice({ keep: keep.id, place: keep.id }), roots)!
    expect(plan.lines[2]).toBe('휴지통으로 (되살릴 수 있음): SSIS-001.mkv (20 B, 자막 1개), ssis-001.fhd.mkv (30 B, 자막 2개)')
  })

  it('데려올 자막을 함께 쓰는 다른 사본도 그 자막은 휴지통으로 가지 않는다', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', size: 10 })
    const place = file('b.mp4', { root: 'e1', dir: 'y', subs: 1, size: 20 })
    const twin = file('B.mkv', { root: 'e1', dir: 'y', subs: 1, size: 30 })
    const plan = makePlan(group([keep, place, twin]), choice({ keep: keep.id, place: place.id, name: 'keep', adopt: true }), roots)!
    expect(plan.lines[2]).toBe('휴지통으로 (되살릴 수 있음): b.mp4 (20 B), B.mkv (30 B)')
    // 데려오지 않으면 둘 다 자막을 버린다
    const no = makePlan(group([keep, place, twin]), choice({ keep: keep.id, place: place.id, name: 'keep', adopt: false }), roots)!
    expect(no.lines[1]).toBe('휴지통으로 (되살릴 수 있음): b.mp4 (20 B, 자막 1개), B.mkv (30 B, 자막 1개)')
  })

  it('남길 파일이 자리 파일이면 데려오기는 없다', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', size: 10 })
    const other = file('b.mp4', { root: 'e1', dir: 'y', subs: 3, size: 20 })
    const plan = makePlan(group([keep, other]), choice({ keep: keep.id, place: keep.id, adopt: true }), roots)!
    expect(plan.lines).toEqual(['남길 파일은 그대로 둡니다', '휴지통으로 (되살릴 수 있음): b.mp4 (20 B, 자막 3개)'])
  })
})

describe('정리 계획: 토렌트 폴더', () => {
  const plan = (keep: VideoFile, place: VideoFile, others: VideoFile[], c: Partial<DupChoice> = {}) =>
    makePlan(group([keep, ...others, ...(place === keep ? [] : [place])]), choice({ keep: keep.id, place: place.id, name: 'keep', ...c }), roots)!

  it('지우는 파일이 토렌트 폴더에 있으면', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x' })
    expect(plan(keep, keep, [file('b.mp4', { torrent: true })]).torrent).toBe(true)
    expect(plan(keep, keep, [file('b.mp4', { torrent: false })]).torrent).toBe(false)
  })

  it('남길 파일이 토렌트 폴더에 있으면 이름도 자리도 그대로 둘 때만 괜찮다', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', torrent: true })
    expect(plan(keep, keep, [file('b.mp4')]).torrent).toBe(false)
    // 평점으로 이름이 바뀜
    expect(plan(keep, keep, [file('b.mp4')], { rating: 1 }).torrent).toBe(true)
    // 옮김
    expect(plan(keep, file('c.mp4', { root: 'e1', dir: 'y' }), []).torrent).toBe(true)
  })

  it('같은 폴더의 다른 파일 자리: 남길 파일은 이름이 그대로면 손대지 않는다. 휴지통으로 가는 토렌트 폴더 파일이 있으면 주의', () => {
    const keep = file('a.mp4', { root: 'e1', dir: 'x', torrent: true })
    // 토렌트 표시가 없는 자리 파일 (실제 목록에서는 같은 폴더면 표시도 같다: 아래)
    const same = file('c.mp4', { root: 'e1', dir: 'x' })
    const p = plan(keep, same, [])
    expect(p.lines[0]).toBe('남길 파일은 그대로 둡니다')
    expect(p.torrent).toBe(false)
    // 대소문자만 다른 같은 폴더 (Windows)
    expect(plan(keep, file('c.mp4', { root: 'e1', dir: 'X' }), []).torrent).toBe(false)
    // 실제 목록: 토렌트 표시는 qBittorrent 저장 폴더 안인지를 경로로 정하므로 같은 폴더의 자리 파일도 토렌트 폴더 파일이다. 그 파일이 휴지통으로 가니 주의
    expect(plan(keep, file('c.mp4', { root: 'e1', dir: 'x', torrent: true }), []).torrent).toBe(true)
    // 자리 파일이 아닌 같은 폴더의 다른 토렌트 파일이 휴지통으로
    expect(plan(keep, same, [file('d.mp4', { root: 'e1', dir: 'x', torrent: true })]).torrent).toBe(true)
    // 이름이 바뀌면 (자리 파일 이름 / 평점)
    expect(plan(keep, same, [], { name: 'place' }).torrent).toBe(true)
    expect(plan(keep, same, [], { rating: 2 }).torrent).toBe(true)
  })
})

describe('정리 확인 창의 글', () => {
  const keep = file('SSIS-001.mp4', { root: 'e1', dir: 'x', size: 3 * GB })
  const other = file('SSIS-001 (1).mp4', { root: 'e1', dir: 'y', size: GB })
  const head = ['이렇게 정리할까요?', '', '남길 파일: SSIS-001.mp4 (3.00 GB)', '· 남길 파일은 그대로 둡니다', '· 휴지통으로 (되살릴 수 있음): SSIS-001 (1).mp4 (1.00 GB)']
  const SIMILAR = '주의: 크기가 다른 "비슷한" 영상입니다. 장면과 길이를 비교해 같은 영상인지 확인했는지 한 번 더 보세요.'
  const SERIES = '주의: 이름이 연번입니다 (1편·2편일 수 있음). 같은 영상인지 확인했는지 한 번 더 보세요.'
  const TORRENT = '주의: qBittorrent 저장 폴더의 파일을 옮기거나 지우거나 이름을 바꿉니다. 공유 중이면 qBittorrent에서 파일 없음 오류가 납니다.'
  const text = (g: Partial<DupGroup>, files: VideoFile[] = [keep, other]) => {
    const grp = group(files, g)
    return dedupeConfirmText(grp, makePlan(grp, choice({ keep: keep.id, place: keep.id }), roots)!)
  }

  it('계획의 글을 · 줄로', () => {
    expect(text({})).toBe(head.join('\n'))
  })

  it('길이가 2초 넘게 다르면 두 길이를 나란히 알린다 (남길 파일이 더 짧으면 본편을 버리는지 묻는다)', () => {
    const withLength = (a: number | null, b: number | null, sizes: [number, number] = [GB, GB]) => {
      const k = file('ad.mp4', { root: 'e1', dir: 'x', size: sizes[0], duration: a })
      const o = file('SSIS-001.mp4', { root: 'e1', dir: 'x', size: sizes[1], duration: b })
      const grp = group([k, o])
      return dedupeConfirmText(grp, makePlan(grp, choice({ keep: k.id, place: k.id }), roots)!)
        .split('\n')
        .filter((l) => l.startsWith('주의'))
    }
    expect(withLength(11, 7300)).toEqual([
      '주의: 남길 파일이 더 짧습니다 (남길 파일 0:11 ↔ 휴지통으로 2:01:40). 광고·예고편이나 잘린 파일을 남기고 본편을 버리는 것은 아닌지 재생해 확인하세요.',
    ])
    expect(withLength(7300, 11)).toEqual(['주의: 길이가 다릅니다 (남길 파일 2:01:40 ↔ 휴지통으로 0:11). 같은 영상인지 한 번 더 보세요.'])
    expect(withLength(7300, 7302)).toEqual([])
    // 길이를 모르면 크기로 본다
    const UNKNOWN = '주의: 길이를 모르는 파일이 있고 크기가 크게 다릅니다. 광고·예고편이나 잘린 파일을 남기는 것은 아닌지 재생해 확인하세요.'
    expect(withLength(11, null, [2e6, 5 * GB])).toEqual([UNKNOWN])
    expect(withLength(null, null, [2e6, 5 * GB])).toEqual([UNKNOWN])
    // 한쪽 길이만 알고 크기가 다르면 견주지 못했다고 알린다 (정보를 먼저 읽은 잘린 파일이 기본값일 수 있다)
    const UNREAD = '주의: 길이를 아직 모르는 파일이 있어 견주지 못했습니다. 잘린 파일을 남기는 것은 아닌지 재생해 확인하세요.'
    expect(withLength(1200, null, [GB, 5 * GB])).toEqual([UNREAD])
    expect(withLength(null, 7300, [GB, 5 * GB])).toEqual([UNREAD])
    expect(withLength(1200, null)).toEqual([])
    expect(withLength(null, null, [GB, 5 * GB])).toEqual([])
  })

  /** keep을 place 자리에 두는 확인 글 */
  const moveText = (k: VideoFile, place: VideoFile, c: Partial<DupChoice> = {}) => {
    const grp = group([k, place])
    return dedupeConfirmText(grp, makePlan(grp, choice({ keep: k.id, place: place.id, name: 'keep', ...c }), roots)!)
  }

  it('일련번호가 한쪽에만 있고 드라이브 문자가 같으면 옮긴다고 적는다 (복사·비교 글이 아니다)', () => {
    expect(moveText(keep, file('SSIS-001 (1).mp4', { root: 'e3', dir: 'y', size: GB }))).toBe(
      [
        '이렇게 정리할까요?',
        '',
        '남길 파일: SSIS-001.mp4 (3.00 GB)',
        '· 남길 파일을 E3 › y(으)로 옮겨 "SSIS-001.mp4"(으)로 둡니다',
        '· 휴지통으로 (되살릴 수 있음): SSIS-001 (1).mp4 (1.00 GB)',
      ].join('\n'),
    )
  })

  it('대소문자만 다른 같은 폴더(Windows)는 옮긴다고 적지 않는다', () => {
    const upper = file('SSIS-001 (1).mp4', { root: 'e1', dir: 'X', size: GB })
    expect(moveText(keep, upper)).toBe(head.join('\n'))
    expect(moveText(keep, upper, { name: 'place' })).toBe(
      [
        '이렇게 정리할까요?',
        '',
        '남길 파일: SSIS-001.mp4 (3.00 GB)',
        '· 남길 파일은 그 폴더에서 이름만 "SSIS-001 (1).mp4"(으)로 바꿉니다',
        '· 휴지통으로 (되살릴 수 있음): SSIS-001 (1).mp4 (1.00 GB)',
      ].join('\n'),
    )
  })

  it('비슷함·연번 이름 주의 (둘 다면 비슷함만)', () => {
    expect(text({ nocode: 'similar', code: '' })).toBe([...head, '', SIMILAR].join('\n'))
    expect(text({ nocode: 'same', code: '', series: true })).toBe([...head, '', SERIES].join('\n'))
    expect(text({ nocode: 'similar', code: '', series: true })).toBe([...head, '', SIMILAR].join('\n'))
    expect(text({ nocode: 'same', code: '', series: false })).toBe(head.join('\n'))
  })

  it('토렌트 폴더 주의는 맨 뒤', () => {
    const seeding = file('SSIS-001 (1).mp4', { root: 'e1', dir: 'y', size: GB, torrent: true })
    expect(text({}, [keep, seeding])).toBe([...head, '', TORRENT].join('\n'))
    expect(text({ nocode: 'similar', code: '' }, [keep, seeding])).toBe([...head, '', SIMILAR, '', TORRENT].join('\n'))
  })

  it('토렌트 폴더의 남길 파일을 같은 폴더의 다른 파일 자리에 이름 그대로 두면 남길 파일 때문에는 주의하지 않는다 (자리 파일이 토렌트 폴더 파일이면 주의)', () => {
    const seed = file('SSIS-001.mp4', { root: 'e1', dir: 'x', size: 3 * GB, torrent: true })
    const plain = file('SSIS-001 (1).mp4', { root: 'e1', dir: 'x', size: GB })
    expect(moveText(seed, plain)).toBe(head.join('\n'))
    expect(moveText(seed, { ...plain, torrent: true })).toBe([...head, '', TORRENT].join('\n'))
  })
})

describe('정리를 마친 알림 / 되돌리기 확인 창의 글', () => {
  const result = (p: Partial<DedupeResult> = {}): DedupeResult => ({ name: 'SSIS-001.mp4', trashed: 0, moved: false, copied: false, warnings: [], ...p })
  const entry = (p: Partial<DedupeEntry> = {}): DedupeEntry => ({
    id: 'd1',
    at: 1,
    code: 'SSIS-001',
    from: ['e1', 'x\\SSIS-001.mp4'],
    to: ['e1', 'y\\SSIS-001ㅁㅁ.mp4'],
    subs: [],
    trashed: ['E:\\Videos\\y\\SSIS-001 (1).mp4'],
    copied: false,
    undone: false,
    ...p,
  })

  it('알림: 남은 파일 이름, 휴지통으로 보낸 수와 첫 경고만', () => {
    expect(dedupeDoneText(result())).toBe('정리했습니다: SSIS-001.mp4')
    expect(dedupeDoneText(result({ trashed: 2 }))).toBe('정리했습니다: SSIS-001.mp4 · 휴지통 2개')
    expect(dedupeDoneText(result({ warnings: ['자막 1개를 옮기지 못했습니다', '다른 경고'] }))).toBe('정리했습니다: SSIS-001.mp4 · 자막 1개를 옮기지 못했습니다')
    expect(dedupeDoneText(result({ trashed: 3, warnings: ['경고'] }))).toBe('정리했습니다: SSIS-001.mp4 · 휴지통 3개 · 경고')
  })

  it('되돌리기 확인: 남긴 파일 이름 → 원래 경로, 먼저 되돌리고 그다음 휴지통에서 복원하는 순서를 알린다', () => {
    expect(undoDedupeConfirmText(entry())).toBe(
      [
        '남긴 파일을 원래 자리로 되돌릴까요?',
        '',
        'SSIS-001ㅁㅁ.mp4 → x\\SSIS-001.mp4',
        '',
        '순서: 이 되돌리기를 먼저 하고, 그다음에 휴지통으로 보낸 1개를 윈도우 휴지통에서 "복원"하세요.',
        '(먼저 복원하면 같은 이름 때문에 탐색기가 덮어쓸지 묻습니다. 그때 "바꾸기"를 고르면 남긴 파일이 사라집니다)',
      ].join('\n'),
    )
    expect(undoDedupeConfirmText(entry({ trashed: ['a', 'b', 'c'] }))).toContain('휴지통으로 보낸 3개를')
    // 맨 위 폴더의 파일은 경로가 곧 이름
    expect(undoDedupeConfirmText(entry({ to: ['e1', 'SSIS-001.mp4'], from: ['e1', 'old\\SSIS-001.mp4'] }))).toContain('\n\nSSIS-001.mp4 → old\\SSIS-001.mp4\n\n')
  })
})

describe('정리할 수 없는 까닭', () => {
  const online = (f: VideoFile) => f.root !== 'o1' && f.root !== 'o2'
  const a = file('SSIS-001.mp4', { root: 'e1', dir: 'x' })
  const b = file('SSIS-001 (1).mp4', { root: 'e1', dir: 'y' })
  const reason = (g: Partial<DupGroup>, files: VideoFile[], keep: VideoFile | null) => dedupeBlockedReason(group(files, g), keep, roots, online)

  it('고를 수 있고 막힌 것이 없으면 null', () => {
    expect(reason({}, [a, b], a)).toBeNull()
  })

  it('연결 안 된 드라이브가 있으면 그 이름(중복 없이)을 알린다 (가장 먼저 본다)', () => {
    const off1 = file('x.mp4', { root: 'o1' })
    const off2 = file('y.mp4', { root: 'o1' })
    const off3 = file('z.mp4', { root: 'o2' })
    expect(reason({}, [a, off1], a)).toBe('Off1을(를) 연결하면 정리할 수 있습니다')
    expect(reason({}, [a, off1, off2, off3], null)).toBe('Off1, Off2을(를) 연결하면 정리할 수 있습니다')
    // DVD가 있어도 연결이 먼저
    expect(reason({}, [file('dvd', { root: 'o1', dvd: true }), a], a)).toBe('Off1을(를) 연결하면 정리할 수 있습니다')
  })

  it('목록에 없는 영상 폴더는 이름이 비어 보인다 (지금 동작)', () => {
    expect(reason({}, [a, file('q.mp4', { root: 'nope' })], a)).toBeNull()
    expect(dedupeBlockedReason(group([a, b]), a, roots, () => false)).toBe('My Book (E:)을(를) 연결하면 정리할 수 있습니다')
    expect(dedupeBlockedReason(group([a, file('q.mp4', { root: 'nope' })]), a, roots, (f) => f.root !== 'nope')).toBe('을(를) 연결하면 정리할 수 있습니다')
  })

  it('DVD 폴더가 든 묶음은 탐색기에서 직접', () => {
    expect(reason({}, [a, file('DVD1', { root: 'e1', dvd: true })], a)).toBe('DVD 폴더가 든 묶음은 탐색기에서 직접 정리하세요')
  })

  it('남길 파일을 못 골랐으면 묶음 종류마다 다른 글', () => {
    expect(reason({ editions: true }, [a, b], null)).toBe('판이 다릅니다. 남길 파일을 고르거나 중복 아님으로 두세요')
    expect(reason({ nocode: 'similar', code: '' }, [a, b], null)).toBe('크기가 다른 비슷한 영상입니다. 장면·길이·해상도를 비교해 남길 파일을 고르거나 중복 아님으로 두세요')
    expect(reason({ nocode: 'same', code: '', noDefault: true }, [a, b], null)).toBe(
      '이름이 연번입니다 (1편·2편일 수 있음). 장면을 비교해 남길 파일을 고르거나 중복 아님으로 두세요',
    )
    const LENGTH = '짧은 쪽이 광고·예고편이거나 잘린 파일일 수 있으니 재생해 보고 남길 파일을 고르세요'
    const ad = file('ad.mp4', { root: 'e1', size: 2e6, duration: 11 })
    const main = file('SSIS-001.mp4', { root: 'e1', size: 5 * GB, duration: 7300 })
    expect(reason({}, [ad, main], null)).toBe(`길이가 크게 다릅니다 (0:11 ↔ 2:01:40). ${LENGTH}`)
    expect(reason({ editions: true }, [ad, main], null)).toBe(`판과 길이가 크게 다릅니다 (0:11 ↔ 2:01:40). ${LENGTH}`)
    expect(reason({}, [ad, { ...main, duration: null }], null)).toBe(`길이가 크게 다릅니다 (길이를 아직 모르지만 크기가 크게 다름). ${LENGTH}`)
    // 본편끼리는 길이가 비슷하고 길이를 모르는 작은 파일 때문에 걸렸으면 그 길이를 크게 다르다고 적지 않는다
    expect(reason({}, [main, { ...main, duration: 7301 }, { ...ad, duration: null }], null)).toBe(`길이가 크게 다릅니다 (길이를 아직 모르지만 크기가 크게 다름). ${LENGTH}`)
    // 직접 고르면 정리할 수 있다
    expect(reason({}, [ad, main], main)).toBeNull()
  })
})
