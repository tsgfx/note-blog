<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

type GraphNodeType = 'post' | 'tag' | 'current' | 'related' | 'backlink'

interface GraphNodeInput {
  id: string
  label: string
  type: GraphNodeType
  href?: string
  meta?: string
  excerpt?: string
  degree?: number
}

interface GraphEdgeInput {
  source: string
  target: string
  weight?: number
}

interface SimNode extends GraphNodeInput {
  x: number
  y: number
  vx: number
  vy: number
}

const props = withDefaults(
  defineProps<{
    nodes: GraphNodeInput[]
    edges: GraphEdgeInput[]
    height?: number
    compact?: boolean
    label?: string
  }>(),
  { height: 430, compact: false, label: '文章关系图' },
)

const emit = defineEmits<{ activate: [node: GraphNodeInput] }>()
const router = useRouter()
const frameEl = ref<HTMLElement>()
const svgEl = ref<SVGSVGElement>()
const simNodes = ref<SimNode[]>([])
const width = ref(900)
const panX = ref(0)
const panY = ref(0)
const zoom = ref(1)
const activeId = ref('')
const tipX = ref(0)
const tipY = ref(0)
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

let resizeObserver: ResizeObserver | null = null
let raf = 0
let alpha = 0
let edgeIndexes: Array<[number, number, number]> = []
/** 窄屏只标度数最高的几个标签，避免 8 个中文标签在 350px 里互相压字 */
let labeledTagIds = new Set<string>()
let draggingNode: SimNode | null = null
let dragPointerId = -1
let dragMoved = false
let panning = false
let panPointerId = -1
let lastX = 0
let lastY = 0
/**
 * 触屏没有 hover，一按就跳转等于让读者盲点一圈没有名字的圆点。
 * 手机上第一次点只选中（节点标签浮出来），同一点再点一次才真的打开。
 */
let touchNodeId = ''
let suppressClick = false

const activeNode = computed(() => simNodes.value.find((node) => node.id === activeId.value) ?? null)
/**
 * 窄屏自动进入「紧凑标签」：手机上的图只有 ~350px 宽，12 个中文标题全铺出来会
 * 互相压字、贴边被裁。窄屏只标标签与当前选中节点，和博客页的 compact 一致。
 */
const dense = computed(() => props.compact || width.value < 560)
const neighborIds = computed(() => {
  if (!activeId.value) return new Set<string>()
  const set = new Set([activeId.value])
  props.edges.forEach((edge) => {
    if (edge.source === activeId.value) set.add(edge.target)
    if (edge.target === activeId.value) set.add(edge.source)
  })
  return set
})

const graphTransform = computed(() => `translate(${panX.value} ${panY.value}) scale(${zoom.value})`)

function radius(node: GraphNodeInput) {
  if (node.type === 'current') return 13
  if (node.type === 'tag') return 7 + Math.min(5, node.degree ?? 1)
  if (node.type === 'related') return 8
  if (node.type === 'backlink') return 7
  return 9 + Math.min(4, Math.floor((node.degree ?? 1) / 2))
}

function shortLabel(label: string) {
  const max = dense.value ? 10 : 14
  return label.length > max ? `${label.slice(0, max - 1)}…` : label
}

/** 贴边的标签换一个锚点方向，避免文字越出画布被裁掉 */
function labelAnchor(node: SimNode) {
  if (node.x < 70) return 'start'
  if (node.x > width.value - 70) return 'end'
  return 'middle'
}

function shouldLabel(node: SimNode) {
  if (node.type === 'current' || node.type === 'related' || node.type === 'backlink') return true
  if (node.type === 'tag') {
    if (node.id === activeId.value) return true
    // 放大到 1.35 倍说明读者在主动细看，这时再放出全部标签
    return dense.value ? labeledTagIds.has(node.id) || zoom.value > 1.35 : zoom.value > 0.72
  }
  return dense.value ? node.id === activeId.value : zoom.value > 0.86 || node.id === activeId.value
}

function screenPoint(node: SimNode) {
  return { x: node.x * zoom.value + panX.value, y: node.y * zoom.value + panY.value }
}

