<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { isLoggedIn, logout } from '../api/auth'
import { openDrawer } from '../lib/askState'
import { openQuickCapture } from '../lib/quickCaptureState'
import { profile } from '../lib/profile'
import { theme, toggleTheme } from '../lib/theme'

const route = useRoute()
const router = useRouter()

const signedIn = computed(() => {
  void route.fullPath
  return isLoggedIn()
})

function signOut() {
  logout()
  router.push('/')
}
</script>

<template>
  <footer class="site-foot">
    <nav class="foot-nav" aria-label="页脚">
      <button type="button" @click="openDrawer()">问答</button>
      <a href="/api/blog/rss.xml" target="_blank" rel="noopener">RSS</a>
      <RouterLink v-if="signedIn" to="/notes">笔记管理</RouterLink>
      <RouterLink v-if="signedIn" to="/editor/new">写笔记</RouterLink>
      <button v-if="signedIn" type="button" @click="openQuickCapture()">闪念</button>
      <RouterLink v-if="signedIn" to="/admin/comments">评论</RouterLink>
      <RouterLink v-if="signedIn" to="/settings">设置</RouterLink>
      <button v-if="signedIn" type="button" @click="signOut">退出</button>
      <RouterLink v-else to="/login">管理员登录</RouterLink>
      <button type="button" @click="toggleTheme">{{ theme === 'dark' ? '浅色' : '深色' }}</button>
    </nav>
    <p class="foot-note">{{ profile.footer }}</p>
    <p class="foot-legal">
      <a :href="profile.icp.href" target="_blank" rel="noopener noreferrer">{{ profile.icp.number }}</a>
    </p>
  </footer>
</template>

<style scoped>
.site-foot {
  margin-top: 96px;
  padding-top: 20px;
  border-top: 1px solid var(--hairline);
  color: var(--ink-3);
  font-size: 13px;
  line-height: 1.9;
}

.foot-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  margin-bottom: 10px;
}

.foot-nav a,
.foot-nav button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--ink-2);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.foot-nav a:hover,
.foot-nav button:hover {
  color: var(--pen);
  text-decoration: none;
}

.foot-note {
  margin: 0;
}

.foot-legal {
  margin: 4px 0 0;
}

.foot-legal a {
  color: var(--ink-3);
  text-decoration: none;
}

.foot-legal a:hover {
  color: var(--pen);
}
</style>
