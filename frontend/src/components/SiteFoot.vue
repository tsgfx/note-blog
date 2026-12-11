<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { profile } from '../lib/profile'
</script>

<template>
  <footer class="site-foot">
    <hr class="ink-rule" aria-hidden="true" />
    <div class="foot-row">
      <nav class="foot-nav" aria-label="页脚导航">
        <RouterLink to="/">首页</RouterLink>
        <RouterLink to="/blog">文章</RouterLink>
        <RouterLink :to="{ path: '/', hash: '#focus' }">项目</RouterLink>
        <RouterLink :to="{ path: '/', hash: '#track' }">关于</RouterLink>
        <a href="/api/blog/rss.xml" target="_blank" rel="noopener">RSS</a>
        <!-- 管理员入口放页脚：公开页面顶栏只留给读者用得到的动作 -->
        <RouterLink to="/login">管理登录</RouterLink>
      </nav>
      <p class="foot-note">{{ profile.footer }}</p>
    </div>
    <p class="foot-legal">
      <a class="icp" :href="profile.icp.href" target="_blank" rel="noopener noreferrer">{{ profile.icp.number }}</a>
    </p>
  </footer>
</template>

<style scoped>
.site-foot {
  max-width: var(--page);
  margin: var(--space-7) auto 0;
  padding: 0 var(--space-5) var(--space-6);
}

.ink-rule {
  margin-bottom: var(--space-5);
}

.foot-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3) var(--space-5);
}

.foot-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}

.foot-nav a {
  color: var(--ink-3);
  font-size: var(--text-sm);
  transition: color var(--dur-1) var(--ease-soft);
}

.foot-nav a:hover {
  color: var(--pen);
  text-decoration: none;
}

.foot-note {
  color: var(--ink-3);
  font-size: var(--text-sm);
}

.foot-legal {
  margin-top: var(--space-3);
}

.icp {
  color: var(--ink-3);
  font-size: var(--text-xs);
  letter-spacing: 0.02em;
}

.icp:hover {
  color: var(--ink-2);
  text-decoration: none;
}
</style>
