<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { inferQuickCaptureTitle } from '../lib/quickCaptureTitle'
import { lockBodyScroll, unlockBodyScroll } from '../lib/scrollLock'
import {
  clearDraft,
  closeQuickCapture,
  content,
  isOpen,
  PRESET_TAGS,
  restoredDraft,
  saving,
  showTitleInput,
  submitQuickCapture,
  tags,
  title,
} from '../lib/quickCaptureState'

const router = useRouter()
const dialogEl = ref<HTMLElement>()
const textareaRef = ref<HTMLTextAreaElement>()
const titleInputRef = ref<HTMLInputElement>()
const newTagInput = ref('')
const newTagInputEl = ref<HTMLInputElement>()
const addingTag = ref(false)
/** 打开前的焦点，关闭时归还——不还的话键盘用户会掉回 body */
let lastActive: HTMLElement | null = null
/** body 滚动锁跟着本次打开状态走，组件卸载时兜底释放 */
let scrollLocked = false

function setScrollLocked(locked: boolean) {
  if (locked === scrollLocked) return
  scrollLocked = locked
  if (locked) lockBodyScroll()
  else unlockBodyScroll()
}

const customTags = computed(() => tags.value.filter((t) => !PRESET_TAGS.includes(t)))
/** 标题留空时会自动取第一行/时间戳；把这条规则显式展示出来，用户才知道会存成什么 */
const previewTitle = computed(() => (content.value.trim() ? inferQuickCaptureTitle(content.value, title.value) : ''))

watch(isOpen, async (open) => {
  // 先锁背景再聚焦：否则聚焦可能让页面先滚一下，关闭后阅读位置就回不去了
  setScrollLocked(open)
  if (open) {
    lastActive = document.activeElement as HTMLElement | null
    await nextTick()
    textareaRef.value?.focus()
    autoGrow()
  } else if (lastActive) {
    lastActive.focus?.()
    lastActive = null
  }
})

/** 「+ 自定义标题」：展开后直接把焦点送进去，省一次点击 */
async function revealTitleInput() {
  showTitleInput.value = true
  await nextTick()
  titleInputRef.value?.focus()
}

/** 「+ 标签」：动态插入的输入框 autofocus 在多数浏览器不生效，得手动聚焦 */
async function startAddTag() {
  addingTag.value = true
  await nextTick()
  newTagInputEl.value?.focus()
}

function cancelAddTag() {
  newTagInput.value = ''
  addingTag.value = false
}

function focusables(): HTMLElement[] {
  if (!dialogEl.value) return []
  return Array.from(
    dialogEl.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]',
    ),
  )
}

function onKeydown(event: KeyboardEvent) {
  if (!isOpen.value || event.isComposing) return
  if (event.key === 'Escape') {
    event.preventDefault()
    closeQuickCapture()
  } else if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault()
    void handleSave()
  } else if (event.key === 'Tab') {
    const list = focusables()
    if (!list.length) return
    const first = list[0]!
    const last = list[list.length - 1]!
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  setScrollLocked(false)
})

/** 输入框随内容长高：短的一屏够用，长的自动撑到约半屏再内部滚动 */
function autoGrow() {
  const el = textareaRef.value
  if (!el) return
  el.style.height = 'auto'
  const max = Math.round(window.innerHeight * 0.52)
  el.style.height = `${Math.min(el.scrollHeight, Math.max(max, 220))}px`
}

function toggleTag(tag: string) {
  const idx = tags.value.indexOf(tag)
  if (idx >= 0) {
    if (tags.value.length > 1) {
      tags.value.splice(idx, 1)
    }
  } else {
    tags.value.push(tag)
  }
}

