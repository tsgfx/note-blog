<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { EditorContent } from '@tiptap/vue-3'
import type { Editor } from '@tiptap/vue-3'
import {
  createNote,
  generateNoteMeta,
  getNote,
  publishNote,
  updateNote,
  uploadImage,
  type NoteInput,
} from '../api/notes'
import { clearEditorDraft, editorDraftId, loadEditorDraft, writeEditorDraft } from '../lib/editorDraft'
import {
  loadCodeWrapPreference,
  loadEditorMode,
  saveCodeWrapPreference,
  saveEditorMode,
} from '../lib/editorPreferences'
import { insertBlockAtCursor, prefixSelectedLines, surroundSelection, type TextEditResult } from '../lib/sourceTextEdit'
import { confirmAction, notify } from '../lib/feedback'
import { useBodyScrollLock } from '../lib/scrollLock'
import { ensureKatex, hasMath, renderMarkdown } from '../lib/markdown'
import { createRichMarkdownEditor } from '../lib/richMarkdownEditor'
import { createRichMarkdownSync } from '../lib/richMarkdownSync'
import EditorMetadataFields from '../components/EditorMetadataFields.vue'

const route = useRoute()
const router = useRouter()
const isNew = computed(() => route.name === 'editor-new')

/*
 * 双模式编辑器（「两者结合」）：
 *   rich   —— 语雀式富文本：所见即所得，markdown 快捷输入规则开箱即用
 *             （敲 "## " 变标题、"**x**" 变粗体、"- " 变列表、``` 变代码块），
 *             保存时由 tiptap-markdown 序列化回标准 markdown
 *   source —— 原来的裸 markdown 双栏（textarea + 实时预览），留给精确控制的场景
 * 两种模式共享同一份 contentMd，随时互切不丢内容。
 */
type EditorMode = 'rich' | 'source'
const mode = ref<EditorMode>(loadEditorMode())

watch(mode, (value) => {
  saveEditorMode(value)
  if (value === 'rich') {
    // 从源码切回富文本：把最新 markdown 灌进编辑器（不触发 onUpdate，免得脏标记抖动）
    editor.value?.commands.setContent(contentMd.value, false)
    void nextTick(() => editor.value?.commands.focus('end'))
  } else {
    // 模式已切换，但此时富文本仍持有刚才的最新内容。
    flushMarkdown(true)
  }
})

const loading = ref(!isNew.value)
const loadError = ref('')
const saving = ref(false)
/** 保存成功后正在等服务端生成摘要与标签（比保存本身慢，按钮文案要区分开） */
const metaWorking = ref(false)
const uploading = ref(false)
const noteId = ref<number>()
const title = ref('')
const titleField = ref<InstanceType<typeof EditorMetadataFields>>()
const summary = ref('')
const tagsText = ref('')
const contentMd = ref('')
const savedSnapshot = ref('')
const finished = ref(false)
/** 新建笔记保存后的 slug：保存不再跳走，路由要从 /editor/new 换成 /editor/<slug> */
const slug = ref('')
/** 草稿暂存的时刻，只用来在状态条上说明「已暂存」，不参与持久化 */
const draftSavedAt = ref('')
const bodyEl = ref<HTMLTextAreaElement>()
const previewEl = ref<HTMLElement>()
const fileInput = ref<HTMLInputElement>()
const syncScroll = ref(true)
const dragging = ref(false)

/* 代码块：语言标注 + 自动换行（换行只是编辑时的观感，写进 markdown 的始终是原样缩进） */
const wrapCode = ref(loadCodeWrapPreference())
watch(wrapCode, (value) => {
  saveCodeWrapPreference(value)
})
/** 只列阅读页 highlight.js 能真正高亮的语言，选了不该出现的反而误导 */
const CODE_LANGUAGES = [
  'bash',
  'c',
  'cpp',
  'csharp',
  'css',
  'diff',
  'dockerfile',
  'go',
  'graphql',
  'html',
  'ini',
  'java',
  'javascript',
  'json',
  'kotlin',
  'less',
  'lua',
  'makefile',
  'markdown',
  'nginx',
  'php',
  'plaintext',
  'python',
  'ruby',
  'rust',
  'scss',
  'shell',
  'sql',
  'swift',
  'typescript',
  'vue',
  'xml',
  'yaml',
].map((value) => ({ value, label: value }))

/** 防止"设 preview.scrollTop → 触发 scroll 事件 → 又反过来改 textarea"的回环 */
let syncing = false

const snapshot = computed(() => JSON.stringify([title.value, summary.value, tagsText.value, contentMd.value]))
const dirty = computed(() => savedSnapshot.value !== '' && snapshot.value !== savedSnapshot.value)
/**
 * 预览渲染。公式插件按需加载：草稿里有 `$` 才等 KaTeX；编辑器打开时若还没就位，
 * 第一帧预览显示 $ 原文，插件到位后随下一次输入自动排版。
 */
const preview = computed(() => {
  if (hasMath(contentMd.value)) void ensureKatex()
  return renderMarkdown(contentMd.value)
})
const wordCount = computed(() => contentMd.value.replace(/\s+/g, '').length)

/* ───────── Tiptap 富文本编辑器 ───────── */

