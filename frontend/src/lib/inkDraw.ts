import type { Directive } from 'vue'

/**
 * v-ink-draw：元素进入视口时加 .is-drawn，触发飞白线从左到右「描出」。
 * 搭配 .ink-rule-draw 使用（样式在 style.css）。尊重 prefers-reduced-motion：
 * 该场景下 style.css 已把 path 直接设为描满，这里也立即点亮，不等观察。
 */
const reduce = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export const vInkDraw: Directive<HTMLElement> = {
  mounted(el) {
    if (reduce || !('IntersectionObserver' in window)) {
      el.classList.add('is-drawn')
      return
    }
    const io = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            el.classList.add('is-drawn')
            obs.unobserve(el)
          }
        })
      },
      { rootMargin: '0px 0px -12% 0px' },
    )
    io.observe(el)
    ;(el as HTMLElement & { _inkIO?: IntersectionObserver })._inkIO = io
  },
  unmounted(el) {
    ;(el as HTMLElement & { _inkIO?: IntersectionObserver })._inkIO?.disconnect()
  },
}
