<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AccountParserView from './AccountParserView.vue'

/**
 * 工具中心：tab 承载多个小工具。
 *
 * <p>当前工具用 ?tool= 记在 URL 里——刷新、分享、从历史记录回来都落在同一个工具上，
 * 不用再点一遍。工具清单见 TOOLS；新工具只要「一个组件 + 一行注册」就能挂进来。
 *
 * <p>路由 meta 是 admin（账号整理涉及凭据）；以后要加游客可用的工具，
 * 把 meta 放宽、再在 TOOLS 里给对应项加 adminOnly: false 即可。
 */

interface ToolDef {
  id: string
  label: string
  title: string
  component: unknown
}

const TOOLS: ToolDef[] = [
  {
    id: 'accounts',
    label: '账号整理',
    title: '账号凭据拆字段、生成 2FA 验证码',
    component: AccountParserView,
  },
]

const route = useRoute()
const router = useRouter()

const activeId = ref(TOOLS[0]!.id)

// URL → tab：非法值回落第一个，不报错
watch(
  () => route.query.tool,
  (value) => {
    const id = String(value ?? '')
    if (TOOLS.some((tool) => tool.id === id)) activeId.value = id
  },
  { immediate: true },
)

// tab → URL：replace 不留历史垃圾；query 里没有也是合法状态（默认第一个）
watch(activeId, (id) => {
  if (String(route.query.tool ?? '') !== id) {
    void router.replace({ query: { ...route.query, tool: id } })
  }
})

const activeTool = computed(() => TOOLS.find((tool) => tool.id === activeId.value) ?? TOOLS[0]!)

function onTabKeydown(event: KeyboardEvent) {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End']
  if (!keys.includes(event.key)) return
  event.preventDefault()
  const index = TOOLS.findIndex((tool) => tool.id === activeId.value)
  let next = index
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = TOOLS.length - 1
  else if (event.key === 'ArrowRight') next = Math.min(TOOLS.length - 1, index + 1)
  else next = Math.max(0, index - 1)
  activeId.value = TOOLS[next]!.id
  void document.getElementById(`tool-tab-${TOOLS[next]!.id}`)?.focus()
}
</script>

<template>
  <section class="page tools">
    <header class="page-head">
      <div>
        <h1 class="page-title">工具</h1>
        <p class="page-note">跑在浏览器里的小工具，数据不出本机。</p>
      </div>
    </header>

    <div role="tablist" aria-label="工具列表" class="tool-tabs" @keydown="onTabKeydown">
      <button
        v-for="tool in TOOLS"
        :id="`tool-tab-${tool.id}`"
        :key="tool.id"
        class="tool-tab"
        role="tab"
        type="button"
        :aria-selected="activeId === tool.id"
        :aria-controls="`tool-panel-${tool.id}`"
        :tabindex="activeId === tool.id ? 0 : -1"
        :class="{ 'is-active': activeId === tool.id }"
        :title="tool.title"
        @click="activeId = tool.id"
      >
        {{ tool.label }}
      </button>
    </div>

    <div
      :id="`tool-panel-${activeTool.id}`"
      role="tabpanel"
      :aria-labelledby="`tool-tab-${activeTool.id}`"
      tabindex="-1"
      class="tool-panel"
    >
      <component :is="activeTool.component" />
    </div>
  </section>
</template>

<style scoped>
.tool-tabs {
  display: flex;
  gap: var(--space-2);
  margin-bottom: var(--space-5);
  border-bottom: 1px solid var(--hairline);
}

.tool-tab {
  padding: var(--space-2) var(--space-4);
  border: none;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--ink-2);
  font: inherit;
  font-size: var(--text-sm);
  cursor: pointer;
  transition:
    color var(--dur-1) var(--ease-soft),
    border-color var(--dur-1) var(--ease-soft);
}

.tool-tab:hover {
  color: var(--ink);
}

.tool-tab.is-active {
  color: var(--pen);
  border-bottom-color: var(--pen);
}

.tool-tab:focus-visible {
  outline: 2px solid var(--pen);
  outline-offset: -2px;
  border-radius: 2px;
}

.tool-panel:focus-visible {
  outline: none;
}
</style>