const editor = shallowRef<Editor>()
/** 编辑器状态版本号：每次事务 +1，让工具栏的 active/disabled 重新求值 */
const tick = ref(0)

function getMarkdown(): string {
  const storage = editor.value?.storage as Record<string, { getMarkdown: () => string }> | undefined
  return storage?.markdown?.getMarkdown() ?? contentMd.value
}

/** 保存和切换前冲刷待处理的富文本输入。 */
const markdownSync = createRichMarkdownSync({
  readMarkdown: getMarkdown,
  writeMarkdown: (value) => {
    contentMd.value = value
  },
  isRichMode: () => Boolean(editor.value) && mode.value === 'rich',
})
const flushMarkdown = markdownSync.flush

function createEditor() {
  editor.value = createRichMarkdownEditor({
    initialMarkdown: contentMd.value,
    onImageFile: (file) => void uploadAndInsert(file),
    onUpdate: () => {
      tick.value++
      markdownSync.schedule()
    },
    onTransaction: () => {
      tick.value++
    },
    onCreate: () => {
      tick.value++
    },
  })
}

onBeforeUnmount(() => {
  window.clearInterval(draftTimer)
  // 最后 10 秒内的改动也留下：悄悄关标签页时至少还有本机草稿
  if (!finished.value) writeDraft()
  markdownSync.dispose()
  editor.value?.destroy()
})

function fillFrom(note: { title: string; summary?: string; tags: string[]; contentMd: string }) {
  title.value = note.title
  summary.value = note.summary || ''
  tagsText.value = note.tags.join(', ')
  contentMd.value = note.contentMd
}

/* ───────── 草稿暂存：每 10 秒把改动写进 localStorage ─────────
 * 编辑器没有自动保存，浏览器崩了/手滑关标签就全丢。这里只在本机留一份，
 * 重新打开同一个笔记（或新建页）时问一句要不要恢复，服务端不受影响。 */
let draftTimer = 0

function writeDraft() {
  if (finished.value) return
  markdownSync.flushPending()
  if (!dirty.value) return
  const at = writeEditorDraft({
    id: editorDraftId(slug.value),
    title: title.value,
    summary: summary.value,
    tagsText: tagsText.value,
    contentMd: contentMd.value,
  })
  if (at) draftSavedAt.value = new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

function clearDraft() {
  clearEditorDraft(editorDraftId(slug.value))
  draftSavedAt.value = ''
}

async function restoreDraftIfAny() {
  const draft = loadEditorDraft(editorDraftId(slug.value))
  if (!draft || draft.id !== editorDraftId(slug.value)) return
  const current = JSON.stringify([title.value, summary.value, tagsText.value, contentMd.value])
  const kept = JSON.stringify([draft.title, draft.summary, draft.tagsText, draft.contentMd])
  if (current === kept) {
    clearDraft()
    return
  }
  const at = new Date(draft.at).toLocaleString('zh-CN', { hour12: false })
  const restore = await confirmAction({
    title: '恢复上次没保存完的草稿？',
    message: `本机存着一份 ${at} 的草稿，和服务器上的版本不一样。`,
    confirmText: '恢复草稿',
    cancelText: '用服务器的版本',
    danger: false,
  })
  if (!restore) {
    clearDraft()
    return
  }
  title.value = draft.title
  summary.value = draft.summary
  tagsText.value = draft.tagsText
  contentMd.value = draft.contentMd
  if (mode.value === 'rich') editor.value?.commands.setContent(contentMd.value, false)
  notify('已恢复草稿，记得保存')
}

function onPageHide() {
  writeDraft()
}

function onBeforeUnload(event: BeforeUnloadEvent) {
  writeDraft()
  if (!finished.value && dirty.value) {
    event.preventDefault()
    event.returnValue = ''
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('beforeunload', onBeforeUnload)
  if (isNew.value) {
    contentMd.value = '# 标题\n\n'
    savedSnapshot.value = snapshot.value
  } else {
    loading.value = true
    try {
      const note = await getNote(String(route.params.slug))
      noteId.value = note.id
      slug.value = note.slug
      fillFrom(note)
      savedSnapshot.value = snapshot.value
    } catch (e) {
      loadError.value = e instanceof Error ? e.message : String(e)
      return
    } finally {
      loading.value = false
    }
  }
  // 笔记内容就位后再建编辑器，避免 setContent 打架
  createEditor()
  // 草稿要在编辑器建好之后恢复（恢复时要 setContent）
  await restoreDraftIfAny()
  draftTimer = window.setInterval(writeDraft, 10_000)
  // 新笔记直接把光标放进标题框：第一个动作永远是起标题，不用先点一下
  if (isNew.value) void nextTick(() => titleField.value?.focusTitle())
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('pagehide', onPageHide)
  window.removeEventListener('beforeunload', onBeforeUnload)
})

function parseTags(): string[] {
  return tagsText.value
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
}

let saveNavigation = false

async function moveToSavedEditor(savedSlug: string): Promise<boolean> {
  saveNavigation = true
  try {
    return !(await router.replace({ name: 'editor', params: { slug: savedSlug } }))
  } finally {
    saveNavigation = false
  }
}

async function save(publishAfter = false) {
  if (saving.value || uploading.value || loadError.value) return
  if (!title.value.trim()) {
    notify('标题不能为空', 'error')
    return
  }
  // 富文本模式下先把编辑器内容序列化回 markdown，再走统一保存
  flushMarkdown()
  if (!contentMd.value.trim()) {
    notify('正文不能为空', 'error')
    return
  }
  saving.value = true
  metaWorking.value = false
  const originalDraftId = editorDraftId(slug.value)
  const activeEditor = editor.value
  activeEditor?.setEditable(false, false)
  let saved = false
  let published = false
  let routeChanged = false
  const input: NoteInput = {
    title: title.value.trim(),
    summary: summary.value.trim(),
    contentMd: contentMd.value,
    tags: parseTags(),
  }
  try {
    const note = noteId.value === undefined ? await createNote(input) : await updateNote(noteId.value, input)
    noteId.value = note.id
    slug.value = note.slug
    savedSnapshot.value = snapshot.value
    saved = true
    clearEditorDraft(originalDraftId)
    draftSavedAt.value = ''
    if (publishAfter) {
      await publishNote(note.id)
      published = true
      finished.value = true
      notify('已保存并发布')
      saveNavigation = true
      try {
        routeChanged = !(await router.push({ name: 'note-detail', params: { slug: note.slug } }))
      } finally {
        saveNavigation = false
      }
      if (!routeChanged) finished.value = false
      return
    }

    // 保持旧视图锁定直到新路由完成切换，避免加载期间的输入被服务器快照覆盖。
    if (isNew.value) routeChanged = await moveToSavedEditor(note.slug)

    // 保存后留在原地：以前一保存就跳详情页，接着改还得再点回来。
    // 想走直接点「取消」或面包屑即可。
    if (!input.summary || !input.tags.length) {
      // 摘要/标签留白时让服务端自动补；生成失败不拦着保存结果，只是提示一句
      metaWorking.value = true
      try {
        await generateNoteMeta(note.id)
        notify('已保存，摘要与标签已自动生成')
      } catch (genErr) {
        notify(
          '已保存（摘要标签自动生成失败：' + (genErr instanceof Error ? genErr.message : String(genErr)) + '）',
          'error',
        )
      } finally {
        metaWorking.value = false
      }
    } else {
      notify('已保存')
    }
  } catch (e) {
    if (published) finished.value = false
    const message = e instanceof Error ? e.message : String(e)
    if (saved && publishAfter && isNew.value && slug.value) {
      try {
        routeChanged = await moveToSavedEditor(slug.value)
      } catch {
        // 已保存；路由切换失败时保留当前表单，下一次保存仍更新同一篇笔记。
      }
    }
    notify(
      published
        ? `已保存并发布，但打开文章失败：${message}`
        : saved && publishAfter
          ? `已保存，但发布未完成：${message}`
          : message,
      'error',
    )
  } finally {
    if (!routeChanged) {
      if (activeEditor && !activeEditor.isDestroyed) activeEditor.setEditable(true, false)
      saving.value = false
    }
  }
}

/** 一键走完「保存 + 发布 + 去文章页」，省掉保存、回列表、点发布、再点详情四次点击 */
function saveAndPublish() {
  void save(true)
}

function onKeydown(event: KeyboardEvent) {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save(event.shiftKey)
  }
}

