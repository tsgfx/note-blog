<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  deleteComment,
  listAllComments,
  replyToComment,
  setCommentVisibility,
  type AdminComment,
} from '../api/comments'
import LoadingRows from '../components/LoadingRows.vue'
import { confirmAction, notify } from '../lib/feedback'

const comments = ref<AdminComment[]>([])
const page = ref(0)
const totalPages = ref(0)
const totalElements = ref(0)
const loading = ref(true)
const error = ref('')
/** 正在处理中的行 id：按钮禁用，避免重复点 */
const busyId = ref<number | null>(null)

/** 正在回复的父评论 id，null 表示没在写回复 */
const replyingId = ref<number | null>(null)
const replyText = ref('')
const replyBusy = ref(false)
const MAX_REPLY = 2000

const replyRemaining = computed(() => MAX_REPLY - replyText.value.length)
const canReply = computed(() => replyText.value.trim().length > 0 && !replyBusy.value)

function startReply(item: AdminComment) {
  // 只允许回复顶层评论：回复的回复会让公开页出现三层缩进，阅读反而不便
  if (item.parentId) return
  replyingId.value = item.id
  replyText.value = ''
}

function cancelReply() {
  replyingId.value = null
  replyText.value = ''
}

async function submitReply(item: AdminComment) {
  if (!canReply.value) return
  replyBusy.value = true
  try {
    await replyToComment(item.id, replyText.value.trim())
    notify('已回复')
    cancelReply()
    await load(page.value)
  } catch (e) {
    notify(e instanceof Error ? e.message : '回复失败', 'error')
  } finally {
    replyBusy.value = false
  }
}

function formatTime(value: string): string {
  if (!value) return ''
  const [date, time] = value.split('T')
  return `${date} ${(time ?? '').slice(0, 5)}`
}

