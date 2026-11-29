<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { monthDaySpaced } from '../lib/date'
import { RouterLink } from 'vue-router'
import { getBlogStats, listPublishedNotes, type BlogStats, type NoteSummary } from '../api/notes'
import { isLoggedIn } from '../api/auth'
import { profile } from '../lib/profile'
import KnowledgeGraph from '../components/KnowledgeGraph.vue'

const stats = ref<BlogStats>({ published: 0, tags: 0 })
const statsReady = ref(false)
const libraryVisible = ref(false)
const libraryRan = ref(false)
const posts = ref<NoteSummary[]>([])
const postsFailed = ref(false)
const libraryReady = ref(false)
const signedIn = isLoggedIn()
const reduceMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const metricShown = reactive(profile.highlights.map(() => 0))
const counts = reactive({ published: 0, tags: 0 })
const recentPosts = computed(() => posts.value.slice(0, 4))

function countTo(target: number, decimals: number, assign: (value: number) => void) {
  if (reduceMotion) {
    assign(target)
    return
  }
  const duration = 900
  const start = performance.now()
  const step = (now: number) => {
    const progress = Math.min(1, (now - start) / duration)
    const eased = 1 - Math.pow(1 - progress, 3)
    assign(Number((target * eased).toFixed(decimals)))
    if (progress < 1) window.requestAnimationFrame(step)
  }
  window.requestAnimationFrame(step)
}

/** 首页图谱只用真实公开内容：文章是节点，标签是连接它们的主题节点。 */
const graphData = computed(() => {
  const tagCounts = new Map<string, number>()
  posts.value.forEach((post) => post.tags.forEach((tag) => tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)))
  const topTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')).slice(0, 8)
  const nodes = [
    ...posts.value.map((post) => ({
      id: `post:${post.slug}`,
      label: post.title,
      type: 'post' as const,
      href: `/blog/${post.slug}`,
      meta: `${post.publishedAt?.slice(0, 10) ?? ''}${post.viewCount != null ? ` · ${post.viewCount} 阅` : ''}`,
      degree: post.tags.length,
    })),
    ...topTags.map(([tag, count]) => ({
      id: `tag:${tag}`,
      label: tag,
      type: 'tag' as const,
      meta: `${count} 篇相关文章`,
      degree: count,
    })),
  ]
  const visibleTags = new Set(topTags.map(([tag]) => tag))
  const edges = posts.value.flatMap((post) =>
    post.tags
      .filter((tag) => visibleTags.has(tag))
      .map((tag) => ({ source: `post:${post.slug}`, target: `tag:${tag}`, weight: 1 })),
  )
  return { nodes, edges }
})

/* ───────── 进场与数字：统计数据回来之前绝不把 0 播出去 ───────── */
let revealObserver: IntersectionObserver | null = null
let metricObserver: IntersectionObserver | null = null
let libraryObserver: IntersectionObserver | null = null
const metricsEl = ref<HTMLElement>()
const libraryEl = ref<HTMLElement>()

async function observeReveals() {
  await nextTick()
  const nodes = document.querySelectorAll<HTMLElement>('.home .reveal:not(.is-in)')
  if (!revealObserver) {
    nodes.forEach((el) => el.classList.add('is-in'))
    return
  }
  nodes.forEach((el) => revealObserver?.observe(el))
}

function runMetrics() {
  profile.highlights.forEach((item, index) => {
    window.setTimeout(() => countTo(item.value, item.decimals, (value) => (metricShown[index] = value)), index * 70)
  })
}

function runLibrary() {
  countTo(stats.value.published, 0, (value) => (counts.published = value))
  countTo(stats.value.tags, 0, (value) => (counts.tags = value))
}

function maybeRunLibrary() {
  if (libraryRan.value || !libraryVisible.value || !statsReady.value) return
  libraryRan.value = true
  runLibrary()
}

