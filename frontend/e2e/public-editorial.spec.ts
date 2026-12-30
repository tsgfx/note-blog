import { test, expect } from '@playwright/test'
import { profile } from '../src/lib/profile'

const article = {
  id: 1,
  title: '示例文章：研究与记录',
  slug: 'sample-article',
  summary: '用于验证阅读界面的模拟内容。',
  status: 'PUBLISHED',
  publishedAt: '2026-01-01T12:00:00',
  updatedAt: '2026-01-01T12:00:00',
  tags: ['示例'],
  contentMd: '## 引言\n\n这是用于验证阅读界面的示例内容。\n\n## 正文\n\n一段普通文字。',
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

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`公开阅读流程 ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '一隅笔记', exact: true })).toBeVisible()
    await expect(page.locator('body')).not.toContainText(profile.name)
    await expect(page.locator('body')).not.toContainText(profile.latin)
    await expect(page.locator('meta[name="description"]')).not.toHaveAttribute('content', new RegExp(profile.name))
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
