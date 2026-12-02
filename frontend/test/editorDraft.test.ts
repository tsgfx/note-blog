import assert from 'node:assert/strict'
import test from 'node:test'
import { clearEditorDraft, editorDraftId, loadEditorDraft, writeEditorDraft } from '../src/lib/editorDraft.ts'

function installLocalStorage() {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    },
  })
  return data
}

const base = { title: 'T', summary: '', tagsText: 'a, b', contentMd: '# T' }

test('editor draft round-trips through the canonical storage owner', () => {
  installLocalStorage()
  const at = writeEditorDraft({ id: editorDraftId(''), ...base })
  assert.ok(at)

  const draft = loadEditorDraft('new')
  assert.equal(draft?.id, 'new')
  assert.equal(draft?.title, 'T')
  assert.equal(draft?.tagsText, 'a, b')
  assert.equal(draft?.at, at)

  clearEditorDraft('new')
  assert.equal(loadEditorDraft('new'), null)
})

test('drafts for different notes do not overwrite each other', () => {
  installLocalStorage()
  writeEditorDraft({ id: 'note-a', ...base, title: 'A' })
  writeEditorDraft({ id: 'note-b', ...base, title: 'B' })

  assert.equal(loadEditorDraft('note-a')?.title, 'A')
  assert.equal(loadEditorDraft('note-b')?.title, 'B')

  clearEditorDraft('note-a')
  assert.equal(loadEditorDraft('note-a'), null)
  assert.equal(loadEditorDraft('note-b')?.title, 'B')
})

test('damaged draft data is treated as absent', () => {
  const data = installLocalStorage()
  data.set('note-editor-draft-v2:new', '{broken')
  assert.equal(loadEditorDraft('new'), null)

  data.set('note-editor-draft-v2:new', JSON.stringify({ id: 'new', title: 'T' }))
  assert.equal(loadEditorDraft('new'), null)
})

test('legacy v1 draft migrates only for the matching note', () => {
  const data = installLocalStorage()
  const legacy = { id: 'note-a', ...base, at: '2026-01-01T00:00:00.000Z' }
  data.set('note-editor-draft-v1', JSON.stringify(legacy))

  // id 对不上：直接丢弃旧草稿，不能冒充当前笔记的草稿
  assert.equal(loadEditorDraft('note-b'), null)
  assert.equal(data.has('note-editor-draft-v1'), false)

  data.set('note-editor-draft-v1', JSON.stringify(legacy))
  const migrated = loadEditorDraft('note-a')
  assert.equal(migrated?.title, 'T')
  assert.equal(data.has('note-editor-draft-v1'), false)
  assert.ok(data.has('note-editor-draft-v2:note-a'))
})

test('editor draft key has one owner', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs')
  const { join } = await import('node:path')
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|vue)$/.test(path) && !path.endsWith('lib/editorDraft.ts')) {
        if (readFileSync(path, 'utf8').includes('note-editor-draft-v')) offenders.push(path)
      }
    }
  }
  walk(join(process.cwd(), 'src'))
  assert.deepEqual(offenders, [])
})