async function confirmEditorNavigation() {
  if (saving.value && !saveNavigation && !finished.value) {
    notify('正在保存，请稍候')
    return false
  }
  // 富文本的防抖同步可能还压着 300ms，离开前先冲一遍
  markdownSync.flushPending()
  if (finished.value || !dirty.value) return true
  const discard = await confirmAction({
    title: '放弃未保存的修改？',
    message: '离开后，这次编辑的内容不会保存（本机草稿也会清掉）。',
    confirmText: '放弃修改',
    cancelText: '继续编辑',
    danger: true,
  })
  // 明确选择放弃才清草稿；停在页面上时草稿要留着
  if (discard) {
    finished.value = true
    clearDraft()
  }
  return discard
}

onBeforeRouteLeave(confirmEditorNavigation)
onBeforeRouteUpdate((to, from) => (to.params.slug === from.params.slug ? true : confirmEditorNavigation()))

/* ───────── 图片上传：选文件 / 粘贴 / 拖拽，两条模式共用 ───────── */

function pickImage() {
  fileInput.value?.click()
}

async function uploadAndInsert(file: File) {
  if (!file.type.startsWith('image/')) {
    notify('只支持图片文件', 'error')
    return
  }
  uploading.value = true
  try {
    const url = await uploadImage(file)
    const alt = file.name.replace(/\.[^.]+$/, '') || '图片'
    if (mode.value === 'rich' && editor.value) {
      editor.value.chain().focus().setImage({ src: url, alt }).run()
    } else {
      insertAtCursor(`![${alt}](${url})`)
    }
    notify('图片已插入')
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    uploading.value = false
  }
}

async function onImagePicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await uploadAndInsert(file)
}

/** 从剪贴板直接粘贴截图（源码模式；富文本模式走 editorProps.handlePaste） */
async function onPaste(event: ClipboardEvent) {
  const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith('image/'))
  if (!file) return
  event.preventDefault()
  await uploadAndInsert(file)
}

