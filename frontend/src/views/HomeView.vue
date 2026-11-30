<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { listPublishedNotes, type NoteSummary } from '../api/notes'
import SiteFoot from '../components/SiteFoot.vue'
import { profile } from '../lib/profile'

const posts = ref<NoteSummary[]>([])
const ready = ref(false)
const failed = ref(false)

const stackLine = computed(() => `常用 ${profile.tools.slice(0, 6).join('、')}。`)

function dateDot(value?: string): string {
  return value ? value.slice(0, 10).replace(/-/g, '.') : ''
}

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
  <div class="home">
    <aside class="vertical-title" aria-hidden="true">
      <span class="vt-text">一隅笔记</span>
      <span class="vt-seal">印</span>
    </aside>

    <header class="intro">
      <h1>一隅笔记</h1>
      <p class="byline">{{ profile.name }} · {{ profile.latin }} · {{ profile.handle }}</p>
      <p class="lead">{{ profile.intro }}</p>
      <p class="lead">{{ stackLine }}</p>
    </header>

    <section class="recent" aria-labelledby="recent-title">
      <h2 id="recent-title">最近写的</h2>
      <ol v-if="posts.length" class="entries">
        <li v-for="post in posts" :key="post.id">
          <RouterLink :to="{ name: 'blog-detail', params: { slug: post.slug } }">
            <time>{{ dateDot(post.publishedAt) }}</time>
            <span class="title">{{ post.title }}</span>
          </RouterLink>
        </li>
      </ol>
      <p v-else-if="!ready" class="quiet">正在读取…</p>
      <p v-else-if="failed" class="quiet">文章列表暂时没读出来，可以去<a href="/blog">笔记页</a>看。</p>
      <p v-else class="quiet">还没有公开的文章。</p>
      <RouterLink class="more" to="/blog">全部笔记</RouterLink>
    </section>

    <section class="contact" aria-labelledby="contact-title">
      <h2 id="contact-title">联系</h2>
      <p class="contact-line">
        <template v-for="(link, index) in profile.links" :key="link.label">
          <a
            v-if="link.href && /^(https?:|mailto:)/i.test(link.href)"
            :href="link.href"
            :title="link.hint"
            target="_blank"
            rel="noopener"
            >{{ link.label }}</a
          >
          <a v-else-if="link.href" :href="link.href" :title="link.hint">{{ link.label }}</a>
          <span v-else>{{ link.label }}</span>
          <span v-if="index < profile.links.length - 1" class="sep" aria-hidden="true">·</span>
        </template>
      </p>
    </section>

    <SiteFoot />
  </div>
</template>

<style scoped>
.home {
  position: relative;
  max-width: 660px;
  margin: 0 auto;
  padding: 88px 24px 0;
  counter-reset: sec;
}

/* 右侧竖排题签：桌面端才出现，像卷轴上的题款 */
.vertical-title {
  position: absolute;
  top: 96px;
  right: -136px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
}

.vt-text {
  writing-mode: vertical-rl;
  font-family: var(--font-serif);
  font-size: 26px;
  letter-spacing: 0.32em;
  color: var(--ink-2);
}

.vt-seal {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border: 1px solid var(--pen);
  color: var(--pen);
  font-family: var(--font-serif);
  font-size: 14px;
  transform: rotate(2deg);
}

@media (max-width: 1023px) {
  .vertical-title {
    display: none;
  }
}

/* 首屏右上角一团淡墨：只在留白处，不压字 */
.home::before {
  content: '';
  position: absolute;
  top: -60px;
  right: -120px;
  width: 460px;
  height: 460px;
  border-radius: 50%;
  background: radial-gradient(closest-side, var(--wash-1), transparent 72%);
  filter: blur(6px);
  pointer-events: none;
  z-index: -1;
}

.intro h1 {
  margin: 0 0 12px;
  font-family: var(--font-serif);
  font-size: clamp(38px, 5vw, 54px);
  font-weight: 600;
  line-height: 1.12;
  letter-spacing: 0.08em;
}

.byline {
  margin: 0;
  color: var(--ink-3);
  font-family: var(--font-ui);
  font-size: 13px;
  letter-spacing: 0.04em;
}

.lead {
  margin: 20px 0 0;
  color: var(--ink-2);
  font-size: 17px;
  line-height: 1.95;
}

.lead + .lead {
  margin-top: 10px;
}

section {
  margin-top: 64px;
}

h2 {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 22px;
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0.1em;
}

h2::before {
  counter-increment: sec;
  content: counter(sec, cjk-ideographic) "、";
  color: var(--pen);
}

h2::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--hairline);
}

.entries {
  margin: 0;
  padding: 0;
  list-style: none;
}

.entries li {
  border-bottom: 1px solid var(--hairline);
}

.entries a {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 18px;
  align-items: baseline;
  padding: 13px 0;
  color: inherit;
}

.entries a:hover {
  text-decoration: none;
}

.entries a:hover .title {
  color: var(--pen);
}

.entries time {
  color: var(--ink-3);
  font-family: var(--font-num);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.entries .title {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  letter-spacing: 0.03em;
  line-height: 1.6;
  color: var(--ink);
}

@media (max-width: 560px) {
  .home {
    padding-top: 56px;
  }

  .entries a {
    grid-template-columns: 84px minmax(0, 1fr);
    gap: 12px;
  }
}

.entries a:hover .title {
  color: var(--pen);
}

.more {
  display: inline-block;
  margin-top: 18px;
  color: var(--pen);
  font-size: 14px;
}

.quiet {
  margin: 0;
  color: var(--ink-3);
  font-size: 15px;
}

.contact-line {
  margin: 0;
  font-size: 16px;
}

.contact-line a {
  color: var(--pen);
  text-decoration: none;
}

.contact-line a:hover {
  text-decoration: underline;
}

.sep {
  margin: 0 8px;
  color: var(--ink-3);
}

@media (max-width: 560px) {
  .home {
    padding-top: 56px;
  }

  section {
    margin-top: 56px;
  }

  .entries a {
    grid-template-columns: 78px minmax(0, 1fr);
    gap: 12px;
  }
}
</style>
