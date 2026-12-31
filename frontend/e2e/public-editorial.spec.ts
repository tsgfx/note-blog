import { test, expect } from '@playwright/test'
const hiddenNames = ['郭瑞超', 'Ruichao Guo']

const article = {
  id: 1,
  title: '示例文章：研究与记录',
  slug: 'sample-article',
  summary: '用于验证阅读界面的模拟内容。',
  status: 'PUBLISHED',
  publishedAt: '2026-01-01T12:00:00',
  updatedAt: '2026-01-01T12:00:00',
  tags: ['示例'],
  contentMd: '## 引言\n\n这是用于验证阅读界面的示例内容。\n\n## 正文\n\n一段普通文字。\n\n## 结语\n\n内容结束。',
}

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname
      let data: unknown = []
      if (path.endsWith('/stats')) data = { published: 1, tags: 1 }
      else if (path.endsWith('/tags')) data = [{ name: '示例', count: 1 }]
      else if (path.endsWith('/posts'))
        data = { content: [article], number: 0, totalPages: 1, totalElements: 1, size: 20 }
      else if (path.endsWith('/posts/sample-article')) data = article
      else if (path.endsWith('/comments')) data = { content: [], number: 0, totalPages: 0, totalElements: 0, size: 20 }
      else if (path.endsWith('/views')) data = { viewCount: 1 }
      await route.fulfill({ json: { code: 0, message: 'ok', data } })
    },
  )
})

test('文章列表加载失败后可以重试', async ({ page }) => {
  let attempts = 0
  await page.route(
    (url) => url.pathname === '/api/blog/posts',
    async (route) => {
      attempts++
      if (attempts === 1) {
        await route.fulfill({ status: 500, json: { code: 500, message: '暂时不可用' } })
        return
      }
      await route.fulfill({
        json: { code: 0, message: 'ok', data: { content: [article], number: 0, totalPages: 1, totalElements: 1 } },
      })
    },
  )
  await page.goto('/blog')
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: '重新加载' }).click()
  await expect(page.getByRole('link', { name: article.title })).toBeVisible()
  expect(attempts).toBe(2)
})

test('快速切换排序时，较早的响应不会覆盖最新结果', async ({ page }) => {
  let releaseOld!: () => void
  const oldResponse = new Promise<void>((resolve) => (releaseOld = resolve))
  let markOldStarted!: () => void
  const oldStarted = new Promise<void>((resolve) => (markOldStarted = resolve))
  let markOldFinished!: () => void
  const oldFinished = new Promise<void>((resolve) => (markOldFinished = resolve))

  await page.route(
    (url) => url.pathname === '/api/blog/posts',
    async (route) => {
      const isOld = new URL(route.request().url()).searchParams.get('sort') === 'views'
      if (isOld) {
        markOldStarted()
        await oldResponse
      }
      const post = { ...article, title: isOld ? '过时的热门结果' : '最新结果' }
      await route.fulfill({
        json: { code: 0, message: 'ok', data: { content: [post], number: 0, totalPages: 1, totalElements: 1 } },
      })
      if (isOld) markOldFinished()
    },
  )

  await page.goto('/blog')
  await expect(page.getByRole('link', { name: '最新结果' })).toBeVisible()
  await page.getByRole('link', { name: '热门', exact: true }).click()
  await oldStarted
  await page.getByRole('link', { name: '最新', exact: true }).click()
  await expect(page.locator('.blog')).toHaveAttribute('aria-busy', 'false')
  const oldBrowserResponse = page.waitForResponse(
    (response) => new URL(response.url()).searchParams.get('sort') === 'views',
  )
  releaseOld()
  await oldFinished
  await (await oldBrowserResponse).finished()
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)))
  await expect(page.getByRole('link', { name: '过时的热门结果' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '最新结果' })).toBeVisible()
})

test('宽屏文章正文与标题对齐，目录不遮挡正文', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/blog/sample-article')
  const heading = await page.locator('.reader-head').boundingBox()
  const body = await page.locator('.reader-body .prose').boundingBox()
  const outline = await page.getByRole('navigation', { name: '文章大纲' }).boundingBox()
  expect(heading).not.toBeNull()
  expect(body).not.toBeNull()
  expect(outline).not.toBeNull()
  expect(Math.abs(heading!.x - body!.x)).toBeLessThan(2)
  expect(outline!.x).toBeGreaterThanOrEqual(body!.x + body!.width)
})

test('手机阅读页目录可打开、跳转并返回文章标签', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/blog/sample-article')
  await expect(page.getByRole('heading', { name: article.title })).toBeVisible()
  await expect(page.getByRole('link', { name: '示例', exact: true })).toHaveAttribute('href', /\/blog\?tag=/)
  await page.getByRole('button', { name: '文章目录' }).click()
  const dialog = page.getByRole('dialog', { name: '文章目录' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '结语' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { name: '结语' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`公开阅读流程 ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '一隅笔记', exact: true })).toBeVisible()
    for (const name of hiddenNames) {
      await expect(page.locator('body')).not.toContainText(name)
      await expect(page.locator('meta[name="description"]')).not.toHaveAttribute('content', new RegExp(name))
    }
    await expect(page.locator('meta[name="author"]')).toHaveCount(0)
    await expect(page.getByRole('link', { name: '体验小测试' })).toHaveAttribute('href', '/tools/work-worth/index.html')
    await page.getByRole('link', { name: '读文章' }).click()
    await expect(page.getByRole('heading', { name: '文章', exact: true })).toBeVisible()
    await page.getByRole('link', { name: article.title }).click()
    await expect(page.getByRole('heading', { name: article.title, exact: true })).toBeVisible()
    await expect(page.getByText('这是用于验证阅读界面的示例内容。')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.getByRole('button', { name: '切换到深色模式' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })
}
