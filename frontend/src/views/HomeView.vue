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
  max-width: 680px;
  margin: 0 auto;
  padding: 80px 24px 0;
}

.intro h1 {
  margin: 0 0 10px;
  font-family: var(--font-serif);
  font-size: clamp(38px, 5vw, 52px);
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: 0.01em;
}

.byline {
  margin: 0;
  color: var(--ink-3);
  font-size: 14px;
  letter-spacing: 0.02em;
}

.lead {
  margin: 18px 0 0;
  color: var(--ink-2);
  font-size: 17px;
  line-height: 1.85;
}

.lead + .lead {
  margin-top: 10px;
}

section {
  margin-top: 64px;
}

h2 {
  margin: 0 0 20px;
  font-family: var(--font-serif);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.entries {
  margin: 0;
  padding: 0;
  list-style: none;
}

.entries li + li {
  margin-top: 2px;
}

.entries a {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 16px;
  align-items: baseline;
  padding: 9px 0;
  color: inherit;
}

.entries a:hover {
  text-decoration: none;
}

.entries time {
  color: var(--ink-3);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.entries .title {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.6;
  color: var(--ink);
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
