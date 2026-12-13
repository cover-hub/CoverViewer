// 직접 고친 번역 제목(how 4): "번역 지우기"에서 남기고, JSON 사본(manual-titles.json)으로 titles.db가 사라져도 되살린다.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { koTitleQuery } from '@shared/titleKo'
import { BACKUP_FILES, DATA } from '../../src/main/dataFiles'
import { cleanManualTitles, TitleStore, TITLES_SCHEMA, type ManualTitles } from '../../src/main/translate/store'
import { cleanTmp, tmpDir } from './tmp'

afterAll(cleanTmp)
afterEach(() => vi.restoreAllMocks())

/** 검색이 쓰는 한글 제목 색인(ko_fts)으로 찾은 품번 (store가 쓴 뒤 다른 연결로 읽는다 = 검색 워커와 같다) */
function searchKo(file: string, word: string): string[] {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare('SELECT k.code FROM ko_title k WHERE k.id IN (SELECT rowid FROM ko_fts WHERE ko_fts MATCH ?) ORDER BY k.code').all(koTitleQuery([word])) as {
      code: string
    }[]
    return rows.map((r) => r.code)
  } finally {
    db.close()
  }
}

/** ko_fts가 ko_title과 어긋나지 않았는지 (어긋나면 예외) */
function checkFts(file: string): void {
  const db = new DatabaseSync(file)
  try {
    db.exec("INSERT INTO ko_fts(ko_fts, rank) VALUES ('integrity-check', 1)")
  } finally {
    db.close()
  }
}

function setup() {
  const dir = tmpDir('manual-titles-')
  const file = path.join(dir, 'titles.db')
  const manualFile = path.join(dir, DATA.manualTitles)
  const readManual = (): ManualTitles => JSON.parse(fs.readFileSync(manualFile, 'utf8')) as ManualTitles
  return { dir, file, manualFile, readManual }
}

const fill = (store: TitleStore) => {
  store.put({ code: 'AAA-001', h: 11, ko: '남편이 모르는 비밀', how: 4 })
  store.put({ code: 'AAA-002', h: 22, ko: '여름의 추억', how: 1 })
  store.put({ code: 'AAA-003', h: 33, ko: '여름 휴가의 비밀', how: 1 })
  store.put({ code: 'AAA-004', h: 44, ko: null, how: 3 })
  store.put({ code: 'series:7', h: 55, ko: '비밀 시리즈', how: 1 })
  store.flush()
}

describe('번역 지우기와 직접 고친 제목', () => {
  it('직접 고친 제목(how 4)은 남기고 나머지만 지운다. 한글 검색은 남은 제목을 계속 찾는다', () => {
    const { file, manualFile } = setup()
    const store = new TitleStore(file, manualFile)
    try {
      fill(store)
      expect(searchKo(file, '비밀')).toEqual(['AAA-001', 'AAA-003', 'series:7'])
      store.clear()
      expect(store.count()).toBe(1)
      expect(store.get('AAA-001')).toMatchObject({ ko: '남편이 모르는 비밀', how: 4, h: 11 })
      for (const code of ['AAA-002', 'AAA-003', 'AAA-004', 'series:7']) expect(store.get(code)).toBeNull()
      // 지운 제목은 색인에서도 빠지고, 남긴 제목은 그대로 찾는다
      expect(searchKo(file, '비밀')).toEqual(['AAA-001'])
      expect(searchKo(file, '여름')).toEqual([])
      checkFts(file)
      // 지운 뒤에도 트리거가 살아 있어 새 번역·고치기가 색인에 들어간다
      store.put({ code: 'AAA-005', h: 66, ko: '비밀의 정원', how: 1 })
      store.put({ code: 'AAA-001', h: 11, ko: '아무도 모르는 이야기', how: 4 })
      store.flush()
      expect(searchKo(file, '비밀')).toEqual(['AAA-005'])
      expect(searchKo(file, '이야기')).toEqual(['AAA-001'])
      checkFts(file)
    } finally {
      store.close()
    }
  })

  it('아직 쓰지 않은(쓰기 대기 중인) 직접 고친 제목도 남긴다', () => {
    const { file, manualFile, readManual } = setup()
    const store = new TitleStore(file, manualFile)
    try {
      store.put({ code: 'AAA-002', h: 22, ko: '여름의 추억', how: 1 })
      store.put({ code: 'AAA-001', h: 11, ko: '직접 쓴 제목', how: 4 })
      store.clear()
      expect(store.get('AAA-002')).toBeNull()
      expect(store.get('AAA-001')?.ko).toBe('직접 쓴 제목')
      expect(searchKo(file, '직접')).toEqual(['AAA-001'])
      expect(readManual()['AAA-001'].ko).toBe('직접 쓴 제목')
    } finally {
      store.close()
    }
  })

  it('지워도 사본은 그대로고, 사본이 없는 저장소(manualFile 없음)도 같게 지운다', () => {
    const a = setup()
    const withCopy = new TitleStore(a.file, a.manualFile)
    try {
      fill(withCopy)
      const before = fs.readFileSync(a.manualFile, 'utf8')
      withCopy.clear()
      expect(fs.readFileSync(a.manualFile, 'utf8')).toBe(before)
    } finally {
      withCopy.close()
    }
    const b = setup()
    const plain = new TitleStore(b.file)
    try {
      fill(plain)
      plain.clear()
      expect(plain.count()).toBe(1)
      expect(fs.existsSync(b.manualFile)).toBe(false)
    } finally {
      plain.close()
    }
  })
})

