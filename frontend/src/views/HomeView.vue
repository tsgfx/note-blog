<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { monthDaySpaced } from '../lib/date'
import { listPublishedNotes, type NoteSummary } from '../api/notes'
import { profile } from '../lib/profile'
import SealMark from '../components/SealMark.vue'
import SiteFoot from '../components/SiteFoot.vue'

const posts = ref<NoteSummary[]>([])
const ready = ref(false)
const failed = ref(false)

/** 首页只放最近 5 篇；长页的统计、项目、时间线都搬去 /about、/projects */
async function load() {
  try {
    posts.value = (await listPublishedNotes(0, 5)).content
  } catch {
    failed.value = true
  } finally {
    ready.value = true
  }
}

onMounted(load)
</script>

<template>
  <div class="page home">
    <header class="hero">
      <span class="hero-wash" aria-hidden="true" />
      <p class="eyebrow">{{ profile.status }} · {{ profile.location }}</p>
      <div class="title-row">
        <h1 class="title">
          一隅笔记
          <svg class="title-brush" viewBox="0 0 320 18" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <filter id="brushRough" x="-4%" y="-60%" width="108%" height="220%">
                <feTurbulence type="fractalNoise" baseFrequency="0.035 0.9" numOctaves="2" seed="4" result="n" />
                <feDisplacementMap in="SourceGraphic" in2="n" scale="2.4" xChannelSelector="R" yChannelSelector="G" />
              </filter>
            </defs>
            <!-- 笔锋：起笔厚、收笔细，边缘被滤镜啃出毛边 -->
            <path
              class="brush-fill"
              filter="url(#brushRough)"
              d="M6 15.5 C52 6 112 3.6 172 6.4 C232 9.2 284 6.8 314 8.6 L312 12.2 C282 14.4 232 16.4 172 13.6 C112 10.8 56 17.6 7 18.6 Z"
            />
          </svg>
        </h1>
        <SealMark class="hero-seal" :size="64" stamp />
      </div>
      <p class="intro">{{ profile.intro }}</p>
      <nav class="hero-nav" aria-label="分区">
        <RouterLink to="/blog">文章</RouterLink>
        <RouterLink to="/projects">项目</RouterLink>
        <RouterLink to="/about">关于</RouterLink>
      </nav>

      <!-- 竖排落款：取账号 handle，落在标题右侧的留白里 -->
      <span class="colophon" aria-hidden="true">{{ profile.handle }}</span>
    </header>

    <hr class="ink-rule" aria-hidden="true" />

    <section class="recent" aria-labelledby="recent-h">
      <h2 id="recent-h" class="sec-title">近作</h2>
      <ol v-if="posts.length" class="list">
        <li v-for="post in posts" :key="post.id" class="row">
          <RouterLink class="row-link" :to="{ name: 'blog-detail', params: { slug: post.slug } }">
            <time class="row-date" :datetime="post.publishedAt">{{ monthDaySpaced(post.publishedAt) }}</time>
            <span class="row-title">{{ post.title }}</span>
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
  max-width: 44rem;
  margin-inline: auto;
  padding-top: var(--space-7);
}

.hero {
  position: relative;
  padding: var(--space-6) 0 var(--space-4);
  isolation: isolate;
}

/* 标题后面一团淡墨，像纸背洇过来的一点水痕 */
.hero-wash {
  position: absolute;
  z-index: -1;
  top: -60px;
  left: -90px;
  width: 480px;
  height: 340px;
  border-radius: 50%;
  background:
    radial-gradient(closest-side at 46% 44%, var(--wash) 0%, transparent 68%),
    radial-gradient(closest-side at 68% 60%, var(--wash-pen) 0%, transparent 62%);
  filter: blur(6px);
  pointer-events: none;
  transform: rotate(-6deg);
}

.eyebrow {
  color: var(--ink-3);
  font-size: var(--text-sm);
  letter-spacing: 0.04em;
}

.title-row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  margin-top: var(--space-3);
}

.title {
  position: relative;
  display: inline-block;
  font-size: clamp(40px, 7vw, 58px);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--ink);
  line-height: 1.1;
}

/* 标题下一笔淡墨横画，起笔重、收笔轻，边缘被滤镜啃出毛边 */
.title-brush {
  position: absolute;
  left: 0.02em;
  right: -0.02em;
  bottom: -0.24em;
  height: 0.26em;
  width: auto;
  overflow: visible;
}

.brush-fill {
  fill: var(--pen);
  opacity: 0.5;
  transform-origin: left center;
  animation: brushSweep 900ms var(--ease-out) 500ms both;
}

/* 用横向擦出代替描边：像一笔从左扫到右 */
@keyframes brushSweep {
  from {
    clip-path: inset(0 100% -20% 0);
  }
  to {
    clip-path: inset(0 0 -20% 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .brush-fill {
    animation: none;
  }
}

.hero-seal {
  flex: none;
  margin-bottom: 6px;
}

.intro {
  max-width: 32rem;
  margin-top: var(--space-5);
  color: var(--ink-2);
  font-size: var(--text-lg);
  line-height: 2;
}

.hero-nav {
  display: flex;
  gap: var(--space-5);
  margin-top: var(--space-5);
}

.hero-nav a {
  position: relative;
  color: var(--ink);
  font-size: var(--text-md);
  transition: color var(--dur-1) var(--ease-soft);
}

.hero-nav a::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -3px;
  height: 1.5px;
  background: var(--pen);
  transform: scaleX(0);
  transform-origin: left;
  transition: transform var(--dur-2) var(--ease-out);
}

.hero-nav a:hover {
  color: var(--pen);
  text-decoration: none;
}

.hero-nav a:hover::after {
  transform: scaleX(1);
}

/* 竖排落款：宽屏落在标题右侧留白，窄屏收起 */
.colophon {
  position: absolute;
  top: 2.4rem;
  right: 0;
  writing-mode: vertical-rl;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  letter-spacing: 0.36em;
  color: var(--ink-3);
  opacity: 0.55;
  pointer-events: none;
}

@media (max-width: 720px) {
  .colophon {
    display: none;
  }
}

.sec-title {
  font-size: var(--text-h3);
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--ink);
}

.list {
  margin: var(--space-4) 0 0;
  padding: 0;
  list-style: none;
}

.row + .row {
  border-top: 1px solid var(--hairline);
}

.row-link {
  display: grid;
  grid-template-columns: 5.5rem 1fr;
  gap: var(--space-4);
  align-items: baseline;
  padding: var(--space-4) 0;
  color: var(--ink-2);
}

.row-link:hover {
  text-decoration: none;
}

.row-date {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  transition: color var(--dur-1) var(--ease-soft);
}

.row-title {
  font-size: var(--text-lg);
  color: var(--ink);
  transition: color var(--dur-1) var(--ease-soft);
}

/* 悬停：标题与日期一起由墨转朱，像笔尖扫过 */
.row-link:hover .row-title,
.row-link:hover .row-date {
  color: var(--pen);
}

.quiet {
  margin-top: var(--space-4);
  color: var(--ink-3);
}

.more {
  display: inline-block;
  margin-top: var(--space-5);
  color: var(--pen);
  font-size: var(--text-sm);
}

@media (max-width: 560px) {
  .title {
    letter-spacing: 0.04em;
  }
  .row-link {
    grid-template-columns: 4.5rem 1fr;
    gap: var(--space-3);
  }
}
</style>