onMounted(async () => {
  if ('IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(
      (entries) => entries.forEach((entry) => entry.isIntersecting && entry.target.classList.add('is-in')),
      { rootMargin: '-8% 0px -10% 0px' },
    )
    metricObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        runMetrics()
        metricObserver?.disconnect()
      },
      { threshold: 0.3 },
    )
    libraryObserver = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        libraryVisible.value = true
        maybeRunLibrary()
        libraryObserver?.disconnect()
      },
      { threshold: 0.28 },
    )
    if (metricsEl.value) metricObserver.observe(metricsEl.value)
    if (libraryEl.value) libraryObserver.observe(libraryEl.value)
  } else {
    runMetrics()
    libraryVisible.value = true
    maybeRunLibrary()
  }
  await observeReveals()

  const [statsResult, postsResult] = await Promise.allSettled([getBlogStats(), listPublishedNotes(0, 12)])
  if (statsResult.status === 'fulfilled') {
    stats.value = statsResult.value
    statsReady.value = true
    maybeRunLibrary()
  }
  postsFailed.value = postsResult.status === 'rejected'
  posts.value = postsResult.status === 'fulfilled' ? postsResult.value.content : []
  libraryReady.value = true
  await observeReveals()
})

async function retryPosts() {
  libraryReady.value = false
  postsFailed.value = false
  try {
    posts.value = (await listPublishedNotes(0, 12)).content
  } catch {
    postsFailed.value = true
  } finally {
    libraryReady.value = true
    await observeReveals()
  }
}

onBeforeUnmount(() => {
  revealObserver?.disconnect()
  metricObserver?.disconnect()
  libraryObserver?.disconnect()
})

/** 外链与 mailto 新开窗口；/api 下的地址交给浏览器直连；其余走路由 */
function linkKind(href?: string): 'none' | 'external' | 'raw' | 'internal' {
  if (!href) return 'none'
  if (/^(https?:|mailto:)/i.test(href)) return 'external'
  if (href.startsWith('/api')) return 'raw'
  return 'internal'
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })
}
</script>

