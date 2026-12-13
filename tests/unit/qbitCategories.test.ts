// 분류 설정은 가짜 파일만 읽고, 보호 판단은 기존 파일 작업 길에서 확인한다.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseQbitCategories, readQbitInfo, saveChecker, type QbitPaths } from '../../src/main/videos/qbit'
import { qbitLine } from '../../src/renderer/src/spaceView'
import { setup, touch } from './moveFixture'
import { cleanTmp, tmpDir } from './tmp'
import { fakeTrash } from './videoFixture'

afterAll(cleanTmp)

describe('qBittorrent 분류별 저장 폴더 읽기', () => {
  it('절대·상대·상위 분류 상속·대소문자 중복·UNC를 처리한다', () => {
    const p = path.win32
    const base = p.resolve('tests/.tmp/default')
    const other = p.resolve('tests/.tmp/category')
    const unc = '\\\\test-server\\share'
    const dirs = parseQbitCategories(
      JSON.stringify({
        outside: { save_path: other },
        'outside/child': { save_path: '' },
        relative: { save_path: '../relative' },
        duplicate: { save_path: other.toUpperCase() },
        network: { save_path: unc },
      }),
      base,
      p,
    )
    expect(dirs.map((dir) => dir.toLowerCase())).toEqual([other, p.join(other, 'child'), p.resolve(base, '../relative'), p.normalize(unc)].map((dir) => dir.toLowerCase()))
    const check = saveChecker({ save: base, categories: dirs, temp: null }, p)
    expect(check(p.join(other.toUpperCase(), 'clip.mp4'))).toBe(true)
    expect(check(p.join(unc, 'clip.mp4'))).toBe(true)
    expect(check(p.join(`${other}2`, 'clip.mp4'))).toBe(false)
  })

  it('기본 폴더를 몰라도 절대 분류 폴더는 남기고 상대 경로를 현재 작업 폴더로 추정하지 않는다', () => {
    const dir = path.resolve('tests/.tmp/qbit-category')
    expect(parseQbitCategories(JSON.stringify({ a: { save_path: dir }, b: { save_path: 'relative' }, 'a/child': {} }), null)).toEqual([dir, path.join(dir, 'child')])
    expect(() => parseQbitCategories('[]', null)).toThrow()
    expect(() => parseQbitCategories('{"a":{"save_path":123}}', null)).toThrow()
  })

  it('설정 두 파일을 읽기만 하며 분류 폴더와 표시 글을 돌려준다', () => {
    const dir = tmpDir('qbit-categories-')
    const base = path.join(dir, 'default')
    const category = path.join(dir, 'category')
    const texts = new Map([
      [path.join(dir, 'qBittorrent', 'qBittorrent.ini'), `Session\\DefaultSavePath=${base.replace(/\\/g, '\\\\')}`],
      [path.join(dir, 'qBittorrent', 'categories.json'), JSON.stringify({ a: { save_path: category } })],
    ])
    const reads: string[] = []
    const info = readQbitInfo(dir, (file) => {
      reads.push(file)
      return texts.get(file)!
    })
    expect(reads).toEqual([...texts.keys()])
    expect(info).toMatchObject({ save: base, categories: [category], categoryError: null })
    expect(qbitLine(info)).toMatchObject({ ok: true, effect: null })
    expect(qbitLine(info).text).toContain(`분류별 저장 폴더 1개: ${category}`)
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('분류 설정이 깨져도 기본·받는 중 보호를 남기고 실패를 화면에 알린다', () => {
    const info = readQbitInfo(path.resolve('tests/.tmp/qbit'), (file) =>
      file.endsWith('.ini') ? 'Session\\DefaultSavePath=default\nSession\\TempPathEnabled=true\nSession\\TempPath=down' : '{broken',
    )
    expect(info).toMatchObject({ state: 'read', save: 'default', temp: 'down', categories: [] })
    expect(qbitLine(info).ok).toBe(false)
    expect(qbitLine(info).effect).toContain('기본 저장 폴더·받는 중 폴더 보호는 유지')
  })
})

describe('분류 폴더 보호와 기존 추가 확인 설정', () => {
  it.each(['move', 'trash'] as const)('%s는 실행 때 분류 보호를 다시 보고 설정 끔만 추가 확인을 생략한다', async (operation) => {
    const qbit: QbitPaths = { save: null, temp: null, categories: [] }
    let confirm = true
    const t = await setup(
      `category-${operation}`,
      (lib) => {
        qbit.save = path.join(lib, 'default')
        touch(lib, 'category/SSIS-001.mp4')
        touch(lib, 'category2/SSIS-002.mp4')
      },
      { qbit, qbitConfirm: () => confirm },
    )
    try {
      const file = t.at('category/SSIS-001.mp4')
      expect(file.torrent).toBe(false)
      qbit.categories = [path.join(t.lib, 'category')]
      expect(t.at('category/SSIS-001.mp4').torrent).toBe(true)
      expect(t.at('category2/SSIS-002.mp4').torrent).toBe(false)
      expect(t.svc.movePlan({ ids: [file.id], root: 'r1', dir: 'done' }).items[0].torrent).toBe(true)
      const bin = fakeTrash(t.dir)
      const run = async () => (operation === 'move' ? t.svc.move({ ids: [file.id], root: 'r1', dir: 'done' }) : t.svc.trash({ ids: [file.id] }, bin.trashItem))
      const blocked = await run()
      expect(blocked.failed[0].reason).toContain('qBittorrent 저장 폴더의 파일입니다')
      expect(fs.existsSync(path.join(t.lib, file.rel))).toBe(true)
      confirm = false
      expect((await run()).failed).toEqual([])
      expect(fs.existsSync(path.join(t.lib, file.rel))).toBe(false)
      expect(fs.existsSync(path.join(t.lib, 'category2', 'SSIS-002.mp4'))).toBe(true)
    } finally {
      await t.close()
    }
  })
})
