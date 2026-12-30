import { expect, test } from '@playwright/test'

const existing = {
  id: 42,
  slug: 'test-note',
  title: '已有笔记',
  summary: '示例摘要',
  tags: ['测试'],
  status: 'DRAFT',
  contentMd: '## 原文\n\n服务器内容',
}

const ok = (data: unknown) => ({ code: 0, message: 'ok', data })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('notes_blog_token', 'test-session')
    localStorage.setItem('note-editor-mode', 'source')
  })
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/notes/test-note') return route.fulfill({ json: ok(existing) })
      if (path === '/api/notes')
        return route.fulfill({ json: ok({ content: [], number: 0, totalPages: 0, totalElements: 0, size: 40 }) })
      return route.fulfill({ json: ok([]) })
    },
  )
})

test('新建时暂存草稿，保存期间禁止再次编辑与重复提交，成功后清理新建草稿', async ({ page }) => {
  let release!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  let payload: Record<string, unknown> = {}
  await page.route(
    (url) => url.pathname === '/api/notes',
    async (route) => {
      if (route.request().method() !== 'POST')
        return route.fulfill({ json: ok({ content: [], number: 0, totalPages: 0, totalElements: 0, size: 40 }) })
      requests++
      payload = route.request().postDataJSON()
      await delayed
      await route.fulfill({ json: ok(existing) })
    },
  )
  await page.goto('/editor/new')
  await page.getByLabel('标题', { exact: true }).fill('测试标题')
  await page.getByLabel('摘要', { exact: true }).fill('测试摘要')
  await page.getByLabel('标签', { exact: true }).fill('测试')
  await page.getByLabel('正文', { exact: true }).fill('## 测试正文')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(() => page.evaluate(() => localStorage.getItem('note-editor-draft-v2:new'))).not.toBeNull()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => requests).toBe(1)
  await expect(page.getByLabel('标题', { exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: '保存中…' })).toBeDisabled()
  await page.keyboard.press('Control+s')
  expect(requests).toBe(1)
  expect(payload.contentMd).toContain('测试正文')
  release()
  await expect(page).toHaveURL(/\/editor\/test-note$/)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('note-editor-draft-v2:new'))).toBeNull()
})

test('新建保存后重新加载期间不允许在旧编辑器继续输入', async ({ page }) => {
  let release!: () => void
  let started!: () => void
  const delayed = new Promise<void>((resolve) => {
    release = resolve
  })
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve
  })
  await page.route(
    (url) => url.pathname === '/api/notes',
    (route) => route.fulfill({ json: ok(existing) }),
  )
  const savedContents: string[] = []
  await page.route(
    (url) => url.pathname === '/api/notes/42',
    (route) => {
      savedContents.push(route.request().postDataJSON().contentMd)
      return route.fulfill({ json: ok(existing) })
    },
  )
  await page.route(
    (url) => url.pathname === '/api/notes/test-note',
    async (route) => {
      started()
      await delayed
      await route.fulfill({ json: ok(existing) })
    },
  )
  await page.goto('/editor/new')
  await page.getByLabel('标题', { exact: true }).fill('测试标题')
  await page.getByLabel('摘要', { exact: true }).fill('测试摘要')
  await page.getByLabel('标签', { exact: true }).fill('测试')
  await page.getByLabel('正文', { exact: true }).fill('测试正文')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await requestStarted
  const editable = await page.locator('.editor').evaluate((editor) => {
    const body = editor.querySelector<HTMLTextAreaElement>('textarea[aria-label="正文"]')
    return Boolean(body && !body.closest('[inert]') && !body.disabled && !body.readOnly)
  })
  expect(editable).toBe(false)
  let typed = false
  const attempt = page
    .getByLabel('正文', { exact: true })
    .fill('加载完成后的新输入')
    .then(() => {
      typed = true
    })
  await page.waitForTimeout(150)
  const wasLocked = !typed
  release()
  await attempt
  expect(wasLocked).toBe(true)
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue('加载完成后的新输入')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => savedContents).toEqual(['加载完成后的新输入'])
})

