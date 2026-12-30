<script setup lang="ts">
import { useTemplateRef } from 'vue'

defineProps<{ disabled?: boolean }>()
const title = defineModel<string>('title', { required: true })
const summary = defineModel<string>('summary', { required: true })
const tags = defineModel<string>('tags', { required: true })
const titleInput = useTemplateRef<HTMLInputElement>('titleInput')

defineExpose({ focusTitle: () => titleInput.value?.focus() })
</script>

<template>
  <fieldset class="meta" :disabled="disabled" aria-label="笔记信息">
    <input
      ref="titleInput"
      v-model="title"
      class="field title-field"
      placeholder="标题"
      aria-label="标题"
      autocomplete="off"
    />
    <div class="meta-row">
      <input
        v-model="summary"
        class="field"
        placeholder="摘要（可选，会显示在博客列表）"
        aria-label="摘要"
        autocomplete="off"
      />
      <input v-model="tags" class="field" placeholder="标签，用逗号分隔" aria-label="标签" autocomplete="off" />
    </div>
  </fieldset>
</template>

<style scoped>
.meta {
  min-width: 0;
  margin: 0;
  padding: var(--space-5) 0 var(--space-4);
  border: 0;
}

.title-field {
  padding: var(--space-2) 0;
  font-family: var(--font-serif);
  font-size: clamp(1.625rem, 3vw, 2.25rem);
}

.meta-row {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  gap: var(--space-5);
  margin-top: var(--space-3);
}

.meta-row .field {
  font-size: var(--text-sm);
}

@media (max-width: 960px) {
  .meta-row {
    grid-template-columns: 1fr;
  }
}
</style>
