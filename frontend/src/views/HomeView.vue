<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { monthDaySpaced } from '../lib/date'
import { getBlogStats, listPublishedNotes, type BlogStats, type NoteSummary } from '../api/notes'
import { profile } from '../lib/profile'
import SealMark from '../components/SealMark.vue'
import SiteFoot from '../components/SiteFoot.vue'

const posts = ref<NoteSummary[]>([])
const ready = ref(false)
const failed = ref(false)
const stats = ref<BlogStats>({ published: 0, tags: 0 })
const statsShown = reactive({ published: 0, tags: 0 })
const metricShown = reactive(profile.highlights.map(() => 0))
const metricsEl = ref<HTMLElement>()
const reduceMotion = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* ───────── 数字滚动 ─────────
   前段快、末段收，读起来像「落定」而不是匀速跳。prefers-reduced-motion 时直接落值。 */
function countTo(target: number, decimals: number, assign: (value: number) => void) {
  if (reduceMotion) {
    assign(target)
    return
  }
  const duration = 1100
  const start = performance.now()
  const step = (now: number) => {
    const progress = Math.min(1, (now - start) / duration)
    const eased = 1 - Math.pow(1 - progress, 3)
    assign(Number((target * eased).toFixed(decimals)))
    if (progress < 1) window.requestAnimationFrame(step)
  }
  window.requestAnimationFrame(step)
}

function metricText(index: number, decimals: number) {
  return (metricShown[index] ?? 0).toFixed(decimals)
}

/* ───────── 进场观察 ───────── */
let revealObserver: IntersectionObserver | null = null
let metricObserver: IntersectionObserver | null = null

/** 数据异步到达后新渲染的节点也要补观察，否则它们永远停在透明态 */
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
    window.setTimeout(() => countTo(item.value, item.decimals, (value) => (metricShown[index] = value)), index * 90)
  })
}

function runStats() {
  countTo(stats.value.published, 0, (value) => (statsShown.published = value))
  countTo(stats.value.tags, 0, (value) => (statsShown.tags = value))
}

onMounted(async () => {
  if ('IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) entry.target.classList.add('is-in')
        })
      },
      { rootMargin: '-6% 0px -10% 0px' },
    )
    if (metricsEl.value) {
      metricObserver = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return
          runMetrics()
          metricObserver?.disconnect()
        },
        { threshold: 0.3 },
      )
      metricObserver.observe(metricsEl.value)
    }
    await observeReveals()
  } else {
    document.querySelectorAll<HTMLElement>('.home .reveal').forEach((el) => el.classList.add('is-in'))
    runMetrics()
  }

  // 统计与文章互不依赖，并行发出；allSettled 让其中一个失败不影响另一个
  const [statsResult, postsResult] = await Promise.allSettled([getBlogStats(), listPublishedNotes(0, 4)])
  if (statsResult.status === 'fulfilled') {
    stats.value = statsResult.value
    runStats()
  }
  failed.value = postsResult.status === 'rejected'
  posts.value = postsResult.status === 'fulfilled' ? postsResult.value.content : []
  ready.value = true
  await observeReveals()
})

onBeforeUnmount(() => {
  revealObserver?.disconnect()
  metricObserver?.disconnect()
})

/** 外链与 mailto 新开窗口；/api 下的地址交给浏览器直连；其余走路由 */
function linkKind(href?: string): 'none' | 'external' | 'raw' | 'internal' {
  if (!href) return 'none'
  if (/^(https?:|mailto:)/i.test(href)) return 'external'
  if (href.startsWith('/api')) return 'raw'
  return 'internal'
}
</script>

