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
import { isOpen as captureOpen, openQuickCapture } from './lib/quickCaptureState'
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

/** 顶栏在滚动后才出现分隔线与投影，静止时保持无边界，阅读页更安静 */
const scrolled = ref(false)

/** 手机端「更多入口」下拉：点完一项要收起，不然会一直挡着页面 */
const menuEl = ref<HTMLDetailsElement>()

function closeMenu() {
  if (menuEl.value) menuEl.value.open = false
}

watch(() => route.fullPath, closeMenu)

/** 菜单里的「退出」：先收起下拉，再走退出流程 */
function signOutFromMenu() {
  closeMenu()
  signOut()
}

/** 菜单里的「切换主题」：手机上顶栏装不下这颗图标，收进下拉 */
function toggleThemeFromMenu() {
  closeMenu()
  toggleTheme()
}

function onScroll() {
  scrolled.value = window.scrollY > 6
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && menuEl.value?.open) {
    event.preventDefault()
    closeMenu()
    menuEl.value.querySelector('summary')?.focus()
    return
  }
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
      // 弹窗已经开着时不要重新 open：loadDraft 会用上次持久化的草稿覆盖正在输入的内容
      if (!captureOpen.value) openQuickCapture()
    }
  }
}

function onOutsidePointer(event: PointerEvent) {
  if (menuEl.value?.open && event.target instanceof Node && !menuEl.value.contains(event.target)) closeMenu()
}

onMounted(() => {
  onScroll()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('keydown', onGlobalKeydown)
  window.addEventListener('pointerdown', onOutsidePointer)
})

onBeforeUnmount(() => {
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('keydown', onGlobalKeydown)
  window.removeEventListener('pointerdown', onOutsidePointer)
})

function signOut() {
  logout()
  // 退出后回到公开首页，而不是停在博客列表
  router.push('/')
}
</script>

