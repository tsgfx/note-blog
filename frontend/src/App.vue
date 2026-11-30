<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { isLoggedIn, logout } from './api/auth'
import Toaster from './components/Toaster.vue'
import ConfirmHost from './components/ConfirmHost.vue'
// 问答抽屉按需加载：它静态引用 lib/markdown.ts，而那一条链会带上 KaTeX（约 270 kB）
// 和 highlight.js 的全量语法。放在入口 chunk 里等于每张首页都要为「可能不打开的抽屉」付费。
// 只有真正第一次打开抽屉时才下载，文本渲染链同时也被笔记详情页按路由懒加载复用。
const AskDrawer = defineAsyncComponent(() => import('./components/AskDrawer.vue'))
import QuickCaptureModal from './components/QuickCaptureModal.vue'
import { isOpen, toggleDrawer } from './lib/askState'
import { openQuickCapture } from './lib/quickCaptureState'
import { profile } from './lib/profile'
import { theme, toggleTheme } from './lib/theme'

const route = useRoute()
const router = useRouter()

/** 抽屉第一次被打开前不挂载，避免异步组件在首屏就被请求 */
const drawerEverOpened = ref(isOpen.value)
watch(isOpen, (open) => {
  if (open) drawerEverOpened.value = true
})

// 依赖当前路由重新计算，登录/退出后切换即时生效
const signedIn = computed(() => {
  void route.fullPath
  return isLoggedIn()
})

/** 手机端把次要入口收进这一颗按钮 */
const menuEl = ref<HTMLDetailsElement>()

function closeMenu() {
  if (menuEl.value) menuEl.value.open = false
}

function signOutFromMenu() {
  closeMenu()
  signOut()
}

function toggleThemeFromMenu() {
  closeMenu()
  toggleTheme()
}

function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && (event.key === 'j' || event.key === 'J')) {
    if (signedIn.value) {
      event.preventDefault()
      toggleDrawer()
    }
  } else if (
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    (event.key === 'k' || event.key === 'K' || event.key === 'i' || event.key === 'I')
  ) {
    if (signedIn.value) {
      event.preventDefault()
      openQuickCapture()
    }
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown))

function signOut() {
  logout()
  // 退出后回到公开首页，而不是停在博客列表
  router.push('/')
}
</script>

<template>
  <div class="app" :class="{ 'ask-open': isOpen }">
    <aside class="side">
      <RouterLink class="mark" to="/">
        <svg class="mark-glyph" viewBox="0 0 32 32" aria-hidden="true">
          <g fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="miter">
            <path d="M6.2 26V6h19.6v11.2" />
            <path d="M18.4 26H6.2" />
            <path d="M11.2 15.4h9.6" stroke-width="3.4" />
          </g>
          <circle cx="21.4" cy="21.2" r="1.7" fill="currentColor" />
        </svg>
        <span>一隅</span>
      </RouterLink>

      <nav class="side-nav" aria-label="主导航">
        <RouterLink to="/" exact-active-class="is-active">首页</RouterLink>
        <RouterLink to="/blog" active-class="is-active">博客</RouterLink>
        <RouterLink v-if="signedIn" to="/notes" active-class="is-active">笔记</RouterLink>
        <button type="button" :class="{ 'is-active': isOpen }" @click="toggleDrawer">
          <span class="sparkle" aria-hidden="true">✦</span> 问答
        </button>
      </nav>

      <template v-if="signedIn">
        <p class="side-label">写作</p>
        <nav class="side-nav side-group" aria-label="写作">
          <RouterLink to="/editor/new" active-class="is-active">写笔记</RouterLink>
          <button type="button" @click="openQuickCapture()">
            <span class="lightning-icon" aria-hidden="true">⚡</span> 闪念
          </button>
        </nav>

        <p class="side-label">管理</p>
        <nav class="side-nav side-group" aria-label="管理">
          <RouterLink to="/admin/comments" active-class="is-active">评论</RouterLink>
          <RouterLink to="/admin/tools/accounts" active-class="is-active">账号整理</RouterLink>
          <RouterLink to="/admin/audit" active-class="is-active">操作日志</RouterLink>
          <RouterLink to="/settings" active-class="is-active">设置</RouterLink>
        </nav>
      </template>

      <div class="side-foot">
        <div class="side-id">
          <span class="side-name">{{ profile.name }}</span>
          <span class="side-status"><i aria-hidden="true" />{{ profile.status }}</span>
        </div>
        <div class="side-actions">
          <button
            class="icon-link"
            type="button"
            :aria-label="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'"
            :title="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'"
            @click="toggleTheme"
          >
            <svg v-if="theme === 'dark'" viewBox="0 0 24 24" aria-hidden="true" class="glyph">
              <circle cx="12" cy="12" r="4.2" />
              <path
                d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6"
              />
            </svg>
            <svg v-else viewBox="0 0 24 24" aria-hidden="true" class="glyph">
              <path d="M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.6 8.6 0 1 0 10.7 10.7Z" />
            </svg>
          </button>
          <button v-if="signedIn" class="side-link" type="button" @click="signOut">退出</button>
          <RouterLink v-else class="side-link" to="/login">管理员登录</RouterLink>
        </div>
      </div>

      <!-- 手机上侧栏变顶栏，次要入口收进这一个 ☰ -->
      <details ref="menuEl" class="side-menu">
        <summary aria-label="更多入口" title="更多入口">☰</summary>
        <div class="side-menu-panel">
          <template v-if="signedIn">
            <RouterLink to="/editor/new" @click="closeMenu">写笔记</RouterLink>
            <RouterLink to="/admin/comments" @click="closeMenu">评论</RouterLink>
            <RouterLink to="/admin/tools/accounts" @click="closeMenu">账号整理</RouterLink>
            <RouterLink to="/admin/audit" @click="closeMenu">操作日志</RouterLink>
            <RouterLink to="/settings" @click="closeMenu">设置</RouterLink>
            <button type="button" @click="toggleThemeFromMenu">切换主题</button>
            <button type="button" @click="signOutFromMenu">退出</button>
          </template>
          <template v-else>
            <RouterLink to="/login" @click="closeMenu">管理员登录</RouterLink>
            <button type="button" @click="toggleThemeFromMenu">切换主题</button>
          </template>
        </div>
      </details>
    </aside>

    <div class="pane">
      <main class="main">
        <RouterView v-slot="{ Component, route: current }">
          <Transition name="page" mode="out-in">
            <component :is="Component" :key="current.path" />
          </Transition>
        </RouterView>
      </main>
    </div>

    <Toaster />
    <ConfirmHost />
    <AskDrawer v-if="drawerEverOpened" />
    <QuickCaptureModal />
  </div>