describe('직접 고친 제목의 사본 (manual-titles.json)', () => {
  it('고치면 {품번: {ko, h, at}}로 쓰고, 모델 번역은 넣지 않는다. 하루 백업 대상이다', () => {
    const { file, manualFile, readManual } = setup()
    expect(BACKUP_FILES).toContain(DATA.manualTitles)
    const store = new TitleStore(file, manualFile)
    try {
      fill(store)
      const m = readManual()
      expect(Object.keys(m)).toEqual(['AAA-001'])
      expect(m['AAA-001']).toMatchObject({ ko: '남편이 모르는 비밀', h: 11 })
      expect(Number.isFinite(m['AAA-001'].at)).toBe(true)
      // DB의 at과 같은 값이다 (켤 때 둘 중 새것을 가리는 기준)
      const db = new DatabaseSync(file, { readOnly: true })
      try {
        expect((db.prepare('SELECT at FROM ko_title WHERE code = ?').get('AAA-001') as { at: number }).at).toBe(m['AAA-001'].at)
      } finally {
        db.close()
      }
      // 다시 고치면 바뀐다
      store.put({ code: 'AAA-001', h: 11, ko: '고쳐 쓴 제목', how: 4 })
      store.flush()
      expect(readManual()['AAA-001'].ko).toBe('고쳐 쓴 제목')
    } finally {
      store.close()
    }
  })

  it('고친 제목을 모델 번역이 덮으면(다시 번역) 사본에서도 뺀다', () => {
    const { file, manualFile, readManual } = setup()
    const store = new TitleStore(file, manualFile)
    try {
      fill(store)
      store.put({ code: 'AAA-001', h: 11, ko: '다시 번역한 제목', how: 1 })
      store.flush()
      expect(readManual()).toEqual({})
    } finally {
      store.close()
    }
    // 다시 켜도 되살아나지 않는다
    const again = new TitleStore(file, manualFile)
    try {
      expect(again.get('AAA-001')).toMatchObject({ ko: '다시 번역한 제목', how: 1 })
      expect(readManual()).toEqual({})
    } finally {
      again.close()
    }
  })

  it('끄면(close) 쓰기 대기 중인 사본도 내린다', () => {
    const { file, manualFile, readManual } = setup()
    const store = new TitleStore(file, manualFile)
    store.put({ code: 'AAA-001', h: 11, ko: '제목', how: 4 })
    store.close()
    expect(readManual()['AAA-001']).toMatchObject({ ko: '제목', h: 11 })
  })

  it('사본이 생기기 전에 고친 제목(DB에만 있음)은 켤 때 사본에 적는다', () => {
    const { file, manualFile, readManual } = setup()
    const old = new TitleStore(file) // 예전 판: 사본 없이 씀
    fill(old)
    old.close()
    expect(fs.existsSync(manualFile)).toBe(false)
    const store = new TitleStore(file, manualFile)
    try {
      expect(Object.keys(readManual())).toEqual(['AAA-001'])
    } finally {
      store.close()
    }
  })

  it('사본 파일을 읽을 때 모양이 틀린 항목은 버린다', () => {
    expect(
      cleanManualTitles({
        'A-1': { ko: ' 제목 ', h: 5, at: 1 },
        'A-2': { ko: '   ', h: 5, at: 1 },
        'A-3': { ko: '해시 없음', at: 1 },
        'A-4': { ko: '시각 없음', h: 5 },
        'A-5': 'x',
        'A-6': null,
        'A-7': { ko: 'h가 소수', h: 1.5, at: 1 },
      }),
    ).toEqual({ 'A-1': { ko: '제목', h: 5, at: 1 } })
    expect(cleanManualTitles(null)).toEqual({})
    expect(cleanManualTitles([])).toEqual({})
  })
})

