/** Coordinate debounced rich-text serialization and synchronous commits before save or navigation. */
export function createRichMarkdownSync(options: {
  readMarkdown: () => string
  writeMarkdown: (value: string) => void
  isRichMode: () => boolean
  delayMs?: number
}) {
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  function schedule() {
    cancel()
    timer = setTimeout(() => {
      timer = undefined
      if (options.isRichMode()) options.writeMarkdown(options.readMarkdown())
    }, options.delayMs ?? 300)
  }

  function flush(force = false) {
    cancel()
    if (force || options.isRichMode()) options.writeMarkdown(options.readMarkdown())
  }

  function flushPending() {
    if (timer !== undefined) flush()
  }

  return { schedule, flush, flushPending, dispose: cancel }
}
