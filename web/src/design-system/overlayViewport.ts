import { inject, provide, type InjectionKey } from 'vue'

const overlayViewportBottom: InjectionKey<() => number> = Symbol('overlayViewportBottom')

export function provideOverlayViewportBottom(readInset: () => number) {
  provide(overlayViewportBottom, readInset)
}

export function useOverlayViewportBottom() {
  return inject(overlayViewportBottom, () => 12)
}