function onDragOver(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  dragging.value = true
}

function onDragLeave(event: DragEvent) {
  const next = event.relatedTarget as Node | null
  if (next && (event.currentTarget as HTMLElement).contains(next)) return
  dragging.value = false
}

async function onDrop(event: DragEvent) {
  const file = [...(event.dataTransfer?.files ?? [])].find((item) => item.type.startsWith('image/'))
  dragging.value = false
  if (!file) return
  event.preventDefault()
  await uploadAndInsert(file)
}

/* ───────── 源码模式的文本操作 ───────── */

function applySourceEdit(edit: (value: string, start: number, end: number) => TextEditResult) {
  const el = bodyEl.value
  const start = el?.selectionStart ?? contentMd.value.length
  const end = el?.selectionEnd ?? start
  const result = edit(contentMd.value, start, end)
  contentMd.value = result.value
  nextTick(() => {
    if (!el) return
    el.focus()
    el.setSelectionRange(result.selectionStart, result.selectionEnd)
  })
}

function insertAtCursor(text: string) {
  applySourceEdit((value, start, end) => insertBlockAtCursor(value, start, end, text))
}

/** 用标记包住选区；没有选区就插入占位文字并选中它，方便直接改写 */
function surround(before: string, after: string, placeholder: string) {
  applySourceEdit((value, start, end) => surroundSelection(value, start, end, before, after, placeholder))
}

/** 按行加前缀（标题、列表、引用都是这个模式） */
function prefixLines(prefix: string) {
  applySourceEdit((value, start, end) => prefixSelectedLines(value, start, end, prefix))
}

const sourceToolbar: { label: string; title: string; run: () => void }[] = [
  { label: 'H2', title: '二级标题', run: () => prefixLines('## ') },
  { label: 'B', title: '粗体', run: () => surround('**', '**', '粗体') },
  { label: 'I', title: '斜体', run: () => surround('*', '*', '斜体') },
  { label: '</>', title: '行内代码', run: () => surround('`', '`', 'code') },
  { label: '```', title: '代码块', run: () => surround('\n```\n', '\n```\n', '') },
  { label: '链接', title: '插入链接', run: () => surround('[', '](https://)', '文字') },
  { label: '列表', title: '无序列表', run: () => prefixLines('- ') },
  { label: '引用', title: '引用', run: () => prefixLines('> ') },
]

/**
 * 双栏滚动同步。按滚动比例映射而不是逐像素对齐——
 * Markdown 与渲染后的高度差得太多，逐像素只会让两边越走越远。
 */
function onBodyScroll() {
  if (!syncScroll.value || syncing) return
  const src = bodyEl.value
  const dst = previewEl.value
  if (!src || !dst) return
  const srcMax = src.scrollHeight - src.clientHeight
  const dstMax = dst.scrollHeight - dst.clientHeight
  if (srcMax <= 0 || dstMax <= 0) return
  syncing = true
  dst.scrollTop = (src.scrollTop / srcMax) * dstMax
  window.requestAnimationFrame(() => {
    syncing = false
  })
}

/* ───────── 富文本工具栏 ───────── */

function chain() {
  return editor.value!.chain().focus()
}

/*
 * 链接插入/编辑：原来是 window.prompt——原生弹窗样式与站点割裂、且在被
 * window.open 拦截策略干扰时表现不一致。这里换成行内小对话框：Esc 取消、
 * Enter 确认、留空移除链接；打开时全选已有值方便直接覆盖。
 */
const linkDialogOpen = ref(false)
const linkDraft = ref('')
const linkInput = ref<HTMLInputElement>()
let linkResolved: ((url: string | null) => void) | null = null

// 链接小对话框浮在编辑器上，打开时锁住背后的编辑页
useBodyScrollLock(() => linkDialogOpen.value)

function addLink() {
  if (!editor.value || linkDialogOpen.value) return
  const previous = editor.value.getAttributes('link').href as string | undefined
  linkDraft.value = previous && previous !== 'https://' ? previous : 'https://'
  linkDialogOpen.value = true
  linkResolved = (url) => {
    linkDialogOpen.value = false
    linkResolved = null
    if (url === null) return
    if (url === '' || url === 'https://') {
      chain().extendMarkRange('link').unsetLink().run()
      return
    }
    chain().extendMarkRange('link').setLink({ href: url }).run()
  }
  void nextTick(() => {
    linkInput.value?.select()
  })
}

function resolveLink() {
  linkResolved?.(linkDraft.value.trim())
}

function cancelLink() {
  linkResolved?.(null)
}

function onLinkDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    cancelLink()
  }
}

/** tablist 的方向键约定：←/→ 在富文本与源码间切换，Home/End 跳到两端 */
function onModeTabKeydown(event: KeyboardEvent) {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
  if (!keys.includes(event.key)) return
  event.preventDefault()
  const target = event.key === 'Home' ? 'rich' : event.key === 'End' ? 'source' : undefined
  if (target) {
    mode.value = target
    return
  }
  const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
  mode.value = forward ? 'source' : 'rich'
}

interface ToolDef {
  label: string
  title: string
  active?: () => boolean
  disabled?: () => boolean
  run: () => void
}