function syncTip(node: SimNode) {
  const point = screenPoint(node)
  tipX.value = Math.max(10, Math.min(width.value - 220, point.x + 14))
  tipY.value = Math.max(10, point.y - 18)
}

function rebuild() {
  const rectWidth = frameEl.value?.clientWidth || width.value
  width.value = Math.max(320, rectWidth)
  const cx = width.value / 2
  const cy = props.height / 2
  const posts = props.nodes.filter((node) => node.type !== 'tag')
  const tags = props.nodes.filter((node) => node.type === 'tag')
  labeledTagIds = dense.value
    ? new Set(
        [...tags]
          .sort((a, b) => (b.degree ?? 0) - (a.degree ?? 0))
          .slice(0, 4)
          .map((node) => node.id),
      )
    : new Set(tags.map((node) => node.id))
  simNodes.value = props.nodes.map((node) => {
    const isTag = node.type === 'tag'
    const order = isTag ? tags.indexOf(node) : posts.indexOf(node)
    const total = Math.max(1, isTag ? tags.length : posts.length)
    const angle = -Math.PI / 2 + (order / total) * Math.PI * 2 + (isTag ? 0.32 : 0)
    const ring =
      node.type === 'current'
        ? 0
        : isTag
          ? Math.min(width.value, props.height) * 0.27
          : Math.min(width.value, props.height) * 0.39
    return {
      ...node,
      x: cx + Math.cos(angle) * ring,
      y: cy + Math.sin(angle) * ring,
      vx: 0,
      vy: 0,
    }
  })
  const indexById = new Map(simNodes.value.map((node, index) => [node.id, index]))
  edgeIndexes = props.edges.flatMap((edge) => {
    const source = indexById.get(edge.source)
    const target = indexById.get(edge.target)
    return source == null || target == null ? [] : [[source, target, edge.weight ?? 1] as [number, number, number]]
  })
  if (reduceMotion) {
    for (let index = 0; index < 180; index += 1) stepSimulation(0.8)
    return
  }
  reheat(1)
}

function stepSimulation(power: number) {
  const nodes = simNodes.value
  const cx = width.value / 2
  const cy = props.height / 2
  const desired = props.compact ? 84 : 110

  for (let index = 0; index < nodes.length; index += 1) {
    const a = nodes[index]
    a.vx += (cx - a.x) * 0.0013 * power
    a.vy += (cy - a.y) * 0.0013 * power
    for (let other = index + 1; other < nodes.length; other += 1) {
      const b = nodes[other]
      let dx = a.x - b.x
      let dy = a.y - b.y
      let distSq = dx * dx + dy * dy
      if (distSq < 4) {
        dx += 0.5 - Math.random()
        dy += 0.5 - Math.random()
        distSq = dx * dx + dy * dy + 1
      }
      const dist = Math.sqrt(distSq)
      const minDist = radius(a) + radius(b) + (props.compact ? 24 : 32)
      const collision = dist < minDist ? ((minDist - dist) / minDist) * 0.34 : 0
      const force = (props.compact ? 760 : 1080) / distSq + collision
      const fx = (dx / dist) * force * power
      const fy = (dy / dist) * force * power
      a.vx += fx
      a.vy += fy
      b.vx -= fx
      b.vy -= fy
    }
  }

  edgeIndexes.forEach(([sourceIndex, targetIndex, weight]) => {
    const a = nodes[sourceIndex]
    const b = nodes[targetIndex]
    if (!a || !b) return
    const dx = b.x - a.x
    const dy = b.y - a.y
    const dist = Math.max(1, Math.hypot(dx, dy))
    const force = (dist - desired) * 0.012 * weight * power
    const fx = (dx / dist) * force
    const fy = (dy / dist) * force
    a.vx += fx
    a.vy += fy
    b.vx -= fx
    b.vy -= fy
  })

  nodes.forEach((node) => {
    if (node !== draggingNode) {
      node.x += node.vx
      node.y += node.vy
    }
    node.vx *= 0.78
    node.vy *= 0.78
    const margin = 26
    node.x = Math.max(margin, Math.min(width.value - margin, node.x))
    node.y = Math.max(margin, Math.min(props.height - margin, node.y))
  })
}