<template>
  <div class="page home">
    <div class="edition-line" aria-label="网站栏目">
      <span>一隅 · 笔记与文章</span>
      <span>RESEARCH / NOTES / IDEAS</span>
    </div>
    <!-- ───────── 首屏：一张名片 ───────── -->
    <section class="hero">
      <span class="hero-wash" aria-hidden="true" />

      <div class="hero-grid">
        <div class="hero-main">
          <p class="eyebrow">
            <span class="pulse-dot" aria-hidden="true" />
            <span>{{ profile.status }}</span>
            <span class="sep" aria-hidden="true">·</span>
            <span class="place">{{ profile.location }}</span>
          </p>

          <div class="name-row">
            <h1 class="name">{{ profile.name }}</h1>
            <SealMark class="hero-seal" :size="52" stamp />
          </div>

          <p class="latin">{{ profile.latin }}<span class="sep" aria-hidden="true">·</span>{{ profile.handle }}</p>
          <p class="role">{{ profile.role }}</p>
          <p class="intro">{{ profile.intro }}</p>

          <div class="actions">
            <RouterLink class="btn btn-primary" to="/blog">读文章</RouterLink>
            <a class="btn btn-ghost" href="/tools/work-worth/index.html">体验小测试</a>
            <a class="btn btn-ghost" href="https://github.com/tsgfx" target="_blank" rel="noopener">GitHub</a>
            <a class="btn btn-ghost" href="mailto:grcsxb269@163.com">联系</a>
          </div>

          <ul class="links" aria-label="更多入口">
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
        </div>

        <aside class="now" aria-label="当前状态">
          <p class="now-head">
            <span class="now-label">现在</span>
            <span class="now-live" aria-hidden="true" />
          </p>
          <dl class="now-list">
            <div v-for="row in profile.now" :key="row.label" class="now-row">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
          <p class="now-foot">{{ profile.nowNote }}</p>
        </aside>
      </div>

      <nav class="anchors" aria-label="页内导航">
        <a href="#focus">项目</a>
        <a href="#track">经历</a>
        <a href="#recent">近作</a>
      </nav>
    </section>

    <!-- ───────── 数字 ───────── -->
    <section ref="metricsEl" class="metrics" aria-label="几个数字">
      <div
        v-for="(item, index) in profile.highlights"
        :key="item.label"
        class="metric reveal"
        :style="{ '--i': index }"
      >
        <p class="metric-num">
          {{ metricText(index, item.decimals) }}<span class="metric-suffix">{{ item.suffix }}</span>
        </p>
        <p class="metric-label">{{ item.label }}</p>
        <p class="metric-src">{{ item.source }}</p>
      </div>
    </section>

    <!-- ───────── 在做的事（原「项目」页） ───────── -->
    <section id="focus" class="block">
      <header class="sec-head reveal">
        <div>
          <p class="sec-kicker">Focus</p>
          <h2 class="sec-title">在做的事</h2>
        </div>
      </header>

      <div class="cards">
        <article v-for="(item, index) in profile.focus" :key="item.index" class="card reveal" :style="{ '--i': index }">
          <span class="card-index">{{ item.index }}</span>
          <h3 class="card-title">{{ item.title }}</h3>
          <p class="card-body">{{ item.body }}</p>
          <ul class="chips" aria-label="相关方向">
            <li v-for="tag in item.tags" :key="tag">{{ tag }}</li>
          </ul>
        </article>
      </div>
    </section>

    <!-- ───────── 工具箱：缓慢横向滚动的标签带 ───────── -->
    <div class="tools" aria-label="常用工具">
      <div class="tools-track">
        <ul class="tools-run">
          <li v-for="tool in profile.tools" :key="`a-${tool}`">{{ tool }}</li>
        </ul>
        <ul class="tools-run" aria-hidden="true">
          <li v-for="tool in profile.tools" :key="`b-${tool}`">{{ tool }}</li>
        </ul>
      </div>
    </div>

    <!-- ───────── 经历（原「关于」页） ───────── -->
    <section id="track" class="block">
      <header class="sec-head reveal">
        <div>
          <p class="sec-kicker">Track</p>
          <h2 class="sec-title">一路走来</h2>
        </div>
      </header>

      <ol class="tracks">
        <li v-for="(item, index) in profile.tracks" :key="item.period" class="track reveal" :style="{ '--i': index }">
          <span class="track-dot" aria-hidden="true" />
          <p class="track-period">{{ item.period }}</p>
          <div class="track-main">
            <h3 class="track-role">{{ item.role }}</h3>
            <p class="track-org">
              {{ item.org }}<span v-if="item.place"> · {{ item.place }}</span>
            </p>
            <ul class="track-points">
              <li v-for="point in item.points" :key="point">{{ point }}</li>
            </ul>
            <ul class="chips">
              <li v-for="tag in item.tags" :key="tag">{{ tag }}</li>
            </ul>
          </div>
        </li>
      </ol>
    </section>

    <!-- ───────── 近作 ───────── -->
    <section id="recent" class="block">
      <header class="sec-head reveal">
        <div>
          <p class="sec-kicker">Library</p>
          <h2 class="sec-title">近作</h2>
        </div>
        <p v-if="statsShown.published || statsShown.tags" class="lib-stat">
          已公开 <b>{{ statsShown.published }}</b> 篇 · <b>{{ statsShown.tags }}</b> 个标签
        </p>
      </header>

      <ol v-if="posts.length" class="posts">
        <li v-for="post in posts" :key="post.id" class="post">
          <RouterLink class="post-link" :to="{ name: 'blog-detail', params: { slug: post.slug } }">
            <time class="post-date" :datetime="post.publishedAt">{{ monthDaySpaced(post.publishedAt) }}</time>
            <span class="post-title">{{ post.title }}</span>
            <span v-if="post.summary" class="post-summary">{{ post.summary }}</span>
          </RouterLink>
        </li>
      </ol>
      <p v-else-if="!ready" class="quiet">正在读取…</p>
      <p v-else-if="failed" class="quiet">
        文章列表暂时没读出来，可以去 <RouterLink to="/blog">文章页</RouterLink> 看看。
      </p>
      <p v-else class="quiet">还没有公开的文章。</p>

      <RouterLink class="more" to="/blog">读全部文章 →</RouterLink>
    </section>

    <SiteFoot />
  </div>