for (const delay of [0, 650]) {
  test(`源码模式保存后保留正文（响应延迟 ${delay}ms）`, async ({ page }) => {
    const contents: string[] = []
    await page.route(
      (url) => url.pathname === '/api/notes/42',
      async (route) => {
        contents.push(route.request().postDataJSON().contentMd)
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
        await route.fulfill({ json: ok(existing) })
      },
    )
    await page.goto('/editor/test-note')
    const body = page.getByLabel('正文', { exact: true })
    await expect(body).toHaveValue(/服务器内容/)
    await body.fill('## 新正文\n\n这次修改不能被旧的富文本覆盖。')
    const save = page.getByRole('button', { name: '保存', exact: true })
    await save.click()
    await expect(save).toBeEnabled()
    // 覆盖 300ms 延迟同步，检查保存完成后是否有旧内容写回。
    await page.waitForTimeout(450)
    await expect(body).toHaveValue('## 新正文\n\n这次修改不能被旧的富文本覆盖。')
    await save.click()
    await expect.poll(() => contents.length).toBe(2)
    await expect(save).toBeEnabled()
    expect(contents).toEqual([
      '## 新正文\n\n这次修改不能被旧的富文本覆盖。',
      '## 新正文\n\n这次修改不能被旧的富文本覆盖。',
    ])
  })
}

test('放弃修改会清除草稿，不会在卸载时再次写回', async ({ page }) => {
  await page.goto('/editor/test-note')
  await expect(page.getByLabel('标题', { exact: true })).toHaveValue('已有笔记')
  await page.getByLabel('正文', { exact: true }).fill('未保存的修改')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await expect.poll(() => page.evaluate(() => localStorage.getItem('note-editor-draft-v2:test-note'))).not.toBeNull()
  await page.getByRole('link', { name: '笔记', exact: true }).click()
  await page.getByRole('button', { name: '放弃修改' }).click()
  await expect(page).toHaveURL(/\/notes$/)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('note-editor-draft-v2:test-note'))).toBeNull()
})

test('未保存变更在页面隐藏时记录并触发关闭保护', async ({ page }) => {
  await page.goto('/editor/test-note')
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue(/服务器内容/)
  await page.getByLabel('正文', { exact: true }).fill('最后输入的内容')
  const prevented = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(prevented).toBe(true)
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('note-editor-draft-v2:test-note') || '{}'))
  expect(stored.contentMd).toBe('最后输入的内容')
})

test('重新打开时可以恢复对应笔记的本机草稿', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'note-editor-draft-v2:test-note',
      JSON.stringify({
        id: 'test-note',
        title: '草稿标题',
        summary: '草稿摘要',
        tagsText: '测试',
        contentMd: '尚未保存的草稿正文',
        at: '2026-01-01T00:00:00.000Z',
      }),
    )
  })
  await page.goto('/editor/test-note')
  await page.getByRole('button', { name: '恢复草稿' }).click()
  await expect(page.getByLabel('标题', { exact: true })).toHaveValue('草稿标题')
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue('尚未保存的草稿正文')
  await expect(page.getByText('有未保存的修改', { exact: false })).toBeVisible()
})

test('保存成功但发布失败时明确保留保存结果', async ({ page }) => {
  await page.route(
    (url) => url.pathname === '/api/notes/42',
    (route) => route.fulfill({ json: ok(existing) }),
  )
  await page.route(
    (url) => url.pathname === '/api/notes/42/publish',
    (route) => route.fulfill({ status: 503, json: { code: 503, message: '发布服务暂不可用' } }),
  )
  await page.goto('/editor/test-note')
  await expect(page.getByLabel('标题', { exact: true })).toHaveValue('已有笔记')
  await page.getByLabel('正文', { exact: true }).fill('保存后的正文')
  await page.getByRole('button', { name: '保存并发布' }).click()
  await expect(page.getByText('已保存，但发布未完成：发布服务暂不可用')).toBeVisible()
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue('保存后的正文')
  await expect(page.getByText('已与服务器同步')).toBeVisible()
})

test('新建后发布失败仍打开已保存的笔记', async ({ page }) => {
  await page.route(
    (url) => url.pathname === '/api/notes',
    (route) => route.fulfill({ json: ok(existing) }),
  )
  await page.route(
    (url) => url.pathname === '/api/notes/42/publish',
    (route) => route.fulfill({ status: 503, json: { code: 503, message: '发布服务暂不可用' } }),
  )
  await page.goto('/editor/new')
  await page.getByLabel('标题', { exact: true }).fill('测试标题')
  await page.getByLabel('摘要', { exact: true }).fill('测试摘要')
  await page.getByLabel('标签', { exact: true }).fill('测试')
  await page.getByLabel('正文', { exact: true }).fill('测试正文')
  await page.getByRole('button', { name: '保存并发布' }).click()
  await expect(page).toHaveURL(/\/editor\/test-note$/)
  await expect(page.getByText('已保存，但发布未完成：发布服务暂不可用')).toBeVisible()
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue(/服务器内容/)
})