describe('한글 제목 색인 (ko_fts)', () => {
  it('제목을 고쳐도 옛 제목과 겹치는 낱말로 계속 찾아지고 색인이 어긋나지 않는다', () => {
    const { file, manualFile } = setup()
    const store = new TitleStore(file, manualFile)
    try {
      store.put({ code: 'AAA-001', h: 11, ko: '남편 몰래 비밀 여행', how: 1 })
      store.flush()
      // 모델 번역을 직접 고친 제목으로 (비밀·여행은 그대로 겹친다), 그다음 다시 번역
      store.put({ code: 'AAA-001', h: 11, ko: '아내의 비밀 여행', how: 4 })
      store.flush()
      expect(searchKo(file, '비밀')).toEqual(['AAA-001'])
      expect(searchKo(file, '남편')).toEqual([])
      checkFts(file)
      store.put({ code: 'AAA-001', h: 11, ko: '비밀 여행 다시 번역', how: 1 })
      store.flush()
      expect(searchKo(file, '여행')).toEqual(['AAA-001'])
      expect(searchKo(file, '아내의')).toEqual([])
      checkFts(file)
    } finally {
      store.close()
    }
  })

  it('고칠 때 트리거가 둘이던 예전 titles.db를 열면 하나로 바꾸고 색인을 다시 만든다', () => {
    const { file, manualFile } = setup()
    const legacy = new DatabaseSync(file)
    legacy.exec(
      TITLES_SCHEMA.replace(/CREATE TRIGGER IF NOT EXISTS ko_title_au [\s\S]*?END;\n/, '') +
        `CREATE TRIGGER IF NOT EXISTS ko_title_au_old AFTER UPDATE OF ko ON ko_title WHEN old.ko IS NOT NULL BEGIN
           INSERT INTO ko_fts(ko_fts, rowid, ko) VALUES ('delete', old.id, old.ko);
         END;
         CREATE TRIGGER IF NOT EXISTS ko_title_au_new AFTER UPDATE OF ko ON ko_title WHEN new.ko IS NOT NULL BEGIN
           INSERT INTO ko_fts(rowid, ko) VALUES (new.id, new.ko);
         END;`,
    )
    legacy.exec(`INSERT INTO ko_title(code, h, ko, how, at) VALUES ('AAA-001', 11, '남편 비밀 여행', 1, 1)`)
    // 예전 트리거로 고치면 겹치는 낱말(비밀)이 색인에서 빠진다
    legacy.exec(`UPDATE ko_title SET ko = '아내의 비밀 여행' WHERE code = 'AAA-001'`)
    legacy.close()
    expect(searchKo(file, '비밀')).toEqual([])

    const store = new TitleStore(file, manualFile)
    try {
      expect(searchKo(file, '비밀')).toEqual(['AAA-001'])
      checkFts(file)
      const db = new DatabaseSync(file, { readOnly: true })
      try {
        const names = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all() as { name: string }[]).map((r) => r.name)
        expect(names).toEqual(['ko_title_ad', 'ko_title_ai', 'ko_title_au'])
      } finally {
        db.close()
      }
    } finally {
      store.close()
    }
  })
})

