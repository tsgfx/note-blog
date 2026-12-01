<script setup lang="ts">
import { profile } from '../lib/profile'
import SealMark from '../components/SealMark.vue'
import SiteFoot from '../components/SiteFoot.vue'
</script>

<template>
  <div class="page about">
    <header class="head">
      <div class="head-row">
        <h1 class="title">关于</h1>
        <SealMark class="head-seal" :size="40" stamp />
      </div>
      <p class="lead">{{ profile.intro }}</p>
    </header>

    <hr class="ink-rule" aria-hidden="true" />

    <section class="block" aria-labelledby="track-h">
      <h2 id="track-h" class="sec-title">经历</h2>
      <ol class="tracks">
        <li v-for="item in profile.tracks" :key="item.period" class="track">
          <p class="track-period">{{ item.period }}</p>
          <div class="track-main">
            <h3 class="track-role">{{ item.role }}</h3>
            <p class="track-org">
              {{ item.org }}<span v-if="item.place"> · {{ item.place }}</span>
            </p>
            <ul class="track-points">
              <li v-for="point in item.points" :key="point">{{ point }}</li>
            </ul>
          </div>
        </li>
      </ol>
    </section>

    <hr class="ink-rule" aria-hidden="true" />

    <section class="block" aria-labelledby="tools-h">
      <h2 id="tools-h" class="sec-title">常用</h2>
      <ul class="tools">
        <li v-for="tool in profile.tools" :key="tool">{{ tool }}</li>
      </ul>
    </section>

    <hr class="ink-rule" aria-hidden="true" />

    <section class="block" aria-labelledby="links-h">
      <h2 id="links-h" class="sec-title">联系</h2>
      <ul class="links">
        <li v-for="link in profile.links" :key="link.label">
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
        </li>
      </ul>
    </section>

    <SiteFoot />
  </div>
</template>

<style scoped>
.about {
  max-width: 44rem;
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
  letter-spacing: 0.08em;
  color: var(--ink);
}

.head-seal {
  flex: none;
}

.lead {
  max-width: 32rem;
  margin-top: var(--space-4);
  color: var(--ink-2);
  font-size: var(--text-lg);
  line-height: 2;
}

.block + .block {
  margin-top: 0;
}

.sec-title {
  font-size: var(--text-h3);
  font-weight: 600;
  letter-spacing: 0.1em;
  color: var(--ink);
  margin-bottom: var(--space-4);
}

.tracks {
  margin: 0;
  padding: 0;
  list-style: none;
}

.track {
  display: grid;
  grid-template-columns: 9.5rem 1fr;
  gap: var(--space-4);
  padding: var(--space-4) 0;
}

.track + .track {
  border-top: 1px solid var(--hairline);
}

.track-period {
  color: var(--ink-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.track-role {
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--ink);
}

.track-org {
  margin-top: 2px;
  color: var(--ink-3);
  font-size: var(--text-sm);
}

.track-points {
  margin: var(--space-3) 0 0;
  padding-left: 1.2em;
  color: var(--ink-2);
  font-size: var(--text-md);
  line-height: 1.95;
}

.track-points li + li {
  margin-top: var(--space-1);
}

.tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3) var(--space-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.tools li {
  color: var(--ink-2);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.links a {
  color: var(--pen);
  font-size: var(--text-md);
}

@media (max-width: 560px) {
  .track {
    grid-template-columns: 1fr;
    gap: var(--space-2);
  }
}
</style>
