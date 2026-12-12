/**
 * 页面级滚动锁。
 *
 * 浮层（闪念弹窗、灯箱、抽屉）打开后，手指在遮罩上继续滑动会把背后的长页面一起滚走，
 * 关闭时阅读位置已经丢了。这里把 body 的 overflow 锁住，并补上滚动条宽度，
 * 避免桌面端锁定瞬间页面横向抖一下。
 *
 * 用引用计数而不是布尔值：多个浮层可能叠加，最后一个关闭才恢复。
 */
import { onScopeDispose, watchEffect } from 'vue'

let locks = 0
let savedOverflow = ''
let savedPaddingRight = ''

function scrollbarWidth(): number {
  if (typeof window === 'undefined') return 0
  return Math.max(0, window.innerWidth - document.documentElement.clientWidth)
}

export function lockBodyScroll() {
  if (typeof document === 'undefined') return
  locks += 1
  if (locks > 1) return

  savedOverflow = document.body.style.overflow
  savedPaddingRight = document.body.style.paddingRight
  const gap = scrollbarWidth()
  document.body.style.overflow = 'hidden'
  if (gap > 0) document.body.style.paddingRight = `${gap}px`
}

export function unlockBodyScroll() {
  if (typeof document === 'undefined') return
  locks = Math.max(0, locks - 1)
  if (locks > 0) return

  document.body.style.overflow = savedOverflow
  document.body.style.paddingRight = savedPaddingRight
}

/**
 * 把「浮层是否打开」接到滚动锁上。
 *
 * 传 getter 而不是布尔值，是为了支持组合条件——例如问答抽屉只在窄屏全屏遮罩时锁，
 * 宽屏是并排的侧栏，锁住反而让读者没法对照正文。组件销毁时自动解锁。
 */
export function useBodyScrollLock(shouldLock: () => boolean) {
  let locked = false
  const apply = (next: boolean) => {
    if (next === locked) return
    locked = next
    if (next) lockBodyScroll()
    else unlockBodyScroll()
  }
  watchEffect(() => apply(shouldLock()))
  onScopeDispose(() => apply(false))
}