</template>

<style scoped>
.home {
  max-width: 68rem;
  margin-inline: auto;
  padding-top: var(--space-5);
  /* 首屏的墨晕故意画到栏外；不裁掉的话移动端会把布局视口撑宽，
     整页被缩小、固定元素（右下闪念按钮）被推到屏外 */
  overflow-x: clip;
}

.edition-line {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  padding-block: var(--space-3);
  border-block: 1px solid var(--ink);
  color: var(--ink-2);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.08em;
}

/* ───────── 首屏 ───────── */
.hero {
  position: relative;
  isolation: isolate;
  padding-bottom: var(--space-5);
}

.hero-wash {
  position: absolute;
  z-index: -1;
  top: -70px;
  left: -100px;
  width: 500px;
  height: 360px;
  border-radius: 50%;
  background:
    radial-gradient(closest-side at 46% 44%, var(--wash) 0%, transparent 68%),
    radial-gradient(closest-side at 70% 62%, var(--wash-pen) 0%, transparent 62%);
  filter: blur(6px);
  pointer-events: none;
  transform: rotate(-6deg);
}

.hero-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(15rem, 19rem);
  gap: clamp(2rem, 7vw, 7rem);
  align-items: end;
  padding-block: clamp(3rem, 7vw, 6rem) var(--space-5);
}

.eyebrow {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--ink-3);
  font-size: var(--text-sm);
  letter-spacing: 0.04em;
}

.pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--pen);
  box-shadow: 0 0 0 0 var(--pen-soft);
  animation: pulse 2.6s var(--ease-soft) infinite;
}

@keyframes pulse {
  0% {
    box-shadow: 0 0 0 0 var(--pen-soft);
  }
  70% {
    box-shadow: 0 0 0 9px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}

.sep {
  color: var(--ink-3);
  opacity: 0.6;
}

.name-row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin-top: var(--space-3);
}

.name {
  position: relative;
  display: inline-block;
  font-size: clamp(48px, 8vw, 88px);
  font-weight: 600;
  letter-spacing: 0.1em;
  line-height: 1.12;
  color: var(--ink);
  text-wrap: balance;
}

/* 名字下的一笔淡朱横画：起笔重、收笔轻 */
.name::after {
  content: '';
  position: absolute;
  left: -2%;
  right: -2%;
  bottom: -0.14em;
  height: 3px;
  border-radius: 2px;
  background: linear-gradient(90deg, var(--pen) 0%, color-mix(in srgb, var(--pen) 18%, transparent) 100%);
  opacity: 0.5;
  transform: rotate(-0.5deg);
}

.hero-seal {
  flex: none;
  margin-bottom: 6px;
}

.latin {
  margin-top: var(--space-4);
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  letter-spacing: 0.04em;
}

.latin .sep {
  margin-inline: 8px;
}

.role {
  margin-top: 6px;
  color: var(--pen);
  font-size: var(--text-md);
  letter-spacing: 0.12em;
}