<template>
  <div class="home">
    <section class="hero">
      <p class="eyebrow">
        <span class="live-dot" aria-hidden="true" />
        {{ profile.status }}<span class="eyebrow-sep">·</span><span>{{ profile.location }}</span>
      </p>
      <h1 class="site-title">一隅笔记</h1>
      <p class="latin">
        <span class="latin-name">{{ profile.name }}</span>
        <span aria-hidden="true">·</span>{{ profile.latin }}<span aria-hidden="true">·</span>{{ profile.handle }}
      </p>
      <p class="role">{{ profile.role }}</p>
      <p class="intro">{{ profile.intro }}</p>
      <div class="actions">
        <RouterLink class="btn btn-primary" to="/blog">读文章</RouterLink>
        <a class="btn btn-ghost" href="https://github.com/tsgfx" target="_blank" rel="noopener">GitHub</a>
        <RouterLink v-if="signedIn" class="btn btn-ghost" to="/ask">问我的笔记</RouterLink>
      </div>
      <ul class="links">
        <li v-for="link in profile.links" :key="link.label">
          <a
            v-if="linkKind(link.href) === 'external'"
            :href="link.href"
            :title="link.hint"
            target="_blank"
            rel="noopener"
            >{{ link.label }}</a
          >
          <a v-else-if="linkKind(link.href) === 'raw'" :href="link.href" :title="link.hint">{{ link.label }}</a>
          <RouterLink v-else-if="linkKind(link.href) === 'internal'" :to="link.href!" :title="link.hint">
            {{ link.label }}
          </RouterLink>
          <span v-else class="plain">{{ link.label }}</span>
        </li>
      </ul>
    </section>

    <section class="showcase" aria-label="公开笔记知识图谱">
      <div class="showcase-inner">
        <div class="atlas-head">
          <span>笔记图谱</span>
          <span class="atlas-note">拖动 / 缩放 / 点节点阅读</span>
        </div>
        <KnowledgeGraph
          v-if="graphData.nodes.length"
          :nodes="graphData.nodes"
          :edges="graphData.edges"
          :height="460"
          label="公开文章与标签关系图"
        />
        <div v-else class="atlas-empty">
          <p>{{ libraryReady ? '公开文章还不够成图谱' : '正在生成图谱…' }}</p>
        </div>
      </div>
    </section>

    <section class="now-strip" aria-label="当前状态">
      <div class="now-cell now-title-cell">
        <span class="now-label">现在</span>
        <span class="now-live" aria-hidden="true" />
      </div>
      <div class="now-cell">
        <span class="now-term">在读</span>
        <strong>计算机技术 · 硕士</strong>
      </div>
      <div class="now-cell">
        <span class="now-term">研究</span>
        <strong>三维分割 · 三维重建 · 三维编辑</strong>
      </div>
      <div class="now-cell">
        <span class="now-term">做过</span>
        <strong>LLM 工程化 · C++ 高并发后端</strong>
      </div>
      <div class="now-cell">
        <span class="now-term">关注</span>
        <strong>二维分割 · 多模态感知</strong>
      </div>
      <div class="now-cell now-period">太原理工大学 · 2025.09 — 2028.06</div>
    </section>

    <section ref="metricsEl" class="metrics">
      <div v-for="(item, index) in profile.highlights" :key="item.label" class="metric">
        <p class="metric-num">
          {{ metricShown[index].toFixed(item.decimals) }}<span class="metric-suffix">{{ item.suffix }}</span>
        </p>
        <p class="metric-label">{{ item.label }}</p>
        <p class="metric-src">{{ item.source }}</p>
      </div>
    </section>

    <section class="focus reveal">
      <header class="sec-head">
        <h2 class="sec-title">在做的事</h2>
      </header>
      <div class="cards">
        <article v-for="item in profile.focus" :key="item.index" class="card">
          <span class="card-index">{{ item.index }}</span>
          <div class="card-main">
            <h3 class="card-title">{{ item.title }}</h3>
            <p class="card-body">{{ item.body }}</p>
            <ul class="card-tags">
              <li v-for="tag in item.tags" :key="tag">{{ tag }}</li>
            </ul>
          </div>
        </article>
      </div>
    </section>

    <div class="tools" aria-label="常用工具">
      <ul class="tools-run">
        <li v-for="tool in profile.tools" :key="tool">{{ tool }}</li>
      </ul>
    </div>

    <section class="timeline">
      <header class="sec-head reveal">
        <h2 class="sec-title">一路走来</h2>
      </header>
      <ol class="tracks">
        <li v-for="item in profile.tracks" :key="item.period" class="track reveal">
          <p class="track-period">{{ item.period }}</p>
          <div class="track-main">
            <h3 class="track-role">{{ item.role }}</h3>
            <p class="track-org">
              {{ item.org }}<span v-if="item.place" class="track-place">· {{ item.place }}</span>
            </p>
            <ul class="track-points">
              <li v-for="point in item.points" :key="point">{{ point }}</li>
            </ul>
          </div>
          <ul class="track-tags">
            <li v-for="tag in item.tags" :key="tag">{{ tag }}</li>
          </ul>
        </li>
      </ol>
    </section>

    <section ref="libraryEl" class="library reveal">
      <div class="lib-left">
        <h2 class="sec-title">笔记库</h2>
        <p class="lib-line">
          已公开 <b>{{ counts.published }}</b> 篇笔记<span v-if="stats.tags"
            >，分成 <b>{{ counts.tags }}</b> 个标签</span
          >。
        </p>
        <p class="lib-note">文章会先在笔记里长出来，整理过之后才放出去。</p>
        <RouterLink class="lib-more" to="/blog">去博客看看 →</RouterLink>
      </div>
      <div class="lib-right">
        <ol v-if="recentPosts.length" class="post-list">
          <li v-for="post in recentPosts" :key="post.id" class="post">
            <RouterLink class="post-link" :to="{ name: 'blog-detail', params: { slug: post.slug } }">
              <span class="post-date">{{ monthDaySpaced(post.publishedAt) }}</span>
              <span class="post-title">{{ post.title }}</span>
              <span v-if="post.summary" class="post-summary">{{ post.summary }}</span>
            </RouterLink>
          </li>
        </ol>
        <p v-else-if="!libraryReady" class="quiet">正在读取…</p>
        <div v-else-if="postsFailed" class="lib-empty">
          <p class="lib-empty-title">文章列表没读出来</p>
          <p class="lib-empty-sub">接口暂时没有响应。可以直接去博客页看，或者重试一次。</p>
          <span class="lib-empty-actions">
            <button type="button" class="btn btn-ghost btn-sm" @click="retryPosts">重试</button>
            <RouterLink class="btn btn-ghost btn-sm" to="/blog">去博客</RouterLink>
          </span>
        </div>
        <div v-else class="lib-empty">
          <p class="lib-empty-title">还没有公开的文章</p>
          <p class="lib-empty-sub">
            第一批正在挑。这个站是我自己写的：检索用 bge-m3 向量加关键词融合，写和发布都在同一个系统里。
          </p>
          <RouterLink v-if="signedIn" class="btn btn-ghost btn-sm" to="/notes">去笔记里挑几篇</RouterLink>
        </div>
      </div>
    </section>

    <footer class="foot">
      <p class="foot-note">{{ profile.footer }}</p>
      <div class="foot-end">
        <p class="foot-dim">内容随时会改，别太当真。</p>
        <button class="to-top" type="button" @click="scrollToTop">回到顶部 ↑</button>
      </div>
      <p class="foot-legal">
        <a class="icp" :href="profile.icp.href" target="_blank" rel="noopener noreferrer">{{ profile.icp.number }}</a>
      </p>
    </footer>
  </div>