describe('titles.db가 없거나 깨졌을 때 되살리기', () => {
  it('titles.db를 지우고 다시 열면 직접 고친 제목만 되살아나고 검색도 된다', () => {
    const { file, manualFile } = setup()
    const a = new TitleStore(file, manualFile)
    fill(a)
    a.close()
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(file + ext, { force: true })

    const b = new TitleStore(file, manualFile)
    try {
      expect(b.count()).toBe(1)
      // 원제 해시(h)도 함께 돌아온다 (검색 워커가 h로 원제가 바뀌었는지 본다)
      expect(b.get('AAA-001')).toMatchObject({ code: 'AAA-001', ko: '남편이 모르는 비밀', how: 4, h: 11 })
      expect(b.get('AAA-002')).toBeNull()
      expect(b.byHash(11)).toEqual({ ko: '남편이 모르는 비밀', how: 4 })
      expect(searchKo(file, '남편이')).toEqual(['AAA-001'])
      checkFts(file)
    } finally {
      b.close()
    }
  })

  it('깨진 titles.db는 옆에 남기고 새로 만든 뒤 직접 고친 제목을 되살린다', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { dir, file, manualFile } = setup()
    const a = new TitleStore(file, manualFile)
    fill(a)
    a.close()
    const garbage = Buffer.alloc(8192, 0x5a)
    fs.writeFileSync(file, garbage)

    const b = new TitleStore(file, manualFile)
    try {
      expect(b.count()).toBe(1)
      expect(b.get('AAA-001')).toMatchObject({ ko: '남편이 모르는 비밀', how: 4, h: 11 })
      expect(searchKo(file, '남편이')).toEqual(['AAA-001'])
    } finally {
      b.close()
    }
    const broken = fs.readdirSync(dir).filter((f) => /^titles\.db\.broken-\d+$/.test(f))
    expect(broken).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, broken[0]))).toEqual(garbage)
  })

  it('DB와 사본이 다르면 at이 새것이 이긴다 (같으면 DB)', () => {
    const { file, manualFile, readManual } = setup()
    const a = new TitleStore(file, manualFile)
    a.put({ code: 'AAA-001', h: 11, ko: 'DB가 새것', how: 4 })
    a.put({ code: 'AAA-002', h: 22, ko: 'DB가 옛것', how: 4 })
    a.put({ code: 'AAA-003', h: 33, ko: '같은 제목', how: 4 })
    a.close()
    const saved = readManual()
    const db = new DatabaseSync(file)
    const at = (code: string) => (db.prepare('SELECT at FROM ko_title WHERE code = ?').get(code) as { at: number }).at
    // 001: DB가 더 새것, 002: 사본이 더 새것
    const next: ManualTitles = {
      ...saved,
      'AAA-001': { ko: '사본이 옛것', h: 11, at: at('AAA-001') - 1000 },
      'AAA-002': { ko: '사본이 새것', h: 22, at: at('AAA-002') + 1000 },
    }
    db.close()
    fs.writeFileSync(manualFile, JSON.stringify(next))

    const b = new TitleStore(file, manualFile)
    try {
      expect(b.get('AAA-001')?.ko).toBe('DB가 새것')
      expect(b.get('AAA-002')?.ko).toBe('사본이 새것')
      expect(b.get('AAA-003')?.ko).toBe('같은 제목')
      // 사본도 맞춰 둔다
      const m = readManual()
      expect(m['AAA-001'].ko).toBe('DB가 새것')
      expect(m['AAA-002'].ko).toBe('사본이 새것')
    } finally {
      b.close()
    }
  })

  it('사본보다 새로 번역된 DB 줄(how 4 아님)은 덮지 않고, 더 새 사본은 덮는다', () => {
    const { file, manualFile, readManual } = setup()
    const a = new TitleStore(file)
    fs.mkdirSync(path.dirname(manualFile), { recursive: true })
    a.put({ code: 'AAA-001', h: 11, ko: '모델이 나중에 번역', how: 1 })
    a.put({ code: 'AAA-002', h: 22, ko: '모델 번역', how: 1 })
    a.close()
    const now = Date.now()
    fs.writeFileSync(
      manualFile,
      JSON.stringify({
        'AAA-001': { ko: '옛 직접 제목', h: 11, at: now - 60_000 },
        'AAA-002': { ko: '나중에 직접 고침', h: 22, at: now + 60_000 },
      }),
    )
    const b = new TitleStore(file, manualFile)
    try {
      expect(b.get('AAA-001')).toMatchObject({ ko: '모델이 나중에 번역', how: 1 })
      expect(b.get('AAA-002')).toMatchObject({ ko: '나중에 직접 고침', how: 4 })
      expect(Object.keys(readManual())).toEqual(['AAA-002'])
      checkFts(file)
    } finally {
      b.close()
    }
  })

  it('깨진 사본 파일은 .broken-시각으로 남기고 DB의 직접 고친 제목으로 다시 쓴다', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { file, manualFile, readManual } = setup()
    const a = new TitleStore(file, manualFile)
    a.put({ code: 'AAA-001', h: 11, ko: '제목', how: 4 })
    a.close()
    fs.writeFileSync(manualFile, '{"AAA-001": ')
    const b = new TitleStore(file, manualFile)
    b.close()
    expect(readManual()['AAA-001'].ko).toBe('제목')
    expect(fs.readdirSync(path.dirname(manualFile)).some((f) => f.startsWith('manual-titles.json.broken-'))).toBe(true)
  })
})
