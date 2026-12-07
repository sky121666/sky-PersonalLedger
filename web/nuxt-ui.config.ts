import type { NuxtUIOptions } from '@nuxt/ui/vite'

export const nuxtUIOptions = {
  colorMode: false,
  autoImport: false,
  components: false,
  dts: false,
  ui: { colors: { primary: 'blue', neutral: 'slate' } },
} satisfies NuxtUIOptions