</template>

<style scoped>
.home {
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 24px 80px;
}

/* ───────── 首屏 ─────────
   苹果的产品页不讲左右分栏：一句身份、一行主张、两颗药丸按钮，
   然后把真正的东西（图谱）放大放在下面。 */
.hero {
  padding: 96px 0 64px;
  text-align: center;
}

.eyebrow {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--ink-2);
  font-size: 14px;
}

.live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--ok);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 18%, transparent);
}

.eyebrow-sep {
  color: var(--ink-3);
  opacity: 0.6;
}

.site-title {
  margin-top: 18px;
  font-size: clamp(56px, 9vw, 104px);
  font-weight: 600;
  line-height: 1.02;
  letter-spacing: -0.045em;
}

.latin {
  margin-top: 16px;
  color: var(--ink-3);
  font-size: 15px;
  letter-spacing: 0.01em;
}

.latin span {
  margin: 0 6px;
}

.latin-name {
  margin-left: 0 !important;
  color: var(--ink-2);
  font-weight: 500;
}

.role {
  margin-top: 44px;
  font-size: clamp(26px, 3.4vw, 40px);
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.025em;
}

.intro {
  max-width: 34rem;
  margin: 16px auto 0;
  color: var(--ink-2);
  font-size: 19px;
  line-height: 1.55;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 16px;
  margin-top: 32px;
}

.actions .btn {
  height: 44px;
  padding: 0 26px;
  font-size: 16px;
}

.links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 22px;
  margin: 22px 0 0;
  padding: 0;
  list-style: none;
  font-size: 14px;
}

.links a {
  color: var(--pen);
  text-decoration: none;
}

.links a:hover {
  text-decoration: underline;
}

/* ───────── 图谱台 ─────────
   浅灰台面把图谱当成「产品图」托起来，这是苹果最典型的单品展示方式。 */
.showcase {
  margin-top: 8px;
}

.showcase-inner {
  padding: clamp(20px, 3vw, 36px);
  border-radius: 28px;
  background: var(--paper-deep);
}

.showcase :deep(.knowledge-graph) {
  border: 0;
  border-radius: 18px;
  box-shadow: var(--lift-2);
}

.atlas-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
  color: var(--ink-2);
  font-size: 14px;
  font-weight: 500;
}

