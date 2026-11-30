<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { isoYear } from '../lib/date'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { listPublishedNotes, type NoteSummary } from '../api/notes'
import SiteFoot from '../components/SiteFoot.vue'
import { plainExcerpt } from '../lib/seo'

const route = useRoute()
const router = useRouter()

const PAGE_SIZE = 20
const posts = ref<NoteSummary[]>([])
const loading = ref(true)
const error = ref('')
const page = ref(0)
const totalPages = ref(0)
const totalElements = ref(0)

const currentTag = computed(() => ((route.query.tag as string) || '').trim())
const currentKeyword = computed(() => ((route.query.keyword as string) || '').trim())
const searchInput = ref(currentKeyword.value)

/** 按年份分组：最新的排在最前 */
const groups = computed(() => {
  const map = new Map<string, NoteSummary[]>()
  posts.value.forEach((post) => {
    const year = isoYear(post.publishedAt) || '未标注'
    const bucket = map.get(year)
    if (bucket) bucket.push(post)
    else map.set(year, [post])
  })
  return [...map.entries()].map(([year, items]) => ({ year, items }))
})

function dateDot(value?: string): string {
  return value ? value.slice(0, 10).replace(/-/g, '.') : ''
}

function excerpt(post: NoteSummary): string {
  return plainExcerpt(post.summary, 88)
}

function tags(post: NoteSummary): string[] {
  return (post.tags ?? []).slice(0, 3)
}

async function load() {
  loading.value = true
  error.value = ''
  try {
    const data = await listPublishedNotes({
      page: page.value,
      size: PAGE_SIZE,
      tag: currentTag.value || undefined,
      keyword: currentKeyword.value || undefined,
    })
    posts.value = data.content
    totalPages.value = data.totalPages
    totalElements.value = data.totalElements
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

function applySearch() {
  router.push({
    query: {
      ...route.query,
      keyword: searchInput.value.trim() || undefined,
      page: undefined,
    },
  })
}

function filterTag(tag: string) {
  router.push({ query: { ...route.query, tag, page: undefined } })
}

function clearTag() {
  router.push({ query: { ...route.query, tag: undefined, page: undefined } })
}

function clearFilters() {
  searchInput.value = ''
  router.push({ query: {} })
}

function go(next: number) {
  router.push({ query: { ...route.query, page: next === 0 ? undefined : String(next) } })
}

watch(
  () => route.query,
  () => {
    const raw = Number(route.query.page)
    page.value = Number.isFinite(raw) && raw > 0 ? raw : 0
    searchInput.value = currentKeyword.value
    load()
  },
  { immediate: true },
)
</script>

<template>
  <div class="blog">
    <header class="head">
      <h1>笔记</h1>
      <p class="meta">
        <template v-if="loading">正在读取…</template>
        <template v-else>共 {{ totalElements }} 篇</template>
        <template v-if="currentTag">
          <span class="sep" aria-hidden="true">·</span>
          标签「{{ currentTag }}」
          <button type="button" class="clear" @click="clearTag">清除</button>
        </template>
        <template v-if="currentKeyword">
          <span class="sep" aria-hidden="true">·</span>
          搜索「{{ currentKeyword }}」
          <button type="button" class="clear" @click="clearFilters">清除</button>
        </template>
      </p>
      <form class="search" @submit.prevent="applySearch">
        <input v-model="searchInput" type="search" placeholder="搜索标题或正文" aria-label="搜索公开文章" />
      </form>
    </header>

    <p v-if="error" class="quiet">
      列表没读出来：{{ error }}。<button type="button" class="clear" @click="load">重试</button>
    </p>

    <template v-else-if="!loading">
      <div v-if="!posts.length" class="quiet">
        {{ currentTag || currentKeyword ? '没有符合条件的文章。' : '还没有公开的文章。' }}
        <button v-if="currentTag || currentKeyword" type="button" class="clear" @click="clearFilters">清除筛选</button>
      </div>

      <section v-for="group in groups" :key="group.year" class="year">
        <h2>{{ group.year }}</h2>
        <ol class="entries">
          <li v-for="post in group.items" :key="post.id" class="entry">
            <time>{{ dateDot(post.publishedAt) }}</time>
            <div class="body">
              <RouterLink class="title" :to="{ name: 'blog-detail', params: { slug: post.slug } }">
                {{ post.title }}
              </RouterLink>
              <p v-if="excerpt(post)" class="summary">{{ excerpt(post) }}</p>
              <p v-if="tags(post).length" class="tags">
                <button v-for="tag in tags(post)" :key="tag" type="button" class="tag" @click="filterTag(tag)">
                  #{{ tag }}
                </button>
              </p>
            </div>
          </li>
        </ol>
      </section>

      <nav v-if="totalPages > 1" class="pager" aria-label="翻页">
        <button type="button" :disabled="page === 0" @click="go(page - 1)">上一页</button>
        <span>{{ page + 1 }} / {{ totalPages }}</span>
        <button type="button" :disabled="page + 1 >= totalPages" @click="go(page + 1)">下一页</button>
      </nav>
    </template>

    <SiteFoot />
  </div>
</template>

<style scoped>
.blog {
  max-width: 680px;
  margin: 0 auto;
  padding: 80px 24px 0;
}

h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(38px, 5vw, 52px);
  font-weight: 600;
  line-height: 1.15;
}

.meta {
  margin: 14px 0 0;
  color: var(--ink-3);
  font-size: 14px;
}

.sep {
  margin: 0 6px;
}

.clear {
  padding: 0;
  border: 0;
  background: none;
  color: var(--pen);
  font: inherit;
  font-size: inherit;
  cursor: pointer;
}

.search {
  margin-top: 20px;
}

.search input {
  width: 100%;
  max-width: 320px;
  padding: 6px 0;
  border: 0;
  border-bottom: 1px solid var(--hairline);
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 15px;
  outline: none;
}

.search input:focus {
  border-bottom-color: var(--pen);
}

.year {
  margin-top: 60px;
}

.year h2 {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 16px;
  padding: 3px 10px;
  border: 1px solid var(--pen);
  color: var(--pen);
  font-family: var(--font-num);
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.12em;
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.entry {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 18px;
  padding: 16px 0;
  border-bottom: 1px solid var(--hairline);
}

.row + .entry {
  margin-top: 6px;
}

time {
  color: var(--ink-3);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  padding-top: 3px;
}

.body {
  /* 网格项默认 min-width:auto，长摘要会把整行撑出视口 */
  min-width: 0;
}

.title {
  color: var(--ink);
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 600;
  line-height: 1.55;
  letter-spacing: 0.03em;
}

.title:hover {
  color: var(--pen);
  text-decoration: none;
}

.summary {
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--ink-3);
  font-size: 14px;
  line-height: 1.7;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 6px 0 0;
}

.tag {
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink-3);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.tag:hover {
  color: var(--pen);
}

.quiet {
  margin-top: 48px;
  color: var(--ink-3);
  font-size: 15px;
}

.pager {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 48px;
  color: var(--ink-3);
  font-size: 14px;
}

.pager button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink-2);
  font: inherit;
  cursor: pointer;
}

.pager button:hover:not(:disabled) {
  color: var(--pen);
}

.pager button:disabled {
  opacity: 0.4;
  cursor: default;
}

@media (max-width: 560px) {
  .blog {
    padding-top: 56px;
  }

  .year {
    margin-top: 48px;
  }

  .entry {
    grid-template-columns: 78px minmax(0, 1fr);
    gap: 12px;
  }
}
</style>