<template>
  <div class="app" :class="{ 'ask-open': isOpen, 'is-signed-in': signedIn }">
    <!-- 键盘用户第一下 Tab 就能跳过顶栏，直达正文 -->
    <a class="skip-link" href="#main">跳到正文</a>
    <header class="topbar" :data-scrolled="scrolled">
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

      <nav v-if="signedIn" class="nav" aria-label="主导航">
        <RouterLink to="/notes">笔记</RouterLink>
        <RouterLink to="/blog">文章</RouterLink>
      </nav>
      <nav v-else class="nav" aria-label="主导航">
        <RouterLink to="/blog">文章</RouterLink>
      </nav>

      <div class="topbar-actions">
        <template v-if="signedIn">
          <button
            class="btn btn-ghost btn-sm btn-ask-trigger"
            type="button"
            :class="{ 'btn-ask-active': isOpen }"
            :aria-expanded="isOpen"
            aria-haspopup="dialog"
            title="问你的笔记 (Cmd+J / Ctrl+J)"
            @click="toggleDrawer"
          >
            <span class="sparkle" aria-hidden="true">✦</span> 问答
          </button>
          <button
            class="btn btn-sm btn-quick-capture"
            type="button"
            title="记闪念 / 快捷收集 (Cmd+Shift+K)"
            @click="openQuickCapture()"
          >
            <span class="lightning-icon" aria-hidden="true">⚡</span> 闪念
          </button>
          <RouterLink class="btn btn-ghost btn-sm topbar-write" to="/editor/new">写笔记</RouterLink>
          <RouterLink class="btn-text-link nav-secondary" to="/admin/comments">评论</RouterLink>
          <RouterLink class="btn-text-link nav-secondary" to="/admin/audit">操作日志</RouterLink>
          <RouterLink class="btn-text-link nav-secondary" to="/settings">设置</RouterLink>
          <button
            class="btn-text-link icon-link theme-toggle nav-secondary"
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
          <button class="btn-text-link nav-secondary" type="button" @click="signOut">退出</button>
          <!-- 手机上顶栏装不下这么多入口，会把「评论/日志/设置」挤出屏幕；收进这一颗 -->
          <details ref="menuEl" class="topbar-menu">
            <summary aria-label="更多入口" title="更多入口">☰</summary>
            <div class="topbar-menu-panel">
              <RouterLink to="/editor/new" @click="closeMenu">写笔记</RouterLink>
              <button type="button" @click="toggleThemeFromMenu">
                {{ theme === 'dark' ? '切换到浅色模式' : '切换到深色模式' }}
              </button>
              <RouterLink to="/admin/comments" @click="closeMenu">评论</RouterLink>
              <RouterLink to="/admin/audit" @click="closeMenu">操作日志</RouterLink>
              <RouterLink to="/settings" @click="closeMenu">设置</RouterLink>
              <button type="button" @click="signOutFromMenu">退出</button>
            </div>
          </details>
        </template>
        <template v-else>
          <!-- 游客也能问答（每日有限次）。放在这里而不是只在登录后显示，
               是因为「允许游客进行问答」就是这次要的功能 -->
          <button
            class="btn btn-ghost btn-sm btn-ask-trigger"
            type="button"
            :class="{ 'btn-ask-active': isOpen }"
            :aria-expanded="isOpen"
            aria-haspopup="dialog"
            title="问这座博客里的文章"
            @click="toggleDrawer"
          >
            <span class="sparkle" aria-hidden="true">✦</span> 问答
          </button>
          <!-- 管理员入口收进页脚：公开页面顶栏只留给读者用得到的动作 -->
          <button
            class="btn-text-link icon-link theme-toggle"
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
        </template>
      </div>
    </header>

    <main id="main" tabindex="-1" class="main">
      <RouterView v-slot="{ Component, route: current }">
        <Transition name="page" mode="out-in">
          <component :is="Component" :key="current.path" />
        </Transition>
      </RouterView>
    </main>

    <Toaster />
    <ConfirmHost />
    <AskDrawer v-if="drawerEverOpened" />
    <QuickCaptureModal />

    <!-- 移动端轻量悬浮快速记闪念按钮（只在登录态显示） -->
    <button
      v-if="signedIn"
      class="mobile-capture-fab"
      type="button"
      aria-label="快速记录闪念"
      title="记闪念 (随时收集灵感)"
      @click="openQuickCapture()"
    >
      <span class="fab-lightning" aria-hidden="true">⚡</span>
      <span class="fab-text">闪念</span>
    </button>
  </div>
</template>

<style scoped>
.btn-ask-trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--pen);
  border-color: var(--pen-soft);
  background: var(--paper);
  font-weight: 500;
  transition:
    color var(--dur-1) var(--ease-soft),
    border-color var(--dur-1) var(--ease-soft),
    background-color var(--dur-1) var(--ease-soft);
}

.btn-ask-trigger:hover,
.btn-ask-trigger.btn-ask-active {
  background: var(--pen-soft);
  color: var(--pen-ink);
  border-color: var(--pen);
}

.sparkle {
  font-size: 13px;
  color: var(--pen);
}

.btn-text-link {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: var(--text-sm);
  color: var(--ink-3);
  cursor: pointer;
  white-space: nowrap;
  transition: color var(--dur-1) var(--ease-soft);
}

.btn-text-link:hover {
  color: var(--pen);
  text-decoration: none;
}

.icon-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
}

.glyph {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.topbar-actions {
  gap: var(--space-5);
}

/* 手机端「更多入口」：评论/操作日志/设置/退出收进这一颗，顶栏不再横向滚动 */
.topbar-menu {
  display: none;
  position: relative;
}

.topbar-menu summary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: var(--radius);
  color: var(--ink-2);
  cursor: pointer;
  list-style: none;
}

.topbar-menu summary::-webkit-details-marker {
  display: none;
}

.topbar-menu[open] summary,
.topbar-menu summary:hover {
  background: var(--pen-soft);
  color: var(--pen);
}

.topbar-menu-panel {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  min-width: 176px;
  padding: var(--space-2);
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
  background: var(--surface);
  box-shadow: 0 8px 24px var(--shadow);
}