const richToolbar: ToolDef[] = [
  { label: '↺', title: '撤销 (⌘Z)', run: () => chain().undo().run(), disabled: () => !editor.value!.can().undo() },
  { label: '↻', title: '重做 (⇧⌘Z)', run: () => chain().redo().run(), disabled: () => !editor.value!.can().redo() },
  {
    label: 'H2',
    title: '二级标题',
    run: () => chain().toggleHeading({ level: 2 }).run(),
    active: () => editor.value!.isActive('heading', { level: 2 }),
  },
  {
    label: 'H3',
    title: '三级标题',
    run: () => chain().toggleHeading({ level: 3 }).run(),
    active: () => editor.value!.isActive('heading', { level: 3 }),
  },
  {
    label: 'H4',
    title: '四级标题',
    run: () => chain().toggleHeading({ level: 4 }).run(),
    active: () => editor.value!.isActive('heading', { level: 4 }),
  },
  {
    label: 'B',
    title: '粗体 (⌘B)',
    run: () => chain().toggleBold().run(),
    active: () => editor.value!.isActive('bold'),
  },
  {
    label: 'I',
    title: '斜体 (⌘I)',
    run: () => chain().toggleItalic().run(),
    active: () => editor.value!.isActive('italic'),
  },
  {
    label: 'S',
    title: '删除线',
    run: () => chain().toggleStrike().run(),
    active: () => editor.value!.isActive('strike'),
  },
  {
    label: '</>',
    title: '行内代码',
    run: () => chain().toggleCode().run(),
    active: () => editor.value!.isActive('code'),
  },
  {
    label: '```',
    title: '代码块',
    run: () => chain().toggleCodeBlock().run(),
    active: () => editor.value!.isActive('codeBlock'),
  },
  {
    label: '❝',
    title: '引用',
    run: () => chain().toggleBlockquote().run(),
    active: () => editor.value!.isActive('blockquote'),
  },
  {
    label: '• 列表',
    title: '无序列表',
    run: () => chain().toggleBulletList().run(),
    active: () => editor.value!.isActive('bulletList'),
  },
  {
    label: '1. 列表',
    title: '有序列表',
    run: () => chain().toggleOrderedList().run(),
    active: () => editor.value!.isActive('orderedList'),
  },
  {
    label: '☑ 任务',
    title: '任务列表',
    run: () => chain().toggleTaskList().run(),
    active: () => editor.value!.isActive('taskList'),
  },
  { label: '🔗 链接', title: '插入/编辑链接', run: addLink, active: () => editor.value!.isActive('link') },
  { label: '🖼 图片', title: '插入图片（也可粘贴/拖拽）', run: pickImage },
  { label: '— ', title: '分割线', run: () => chain().setHorizontalRule().run() },
  {
    label: '⊞ 表格',
    title: '插入 3×3 表格（含表头）',
    run: () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    label: '+ 行',
    title: '在下方插入表格行',
    run: () => chain().addRowAfter().run(),
    disabled: () => !editor.value!.can().addRowAfter(),
  },
  {
    label: '- 行',
    title: '删除当前表格行',
    run: () => chain().deleteRow().run(),
    disabled: () => !editor.value!.can().deleteRow(),
  },
  {
    label: '+ 列',
    title: '在右侧插入表格列',
    run: () => chain().addColumnAfter().run(),
    disabled: () => !editor.value!.can().addColumnAfter(),
  },
  {
    label: '- 列',
    title: '删除当前表格列',
    run: () => chain().deleteColumn().run(),
    disabled: () => !editor.value!.can().deleteColumn(),
  },
]

/** 光标在代码块里时才显示语言选择器；同样挂 tick，选区一动就重算 */
const inCodeBlock = computed(() => {
  void tick.value
  return editor.value?.isActive('codeBlock') ?? false
})
const codeLanguage = computed(() => {
  void tick.value
  return (editor.value?.getAttributes('codeBlock').language as string | null) ?? ''
})

function setCodeLanguage(value: string) {
  if (!editor.value?.isActive('codeBlock')) return
  editor.value
    .chain()
    .focus()
    .updateAttributes('codeBlock', { language: value || null })
    .run()
}

function onLanguageChange(event: Event) {
  setCodeLanguage((event.target as HTMLSelectElement).value)
}

/** 工具栏求值都挂着 tick，事务后随响应式刷新；editor 未挂载时一律视为非激活/不可用 */
function isActive(tool: ToolDef): boolean {
  void tick.value
  if (!editor.value) return false
  return tool.active?.() ?? false
}

function isDisabled(tool: ToolDef): boolean {
  void tick.value
  if (!editor.value) return true
  return tool.disabled?.() ?? false
}
</script>

