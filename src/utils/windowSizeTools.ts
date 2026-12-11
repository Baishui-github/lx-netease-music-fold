import { Dimensions, StatusBar } from 'react-native'
import { getWindowSize as getWindowSizeRaw } from './nativeModules/utils'
// import { log } from './log'

export type SizeHandler = (size: { width: number; height: number }) => void
export const getWindowSize = async () => {
  return getWindowSizeRaw().then((size) => {
    const scale = Dimensions.get('window').scale || 1
    size.width = size.width / scale
    size.height = size.height / scale
    return size
  })
}

export const windowSizeTools = {
  size: {
    width: 0,
    height: 0,
  },
  listeners: [] as SizeHandler[],
  dimensionListenerAdded: false,
  dimensionDebounceTimer: null as ReturnType<typeof setTimeout> | null,
  getSize() {
    return this.size
  },
  onSizeChanged(handler: SizeHandler) {
    this.listeners.push(handler)

    return () => {
      const idx = this.listeners.indexOf(handler)
      if (idx >= 0) this.listeners.splice(idx, 1)
    }
  },
  async init() {
    if (!this.dimensionListenerAdded) {
      this.dimensionListenerAdded = true
      Dimensions.addEventListener('change', ({ window }) => {
        if (this.dimensionDebounceTimer) clearTimeout(this.dimensionDebounceTimer)
        this.dimensionDebounceTimer = setTimeout(() => {
          this.dimensionDebounceTimer = null
          void getWindowSize()
            .then((size) => {
              if (size.width > 0 && size.height > 0) {
                this.setWindowSize(size.width, size.height)
              } else if (window.width > 0 && window.height > 0) {
                this.setWindowSize(window.width, window.height + (StatusBar.currentHeight ?? 0))
              }
            })
            .catch(() => {
              if (window.width > 0 && window.height > 0) {
                this.setWindowSize(window.width, window.height + (StatusBar.currentHeight ?? 0))
              }
            })
        }, 100)
      })
    }
    const size = await getWindowSize()
    // log.info('win size', size)
    if (size.width) {
      this.size = {
        width: Math.round(size.width),
        height: Math.round(size.height),
      }
    } else {
      const window = Dimensions.get('window')
      // log.info('Dimensions window size', window)
      this.size = {
        width: Math.round(window.width),
        height: Math.round(window.height) + (StatusBar.currentHeight ?? 0),
      }
    }
    // console.log('init windowSizeTools')
    return size
  },
  setWindowSize(width: number, height: number) {
    const nextWidth = Math.round(width)
    const nextHeight = Math.round(height)
    if (nextWidth <= 0 || nextHeight <= 0) return
    if (nextWidth === this.size.width && nextHeight === this.size.height) return
    this.size = {
      width: nextWidth,
      height: nextHeight,
    }
    for (const handler of [...this.listeners]) handler(this.size)
  },
}
