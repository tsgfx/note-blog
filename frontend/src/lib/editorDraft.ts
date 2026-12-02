/**
 * 笔记编辑器的本机草稿存储。
 *
 * 这里拥有存储键、序列化结构和损坏数据兜底；视图只决定何时写入、
 * 是否 dirty，以及恢复前是否询问用户。草稿只是崩溃兜底，不是服务端同步状态。
 *
 * 每篇笔记一个独立的键（note-editor-draft-v2:<id>）：
 * v1 时期全站共用一把键，同时编辑两篇笔记时后写的草稿会顶掉先写的，
 * 回到第一篇再打开只剩别人的草稿（2026-12-02 诊断发现）。
 */
const DRAFT_KEY_PREFIX = 'note-editor-draft-v2:'
const LEGACY_KEY = 'note-editor-draft-v1'

export interface EditorDraft {
  id: string
  title: string
  summary: string
  tagsText: string
  contentMd: string
  at: string
}

export type EditorDraftInput = Omit<EditorDraft, 'at'>

export function editorDraftId(slug: string): string {
  return slug || 'new'
}

function keyFor(id: string): string {
  return DRAFT_KEY_PREFIX + id
}

function parseDraft(raw: string | null): EditorDraft | null {
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    const draft = value as Record<string, unknown>
    if (
      typeof draft.id !== 'string' ||
      typeof draft.title !== 'string' ||
      typeof draft.summary !== 'string' ||
      typeof draft.tagsText !== 'string' ||
      typeof draft.contentMd !== 'string' ||
      typeof draft.at !== 'string'
    ) {
      return null
    }
    return draft as unknown as EditorDraft
  } catch {
    return null
  }
}

/** 写入草稿。返回服务端无关的本机时间戳；隐私模式/配额满时返回 null。 */
export function writeEditorDraft(input: EditorDraftInput): string | null {
  try {
    const at = new Date().toISOString()
    localStorage.setItem(keyFor(input.id), JSON.stringify({ ...input, at }))
    return at
  } catch {
    return null
  }
}

export function loadEditorDraft(id: string): EditorDraft | null {
  try {
    const own = parseDraft(localStorage.getItem(keyFor(id)))
    if (own) return own
    // v1 迁移：旧键只存一份，id 对得上才接管；对不上直接清掉，
    // 免得它每次打开别的笔记都冒充可恢复的草稿。
    const legacy = parseDraft(localStorage.getItem(LEGACY_KEY))
    if (!legacy) return null
    localStorage.removeItem(LEGACY_KEY)
    if (legacy.id !== id) return null
    localStorage.setItem(keyFor(id), JSON.stringify(legacy))
    return legacy
  } catch {
    return null
  }
}

export function clearEditorDraft(id: string): void {
  try {
    localStorage.removeItem(keyFor(id))
  } catch {
    // 私密模式下清除失败不影响继续编辑
  }
}