function animate() {
  raf = 0
  for (let index = 0; index < 2; index += 1) stepSimulation(alpha)
  alpha *= 0.986
  if (activeNode.value) syncTip(activeNode.value)
  if (alpha > 0.012) raf = window.requestAnimationFrame(animate)
}

function reheat(power = 0.35) {
  if (reduceMotion) return
  alpha = Math.max(alpha, power)
  if (!raf) raf = window.requestAnimationFrame(animate)
}

function eventWorldPoint(event: PointerEvent | WheelEvent) {
  const rect = svgEl.value?.getBoundingClientRect()
  const x = event.clientX - (rect?.left ?? 0)
  const y = event.clientY - (rect?.top ?? 0)
  return {
    x,
    y,
    wx: (x - panX.value) / zoom.value,
    wy: (y - panY.value) / zoom.value,
  }
}

function onNodeDown(node: SimNode, event: PointerEvent) {
  draggingNode = node
  dragPointerId = event.pointerId
  dragMoved = false
  suppressClick = false
  lastX = event.clientX
  lastY = event.clientY
  activeId.value = node.id
  syncTip(node)
  reheat(0.5)
  if (event.pointerType === 'touch' && touchNodeId !== node.id) {
    touchNodeId = node.id
    suppressClick = true
  }
  event.preventDefault()
  event.stopPropagation()
}

function onPanDown(event: PointerEvent) {
  panning = true
  panPointerId = event.pointerId
  lastX = event.clientX
  lastY = event.clientY
  touchNodeId = ''
  // 点空白处取消选中：否则手机上一次「先选中看名字」之后，
  // 整张图会一直保持被压暗的聚焦状态，退不出来。
  activeId.value = ''
  event.preventDefault()
}

function onGlobalPointerMove(event: PointerEvent) {
  const dx = event.clientX - lastX
  const dy = event.clientY - lastY
  if (draggingNode && event.pointerId === dragPointerId) {
    if (Math.abs(dx) + Math.abs(dy) > 2) dragMoved = true
    const point = eventWorldPoint(event)
    draggingNode.x = point.wx
    draggingNode.y = point.wy
    draggingNode.vx = 0
    draggingNode.vy = 0
    syncTip(draggingNode)
    reheat(0.22)
  } else if (panning && event.pointerId === panPointerId) {
    panX.value += dx
    panY.value += dy
  }
  lastX = event.clientX
  lastY = event.clientY
}

function onGlobalPointerUp(event: PointerEvent) {
  if (event.pointerId === dragPointerId) {
    draggingNode = null
    dragPointerId = -1
    reheat(0.28)
  }
  if (event.pointerId === panPointerId) {
    panning = false
    panPointerId = -1
  }
}

function hoverNode(node: SimNode) {
  activeId.value = node.id
  syncTip(node)
}

function leaveNode(event: PointerEvent) {
  if (draggingNode) return
  // 触屏抬手后浏览器会补发 pointerleave，会把刚选中的节点立刻清空，
  // 手机端「先选中看名字」就永远看不到了。只认鼠标的移出。
  if (event.pointerType !== 'mouse') return
  activeId.value = ''
}

function openNode(node: SimNode) {
  if (dragMoved) return
  if (suppressClick) {
    suppressClick = false
    return
  }
  emit('activate', node)
  if (node.href) router.push(node.href)
}

function onNodeKeydown(node: SimNode, event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  // 标签节点没有链接，但回车/空格仍应触发筛选；纯展示节点不响应。
  if (!node.href && node.type !== 'tag') return
  event.preventDefault()
  emit('activate', node)
  if (node.href) router.push(node.href)
}

function onWheel(event: WheelEvent) {
  const point = eventWorldPoint(event)
  const nextZoom = Math.max(0.55, Math.min(2.4, zoom.value * Math.exp(-event.deltaY * 0.0012)))
  const wx = (point.x - panX.value) / zoom.value
  const wy = (point.y - panY.value) / zoom.value
  zoom.value = nextZoom
  panX.value = point.x - wx * nextZoom
  panY.value = point.y - wy * nextZoom
}