async function load(target = 0) {
  loading.value = true
  error.value = ''
  try {
    const result = await listAllComments(target, 50)
    comments.value = result.content
    page.value = result.number
    totalPages.value = result.totalPages
    totalElements.value = result.totalElements
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}

async function toggle(item: AdminComment) {
  busyId.value = item.id
  try {
    const next = item.status === 'VISIBLE' ? 'HIDDEN' : 'VISIBLE'
    const updated = await setCommentVisibility(item.id, next)
    // 就地替换，避免整页重排导致滚动位置跳走
    const index = comments.value.findIndex((c) => c.id === item.id)
    if (index >= 0 && updated) comments.value[index] = updated
    notify(next === 'HIDDEN' ? '已隐藏' : '已恢复可见')
  } catch (e) {
    notify(e instanceof Error ? e.message : '操作失败', 'error')
  } finally {
    busyId.value = null
  }
}

async function remove(item: AdminComment) {
  // 删除不可撤销，二次确认（复用全局 ConfirmHost：样式与站点一致、焦点受管）
  const ok = await confirmAction({
    title: '永久删除这条评论？',
    message: `${item.content.slice(0, 80)}\n\n删除后无法恢复。`,
    confirmText: '永久删除',
    danger: true,
  })
  if (!ok) return
  busyId.value = item.id
  try {
    await deleteComment(item.id)
    notify('已删除')
    await load(page.value)
  } catch (e) {
    notify(e instanceof Error ? e.message : '删除失败', 'error')
  } finally {
    busyId.value = null
  }
}

onMounted(() => load(0))
</script>

<template>
  <section class="page comments-admin">
    <header class="page-head">
      <div>
        <h1 class="page-title">评论管理</h1>
        <p class="page-note">
          游客的评论默认公开可见。隐藏只是从公开页撤下（内容保留，可随时恢复），删除则不可撤销。共
          {{ totalElements }} 条。
        </p>
      </div>
    </header>

    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <LoadingRows v-else-if="loading" :rows="8" variant="row" />
    <p v-else-if="!comments.length" class="empty">还没有评论。</p>

    <ol v-else class="comment-rows">
      <li
        v-for="item in comments"
        :key="item.id"
        class="comment-row"
        :class="{ 'is-hidden': item.status === 'HIDDEN' }"
      >
        <div class="row-head">
          <span class="row-author" :class="{ 'is-author': item.authorReply }">{{ item.author }}</span>
          <span v-if="item.authorReply" class="badge-reply">博主回复</span>
          <span v-if="item.parentId" class="badge-reply">回复 #{{ item.parentId }}</span>
          <span v-if="item.status === 'HIDDEN'" class="badge-hidden">已隐藏</span>
          <time class="row-time" :datetime="item.createdAt">{{ formatTime(item.createdAt) }}</time>
          <span v-if="item.clientIp" class="row-ip" title="仅管理员可见，用于追溯来源">{{ item.clientIp }}</span>
        </div>

        <p class="row-body">{{ item.content }}</p>

        <div class="row-foot">
          <RouterLink
            v-if="item.noteSlug"
            class="row-note"
            :to="{ name: 'blog-detail', params: { slug: item.noteSlug } }"
            target="_blank"
            rel="noopener"
          >
            {{ item.noteTitle || item.noteSlug }}
          </RouterLink>
          <span v-else class="row-note">文章已不存在</span>

          <span class="row-actions">
            <button
              v-if="!item.parentId && item.status === 'VISIBLE'"
              class="btn btn-ghost btn-sm"
              type="button"
              :disabled="busyId === item.id"
              @click="startReply(item)"
            >
              回复
            </button>
            <button class="btn btn-ghost btn-sm" type="button" :disabled="busyId === item.id" @click="toggle(item)">
              {{ item.status === 'VISIBLE' ? '隐藏' : '恢复可见' }}
            </button>
            <button
              class="btn btn-ghost btn-sm btn-danger"
              type="button"
              :disabled="busyId === item.id"
              @click="remove(item)"
            >
              删除
            </button>
          </span>
        </div>

        <!-- 回复框就地展开：不弹窗，省一次上下文切换 -->
        <form
          v-if="replyingId === item.id"
          class="reply-form"
          @submit.prevent="submitReply(item)"
          @keydown.esc="cancelReply"
        >
          <label class="sr-only" :for="`reply-${item.id}`">回复内容</label>
          <textarea
            :id="`reply-${item.id}`"
            v-model="replyText"
            class="reply-input"
            rows="2"
            :maxlength="MAX_REPLY"
            :placeholder="`以「博主」身份回复 ${item.author}`"
          />
          <div class="reply-actions">
            <span v-if="replyRemaining < 200" class="reply-count">还可输入 {{ replyRemaining }} 字</span>
            <span class="row-actions">
              <button class="btn btn-ghost btn-sm" type="button" @click="cancelReply">取消</button>
              <button class="btn btn-sm" type="submit" :disabled="!canReply">
                {{ replyBusy ? '发送中…' : '回复' }}
              </button>
            </span>
          </div>
        </form>
      </li>
    </ol>

    <nav v-if="totalPages > 1" class="pager" aria-label="评论翻页">
      <button class="btn btn-ghost btn-sm" type="button" :disabled="page === 0 || loading" @click="load(page - 1)">
        上一页
      </button>
      <span class="muted">第 {{ page + 1 }} / {{ totalPages }} 页</span>
      <button
        class="btn btn-ghost btn-sm"
        type="button"
        :disabled="page + 1 >= totalPages || loading"
        @click="load(page + 1)"
      >
        下一页
      </button>
    </nav>
  </section>
</template>

<style scoped>
.comments-admin {
  max-width: 920px;
}

.comment-rows {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.comment-row {
  padding: var(--space-5) 0;
  border-bottom: 1px solid var(--hairline);
}

.row-author.is-author {
  color: var(--pen);
  font-weight: 600;
}

.badge-reply {
  padding: 1px 6px;
  font-size: 0.75rem;
  color: var(--pen);
  border: 1px solid var(--pen-soft);
  border-radius: 999px;
}

.reply-form {
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px dashed var(--hairline);
}

.reply-input {
  width: 100%;
  padding: var(--space-2);
  font: inherit;
  font-size: 0.95rem;
  line-height: 1.7;
  color: var(--ink);
  background: var(--paper);
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
  resize: vertical;
}

.reply-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-3);
  margin-top: var(--space-2);
}

.reply-count {
  font-size: 0.82rem;
  color: var(--code-number);
}

/* 已隐藏的行降饱和：一眼能看出「这条不在公开页」 */
.is-hidden {
  border-bottom-style: dashed;
}

.row-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.row-author {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--ink);
}

.badge-hidden {
  padding: 0 var(--space-1);
  font-size: 0.72rem;
  color: var(--code-number);
  border: 1px solid currentColor;
  border-radius: var(--radius-sm);
}

.row-time {
  font-size: 0.78rem;
  color: var(--ink-3);
}

.row-ip {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.75rem;
  color: var(--ink-3);
}

.row-body {
  font-size: 0.92rem;
  line-height: 1.7;
  color: var(--ink-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.row-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.row-note {
  font-size: 0.8rem;
  color: var(--ink-3);
  overflow-wrap: anywhere;
  text-decoration: underline;
  text-underline-offset: 3px;
}

a.row-note:hover {
  color: var(--pen);
}

.row-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.reply-input:focus-visible {
  outline: 2px solid var(--pen);
  outline-offset: 2px;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  margin-top: var(--space-6);
}

.btn-danger {
  color: var(--danger);
}

.btn-danger:hover {
  border-color: var(--danger);
}

@media (max-width: 640px) {
  .row-foot {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