.intro {
  max-width: 34rem;
  margin-top: var(--space-4);
  color: var(--ink-2);
  font-size: var(--text-lg);
  line-height: 1.95;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-top: var(--space-5);
}

.links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
  margin: var(--space-5) 0 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-sm);
}

.links a,
.links .plain {
  color: var(--ink-3);
}

.links a:hover {
  color: var(--pen);
}

/* 「现在」面板 */
.now {
  background: transparent;
  border-top: 2px solid var(--ink);
  border-bottom: 1px solid var(--hairline);
  padding: var(--space-4) 0;
}

.now-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 0 var(--space-3);
}

.now-label {
  font-size: var(--text-xs);
  letter-spacing: 0.28em;
  color: var(--ink-3);
}

.now-live {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--pen);
  animation: pulse 2.6s var(--ease-soft) infinite;
}

.now-list {
  margin: 0;
}

.now-row {
  display: grid;
  grid-template-columns: 3.2rem 1fr;
  gap: var(--space-2);
  padding: 6px 0;
  font-size: var(--text-sm);
}

.now-row + .now-row {
  border-top: 1px dashed var(--hairline);
}

.now-row dt {
  color: var(--ink-3);
}

.now-row dd {
  margin: 0;
  color: var(--ink-2);
}

.now-foot {
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--hairline);
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

/* 页内锚点 */
.anchors {
  display: flex;
  gap: var(--space-5);
  margin-top: var(--space-6);
  padding-top: var(--space-4);
  border-top: 1px solid var(--hairline);
}

.anchors a {
  color: var(--ink-3);
  font-size: var(--text-sm);
  letter-spacing: 0.08em;
  transition: color var(--dur-1) var(--ease-soft);
}

.anchors a:hover {
  color: var(--pen);
}

/* ───────── 数字 ───────── */
.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-4);
  margin-top: var(--space-6);
  padding: var(--space-5) 0;
  border-block: 1px solid var(--hairline);
}

.metric-num {
  font-family: var(--font-mono);
  font-size: clamp(24px, 3.2vw, 32px);
  font-weight: 600;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.metric-suffix {
  font-size: 0.55em;
  color: var(--pen);
}

.metric-label {
  margin-top: 4px;
  color: var(--ink-2);
  font-size: var(--text-sm);
}

.metric-src {
  margin-top: 6px;
  color: var(--ink-3);
  font-size: var(--text-xs);
  line-height: 1.7;
}

/* ───────── 区块 ───────── */
.block {
  margin-top: var(--space-7);
  scroll-margin-top: 90px;
}

.sec-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-5);
}

.sec-kicker {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.3em;
  text-transform: uppercase;
}

.sec-title {
  margin-top: 4px;
  color: var(--ink);
  font-size: var(--text-h3);
  font-weight: 600;
  letter-spacing: 0.1em;
  text-wrap: balance;
}

/* ───────── 卡片 ───────── */
.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
  gap: var(--space-4);
}

.card {
  display: flex;
  flex-direction: column;
  padding: var(--space-4) 0;
  background: transparent;
  border: 0;
  border-top: 1px solid var(--ink);
  border-radius: 0;
  transition:
    transform var(--dur-2) var(--ease-out),
    border-color var(--dur-2) var(--ease-soft),
    box-shadow var(--dur-2) var(--ease-soft);
}

@media (hover: hover) and (pointer: fine) {
  .card:hover {
    transform: translateY(-3px);
    border-color: var(--pen);
    box-shadow: var(--lift-2, 0 14px 36px -24px rgba(26, 24, 21, 0.4));
  }
}

.card-index {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--pen);
  opacity: 0.8;
}

.card-title {
  margin-top: var(--space-2);
  color: var(--ink);
  font-size: var(--text-lg);
  font-weight: 600;
  letter-spacing: 0.02em;
}

.card-body {
  flex: 1;
  margin-top: var(--space-2);
  color: var(--ink-2);
  font-size: var(--text-sm);
  line-height: 1.9;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px var(--space-3);
  margin: var(--space-3) 0 0;
  padding: 0;
  list-style: none;
}

.chips li {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
}

.chips li::before {
  content: '· ';
  color: var(--pen);
}

/* ───────── 工具滚动带 ───────── */
.tools {
  overflow: hidden;
  margin-top: var(--space-6);
  padding-block: var(--space-3);
  border-block: 1px solid var(--hairline);
  mask-image: linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent);
}