function zoomBy(factor: number) {
  const cx = width.value / 2
  const cy = props.height / 2
  const wx = (cx - panX.value) / zoom.value
  const wy = (cy - panY.value) / zoom.value
  zoom.value = Math.max(0.55, Math.min(2.4, zoom.value * factor))
  panX.value = cx - wx * zoom.value
  panY.value = cy - wy * zoom.value
}

function resetView() {
  panX.value = 0
  panY.value = 0
  zoom.value = 1
}

watch(
  () => [props.nodes, props.edges],
  () => nextTick(rebuild),
  { deep: true },
)

onMounted(() => {
  if ('ResizeObserver' in window && frameEl.value) {
    resizeObserver = new ResizeObserver(() => {
      const nextWidth = frameEl.value?.clientWidth
      if (nextWidth && Math.abs(nextWidth - width.value) > 2) {
        width.value = nextWidth
        reheat(0.18)
      }
    })
    resizeObserver.observe(frameEl.value)
  }
  window.addEventListener('pointermove', onGlobalPointerMove, { passive: true })
  window.addEventListener('pointerup', onGlobalPointerUp, { passive: true })
  window.addEventListener('pointercancel', onGlobalPointerUp, { passive: true })
  rebuild()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  if (raf) window.cancelAnimationFrame(raf)
  window.removeEventListener('pointermove', onGlobalPointerMove)
  window.removeEventListener('pointerup', onGlobalPointerUp)
  window.removeEventListener('pointercancel', onGlobalPointerUp)
})
</script>

<template>
  <div ref="frameEl" class="knowledge-graph" :class="{ compact }" :style="{ height: `${height}px` }">
    <svg
      ref="svgEl"
      class="graph-svg"
      :width="width"
      :height="height"
      :viewBox="`0 0 ${width} ${height}`"
      role="group"
      :aria-label="label"
      @pointerdown="onPanDown"
      @wheel.prevent="onWheel"
    >
      <rect class="graph-bg" :width="width" :height="height" />
      <g :transform="graphTransform">
        <line
          v-for="([source, target], index) in edgeIndexes"
          :key="index"
          class="edge"
          :class="{
            dimmed:
              activeId &&
              (!neighborIds.has(simNodes[source]?.id || '') || !neighborIds.has(simNodes[target]?.id || '')),
          }"
          :x1="simNodes[source]?.x"
          :y1="simNodes[source]?.y"
          :x2="simNodes[target]?.x"
          :y2="simNodes[target]?.y"
        />
        <g
          v-for="node in simNodes"
          :key="node.id"
          class="node"
          :class="[
            node.type,
            { active: activeId === node.id, dimmed: activeId && !neighborIds.has(node.id), linked: Boolean(node.href) },
          ]"
          :transform="`translate(${node.x} ${node.y})`"
          :role="node.href ? 'link' : node.type === 'tag' ? 'button' : 'img'"
          :tabindex="node.href || node.type === 'tag' ? 0 : -1"
          :aria-label="node.label"
          @pointerdown="onNodeDown(node, $event)"
          @pointerenter="hoverNode(node)"
          @pointerleave="leaveNode"
          @click="openNode(node)"
          @keydown="onNodeKeydown(node, $event)"
        >
          <circle class="node-hit" :r="Math.max(16, radius(node) + 8)" />
          <circle class="node-core" :r="radius(node)" />
          <circle v-if="node.type === 'tag'" class="node-orbit" :r="radius(node) + 5" />
          <text v-if="shouldLabel(node)" class="node-label" :y="radius(node) + 16" :text-anchor="labelAnchor(node)">
            {{ shortLabel(node.label) }}
          </text>
        </g>
      </g>
    </svg>

    <div v-if="activeNode" class="graph-tip" :style="{ left: `${tipX}px`, top: `${tipY}px` }">
      <strong>{{ activeNode.label }}</strong>
      <span v-if="activeNode.meta">{{ activeNode.meta }}</span>
      <em v-if="activeNode.excerpt">{{ activeNode.excerpt }}</em>
    </div>

    <div class="graph-controls" aria-label="图谱视图控制">
      <button type="button" aria-label="放大图谱" @click="zoomBy(1.18)">+</button>
      <button type="button" aria-label="缩小图谱" @click="zoomBy(1 / 1.18)">−</button>
      <button type="button" aria-label="重置图谱视图" @click="resetView">⌂</button>
    </div>
  </div>