<template>
  <section class="editor">
    <p v-if="loading" class="empty">正在打开…</p>
    <div v-else-if="loadError" class="editor-error" role="alert">
      <p>笔记未能打开：{{ loadError }}</p>
      <RouterLink class="btn btn-ghost btn-sm" to="/notes">返回笔记</RouterLink>
    </div>

    <template v-else>
      <header class="editor-bar">
        <p class="bar-status">
          <span class="bar-dot" :class="{ 'is-dirty': dirty, 'is-saving': saving || uploading }" aria-hidden="true" />
          <span v-if="saving && metaWorking">生成摘要标签中…</span>
          <span v-else-if="saving">保存中…</span>
          <span v-else-if="uploading">正在上传图片…</span>
          <span v-else-if="dirty">有未保存的修改{{ draftSavedAt ? `（本机暂存 ${draftSavedAt}）` : '' }}</span>
          <span v-else-if="!isNew">已与服务器同步</span>
          <span v-else>新笔记</span>
          <span class="bar-count"> · {{ wordCount }} 字</span>
        </p>
        <div class="bar-actions">
          <div class="mode-switch" role="tablist" aria-label="编辑模式" @keydown="onModeTabKeydown">
            <button
              class="mode-btn"
              type="button"
              role="tab"
              :aria-selected="mode === 'rich'"
              :disabled="saving || uploading"
              :class="{ 'is-active': mode === 'rich' }"
              @click="mode = 'rich'"
            >
              富文本
            </button>
            <button
              class="mode-btn"
              type="button"
              role="tab"
              :aria-selected="mode === 'source'"
              :disabled="saving || uploading"
              :class="{ 'is-active': mode === 'source' }"
              @click="mode = 'source'"
            >
              Markdown 源码
            </button>
          </div>
          <button class="btn btn-ghost btn-sm" type="button" :disabled="uploading || saving" @click="pickImage">
            {{ uploading ? '上传中' : '插入图片' }}
          </button>
          <button class="btn btn-text" type="button" :disabled="saving || uploading" @click="router.back()">
            取消
          </button>
          <button
            class="btn btn-primary btn-sm"
            type="button"
            :disabled="saving || uploading"
            title="保存后留在本页（⌘/Ctrl+S）"
            @click="save()"
          >
            {{ saving && !metaWorking ? '保存中…' : metaWorking ? '生成中' : '保存' }}
          </button>
          <button
            class="btn btn-ghost btn-sm"
            type="button"
            :disabled="saving || uploading"
            title="保存、发布并打开文章页（⌘/Ctrl+Shift+S）"
            @click="saveAndPublish"
          >
            保存并发布
          </button>
        </div>
        <input
          ref="fileInput"
          class="visually-hidden"
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          tabindex="-1"
          @change="onImagePicked"
        />
      </header>

      <EditorMetadataFields
        ref="titleField"
        v-model:title="title"
        v-model:summary="summary"
        v-model:tags="tagsText"
        :disabled="saving || uploading"
      />

      <!-- ── 富文本模式 ── -->
      <div v-show="mode === 'rich'" class="rich-wrap" :inert="saving">
        <div class="toolbar" role="toolbar" aria-label="格式工具栏">
          <template v-for="(tool, index) in richToolbar" :key="tool.title">
            <span v-if="index === 2 || index === 9 || index === 14 || index === 17" class="toolbar-sep" />
            <button
              class="tool"
              :class="{ 'is-active': isActive(tool) }"
              type="button"
              :title="tool.title"
              :aria-label="tool.title"
              :disabled="isDisabled(tool)"
              @click="tool.run()"
            >
              {{ tool.label }}
            </button>
          </template>
          <!-- 代码块专用：语言标注只在光标位于代码块时出现，避免工具栏常态变长 -->
          <template v-if="inCodeBlock">
            <span class="toolbar-sep" />
            <select
              class="tool toolbar-lang"
              :value="codeLanguage"
              aria-label="代码语言"
              title="代码语言（写进 ``` 后面，决定阅读页的高亮）"
              @change="onLanguageChange"
            >
              <option value="">纯文本</option>
              <option v-for="lang in CODE_LANGUAGES" :key="lang.value" :value="lang.value">
                {{ lang.label }}
              </option>
            </select>
          </template>
          <span class="toolbar-sep" />
          <button
            class="tool"
            type="button"
            :class="{ 'is-active': wrapCode }"
            title="代码块自动换行（只影响编辑时的显示）"
            aria-label="代码块自动换行"
            :aria-pressed="wrapCode"
            @click="wrapCode = !wrapCode"
          >
            ↩ 换行
          </button>
        </div>

        <div
          class="frame rich"
          :class="{ 'is-dragging': dragging, 'code-wrap': wrapCode }"
          @dragover="onDragOver"
          @dragleave="onDragLeave"
          @drop="onDrop"
        >
          <EditorContent :editor="editor" class="rich-body" />
          <div v-if="dragging" class="drop-hint"><span>松开即插入图片</span></div>
        </div>
        <p class="mode-hint">
          支持 Markdown 快捷输入：「## 」标题、「**加粗**」、「- 」列表、「> 」引用、「```」代码块、「- [ ] 」任务清单
        </p>
      </div>

      <!-- ── 源码模式（双栏） ── -->
      <div v-show="mode === 'source'" class="source-wrap" :inert="saving">
        <div class="toolbar" role="toolbar" aria-label="Markdown 快捷操作">
          <button
            v-for="item in sourceToolbar"
            :key="item.title"
            class="tool"
            type="button"
            :title="item.title"
            :aria-label="item.title"
            @click="item.run()"
          >
            {{ item.label }}
          </button>
          <span class="toolbar-gap" />
          <label class="tool-toggle">
            <input v-model="syncScroll" type="checkbox" />
            跟随滚动
          </label>
        </div>

        <div
          class="panes"
          :class="{ 'is-dragging': dragging }"
          @dragover="onDragOver"
          @dragleave="onDragLeave"
          @drop="onDrop"
        >
          <div class="pane">
            <p class="pane-label">Markdown</p>
            <div class="frame source">
              <textarea
                ref="bodyEl"
                v-model="contentMd"
                spellcheck="false"
                :readonly="saving"
                aria-label="正文"
                @paste="onPaste"
                @scroll="onBodyScroll"
              />
            </div>
          </div>
          <div class="pane">
            <p class="pane-label">预览</p>
            <div ref="previewEl" class="frame preview">
              <article class="prose" v-html="preview" />
            </div>
          </div>
          <div v-if="dragging" class="drop-hint">
            <span>松开即插入图片</span>
          </div>
        </div>
      </div>
    </template>

    <!-- 链接编辑小对话框：替代 window.prompt（原生弹窗与站点视觉割裂、焦点不可管） -->
    <Teleport to="body">
      <Transition name="dialog">
        <div v-if="linkDialogOpen" class="link-scrim" @click.self="cancelLink">
          <div class="link-dialog" role="dialog" aria-modal="true" aria-label="编辑链接" @keydown="onLinkDialogKeydown">
            <label class="link-label" for="link-dialog-input">链接地址</label>
            <input
              id="link-dialog-input"
              ref="linkInput"
              v-model="linkDraft"
              class="link-input"
              type="url"
              placeholder="https://"
              @keydown.enter.prevent="resolveLink"
            />
            <p class="link-hint">清空并确认可移除已有链接</p>
            <div class="link-actions">
              <button class="btn btn-ghost btn-sm" type="button" @click="cancelLink">取消</button>
              <button v-if="linkDraft === ''" class="btn btn-danger btn-sm" type="button" @click="resolveLink">
                移除链接
              </button>
              <button v-else class="btn btn-primary btn-sm" type="button" @click="resolveLink">应用</button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.editor {
  max-width: 1280px;
  margin: 0 auto;
  padding: var(--space-5) var(--space-5) var(--space-6);
}

