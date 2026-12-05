<script setup lang="ts">
/** 「一隅之印」朱文印章。内联 SVG（非字体），fill 走 currentColor 以跟随明暗主题。 */
withDefaults(
  defineProps<{
    /** 边长像素 */
    size?: number
    /** 是否播放「盖下去」的动效 */
    stamp?: boolean
  }>(),
  { size: 40, stamp: false },
)
</script>

<template>
  <!-- 纯装饰：标题旁已经念出标题，印章再被读一遍只是噪音 -->
  <span class="seal" :class="{ 'seal-stamp': stamp }" aria-hidden="true">
    <svg :width="size" :height="size" viewBox="0 0 120 120" aria-hidden="true">
      <defs>
        <filter id="sealRough" x="-12%" y="-12%" width="124%" height="124%">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="1.5" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g fill="currentColor" filter="url(#sealRough)">
        <!-- 外框：朱底镂空边 -->
        <path d="M5 5 H115 V115 H5 Z M15 15 V105 H105 V15 Z" fill-rule="evenodd" />
        <!-- 田字格 -->
        <rect x="59" y="15" width="2" height="90" />
        <rect x="15" y="59" width="90" height="2" />
        <!-- 左上「一」 -->
        <rect x="24" y="35" width="28" height="7" rx="1" />
        <!-- 右上「隅」 -->
        <path d="M70 22 h5 v34 h-5 Z M70 26 h9 v5 h-9 Z M70 38 h9 v5 h-9 Z" />
        <path d="M84 24 h14 v5 H84 Z M88 24 v30 h5 V24 Z M84 36 h14 v5 H84 Z M84 49 h14 v5 H84 Z" />
        <!-- 左下「之」 -->
        <path d="M34 66 h6 v4 h-6 Z M22 76 h30 v5 H22 Z M28 85 h18 v5 H28 Z M28 94 h26 v5 H28 Z" />
        <!-- 右下「印」 -->
        <path d="M66 66 h16 v5 H66 Z M70 71 h5 v27 h-5 Z M78 71 h5 v12 h-5 Z" />
        <path d="M90 68 h8 v34 h-5 V73 h-3 Z" />
      </g>
    </svg>
  </span>
</template>

<style scoped>
.seal {
  display: inline-block;
  line-height: 0;
  color: var(--seal-ink);
}

.seal svg {
  display: block;
  opacity: 0.94;
}
</style>