.topbar-menu-panel a,
.topbar-menu-panel button {
  display: flex;
  align-items: center;
  min-height: 44px;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius);
  background: none;
  color: var(--ink-2);
  font: inherit;
  font-size: var(--text-sm);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.topbar-menu-panel a:hover,
.topbar-menu-panel a.router-link-active,
.topbar-menu-panel button:hover {
  background: var(--pen-soft);
  color: var(--pen);
}

/* 平板宽度（768–900）八个入口会顶出横向滚动条，先收紧间距；再窄就交给 ☰ */
@media (min-width: 761px) and (max-width: 900px) {
  .topbar-actions {
    gap: var(--space-3);
  }
}

@media (max-width: 760px) {
  /* 七个入口塞不进 390px：次要点收进 ☰，顶栏不再横向滚动 */
  .nav-secondary {
    display: none;
  }

  .topbar-menu {
    display: block;
  }

  .topbar-actions {
    gap: var(--space-3);
  }
}

.btn-quick-capture {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  background: var(--pen);
  border: 1px solid var(--pen);
  color: var(--paper);
  font-weight: 500;
  box-shadow: 0 1px 0 rgba(0, 0, 0, 0.08);
  transition:
    background-color var(--dur-1) var(--ease-soft),
    border-color var(--dur-1) var(--ease-soft),
    color var(--dur-1) var(--ease-soft);
}

.btn-quick-capture:hover {
  background: var(--pen-ink, var(--pen));
  border-color: var(--pen-ink, var(--pen));
  color: var(--paper);
}

.btn-quick-capture:focus-visible {
  outline: 2px solid var(--pen);
  outline-offset: 2px;
}

.btn-quick-capture .lightning-icon {
  color: #ffe08a;
}

.lightning-icon {
  font-size: 13px;
  color: #eab308;
}

/* ───────── 移动端轻量悬浮快速记闪念按钮 ───────── */
.mobile-capture-fab {
  display: none;
}

/* 360px 这类更窄的屏，站名 + 导航 + 问答 + 写笔记 仍然差 30px 左右；
   写笔记在 ☰ 面板里也有入口，所以窄屏只在顶栏省掉它 */
@media (max-width: 420px) {
  .topbar-write {
    display: none;
  }

  .app .topbar {
    padding-inline: 8px;
    gap: 6px;
  }

  .nav,
  .topbar-actions {
    gap: 6px;
  }

  .mark-glyph {
    display: none;
  }

  .btn-ask-trigger {
    padding-inline: 7px;
  }
}

@media (max-width: 760px) {
  /* 闪念在手机上有右下角的悬浮按钮，顶栏这一颗是重复的；放在这里是因为
     .btn-quick-capture 的基础规则在本文件更靠后，靠前写会被它压过 */
  .btn-quick-capture {
    display: none;
  }

  /* 主题切换：登录态收进 ☰（上面加了 .nav-secondary），游客保留在顶栏——
     游客没有 ☰ 菜单，否则手机上就没有换主题的入口了 */

  /* 窄屏里 flex 会把站名与导航压到比文字还窄，两个汉字的标签就竖排了 */
  .topbar {
    gap: var(--space-4);
  }

  .mark,
  .nav a {
    white-space: nowrap;
    flex-shrink: 0;
  }

  .mobile-capture-fab {
    position: fixed;
    right: 18px;
    bottom: calc(18px + env(safe-area-inset-bottom, 0px));
    z-index: 60;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 10px 16px;
    border: 1px solid var(--pen);
    border-radius: 24px;
    background: var(--pen);
    color: var(--paper);
    font-size: var(--text-sm);
    font-weight: 500;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
    cursor: pointer;
    transition:
      transform var(--dur-1) var(--ease-out),
      box-shadow var(--dur-1) var(--ease-out);
  }

  /* 悬浮按钮会压住页尾最后一两行（页脚链接正好在右下），给正文留出它的高度 */
  .app.is-signed-in .main {
    padding-bottom: calc(4rem + env(safe-area-inset-bottom, 0px));
  }

  .mobile-capture-fab:active {
    transform: scale(0.96);
  }

  .fab-lightning {
    font-size: 15px;
    color: #fef08a;
  }
}
</style>