function handleAddCustomTag() {
  const val = newTagInput.value.trim().replace(/^#/, '')
  if (val && !tags.value.includes(val)) {
    tags.value.push(val)
  }
  newTagInput.value = ''
  addingTag.value = false
}

async function handleSave() {
  await submitQuickCapture({ router, navigateToEdit: false })
}

async function handleSaveAndEdit() {
  await submitQuickCapture({ router, navigateToEdit: true })
}

async function handleSaveAndContinue() {
  const note = await submitQuickCapture({ router, keepOpen: true })
  if (note && isOpen.value) {
    await nextTick()
    textareaRef.value?.focus()
    autoGrow()
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="capture-anim">
      <div v-if="isOpen" class="capture-scrim" @click.self="closeQuickCapture">
        <div
          ref="dialogEl"
          class="capture-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="capture-title"
          aria-describedby="capture-desc"
        >
          <header class="capture-head">
            <div class="capture-title-group">
              <span class="capture-icon" aria-hidden="true">⚡</span>
              <h2 id="capture-title" class="capture-title">记闪念</h2>
              <span v-if="restoredDraft" class="capture-restored" title="上次关闭时自动保存的草稿">已恢复草稿</span>
              <span id="capture-desc" class="capture-subtitle">随手记下，默认存为草稿</span>
            </div>
            <div class="capture-head-actions">
              <button
                v-if="content.trim() || title.trim()"
                class="capture-btn-text"
                type="button"
                title="清空当前内容"
                @click="clearDraft"
              >
                清空
              </button>
              <button class="capture-close-btn" type="button" aria-label="关闭" @click="closeQuickCapture">✕</button>
            </div>
          </header>

          <div class="capture-body">
            <!-- 可选标题 -->
            <div v-if="showTitleInput" class="capture-title-wrap">
              <input
                ref="titleInputRef"
                v-model="title"
                class="capture-title-input"
                type="text"
                name="quick-capture-title"
                autocomplete="off"
                aria-label="闪念标题"
                placeholder="标题（留空自动使用第一行或时间戳）…"
                maxlength="100"
              />
            </div>

            <!-- 正文多行输入：随内容长高 -->
            <textarea
              ref="textareaRef"
              v-model="content"
              class="capture-textarea"
              name="quick-capture-content"
              autocomplete="off"
              aria-label="闪念正文"
              placeholder="记录突发奇想、待整理资料或代码片段…&#10;无需担心格式，随时记下"
              rows="8"
              @input="autoGrow"
            ></textarea>

            <p v-if="previewTitle" class="capture-preview" :title="previewTitle">将保存为「{{ previewTitle }}」</p>

            <!-- 快捷标签区 -->
            <div class="capture-tags-row">
              <span class="capture-tags-label">标签：</span>
              <div class="capture-tag-chips">
                <button
                  v-for="preset in PRESET_TAGS"
                  :key="preset"
                  type="button"
                  class="tag-chip"
                  :class="{ 'tag-chip-active': tags.includes(preset) }"
                  :aria-pressed="tags.includes(preset)"
                  @click="toggleTag(preset)"
                >
                  #{{ preset }}
                </button>
                <button
                  v-for="custom in customTags"
                  :key="custom"
                  type="button"
                  class="tag-chip tag-chip-active"
                  :aria-pressed="true"
                  @click="toggleTag(custom)"
                >
                  #{{ custom }} ✕
                </button>
                <div v-if="addingTag" class="tag-chip-input-wrap">
                  <input
                    ref="newTagInputEl"
                    v-model="newTagInput"
                    class="tag-chip-input"
                    type="text"
                    name="quick-capture-new-tag"
                    autocomplete="off"
                    aria-label="新标签"
                    placeholder="新标签…"
                    @keydown.enter.prevent="handleAddCustomTag"
                    @keydown.esc.prevent.stop="cancelAddTag"
                    @blur="handleAddCustomTag"
                  />
                </div>
                <button v-else type="button" class="tag-chip tag-chip-add" @click="startAddTag">+ 标签</button>
              </div>
            </div>
          </div>

          <footer class="capture-footer">
            <div class="capture-footer-left">
              <button v-if="!showTitleInput" type="button" class="capture-btn-text" @click="revealTitleInput">
                + 自定义标题
              </button>
              <span class="capture-meta-text">{{ content.length }} 字</span>
              <span class="shortcut-tip">⌘/Ctrl+Enter 保存 · Esc 关闭</span>
            </div>
            <div class="capture-footer-right">
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                :disabled="saving || !content.trim()"
                title="保存后清空，继续记下一条"
                @click="handleSaveAndContinue"
              >
                保存并继续
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                :disabled="saving || !content.trim()"
                @click="handleSaveAndEdit"
              >
                去编辑 ↗
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                :disabled="saving || !content.trim()"
                @click="handleSave"
              >
                {{ saving ? '保存中…' : '保存闪念' }}
              </button>
            </div>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.capture-scrim {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: grid;
  place-items: center;
  padding: var(--space-4);
  background: var(--scrim);
  backdrop-filter: blur(4px);
}

.capture-dialog {
  width: min(720px, 100%);
  max-height: min(88vh, 900px);
  background: var(--paper);
  border: 1px solid var(--hairline);
  border-radius: var(--radius-md, 10px);
  box-shadow: var(--lift-3);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition:
    opacity var(--dur-2) var(--ease-soft),
    transform var(--dur-3) var(--ease-out);
}

.capture-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--hairline);
  background: var(--paper-warm, var(--paper));
}

.capture-title-group {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.capture-icon {
  font-size: 16px;
  color: var(--pen);
}

.capture-title {
  font-family: var(--font-serif);
  font-size: var(--text-base);
  font-weight: 600;
  margin: 0;
  color: var(--ink);
}

.capture-restored {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--pen-soft);
  color: var(--pen-ink, var(--pen));
  font-size: 11px;
  font-weight: 500;
}

.capture-subtitle {
  font-size: var(--text-xs);
  color: var(--ink-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.capture-head-actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex: none;
}

.capture-close-btn {
  background: none;
  border: none;
  color: var(--ink-3);
  font-size: 14px;
  cursor: pointer;
  padding: 4px;
  line-height: 1;
  border-radius: 4px;
  transition: color var(--dur-1) var(--ease-soft);
}

.capture-close-btn:hover {
  color: var(--ink);
}

.capture-body {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.capture-title-wrap {
  width: 100%;
}

.capture-title-input {
  width: 100%;
  padding: 8px 12px;
  font-size: var(--text-sm);
  font-weight: 500;
  border: 1px solid var(--hairline);
  border-radius: var(--radius-sm, 6px);
  background: var(--paper);
  color: var(--ink);
  outline: none;
  transition: border-color var(--dur-1) var(--ease-soft);
}

.capture-title-input:focus {
  border-color: var(--pen);
}

.capture-textarea {
  width: 100%;
  padding: 14px 16px;
  font-size: var(--text-md);
  line-height: 1.75;
  border: 1px solid var(--hairline);
  border-radius: var(--radius-sm, 6px);
  background: var(--paper);
  color: var(--ink);
  resize: none;
  min-height: 240px;
  outline: none;
  font-family: inherit;
  transition: border-color var(--dur-1) var(--ease-soft);
}

.capture-textarea:focus {
  border-color: var(--pen);
}

.capture-preview {
  margin-top: -4px;
  color: var(--ink-3);
  font-size: var(--text-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.capture-tags-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.capture-tags-label {
  font-size: var(--text-xs);
  color: var(--ink-3);
  white-space: nowrap;
}

.capture-tag-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.tag-chip {
  background: none;
  border: 1px solid var(--hairline);
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 11px;
  color: var(--ink-2);
  cursor: pointer;
  transition:
    color var(--dur-1) var(--ease-soft),
    border-color var(--dur-1) var(--ease-soft),
    background-color var(--dur-1) var(--ease-soft);
}

.tag-chip:hover {
  border-color: var(--pen);
  color: var(--pen);
}

.tag-chip-active {
  background: var(--pen-soft, rgba(46, 117, 182, 0.1));
  border-color: var(--pen);
  color: var(--pen-ink, var(--pen));
  font-weight: 500;
}

.tag-chip-add {
  border-style: dashed;
  color: var(--ink-3);
}

.tag-chip-input-wrap {
  display: inline-flex;
}

.tag-chip-input {
  width: 72px;
  padding: 2px 6px;
  font-size: 11px;
  border: 1px solid var(--pen);
  border-radius: 12px;
  background: var(--paper);
  color: var(--ink);
  outline: none;
}

.capture-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--hairline);
  background: var(--paper-warm, var(--paper));
}

.capture-footer-left {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.capture-footer-right {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: none;
}

.capture-btn-text {
  background: none;
  border: none;
  padding: 0;
  font-size: var(--text-xs);
  color: var(--pen);
  cursor: pointer;
  white-space: nowrap;
}

.capture-btn-text:hover {
  text-decoration: underline;
}

.capture-meta-text {
  font-size: var(--text-xs);
  color: var(--ink-3);
  white-space: nowrap;
}

.shortcut-tip {
  font-size: 11px;
  color: var(--ink-3);
  white-space: nowrap;
}

/* ───────── 动画 ───────── */
.capture-anim-enter-active,
.capture-anim-leave-active {
  transition: opacity var(--dur-2) var(--ease-soft);
}

.capture-anim-enter-from,
.capture-anim-leave-to {
  opacity: 0;
}

.capture-anim-enter-from .capture-dialog {
  opacity: 0;
  transform: translateY(8px) scale(0.98);
}

.capture-anim-leave-to .capture-dialog {
  transform: translateY(4px) scale(0.99);
}

/* ───────── 移动端底部抽屉 ───────── */
@media (max-width: 640px) {
  .capture-scrim {
    align-items: flex-end;
    padding: 0;
  }

  .capture-dialog {
    width: 100%;
    max-width: 100%;
    max-height: 92vh;
    border-bottom: none;
    border-radius: 16px 16px 0 0;
  }

  /* iOS 输入框 <16px 会触发自动缩放，放大后页面就"跳"没了 */
  .capture-textarea,
  .capture-title-input {
    font-size: 16px;
  }

  .capture-textarea {
    min-height: 38vh;
  }

  .capture-subtitle,
  .shortcut-tip {
    display: none;
  }

  .capture-footer {
    flex-wrap: wrap;
    padding-bottom: max(var(--space-3), env(safe-area-inset-bottom, 16px));
  }

  .capture-footer-right {
    margin-left: auto;
  }

  .capture-anim-enter-from .capture-dialog,
  .capture-anim-leave-to .capture-dialog {
    transform: translateY(100%);
  }
}

/* 用户明确要求减少动效时，弹窗直接出现/消失，不做位移与缩放 */
@media (prefers-reduced-motion: reduce) {
  .capture-anim-enter-active,
  .capture-anim-leave-active,
  .capture-dialog {
    transition: none;
  }

  .capture-anim-enter-from .capture-dialog,
  .capture-anim-leave-to .capture-dialog {
    transform: none;
  }
}
</style>