.editor-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-5) 0;
  border-top: 2px solid var(--ink);
  color: var(--danger);
}

.editor-bar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  padding-block: var(--space-4);
  border-top: 2px solid var(--ink);
  border-bottom: 1px solid var(--hairline);
  flex-wrap: wrap;
}

.bar-status {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--ink-2);
}

/* 保存状态用一个小点表示：绿=已同步，黄=有改动，脉动=正在写 */
.bar-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ok);
  transition: background-color var(--dur-2);
}

.bar-dot.is-dirty {
  background: var(--code-number);
}

.bar-dot.is-saving {
  background: var(--pen);
  animation: beat 1s var(--ease-soft) infinite;
}

@keyframes beat {
  50% {
    opacity: 0.3;
  }
}

.bar-count {
  color: var(--ink-3);
}

.bar-actions {
  display: flex;
  align-items: center;
  gap: var(--space-4);
}

/* 模式切换（语雀式的「富文本 / 源码」双页签） */
.mode-switch {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--hairline);
  border-radius: 8px;
  background: var(--surface);
}

.mode-btn {
  padding: 3px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-3);
  font-size: var(--text-xs);
  cursor: pointer;
  transition:
    color var(--dur-1),
    background-color var(--dur-1);
}

.mode-btn.is-active {
  background: var(--pen);
  color: var(--paper);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

/* ── 工具栏（两模式共用样式） ── */
.toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  padding: 6px 0 var(--space-3);
  border-top: 1px solid var(--hairline);
}

.tool {
  min-width: 30px;
  height: 26px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: none;
  color: var(--ink-2);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition:
    color var(--dur-1),
    background-color var(--dur-1),
    border-color var(--dur-1);
}

.tool:hover:not(:disabled) {
  color: var(--pen);
  background: var(--row-hover);
  border-color: var(--hairline);
}

.tool:active:not(:disabled) {
  transform: translateY(1px);
}

.tool.is-active {
  color: var(--pen);
  background: var(--pen-soft);
  border-color: var(--pen);
}

.tool:disabled {
  opacity: 0.35;
  cursor: default;
}

.toolbar-sep {
  width: 1px;
  height: 16px;
  background: var(--hairline);
  margin: 0 4px;
}

.toolbar-gap {
  flex: 1;
}

.tool-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--ink-3);
  cursor: pointer;
  user-select: none;
}

.tool-toggle input {
  width: 13px;
  height: 13px;
  accent-color: var(--pen);
  cursor: pointer;
}

.mode-hint {
  margin: var(--space-2) 0 0;
  font-size: var(--text-xs);
  color: var(--ink-3);
}

/* ── 富文本编辑区 ── */
.rich-wrap {
  min-width: 0;
}

.frame {
  height: calc(100vh - 344px);
  min-height: 420px;
  overflow: hidden;
}

.frame.rich {
  overflow: auto;
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
  background: var(--surface);
  padding: var(--space-4) var(--space-5);
}

.frame.rich.is-dragging {
  border-color: var(--pen);
  border-style: dashed;
  background: var(--pen-soft);
}