.tools-track {
  display: flex;
  width: max-content;
  animation: marquee 40s linear infinite;
}

.tools:hover .tools-track,
.tools:focus-within .tools-track {
  animation-play-state: paused;
}

.tools-run {
  display: flex;
  gap: var(--space-6);
  margin: 0;
  padding: 0 var(--space-6) 0 0;
  list-style: none;
}

.tools-run li {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  white-space: nowrap;
}

@keyframes marquee {
  to {
    transform: translateX(-50%);
  }
}

/* 触屏没有 hover：不自动滚动，改成可横向滑动的静态标签带 */
@media (hover: none) {
  .tools {
    mask-image: none;
  }

  .tools-track {
    width: auto;
    overflow-x: auto;
    animation: none;
  }

  .tools-run[aria-hidden='true'] {
    display: none;
  }
}

/* ───────── 时间线 ───────── */
.tracks {
  position: relative;
  margin: 0;
  padding: 0 0 0 var(--space-5);
  list-style: none;
  border-left: 1px solid var(--hairline);
}

.track {
  position: relative;
  padding-bottom: var(--space-6);
}

.track:last-child {
  padding-bottom: 0;
}

.track-dot {
  position: absolute;
  left: calc(-1 * var(--space-5) - 4px);
  top: 7px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--paper);
  border: 2px solid var(--pen);
}

.track-period {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.06em;
}

.track-role {
  margin-top: 4px;
  color: var(--ink);
  font-size: var(--text-lg);
  font-weight: 600;
}

.track-org {
  margin-top: 2px;
  color: var(--ink-3);
  font-size: var(--text-sm);
}

.track-points {
  margin: var(--space-3) 0 0;
  padding-left: 1.15em;
  color: var(--ink-2);
  font-size: var(--text-md);
  line-height: 1.95;
}

.track-points li + li {
  margin-top: var(--space-1);
}

/* ───────── 近作 ───────── */
.lib-stat {
  color: var(--ink-3);
  font-size: var(--text-sm);
  white-space: nowrap;
}

.lib-stat b {
  color: var(--pen);
  font-family: var(--font-mono);
  font-weight: 600;
}

.posts {
  margin: 0;
  padding: 0;
  list-style: none;
}

.post + .post {
  border-top: 1px solid var(--hairline);
}

.post-link {
  display: grid;
  grid-template-columns: 5.5rem 1fr;
  gap: 0 var(--space-4);
  padding: var(--space-4) 0;
  align-items: baseline;
}

.post-date {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  transition: color var(--dur-1) var(--ease-soft);
}

.post-title {
  color: var(--ink);
  font-size: var(--text-lg);
  transition: color var(--dur-1) var(--ease-soft);
}

.post-summary {
  grid-column: 2;
  margin-top: 4px;
  color: var(--ink-3);
  font-size: var(--text-sm);
  line-height: 1.7;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.post-link:hover .post-title,
.post-link:hover .post-date {
  color: var(--pen);
}

.quiet {
  color: var(--ink-3);
}

.more {
  display: inline-block;
  margin-top: var(--space-5);
  color: var(--pen);
  font-size: var(--text-sm);
}

/* ───────── 进场动画 ───────── */
.reveal {
  opacity: 0;
  transform: translateY(14px);
  transition:
    opacity 0.55s var(--ease-out),
    transform 0.55s var(--ease-out);
  transition-delay: calc(var(--i, 0) * 60ms);
}

.reveal.is-in {
  opacity: 1;
  transform: none;
}

@media (prefers-reduced-motion: reduce) {
  .reveal {
    opacity: 1;
    transform: none;
    transition: none;
  }

  .pulse-dot,
  .now-live,
  .tools-track {
    animation: none;
  }

  .tools {
    mask-image: none;
  }

  .tools-track {
    width: auto;
    overflow-x: auto;
  }
}

/* ───────── 窄屏 ───────── */
@media (max-width: 880px) {
  .hero-grid {
    grid-template-columns: 1fr;
  }

  .now {
    max-width: 26rem;
  }

  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .name {
    letter-spacing: 0.04em;
  }

  .post-link {
    grid-template-columns: 4.5rem 1fr;
    gap: 0 var(--space-3);
  }

  .metrics {
    gap: var(--space-3);
  }
}
</style>
