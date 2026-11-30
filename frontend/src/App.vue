<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, RouterView } from 'vue-router'
// 问答抽屉按需加载：它静态引用 lib/markdown.ts，而那一条链会带上 KaTeX（约 270 kB）
// 和 highlight.js 的全量语法。放在入口 chunk 里等于每张首页都要为「可能不打开的抽屉」付费。
const AskDrawer = defineAsyncComponent(() => import('./components/AskDrawer.vue'))
import QuickCaptureModal from './components/QuickCaptureModal.vue'
import Toaster from './components/Toaster.vue'
import ConfirmHost from './components/ConfirmHost.vue'
import { isOpen, toggleDrawer } from './lib/askState'
import { openQuickCapture } from './lib/quickCaptureState'
import { theme, toggleTheme } from './lib/theme'

/** 抽屉第一次被打开前不挂载，避免异步组件在首屏就被请求 */
const drawerEverOpened = ref(isOpen.value)
watch(isOpen, (open) => {
  if (open) drawerEverOpened.value = true
})

function onGlobalKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && (event.key === 'j' || event.key === 'J')) {
    event.preventDefault()
    toggleDrawer()
  } else if (
    (event.metaKey || event.ctrlKey) &&
    event.shiftKey &&
    (event.key === 'k' || event.key === 'K' || event.key === 'i' || event.key === 'I')
  ) {
    event.preventDefault()
    openQuickCapture()
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown))
</script>

<template>
  <div class="app" :class="{ 'ask-open': isOpen }">
    <header class="topbar">
      <RouterLink class="mark" to="/">
        <svg class="mark-glyph" viewBox="0 0 32 32" aria-hidden="true">
          <g fill="none" stroke="currentColor" stroke-width="2.8" stroke-linejoin="miter">
            <path d="M6.2 26V6h19.6v11.2" />
            <path d="M18.4 26H6.2" />
            <path d="M11.2 15.4h9.6" stroke-width="3.4" />
          </g>
          <circle cx="21.4" cy="21.2" r="1.7" fill="currentColor" />
        </svg>
        <span class="mark-name">一隅</span>
        <span class="seal" aria-hidden="true">隅</span>
      </RouterLink>

      <nav class="nav" aria-label="主导航">
        <RouterLink to="/" exact-active-class="is-active">首页</RouterLink>
        <RouterLink to="/blog" active-class="is-active">笔记</RouterLink>
        <RouterLink to="/projects" active-class="is-active">项目</RouterLink>
        <RouterLink to="/about" active-class="is-active">关于</RouterLink>
      </nav>

      <button
        class="theme-toggle"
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
    </header>

    <main class="main">
      <RouterView />
    </main>

    <Toaster />
    <ConfirmHost />
    <AskDrawer v-if="drawerEverOpened" />
    <QuickCaptureModal />
  </div>
</template>

<style scoped>
.mark {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ink);
  font-family: var(--font-serif);
  font-size: 17px;
  letter-spacing: 0.02em;
}

.mark:hover {
  text-decoration: none;
  color: var(--pen);
}

.mark-glyph {
  width: 18px;
  height: 18px;
  flex: none;
}

.mark-name {
  letter-spacing: 0.06em;
}

/* 印章：白文朱底，微微歪一点，像盖上去的 */
.seal {
  display: inline-grid;
  place-items: center;
  width: 20px;
  height: 20px;
  margin-left: 2px;
  border-radius: 2px;
  background: var(--pen);
  color: var(--on-pen);
  font-family: var(--font-serif);
  font-size: 12px;
  line-height: 1;
  transform: rotate(-3deg);
  opacity: 0.92;
}

.theme-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin-left: auto;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--ink-3);
  cursor: pointer;
}

.theme-toggle:hover {
  color: var(--pen);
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

@media (max-width: 480px) {
  .mark span {
    display: none;
  }
}
</style>