test('保存期间阻止切换到同一路由的另一篇笔记', async ({ page }) => {
  let release!: () => void
  let started!: () => void
  const delay = new Promise<void>((resolve) => {
    release = resolve
  })
  const requestStarted = new Promise<void>((resolve) => {
    started = resolve
  })
  await page.route(
    (url) => url.pathname === '/api/notes/42',
    async (route) => {
      started()
      await delay
      await route.fulfill({ json: ok(existing) })
    },
  )
  await page.goto('/editor/test-note')
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue(/服务器内容/)
  await page.getByLabel('正文', { exact: true }).fill('正在保存的内容')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await requestStarted
  await page.evaluate(async () => {
    const root = document.getElementById('app') as HTMLElement & {
      __vue_app__: { config: { globalProperties: { $router: { push: (path: string) => Promise<unknown> } } } }
    }
    await root.__vue_app__.config.globalProperties.$router.push('/editor/other-note')
  })
  await expect(page).toHaveURL(/\/editor\/test-note$/)
  release()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue('正在保存的内容')
})

test('发布成功但跳转失败后仍保护后续修改', async ({ page }) => {
  await page.route(
    (url) => url.pathname === '/api/notes/42',
    (route) => route.fulfill({ json: ok(existing) }),
  )
  await page.route(
    (url) => url.pathname === '/api/notes/42/publish',
    (route) => route.fulfill({ json: ok(existing) }),
  )
  await page.goto('/editor/test-note')
  await expect(page.getByLabel('标题', { exact: true })).toHaveValue('已有笔记')
  await page.evaluate(() => {
    const root = document.getElementById('app') as HTMLElement & {
      __vue_app__: {
        config: { globalProperties: { $router: { beforeEach: (guard: (to: { name?: string }) => void) => void } } }
      }
    }
    root.__vue_app__.config.globalProperties.$router.beforeEach((to) => {
      if (to.name === 'note-detail') throw new Error('测试导航失败')
    })
  })
  await page.getByRole('button', { name: '保存并发布' }).click()
  await expect(page.getByText('已保存并发布，但打开文章失败：测试导航失败')).toBeVisible()
  await page.getByLabel('正文', { exact: true }).fill('跳转失败后继续编辑')
  const protectedBeforeUnload = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(protectedBeforeUnload).toBe(true)
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('note-editor-draft-v2:test-note') || '{}'))
  expect(draft.contentMd).toBe('跳转失败后继续编辑')
})

test('服务器读取失败时不呈现空白编辑器', async ({ page }) => {
  await page.route(
    (url) => url.pathname === '/api/notes/test-note',
    (route) => route.fulfill({ status: 503, json: { code: 503, message: '暂时无法读取' } }),
  )
  await page.goto('/editor/test-note')
  await expect(page.getByRole('alert')).toContainText('笔记未能打开')
  await expect(page.getByLabel('标题', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '返回笔记' })).toBeVisible()
})

test('未编辑的富文本不会因暂存或离开而生成草稿', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('note-editor-mode', 'rich'))
  await page.goto('/editor/test-note')
  await expect(page.locator('.ProseMirror')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  expect(await page.evaluate(() => localStorage.getItem('note-editor-draft-v2:test-note'))).toBeNull()
  await page.getByRole('link', { name: '笔记', exact: true }).click()
  await expect(page).toHaveURL(/\/notes$/)
})

test('富文本最后一次输入在页面关闭保护时写入草稿', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('note-editor-mode', 'rich'))
  await page.goto('/editor/test-note')
  const rich = page.locator('.ProseMirror')
  await expect(rich).toBeVisible()
  await rich.fill('富文本退出前最后的内容')
  const prevented = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
  expect(prevented).toBe(true)
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('note-editor-draft-v2:test-note') || '{}'))
  expect(draft.contentMd).toContain('富文本退出前最后的内容')
})

test('富文本输入后立即切换源码时保留最新内容', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('note-editor-mode', 'rich'))
  await page.goto('/editor/test-note')
  const rich = page.locator('.ProseMirror')
  await expect(rich).toBeVisible()
  await rich.fill('富文本最新内容')
  await page.getByRole('tab', { name: 'Markdown 源码' }).click()
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue(/富文本最新内容/)
})