</template>

<style scoped>
/* ───────── 侧栏 ───────── */
.side {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 10px 12px;
  background: var(--sidebar);
  backdrop-filter: saturate(180%) blur(24px);
  -webkit-backdrop-filter: saturate(180%) blur(24px);
  border-right: 1px solid var(--hairline);
  overflow-y: auto;
}

.mark {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 14px;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.mark:hover {
  text-decoration: none;
  opacity: 0.7;
}

.mark-glyph {
  width: 16px;
  height: 16px;
  flex: none;
}

.side-label {
  margin: 14px 0 2px;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-3);
}

.side-nav {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.side-nav a,
.side-nav button {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--r-control);
  background: none;
  font: inherit;
  font-size: 13px;
  color: var(--ink-2);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.side-nav a:hover,
.side-nav button:hover {
  background: var(--row-hover);
  color: var(--ink);
  text-decoration: none;
}

.side-nav a.is-active,
.side-nav button.is-active {
  background: var(--row-active);
  color: var(--pen-ink);
  font-weight: 500;
}

.sparkle,
.lightning-icon {
  font-size: 12px;
  color: var(--pen);
}

.lightning-icon {
  color: #d9a300;
}

.side-foot {
  margin-top: auto;
  padding: 12px 8px 4px;
  border-top: 1px solid var(--hairline);
}

.side-id {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.side-name {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink);
}

.side-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--ink-3);
}

.side-status i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ok);
}

.side-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
}

.icon-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: var(--r-control);
  background: none;
  color: var(--ink-2);
  cursor: pointer;
}

.icon-link:hover {
  background: var(--row-hover);
  color: var(--ink);
}

.glyph {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.side-link {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 11px;
  color: var(--ink-3);
  cursor: pointer;
}

.side-link:hover {
  color: var(--pen);
  text-decoration: none;
}

.side-menu {
  display: none;
  position: absolute;
  top: 10px;
  right: 10px;
}

.side-menu summary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: var(--r-control);
  color: var(--ink-2);
  cursor: pointer;
  list-style: none;
}

.side-menu summary::-webkit-details-marker {
  display: none;
}

.side-menu-panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  min-width: 148px;
  padding: 6px;
  border: 1px solid var(--hairline);
  border-radius: var(--r-float);
  background: var(--tile);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.16);
}

.side-menu-panel a,
.side-menu-panel button {
  padding: 6px 10px;
  border: 0;
  border-radius: var(--r-control);
  background: none;
  font: inherit;
  font-size: 13px;
  color: var(--ink-2);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.side-menu-panel a:hover,
.side-menu-panel button:hover {
  background: var(--row-hover);
  color: var(--ink);
}

/* ───────── 内容区 ───────── */
.pane {
  min-width: 0;
  overflow-y: auto;
  background: var(--paper);
}

@media (max-width: 760px) {
  .side {
    position: sticky;
    top: 0;
    z-index: 30;
    flex-direction: row;
    align-items: center;
    gap: 8px;
    padding: 6px 12px;
    border-right: 0;
    border-bottom: 1px solid var(--hairline);
    overflow-x: auto;
    overflow-y: visible;
  }

  .mark {
    padding: 0;
  }

  .side-label,
  .side-foot {
    display: none;
  }

  .side-nav {
    flex-direction: row;
    gap: 2px;
  }

  .side-nav a,
  .side-nav button {
    height: 28px;
    padding: 0 7px;
    font-size: 13px;
    white-space: nowrap;
  }

  /* 手机上只留主导航，写作/管理入口都在 ☰ 里 */
  .side-group {
    display: none;
  }

  .side-menu {
    display: block;
    position: static;
    margin-left: auto;
  }

  .pane {
    overflow: visible;
  }
}
</style>
