import assert from 'node:assert/strict'
import test from 'node:test'
import { plainExcerpt } from '../src/lib/seo.ts'

test('摘要先压平 Markdown 与 LaTeX 再截断', () => {
  assert.equal(plainExcerpt('**粗体**与 `代码`'), '粗体 与 代码')
  assert.equal(plainExcerpt('[链接](https://a.b) 后续'), '链接 后续')
  assert.equal(plainExcerpt('$D_{KL}(P\\|Q)$ 是散度'), '是散度')
  assert.equal(plainExcerpt('$$\n\\frac{1}{2}\n$$ 之后'), '之后')
  assert.equal(plainExcerpt('<p>html</p> 文本'), 'html 文本')
  const long = '一二三四五六七八九十'.repeat(20)
  const cut = plainExcerpt(long, 12)
  assert.ok(cut.endsWith('…'))
  assert.ok(cut.length <= 13)
  assert.equal(plainExcerpt(undefined), '')
})
