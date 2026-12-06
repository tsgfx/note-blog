import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/common'
import { notify } from './feedback'
import { writeClipboard } from './codecopy'

const md = new MarkdownIt({
  html: false,
  linkify: true,
})

/**
 * 数学公式插件按需加载。
 *
 * <p>KaTeX（JS + CSS 约 350 kB）跟 markdown-it-katex 一起打进同一个异步 chunk。
 * 库里大部分公开文章没有公式——只有检测到 `$` 时才拉这一块，无公式文章的
 * 阅读首包直接省掉。`renderMarkdown` 保持同步：调用方渲染含公式的内容前先
 * `await ensureKatex()`（详情页在 load 里做）；流式场景（问答）允许插件
 * 到位前的首帧先显示原始 `$...$`，下一个增量帧自动补上公式排版。
 *
 * <p>插件自带的 `katex` 版本必须和 CSS 版本一致（动态 import 同源拉取，天然一致），
 * 否则类名对不上、公式排版会乱（0.16.x 与 0.19.x 混装踩过）。
 */
let katexPromise: Promise<void> | null = null

export function ensureKatex(): Promise<void> {
  if (!katexPromise) {
    katexPromise = Promise.all([import('@traptitech/markdown-it-katex'), import('katex/dist/katex.min.css')])
      .then(([plugin]) => {
        md.use(plugin.default, {
          throwOnError: false,
          strict: false,
        })
      })
      .catch(() => {
        // 加载失败就按无插件渲染：公式原样显示为文字，不该让整篇白屏
        katexPromise = null
      })
  }
  return katexPromise
}

const MATH_RE = /\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/

/** 内容里是否有公式（与 markdown-it-katex 的界定符一致，只认 $ 与 $$）。 */
export function hasMath(source: string): boolean {
  return MATH_RE.test(source)
}

// 代码块渲染成 macOS 窗口样式：标题栏（三个圆点、语言名、复制按钮）+ 代码区。
const LANGUAGE_ALIAS: Record<string, string> = { shell: 'bash', sh: 'bash', zsh: 'bash', console: 'bash' }

/**
 * 正文图片懒加载与来源隐藏。
 *
 * <p>库里有 2236 张图、共 256MB，长笔记常带十几张截图。默认行为是一进页面就全部下载，
 * 首屏要等一堆根本没滚到的图。`loading="lazy"` 让浏览器只取视口附近的，
 * `decoding="async"` 避免解码阻塞排版。
 *
 * <p>`referrerpolicy="no-referrer"`：681 篇里有 313 篇引的是站外图床，
 * 默认策略会把「读者从哪篇文章点进来」写进对方的 Referer 头，
 * 等于每张外链配图都在替对方做一次来源统计。图片不需要这个信息。
 */
md.renderer.rules.image = (tokens, index, options, _env, self) => {
  tokens[index].attrSet('loading', 'lazy')
  tokens[index].attrSet('decoding', 'async')
  tokens[index].attrSet('referrerpolicy', 'no-referrer')
  return self.renderToken(tokens, index, options)
}

function parseFenceInfo(raw: string): { lang: string; filename?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { lang: '' }
  // 形如 java:OrderService.java
  const colonIndex = trimmed.indexOf(':')
  if (colonIndex > 0) {
    const lang = trimmed.slice(0, colonIndex).trim()
    const filename = trimmed
      .slice(colonIndex + 1)
      .split(/\s+/)[0]
      ?.trim()
    return { lang, filename: filename || undefined }
  }
  // 形如 java title="OrderService.java" 或 java title=OrderService.java
  const titleMatch = trimmed.match(/^(\S+)\s+(?:title=)(?:["']([^"']+)["']|(\S+))/i)
  if (titleMatch) {
    return { lang: titleMatch[1], filename: titleMatch[2] || titleMatch[3] }
  }
  const firstWord = trimmed.split(/\s+/)[0] ?? ''
  return { lang: firstWord }
}

