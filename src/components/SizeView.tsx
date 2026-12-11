import { memo, useCallback, useRef, useEffect } from 'react'
import { type LayoutChangeEvent, StyleSheet, View, StatusBar, Dimensions } from 'react-native'
import commonState from '@/store/common/state'
import settingState from '@/store/setting/state'
import { setStatusbarHeight } from '@/core/common'
import { windowSizeTools, getWindowSize } from '@/utils/windowSizeTools'

const getStatusbarHeight = (winHeight: number, layoutHeight: number) => {
  const height =
    !settingState.setting['common.alwaysKeepStatusbarHeight'] &&
    parseFloat(winHeight.toFixed(2)) >= parseFloat(layoutHeight.toFixed(2))
      ? 0
      : (StatusBar.currentHeight ?? 0)

  return height
}

export default memo(
  () => {
    const viewRef = useRef<View>(null)
    const currentHeightRef = useRef(commonState.statusbarHeight)
    const sizeRef = useRef([0, 0])
    const dimensionsChangedRef = useRef(true)
    const measureTokenRef = useRef(0)
    const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    const syncLayout = useCallback(
      (layout: { width: number; height: number }, force = false) => {
        if (layout.width <= 0 || layout.height <= 0) return
        const currentSize = windowSizeTools.getSize()
        // 软键盘弹出只会改变高度，宽度变化必然是折叠/旋转/分屏等窗口尺寸变化。
        const widthChanged = Math.abs(Math.round(layout.width) - currentSize.width) > 1
        if (!force && !dimensionsChangedRef.current && !widthChanged) return

        const token = ++measureTokenRef.current
        void getWindowSize().then((size) => {
          if (token !== measureTokenRef.current) return
          if (!fallbackTimerRef.current) {
            dimensionsChangedRef.current = false
          }
          sizeRef.current = [size.height, layout.height]
          const height = getStatusbarHeight(size.height, layout.height)

          if (currentHeightRef.current != height) {
            currentHeightRef.current = height
            setStatusbarHeight(height)
          }
          const latestSize = windowSizeTools.getSize()
          if (
            latestSize.width != Math.round(layout.width) ||
            latestSize.height != Math.round(layout.height)
          ) {
            windowSizeTools.setWindowSize(layout.width, layout.height)
          }
        })
      },
      []
    )

    const handleLayout = useCallback(
      ({
        nativeEvent: { layout },
      }: LayoutChangeEvent | { nativeEvent: { layout: { width: number; height: number } } }) => {
        syncLayout(layout)
      },
      [syncLayout]
    )

    useEffect(() => {
      const subscription = Dimensions.addEventListener('change', () => {
        dimensionsChangedRef.current = true
        if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current)
        fallbackTimerRef.current = setTimeout(() => {
          fallbackTimerRef.current = null
          if (viewRef.current) {
            viewRef.current.measureInWindow((_x, _y, width, height) => {
              if (width > 0 && height > 0) {
                syncLayout({ width, height }, true)
              } else {
                void getWindowSize().then((size) => {
                  syncLayout(size, true)
                })
              }
            })
          } else {
            void getWindowSize().then((size) => {
              syncLayout(size, true)
            })
          }
        }, 120)
      })

      const handleSettingUpdate = (keys: Array<keyof LX.AppSetting>) => {
        if (!keys.includes('common.alwaysKeepStatusbarHeight') || !sizeRef.current[1]) return
        const height = getStatusbarHeight(sizeRef.current[0], sizeRef.current[1])

        if (currentHeightRef.current != height) {
          currentHeightRef.current = height
          setStatusbarHeight(height)
        }
      }
      global.state_event.on('configUpdated', handleSettingUpdate)

      return () => {
        if (fallbackTimerRef.current) {
          clearTimeout(fallbackTimerRef.current)
          fallbackTimerRef.current = null
        }
        subscription.remove()
        global.state_event.off('configUpdated', handleSettingUpdate)
      }
    }, [syncLayout])
    return <View ref={viewRef} style={StyleSheet.absoluteFill} onLayout={handleLayout} />
  },
  () => true
)
