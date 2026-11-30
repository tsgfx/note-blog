<script setup lang="ts">
import SiteFoot from '../components/SiteFoot.vue'
import { profile } from '../lib/profile'

const now = [
  { term: '在读', value: '计算机技术 · 硕士' },
  { term: '研究', value: '三维分割 · 三维重建 · 三维编辑' },
  { term: '做过', value: 'LLM 工程化 · C++ 高并发后端' },
  { term: '关注', value: '二维分割 · 多模态感知' },
]
</script>

<template>
  <div class="about">
    <header>
      <h1>关于</h1>
      <p class="lead">{{ profile.intro }}</p>
    </header>

    <section aria-labelledby="now-title">
      <h2 id="now-title">现在</h2>
      <dl class="now">
        <div v-for="row in now" :key="row.term">
          <dt>{{ row.term }}</dt>
          <dd>{{ row.value }}</dd>
        </div>
      </dl>
      <p class="period">太原理工大学 · 2025.09 — 2028.06</p>
    </section>

    <section aria-labelledby="track-title">
      <h2 id="track-title">经历</h2>
      <ol class="tracks">
        <li v-for="item in profile.tracks" :key="item.period">
          <p class="period">{{ item.period }}</p>
          <h3>{{ item.role }}</h3>
          <p class="org">
            {{ item.org }}<span v-if="item.place"> · {{ item.place }}</span>
          </p>
          <ul class="points">
            <li v-for="point in item.points" :key="point">{{ point }}</li>
          </ul>
        </li>
      </ol>
    </section>

    <section aria-labelledby="stack-title">
      <h2 id="stack-title">工具</h2>
      <p class="stack">{{ profile.tools.join('、') }}</p>
    </section>

    <SiteFoot />
  </div>
</template>

<style scoped>
.about {
  max-width: 660px;
  margin: 0 auto;
  padding: 88px 24px 0;
  counter-reset: sec;
}

h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(38px, 5vw, 52px);
  font-weight: 600;
  line-height: 1.15;
}

.lead {
  margin: 22px 0 0;
  color: var(--ink-2);
  font-size: 17px;
  line-height: 1.85;
}

section {
  margin-top: 64px;
}

h2 {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 18px;
  font-family: var(--font-serif);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: 0.04em;
}

h2::before {
  counter-increment: sec;
  content: counter(sec, cjk-ideographic) '、';
  color: var(--pen);
}

h2::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--hairline);
}

.now {
  margin: 0;
}

.now div {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 16px;
  padding: 4px 0;
}

.now dt {
  color: var(--ink-3);
  font-size: 14px;
}

.now dd {
  margin: 0;
  color: var(--ink);
  font-size: 16px;
}

.period {
  margin: 10px 0 0;
  color: var(--ink-3);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.tracks {
  margin: 0;
  padding: 0;
  list-style: none;
}

.tracks li + li {
  margin-top: 40px;
}

.tracks h3 {
  margin: 6px 0 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.5;
}

.tracks .period {
  margin: 0;
}

.org {
  margin: 2px 0 0;
  color: var(--ink-3);
  font-size: 14px;
}

.points {
  margin: 10px 0 0;
  padding-left: 1.2em;
  color: var(--ink-2);
  font-size: 15px;
  line-height: 1.8;
}

.points li + li {
  margin-top: 4px;
}

.stack {
  margin: 0;
  color: var(--ink-2);
  font-size: 16px;
  line-height: 1.9;
}

@media (max-width: 560px) {
  .about {
    padding-top: 56px;
  }

  section {
    margin-top: 48px;
  }
}
</style>