md.renderer.rules.fence = (tokens, index) => {
  const token = tokens[index]
  const { lang, filename } = parseFenceInfo(token.info)
  const code = token.content.replace(/\n$/, '')
  const grammar = LANGUAGE_ALIAS[lang.toLowerCase()] ?? lang
  const known = grammar !== '' && hljs.getLanguage(grammar) !== undefined
  const body = known
    ? hljs.highlight(code, { language: grammar, ignoreIllegals: true }).value
    : md.utils.escapeHtml(code)
  const label = md.utils.escapeHtml(lang)

  let titleHtml = `<span class="code-lang">${label}</span>`
  if (filename) {
    const safeFile = md.utils.escapeHtml(filename)
    titleHtml = label
      ? `<span class="code-title"><span class="code-lang">${label}</span><span class="code-sep">·</span><span class="code-file">${safeFile}</span></span>`
      : `<span class="code-file">${safeFile}</span>`
  }

  return [
    '<figure class="code-window is-wrapped">',
    '<div class="code-bar">',
    '<span class="code-dots" aria-hidden="true"><i></i><i></i><i></i></span>',
    titleHtml,
    '<div class="code-actions">',
    '<button class="code-wrap" type="button" aria-label="代码自动换行" aria-pressed="true" title="长行是否折行显示">换行</button>',
    '<button class="code-copy" type="button" aria-label="复制代码">复制</button>',
    '</div>',
    '</div>',
    `<pre><code class="hljs language-${label}">${body}</code></pre>`,
    '</figure>',
    '',
  ].join('\n')
}

/**
 * 解析 Wiki-link 双向链接语法：[[笔记标题]] 或 [[笔记标题|自定义显示文字]]，转为内部超链接。
 */
export function replaceWikiLinks(source: string): string {
  if (!source) return ''
  return source.replace(/\[\[([^\]|\r\n]+)(?:\|([^\]\r\n]+))?\]\]/g, (_, target, alias) => {
    const rawTarget = target.trim()
    const label = alias ? alias.trim() : rawTarget
    const encoded = encodeURIComponent(rawTarget)
    return `[${label}](/blog?keyword=${encoded})`
  })
}

export function renderMarkdown(source: string): string {
  const transformed = replaceWikiLinks(source)
  return md.render(transformed)
}

export interface OutlineItem {
  id: string
  level: number
  text: string
}

/** 给渲染后的标题补上 id，并返回大纲。 */
export function buildOutline(root: HTMLElement): OutlineItem[] {
  const items: OutlineItem[] = []
  const used = new Map<string, number>()
  root.querySelectorAll<HTMLElement>('h1, h2, h3, h4').forEach((el, index) => {
    const text = headingText(el)
    const base = text.replace(/\s+/g, '-').replace(/[^\w\u4e00-\u9fff-]/g, '') || `section-${index}`
    const count = used.get(base) ?? 0
    used.set(base, count + 1)
    const id = count === 0 ? base : `${base}-${count}`
    el.id = id
    // 悬停锚点：读者可以把某一节链接发给别人（路由 hash 定位已支持）。
    // 锚点插在标题文字前，深链共享时不用先打开大纲。
    if (!el.querySelector('.heading-anchor')) {
      const anchor = document.createElement('a')
      anchor.className = 'heading-anchor'
      anchor.href = `#${id}`
      anchor.setAttribute('aria-label', `复制小节链接：${text}`)
      anchor.textContent = '§'
      anchor.addEventListener('click', (event) => {
        event.preventDefault()
        copyHeadingLink(anchor, id)
      })
      el.prepend(anchor)
    }
    items.push({ id, level: Number(el.tagName.slice(1)), text })
  })
  return items
}

/** 复制小节链接：不带 keyword 等瞬态 query；结果用全局 toast 反馈（aria-live）。 */
function copyHeadingLink(anchor: HTMLAnchorElement, id: string) {
  const url = new URL(window.location.href)
  url.hash = id
  void writeClipboard(url.toString()).then((ok) => {
    notify(ok ? '小节链接已复制' : '复制失败，请手动复制地址栏链接', ok ? 'success' : 'error')
    // 复制后顺手把 hash 落到地址栏，刷新/分享都保留定位
    history.replaceState(null, '', url.toString())
    anchor.classList.add('is-copied')
    window.setTimeout(() => anchor.classList.remove('is-copied'), 1200)
  })
}

/**
 * 取标题的纯文字。
 *
 * <p>标题里可能含公式（`### 3.1 前向 KL 散度 $D_{KL}(P||Q)$`）。KaTeX 为了兼顾
 * 读屏会把同一条公式输出三份：可见的 HTML、MathML、以及 MathML 里的 annotation，
 * 直接读 `textContent` 会在大纲里得到「DKL(P||Q)D_KL(P||Q)DKL(P||Q)」。
 * 这里先把 MathML 部分摘掉再取文字。
 */
function headingText(el: HTMLElement): string {
  if (!el.querySelector('.katex')) {
    return el.textContent?.trim() || ''
  }
  const clone = el.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.katex-mathml').forEach((node) => node.remove())
  return clone.textContent?.replace(/\s+/g, ' ').trim() || ''
}