</template>

<style scoped>
.knowledge-graph {
  position: relative;
  width: 100%;
  overflow: hidden;
  border-radius: 16px;
  background: var(--surface);
  box-shadow: var(--lift-2);
  /* 手机上仍允许纵向滚页；横向拖动才操作图谱，避免首屏图谱变成滚动陷阱。 */
  touch-action: pan-y;
}

.graph-svg {
  display: block;
  width: 100%;
  height: 100%;
  cursor: grab;
  user-select: none;
}

.graph-svg:active {
  cursor: grabbing;
}

.graph-bg {
  fill: var(--surface);
}

.edge {
  stroke: var(--graph-edge, var(--hairline));
  stroke-width: 1.2;
  opacity: 0.7;
  pointer-events: none;
  transition: opacity 160ms var(--ease-out);
}

.edge.dimmed {
  opacity: 0.14;
}

.node {
  outline: none;
  cursor: pointer;
  transition: opacity 160ms var(--ease-out);
}

.node-hit {
  fill: transparent;
}

.node-core {
  fill: var(--surface);
  stroke: var(--graph-post, var(--pen));
  stroke-width: 2;
  transition:
    fill 160ms var(--ease-out),
    stroke 160ms var(--ease-out),
    stroke-width 160ms var(--ease-out);
}

.node-orbit {
  fill: none;
  stroke: currentColor;
  stroke-width: 0.8;
  stroke-dasharray: 2 4;
  opacity: 0.56;
  pointer-events: none;
}

.node.tag {
  color: var(--graph-tag, var(--pen));
}

.node.tag .node-core {
  fill: color-mix(in srgb, var(--graph-tag, var(--pen)) 14%, var(--surface));
  stroke: var(--graph-tag, var(--pen));
}

.node.current .node-core {
  fill: var(--graph-current, var(--pen));
  stroke: var(--graph-current, var(--pen));
}

.node.backlink .node-core {
  stroke-dasharray: 3 3;
}

.node.active .node-core,
.node:focus-visible .node-core {
  fill: var(--graph-active, var(--highlight));
  stroke: var(--graph-active-edge, var(--pen-ink));
  stroke-width: 2.4;
}

.node.dimmed {
  opacity: 0.24;
}

.node-label {
  fill: var(--ink);
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 500;
  paint-order: stroke;
  stroke: var(--surface);
  stroke-width: 4px;
  stroke-linejoin: round;
  pointer-events: none;
}

.graph-tip {
  position: absolute;
  z-index: 3;
  width: 220px;
  padding: 12px 14px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--surface) 86%, transparent);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  box-shadow:
    var(--lift-2),
    0 0 0 1px color-mix(in srgb, var(--hairline) 70%, transparent);
  color: var(--ink);
  font-size: 13px;
  line-height: 1.45;
  pointer-events: none;
}

.graph-tip strong,
.graph-tip span {
  display: block;
}

.graph-tip span {
  margin-top: 3px;
  color: var(--ink-3);
  font-size: 12px;
}

.graph-tip em {
  display: -webkit-box;
  overflow: hidden;
  margin-top: 6px;
  color: var(--ink-2);
  font-size: 12px;
  font-style: normal;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
}

.graph-controls {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 2;
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: var(--pill);
  background: color-mix(in srgb, var(--surface) 80%, transparent);
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  box-shadow: var(--lift-2);
}

.graph-controls button {
  display: grid;
  width: 28px;
  height: 28px;
  padding: 0;
  place-items: center;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ink-2);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}

.graph-controls button:hover {
  background: var(--row-hover);
  color: var(--ink);
}

.compact .graph-controls {
  transform: scale(0.9);
  transform-origin: right bottom;
}

@media (max-width: 720px) {
  .knowledge-graph {
    border-radius: 0;
    border-right: 0;
    border-left: 0;
  }

  .graph-tip {
    display: none;
  }
}
</style>