/* 代码块换行：ProseMirror 自带 pre-wrap，会把缩进折得看不成；
   默认按原样横向滚动，开了开关才折行。只影响编辑区，不碰源码与阅读页。 */
.frame.rich :deep(pre) {
  white-space: pre;
}

.frame.rich :deep(pre code) {
  white-space: inherit;
}

.frame.rich.code-wrap :deep(pre) {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.toolbar-lang {
  height: 26px;
  padding: 0 4px;
  font-family: var(--font-sans);
  font-size: 12px;
  color: var(--ink-2);
  background: var(--surface);
  border: 1px solid var(--hairline);
  border-radius: 4px;
  cursor: pointer;
}

.drop-hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border-radius: var(--radius);
  background: var(--pen-soft);
  color: var(--pen-ink);
  font-size: var(--text-sm);
  pointer-events: none;
}

.frame.rich .drop-hint {
  position: sticky;
}

/* Tiptap 编辑面：借 .prose 的排版，再补编辑器特有的状态 */
.frame.rich :deep(.tiptap) {
  outline: none;
  min-height: 380px;
  max-width: none;
}

.frame.rich :deep(.tiptap p.is-editor-empty:first-child)::before {
  content: attr(data-placeholder);
  color: var(--ink-3);
  pointer-events: none;
  float: left;
  height: 0;
}

/* 表格在编辑态要有可点的边框（阅读态由 .prose 管） */
.frame.rich :deep(.tiptap table) {
  border-collapse: collapse;
  width: 100%;
}

.frame.rich :deep(.tiptap th),
.frame.rich :deep(.tiptap td) {
  border: 1px solid var(--hairline);
  padding: 4px 8px;
  position: relative;
}

.frame.rich :deep(.tiptap th) {
  background: var(--pen-soft);
  text-align: left;
}

.frame.rich :deep(.tiptap .selectedCell::after) {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--pen-soft);
  pointer-events: none;
}

/* 任务列表 */
.frame.rich :deep(.tiptap ul[data-type='taskList']) {
  list-style: none;
  padding-left: 0;
}

.frame.rich :deep(.tiptap ul[data-type='taskList'] li) {
  display: flex;
  gap: var(--space-2);
}

.frame.rich :deep(.tiptap ul[data-type='taskList'] li > label) {
  flex-shrink: 0;
  margin-top: 5px;
}

.frame.rich :deep(.tiptap ul[data-type='taskList'] input[type='checkbox']) {
  accent-color: var(--pen);
}

/* 代码块编辑态底色（阅读态的高亮由 prose 管） */
.frame.rich :deep(.tiptap pre) {
  background: var(--code-bg, rgba(0, 0, 0, 0.04));
  border-radius: 8px;
  padding: var(--space-3) var(--space-4);
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.6;
}

/* ── 源码模式双栏 ── */
.panes {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: var(--space-5);
}

.pane {
  min-width: 0;
}

/* 拖拽时整块区域亮起来，否则用户不知道"能不能松手" */
.panes.is-dragging .frame {
  border-color: var(--pen);
  border-style: dashed;
  background: var(--pen-soft);
}

.panes .drop-hint {
  position: absolute;
}

.pane-label {
  font-size: var(--text-xs);
  color: var(--ink-3);
  margin-bottom: var(--space-2);
}

.source textarea {
  display: block;
  width: 100%;
  height: 100%;
  padding: var(--space-4);
  font-family: var(--font-mono);
  font-size: 14px;
  line-height: 1.7;
}

.preview {
  padding: var(--space-4) var(--space-5);
  overflow: auto;
}

.preview .prose {
  max-width: none;
}

@media (max-width: 960px) {
  .panes {
    grid-template-columns: 1fr;
  }

  .frame {
    height: auto;
    min-height: 360px;
  }
}

@media (max-width: 760px) {
  /* 模式切换 + 插入图片 + 取消/保存/保存并发布 在 390px 里排不下（约 447px），
     让它们自己折行，而不是把整页顶出一条横向滚动 */
  .bar-actions {
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--space-2);
    width: 100%;
  }
}

/* ───────── 链接编辑对话框（替代 window.prompt） ───────── */
.link-scrim {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: grid;
  place-items: center;
  padding: var(--space-4);
  background: var(--scrim);
  backdrop-filter: blur(2px);
}

.link-dialog {
  width: min(420px, 100%);
  padding: var(--space-5);
  background: var(--paper);
  border: 1px solid var(--hairline);
  border-radius: 8px;
  box-shadow: var(--lift-3);
}

.link-label {
  display: block;
  font-size: var(--text-sm);
  color: var(--ink-2);
  margin-bottom: var(--space-2);
}

.link-input {
  width: 100%;
  height: 38px;
  padding: 0 var(--space-3);
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--ink);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.link-input:focus {
  outline: none;
  border-color: var(--pen);
}

.link-hint {
  margin-top: var(--space-2);
  font-size: var(--text-xs);
  color: var(--ink-3);
}

.link-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-3);
  margin-top: var(--space-4);
}

.dialog-enter-active,
.dialog-leave-active {
  transition: opacity var(--dur-2) var(--ease-soft);
}

.dialog-enter-from,
.dialog-leave-to {
  opacity: 0;
}
</style>