.atlas-note {
  color: var(--ink-3);
  font-size: 13px;
  font-weight: 400;
}

.atlas-empty {
  display: grid;
  height: 460px;
  place-items: center;
  border-radius: 18px;
  background: var(--surface);
  color: var(--ink-3);
  font-size: 14px;
}

/* ───────── 当前状态：一行规格 ───────── */
.now-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 28px;
  margin-top: 8px;
  padding: 56px 0 0;
}

.now-title-cell {
  display: none;
}

.now-cell {
  min-width: 0;
  font-size: 15px;
  line-height: 1.5;
}

.now-term {
  display: block;
  margin-bottom: 6px;
  color: var(--ink-3);
  font-size: 13px;
}

.now-cell strong {
  display: block;
  font-weight: 500;
}

.now-period {
  grid-column: 1 / -1;
  padding-top: 4px;
  color: var(--ink-3);
  font-size: 13px;
}

/* ───────── 指标 ───────── */
.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 24px;
  margin-top: 64px;
  padding-top: 56px;
  border-top: 1px solid var(--hairline);
}

.metric {
  padding: 0;
}

.metric-num {
  font-size: clamp(44px, 5vw, 64px);
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.035em;
  font-variant-numeric: tabular-nums;
}

.metric-suffix {
  margin-left: 2px;
  color: var(--ink-3);
  font-size: 0.38em;
  font-weight: 500;
}

.metric-label {
  margin-top: 12px;
  font-size: 15px;
  font-weight: 500;
}

.metric-src {
  margin-top: 4px;
  color: var(--ink-3);
  font-size: 12px;
  line-height: 1.5;
}

/* ───────── 分节 ───────── */
.focus,
.timeline,
.library {
  margin-top: 120px;
}

.sec-head {
  margin-bottom: 32px;
}

.sec-title {
  font-size: clamp(32px, 4vw, 48px);
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: -0.025em;
}

/* 卡片：浅灰底、大圆角，没有边框和投影 */
.cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 28px;
  border-radius: 20px;
  background: var(--paper-deep);
}

.card-index {
  color: var(--ink-3);
  font-size: 13px;
}

.card-main {
  min-width: 0;
}

.card-title {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.015em;
}

.card-body {
  margin-top: 8px;
  color: var(--ink-2);
  font-size: 15px;
  line-height: 1.6;
}

.card-tags,
.track-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 14px 0 0;
  padding: 0;
  list-style: none;
}

.card-tags li,
.track-tags li,
.tools-run li {
  padding: 5px 11px;
  border: 0;
  border-radius: var(--pill);
  background: var(--paper-deep);
  color: var(--ink-2);
  font-size: 12px;
}

.card-tags li {
  background: var(--surface);
}

.tools {
  margin-top: 96px;
  padding: 0;
}

