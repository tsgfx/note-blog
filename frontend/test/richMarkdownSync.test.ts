import assert from 'node:assert/strict'
import test from 'node:test'
import { createRichMarkdownSync } from '../src/lib/richMarkdownSync.ts'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('flush commits the latest rich content once and cancels the pending timer', async () => {
  let text = 'first'
  const writes: string[] = []
  const sync = createRichMarkdownSync({
    readMarkdown: () => text,
    writeMarkdown: (value) => writes.push(value),
    isRichMode: () => true,
    delayMs: 15,
  })
  sync.schedule()
  text = 'latest'
  sync.flush()
  await wait(40)
  assert.deepEqual(writes, ['latest'])
  sync.dispose()
})

test('flushPending does not serialize unchanged rich content', () => {
  const writes: string[] = []
  const sync = createRichMarkdownSync({
    readMarkdown: () => 'normalized',
    writeMarkdown: (value) => writes.push(value),
    isRichMode: () => true,
  })
  sync.flushPending()
  assert.deepEqual(writes, [])
  sync.schedule()
  sync.flushPending()
  assert.deepEqual(writes, ['normalized'])
  sync.dispose()
})

test('scheduled synchronization cannot overwrite source content after a mode change', async () => {
  let rich = true
  const writes: string[] = []
  const sync = createRichMarkdownSync({
    readMarkdown: () => 'old rich text',
    writeMarkdown: (value) => writes.push(value),
    isRichMode: () => rich,
    delayMs: 15,
  })
  sync.schedule()
  rich = false
  await wait(40)
  assert.deepEqual(writes, [])
  sync.schedule()
  await wait(40)
  assert.deepEqual(writes, [])
  sync.dispose()
})

test('source mode cannot be overwritten by a normal flush; forced transition still commits', () => {
  const writes: string[] = []
  const sync = createRichMarkdownSync({
    readMarkdown: () => 'rich text',
    writeMarkdown: (value) => writes.push(value),
    isRichMode: () => false,
  })
  sync.flush()
  assert.deepEqual(writes, [])
  sync.flush(true)
  assert.deepEqual(writes, ['rich text'])
  sync.dispose()
})
