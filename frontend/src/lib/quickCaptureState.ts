import { ref, watch } from 'vue'
import type { Router } from 'vue-router'
import { createNote, type NoteDetail } from '../api/notes'
import { notify } from './feedback'
import { inferQuickCaptureTitle } from './quickCaptureTitle'

const DRAFT_STORAGE_KEY = 'note_blog_quick_capture_draft'

export const PRESET_TAGS = ['闪念', '灵感', '待办', '收件箱']

export const isOpen = ref(false)
export const content = ref('')
export const title = ref('')
export const showTitleInput = ref(false)
export const tags = ref<string[]>(['闪念'])
export const saving = ref(false)
/** 本次打开时是否从会话草稿恢复过内容——弹窗里据此给出提示，避免用户误以为内容凭空出现 */
export const restoredDraft = ref(false)

/** 从草稿缓存恢复 */
export function loadDraft() {
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { content?: string; title?: string; tags?: string[] }
      if (parsed.content) content.value = parsed.content
      if (parsed.title) {
        title.value = parsed.title
        showTitleInput.value = true
      }
      if (Array.isArray(parsed.tags) && parsed.tags.length > 0) {
        tags.value = parsed.tags
      }
      restoredDraft.value = Boolean(parsed.content?.trim() || parsed.title?.trim())
    }
  } catch {
    // 忽略解析错误
  }
}

/** 临时持久化草稿，防止小屏幕误触关闭导致灵感丢失 */
export function persistDraft() {
  try {
    if (content.value.trim() || title.value.trim()) {
      sessionStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          content: content.value,
          title: title.value,
          tags: tags.value,
        }),
      )
    } else {
      sessionStorage.removeItem(DRAFT_STORAGE_KEY)
    }
  } catch {
    // 隐私模式下静默
  }
}

/*
 * 边打边存：只在关闭时落盘的话，刷新、关标签页、手机后台回收页面都会把刚写的半句弄丢。
 * 500ms 防抖，不会每敲一个字就写一次存储；pagehide 时再补一次，不等防抖。
 */
if (typeof window !== 'undefined') {
  let persistTimer: ReturnType<typeof setTimeout> | undefined
  watch(
    [content, title, tags],
    () => {
      window.clearTimeout(persistTimer)
      persistTimer = window.setTimeout(persistDraft, 500)
    },
    { deep: true },
  )
  window.addEventListener('pagehide', persistDraft)
}

export function clearDraft() {
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY)
  } catch {
    // 隐私模式下静默
  }
  content.value = ''
  title.value = ''
  showTitleInput.value = false
  tags.value = ['闪念']
  restoredDraft.value = false
}

export function openQuickCapture(initialText?: string) {
  loadDraft()
  if (initialText !== undefined && initialText.trim()) {
    content.value = initialText.trim()
  }
  isOpen.value = true
}

export function closeQuickCapture() {
  persistDraft()
  isOpen.value = false
}

export function toggleQuickCapture() {
  if (isOpen.value) {
    closeQuickCapture()
  } else {
    openQuickCapture()
  }
}

export async function submitQuickCapture(options: {
  router?: Router
  navigateToEdit?: boolean
  /** 保存后不关弹窗，清空正文继续记下一条（快速连记） */
  keepOpen?: boolean
}): Promise<NoteDetail | null> {
  const body = content.value.trim()
  if (!body) {
    notify('请输入闪念内容', 'error')
    return null
  }

  const finalTitle = inferQuickCaptureTitle(body, title.value)
  const finalTags = tags.value.length > 0 ? tags.value : ['闪念']

  saving.value = true
  try {
    const note = await createNote({
      title: finalTitle,
      contentMd: body,
      tags: finalTags,
    })

    clearDraft()

    if (options.keepOpen) {
      notify(`已保存「${finalTitle}」，可以继续记…`, 'success')
      window.dispatchEvent(new CustomEvent('notes-reload'))
      return note
    }

    isOpen.value = false

    if (options.navigateToEdit && options.router) {
      notify('已存为草稿，正在打开完整编辑器…', 'success')
      await options.router.push({ name: 'editor', params: { slug: note.id } })
    } else {
      notify(`已保存到闪念收集箱：「${finalTitle}」`, 'success')
      // 如果当前就在笔记列表，通过自定义事件通知列表刷新
      window.dispatchEvent(new CustomEvent('notes-reload'))
    }
    return note
  } catch (e) {
    notify(e instanceof Error ? e.message : '保存失败，请稍后重试', 'error')
    return null
  } finally {
    saving.value = false
  }
}
