// 번역 도구 찾기: Ollama에 등록한 hy-mt 모델(가짜 Ollama 폴더)을 먼저, 없으면 tools\models의 gguf.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { findOllamaModel, findTools, ollamaModelsDir } from '../../src/main/translate/server'
import { cleanTmp, tmpDir } from './tmp'

const DIGEST = 'a'.repeat(64)

function fakeOllama(dir: string, name: string, tag: string, digest = DIGEST, blob = true): void {
  const lib = path.join(dir, 'manifests', 'registry.ollama.ai', 'library', name)
  fs.mkdirSync(lib, { recursive: true })
  fs.mkdirSync(path.join(dir, 'blobs'), { recursive: true })
  const layers = [
    { mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${digest}`, size: 4 },
    { mediaType: 'application/vnd.ollama.image.template', digest: `sha256:${'b'.repeat(64)}`, size: 1 },
  ]
  fs.writeFileSync(path.join(lib, tag), JSON.stringify({ schemaVersion: 2, layers }))
  if (blob) fs.writeFileSync(path.join(dir, 'blobs', `sha256-${digest}`), 'GGUF')
}

function fakeTools(dir: string, models: string[]): void {
  fs.mkdirSync(path.join(dir, 'llama'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'llama', 'llama-server.exe'), '')
  fs.mkdirSync(path.join(dir, 'models'), { recursive: true })
  for (const m of models) fs.writeFileSync(path.join(dir, 'models', m), 'GGUF')
}

afterAll(() => cleanTmp())

describe('번역 도구 찾기', () => {
  it('Ollama 폴더는 OLLAMA_MODELS, 없으면 사용자 폴더의 .ollama\\models', () => {
    expect(ollamaModelsDir({ OLLAMA_MODELS: 'D:\\ollama' }, 'C:\\Users\\me')).toBe('D:\\ollama')
    expect(ollamaModelsDir({}, 'C:\\Users\\me')).toBe(path.join('C:\\Users\\me', '.ollama', 'models'))
  })

  it('Ollama의 hy-mt 모델(latest 먼저)을 blob 파일로 찾고, 다른 모델·깨진 manifest·없는 blob은 넘긴다', () => {
    const dir = tmpDir('ollama-')
    expect(findOllamaModel(dir)).toBeNull()
    fakeOllama(dir, 'qwen3.5', '0.8b', 'c'.repeat(64))
    expect(findOllamaModel(dir)).toBeNull()
    fakeOllama(dir, 'hy-mt2-7b', 'q4', 'd'.repeat(64), false)
    expect(findOllamaModel(dir)).toBeNull()
    fs.writeFileSync(path.join(dir, 'manifests', 'registry.ollama.ai', 'library', 'hy-mt2-7b', 'broken'), '{')
    fakeOllama(dir, 'hy-mt2-7b', 'latest')
    expect(findOllamaModel(dir)).toEqual({ model: path.join(dir, 'blobs', `sha256-${DIGEST}`), name: 'hy-mt2-7b:latest · Ollama' })
  })

  it('llama-server가 있어야 하고, 모델은 Ollama가 먼저, 없으면 tools\\models (Hy-MT 먼저)', () => {
    const tools = tmpDir('tools-')
    const ollama = tmpDir('ollama-')
    expect(findTools(tools, ollama)).toBeNull()
    fakeTools(tools, ['other.gguf', 'HY-MT2-7B-Q8_0.gguf'])
    expect(findTools(tools, ollama)).toEqual({
      exe: path.join(tools, 'llama', 'llama-server.exe'),
      model: path.join(tools, 'models', 'HY-MT2-7B-Q8_0.gguf'),
      name: 'HY-MT2-7B-Q8_0.gguf',
    })
    fakeOllama(ollama, 'hy-mt2-7b', 'latest')
    expect(findTools(tools, ollama)?.name).toBe('hy-mt2-7b:latest · Ollama')
    // 검증용(ollamaDir 없음)은 tools\models만
    expect(findTools(tools)?.name).toBe('HY-MT2-7B-Q8_0.gguf')
  })
})
