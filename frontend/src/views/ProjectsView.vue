<script setup lang="ts">
import SiteFoot from '../components/SiteFoot.vue'
import { profile } from '../lib/profile'
</script>

<template>
  <div class="projects">
    <header>
      <h1>项目</h1>
      <p class="lead">正在做和做过的东西，按方向列在这里。</p>
    </header>

    <ol class="list">
      <li v-for="item in profile.focus" :key="item.index">
        <h2>{{ item.title }}</h2>
        <p>{{ item.body }}</p>
      </li>
    </ol>

    <SiteFoot />
  </div>
</template>

<style scoped>
.projects {
  max-width: 680px;
  margin: 0 auto;
  padding: 88px 24px 0;
}

h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: clamp(38px, 5vw, 52px);
  font-weight: 600;
  line-height: 1.15;
}

.lead {
  margin: 18px 0 0;
  color: var(--ink-2);
  font-size: 16px;
  line-height: 1.8;
}

.list {
  margin: 56px 0 0;
  padding: 0;
  list-style: none;
  counter-reset: plate;
}

.list li {
  counter-increment: plate;
  padding-top: 24px;
  border-top: 1px solid var(--hairline);
}

.list li + li {
  margin-top: 36px;
}

.list h2 {
  margin: 0 0 10px;
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.06em;
}

.list h2::before {
  content: counter(plate, cjk-ideographic) '、';
  margin-right: 4px;
  color: var(--pen);
}

.list p {
  margin: 0;
  color: var(--ink-2);
  font-size: 16px;
  line-height: 1.85;
}

@media (max-width: 560px) {
  .projects {
    padding-top: 56px;
  }

  .list {
    margin-top: 40px;
  }
}
</style>
