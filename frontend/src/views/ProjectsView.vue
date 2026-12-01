<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { profile } from '../lib/profile'
import SealMark from '../components/SealMark.vue'
import SiteFoot from '../components/SiteFoot.vue'
</script>

<template>
  <div class="page projects">
    <header class="head">
      <div class="head-row">
        <h1 class="title">在做的事</h1>
        <SealMark class="head-seal" :size="40" stamp />
      </div>
      <p class="lead">研究与工程里正在推进的方向，按条列在这里。</p>
    </header>

    <hr class="ink-rule" aria-hidden="true" />

    <ol class="list">
      <li v-for="item in profile.focus" :key="item.index" class="item">
        <div class="item-index">{{ item.index }}</div>
        <div class="item-body">
          <h2 class="item-title">{{ item.title }}</h2>
          <p class="item-desc">{{ item.body }}</p>
          <ul class="item-tags">
            <li v-for="tag in item.tags" :key="tag">{{ tag }}</li>
          </ul>
        </div>
      </li>
    </ol>

    <nav class="more-nav" aria-label="相关分区">
      <RouterLink to="/about">看经历与工具 →</RouterLink>
    </nav>

    <SiteFoot />
  </div>
</template>

<style scoped>
.projects {
  max-width: 48rem;
  padding-top: var(--space-7);
}

.head-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.title {
  font-size: clamp(30px, 5vw, 40px);
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--ink);
}

.head-seal {
  flex: none;
}

.lead {
  margin-top: var(--space-3);
  color: var(--ink-2);
  font-size: var(--text-lg);
  line-height: 1.9;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.item {
  display: grid;
  grid-template-columns: 3rem 1fr;
  gap: var(--space-4);
  padding: var(--space-5) 0;
}

.item + .item {
  border-top: 1px solid var(--hairline);
}

.item-index {
  font-family: var(--font-mono);
  font-size: var(--text-h3);
  color: var(--ink-3);
}

.item-title {
  font-size: var(--text-h3);
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ink);
}

.item-desc {
  margin-top: var(--space-2);
  color: var(--ink-2);
  font-size: var(--text-md);
  line-height: 2;
}

.item-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin: var(--space-3) 0 0;
  padding: 0;
  list-style: none;
}

.item-tags li {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.02em;
}

.item-tags li::before {
  content: '· ';
  color: var(--pen);
}

.more-nav {
  margin-top: var(--space-6);
}

.more-nav a {
  color: var(--pen);
  font-size: var(--text-sm);
}

@media (max-width: 560px) {
  .item {
    grid-template-columns: 2.2rem 1fr;
    gap: var(--space-3);
  }
}
</style>
