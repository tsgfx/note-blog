import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('notes_blog_token', 'local-test-session'))
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const path = new URL(route.request().url()).pathname
      if (path === '/api/notes' || path === '/api/admin/comments' || path === '/api/admin/audit-logs') {
        await route.fulfill({
          json: { code: 0, message: 'ok', data: { content: [], number: 0, totalPages: 0, totalElements: 0, size: 40 } },
        })
      } else if (path.startsWith('/api/notes/')) {
        await route.fulfill({ json: { code: 0, message: 'ok', data: [] } })
      } else {
        await route.fulfill({ status: 503, json: { code: 503, message: '测试服务暂不可用' } })
      }
    },
  )
})

test('目录分隔线支持键盘调整、恢复和持久化', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/notes')
  const separator = page.getByRole('separator', { name: '调整目录栏宽度' })
  await expect(separator).toHaveAttribute('aria-valuenow', '208')
  await separator.focus()
  await page.keyboard.press('ArrowRight')
  await expect(separator).toHaveAttribute('aria-valuenow', '224')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('notes-sidebar-w-px'))).toBe('224')
  await page.reload()
  await expect(separator).toHaveAttribute('aria-valuenow', '224')
  await separator.focus()
  await page.keyboard.press('Home')
  await expect(separator).toHaveAttribute('aria-valuenow', '208')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('notes-sidebar-w-px'))).toBeNull()
  await expect(page.getByRole('button', { name: '全部', exact: true }).last()).toHaveAttribute('aria-pressed', 'true')
})

test('后台页面在手机宽度下呈现且服务故障时不崩溃', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const [path, title] of [
    ['/settings', '账号设置'],
    ['/admin/comments', '评论管理'],
    ['/admin/audit', '操作日志'],
  ]) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(page.locator('#app-fatal-banner')).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
})

for (const width of [320, 390]) {
  test(`手机导航在 ${width}px 下支持主题切换与路由跳转`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/notes')
    const menu = page.getByLabel('更多入口')
    await menu.click()
    const themeButton = page.getByRole('button', { name: /切换到.*色模式/ })
    const themeBefore = await page.locator('html').getAttribute('data-theme')
    await themeButton.click()
    await expect(themeButton).toBeHidden()
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', themeBefore ?? '')
    await menu.click()
    await page.getByRole('link', { name: '设置', exact: true }).click()
    await expect(page).toHaveURL('/settings')
    await expect(page.getByRole('link', { name: '操作日志' })).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const box = await menu.boundingBox()
    expect(box?.width).toBeGreaterThanOrEqual(40)
    expect(box?.height).toBeGreaterThanOrEqual(40)
  })
}

test('手机更多菜单可通过 Escape 关闭并恢复焦点', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/notes')
  const menu = page.getByLabel('更多入口')
  await menu.click()
  await expect(page.getByRole('link', { name: '操作日志' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('link', { name: '操作日志' })).toBeHidden()
  await expect(menu).toBeFocused()
})
