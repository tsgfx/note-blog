/**
 * 页面级 SEO 信息。
 *
 * <p>站点是纯前端渲染，爬虫与社交平台的抓取大多不执行 JS，所以这里改的是
 * 「已经在浏览器里的人在看的页面」：标签页标题、历史记录、以及会读 DOM 的抓取器。
 * 真正的首屏 OG 卡片要靠预渲染，这个是顺手的改进而不是替代方案。
 */
const SITE = '一隅笔记'

function setMeta(selector: string, attr: 'name' | 'property', key: string, value: string) {
  let el = document.head.querySelector<HTMLMetaElement>(selector)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', value)
}

function setLink(rel: string, href: string) {
  let el = document.head.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`)
  if (!el) {
    el = document.createElement('link')
    el.setAttribute('rel', rel)
    document.head.appendChild(el)
  }
  el.setAttribute('href', href)
}

/** 正文转纯文本，用于没有摘要时兜底生成 description */
export function plainText(markdown: string, limit = 120): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ') // 代码块
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ') // 块级公式
    .replace(/\\\[[\s\S]*?\\\]/g, ' ') // \[ ... \]
    .replace(/\$[^$\n]+?\$/g, ' ') // 行内公式
    .replace(/\\\([\s\S]*?\\\)/g, ' ') // \( ... \)
    .replace(/`[^`]*`/g, ' ') // 行内代码
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // 图片
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') // 链接保留文字
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, ' ') // 行首标记
    .replace(/[#>*_`~|]/g, ' ') // 残余符号
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

export function applyArticleSeo(title: string, description: string) {
  document.title = `${title} · ${SITE}`
  // canonical 跟随当前路由：www 与裸域同时可访问时，
  // 执行 JS 的爬虫靠它把权重收敛到裸域（Caddy 的 www 301 是第一道）
  setLink('canonical', window.location.origin.replace(/^https:\/\/www\./, 'https://') + window.location.pathname)
  const desc = description.trim()
  if (!desc) return
  setMeta('meta[name="description"]', 'name', 'description', desc)
  setMeta('meta[property="og:title"]', 'property', 'og:title', `${title} · ${SITE}`)
  setMeta('meta[property="og:description"]', 'property', 'og:description', desc)
  setMeta('meta[property="og:type"]', 'property', 'og:type', 'article')
}
