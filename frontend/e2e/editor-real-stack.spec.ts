import { expect, test } from '@playwright/test'

// Explicit opt-in and exact local URL prevent the test from publishing to a real site.
const enabled = process.env.EDITOR_REAL_STACK === '1' && process.env.E2E_BASE_URL === 'http://127.0.0.1:5188'
const username = process.env.E2E_ADMIN_USER ?? ''
const password = process.env.E2E_ADMIN_PASSWORD ?? ''
test.skip(!enabled || !username || !password, '仅对显式启用的隔离本地真实栈运行')

test('真实栈：登录、新建保存、富文本修改、发布及公开读取', async ({ page, request }) => {
  await page.goto('/login')
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('button[type="submit"]').click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 })

  await page.goto('/editor/new')
  await page.getByRole('tab', { name: 'Markdown 源码' }).click()
  const title = `隔离测试笔记 ${Date.now()}`
  await page.getByLabel('标题', { exact: true }).fill(title)
  await page.getByLabel('摘要', { exact: true }).fill('用于本机隔离环境验证编辑与发布的测试摘要。')
  await page.getByLabel('标签', { exact: true }).fill('编辑器测试')
  await page.getByLabel('正文', { exact: true }).fill('## 测试正文\n\n第一版保存内容。')
  const createResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/notes' && response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const created = await createResponse
  expect(created.ok()).toBeTruthy()
  const result = await created.json()
  expect(result.code).toBe(0)
  const slug = result.data.slug as string
  expect(slug).toBeTruthy()
  await expect(page).toHaveURL(new RegExp(`/editor/${slug}$`))
  await expect(page.getByLabel('正文', { exact: true })).toHaveValue(/第一版保存内容/)
  const body = page.getByLabel('正文', { exact: true })
  await body.fill('## 续写\n\n已有笔记的源码编辑。')
  const updateResponse = page.waitForResponse(
    (response) =>
      /\/api\/notes\/\d+$/.test(new URL(response.url()).pathname) && response.request().method() === 'PATCH',
  )
  await page.getByRole('button', { name: '保存', exact: true }).click()
  expect((await updateResponse).ok()).toBeTruthy()
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeEnabled()
  await page.waitForTimeout(450)
  await expect(body).toHaveValue('## 续写\n\n已有笔记的源码编辑。')

  await page.getByRole('tab', { name: '富文本' }).click()
  const rich = page.locator('.ProseMirror')
  await expect(rich).toBeVisible()
  await rich.fill('第二版通过富文本编辑后发布。')
  const publishResponse = page.waitForResponse(
    (response) =>
      /\/api\/notes\/\d+\/publish$/.test(new URL(response.url()).pathname) && response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '保存并发布' }).click()
  const published = await publishResponse
  expect(published.ok()).toBeTruthy()
  await expect(page).toHaveURL(new RegExp(`/notes/${slug}$`))

  const publicResponse = await request.get(`/api/blog/posts/${slug}`)
  expect(publicResponse.ok()).toBeTruthy()
  const publicBody = await publicResponse.json()
  expect(publicBody.data.title).toBe(title)
  expect(publicBody.data.contentMd).toContain('第二版通过富文本编辑后发布')
  await page.goto(`/blog/${slug}`)
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
  await expect(page.getByText('第二版通过富文本编辑后发布。')).toBeVisible()
})