.tools-run {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.tracks {
  margin: 0;
  padding: 0;
  list-style: none;
}

.track {
  display: grid;
  grid-template-columns: 150px minmax(0, 1fr) minmax(120px, 0.28fr);
  gap: 24px;
  padding: 32px 0;
  border-bottom: 1px solid var(--hairline);
}

.tracks li:first-child {
  border-top: 1px solid var(--hairline);
}

.track-period {
  color: var(--ink-3);
  font-size: 13px;
  line-height: 1.5;
}

.track-role {
  font-size: 21px;
  font-weight: 600;
  letter-spacing: -0.012em;
}

.track-org {
  margin-top: 4px;
  color: var(--ink-3);
  font-size: 14px;
}

.track-points {
  margin: 14px 0 0;
  padding-left: 18px;
  color: var(--ink-2);
  font-size: 15px;
  line-height: 1.65;
}

.track-tags {
  align-content: flex-start;
  justify-content: flex-end;
  margin-top: 0;
}

/* ───────── 笔记库 ───────── */
.library {
  display: grid;
  grid-template-columns: minmax(240px, 0.34fr) minmax(0, 1fr);
  gap: 64px;
}

.lib-line {
  margin-top: 18px;
  color: var(--ink-2);
  font-size: 17px;
  line-height: 1.6;
}

.lib-line b {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.lib-note {
  margin-top: 10px;
  color: var(--ink-3);
  font-size: 14px;
  line-height: 1.6;
}

.lib-more {
  display: inline-flex;
  margin-top: 20px;
  color: var(--pen);
  font-size: 15px;
  font-weight: 500;
  text-decoration: none;
}

.post-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.post + .post {
  border-top: 1px solid var(--hairline);
}

.post-link {
  display: grid;
  grid-template-columns: 56px minmax(160px, 0.34fr) minmax(0, 1fr);
  gap: 20px;
  align-items: baseline;
  padding: 18px 0;
  color: inherit;
  text-decoration: none;
}

.post-link:hover {
  text-decoration: none;
}

.post-link:hover .post-title {
  color: var(--pen);
}

.post-date {
  color: var(--ink-3);
  font-size: 13px;
}

.post-title {
  font-size: 18px;
  font-weight: 500;
  line-height: 1.35;
  letter-spacing: -0.01em;
}

.post-summary {
  display: -webkit-box;
  overflow: hidden;
  color: var(--ink-3);
  font-size: 14px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.quiet {
  color: var(--ink-3);
}

.lib-empty {
  padding: 28px;
  border-radius: 20px;
  background: var(--paper-deep);
}

.lib-empty-title {
  font-weight: 600;
}

.lib-empty-sub {
  margin-top: 8px;
  color: var(--ink-2);
  font-size: 15px;
  line-height: 1.6;
}

.lib-empty-actions {
  display: flex;
  gap: 10px;
  margin-top: 16px;
}

/* ───────── 页脚 ───────── */
.foot {
  margin-top: 120px;
  padding-top: 32px;
  border-top: 1px solid var(--hairline);
  text-align: center;
}

.foot-note {
  color: var(--ink-2);
  font-size: 14px;
}

.foot-end {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  margin-top: 10px;
}

.foot-dim,
.foot-legal {
  color: var(--ink-3);
  font-size: 12px;
}

.to-top {
  padding: 0;
  border: 0;
  background: none;
  color: var(--pen);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.icp {
  color: var(--ink-3);
  font-size: 12px;
  text-decoration: none;
}

.reveal {
  opacity: 0;
  transform: translateY(10px);
  transition:
    opacity 500ms var(--ease-out),
    transform 500ms var(--ease-out);
}

.reveal.is-in {
  opacity: 1;
  transform: none;
}

@media (max-width: 900px) {
  .cards {
    grid-template-columns: 1fr;
  }

  .now-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 32px 24px;
  }

  .library {
    grid-template-columns: 1fr;
    gap: 40px;
  }

  .track {
    grid-template-columns: 1fr;
    gap: 10px;
  }

  .track-tags {
    justify-content: flex-start;
  }
}

@media (max-width: 680px) {
  .home {
    padding: 0 20px 64px;
  }

  .hero {
    padding: 64px 0 40px;
  }

  .site-title {
    font-size: clamp(48px, 15vw, 68px);
    letter-spacing: -0.035em;
  }

  .role {
    margin-top: 32px;
    font-size: 26px;
  }

  .intro {
    font-size: 17px;
  }

  .actions .btn {
    height: 40px;
    padding: 0 20px;
    font-size: 15px;
  }

  .showcase-inner {
    padding: 16px;
    border-radius: 22px;
  }

  .atlas-head {
    flex-direction: column;
    gap: 4px;
  }

  .atlas-empty {
    height: 360px;
  }

  .now-strip,
  .metrics {
    grid-template-columns: 1fr;
    gap: 20px;
  }

  .metrics {
    margin-top: 48px;
    padding-top: 40px;
  }

  .focus,
  .timeline,
  .library,
  .foot {
    margin-top: 80px;
  }

  .post-link {
    grid-template-columns: 48px minmax(0, 1fr);
    gap: 14px;
  }

  .post-summary {
    display: none;
  }
}
</style>
