/**
 * 页面级滚动锁。
 *
 * 浮层（闪念弹窗、灯箱、抽屉）打开后，手指在遮罩上继续滑动会把背后的长页面一起滚走，
 * 关闭时阅读位置已经丢了。这里把 body 的 overflow 锁住，并补上滚动条宽度，
 * 避免桌面端锁定瞬间页面横向抖一下。
 *
 * 用引用计数而不是布尔值：以后可能同时开着两个浮层，最后一个关闭才恢复。
 */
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
