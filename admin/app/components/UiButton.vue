<script setup lang="ts">
import { Primitive } from 'reka-ui'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ variant?: 'primary' | 'outline' | 'ghost', class?: string }>()
</script>

<template>
  <Primitive as="button" v-bind="$attrs" :class="twMerge(clsx('ui-button inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50', `ui-button--${props.variant ?? 'outline'}`, props.class))">
    <slot />
  </Primitive>
</template>
