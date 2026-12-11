/**
 * Created by qianxin on 17/6/1.
 * 屏幕工具类
 * ui设计基准,iphone 6
 * width:375
 * height:667
 */
import { Dimensions, PixelRatio } from 'react-native'
import { windowSizeTools } from './windowSizeTools'

// 高保真的宽度和高度
const designWidth = 375.0
const designHeight = 667.0

let screenW = 0
let screenH = 0
let fontScale = PixelRatio.getFontScale() || 1
let pixelRatio = PixelRatio.get() || 1
let scale = 1

const updateScreenMetrics = (size?: { width: number; height: number }) => {
  const current = size && size.width > 0 && size.height > 0 ? size : windowSizeTools.getSize()
  const fallback = Dimensions.get('window')
  let w = current.width > 0 ? current.width : fallback.width
  let h = current.height > 0 ? current.height : fallback.height
  if (w > h) {
    const temp = w
    w = h
    h = temp
  }
  screenW = w || designWidth
  screenH = h || designHeight
  fontScale = PixelRatio.getFontScale() || 1
  pixelRatio = PixelRatio.get() || 1
  const screenPxW = PixelRatio.getPixelSizeForLayoutSize(screenW)
  const screenPxH = PixelRatio.getPixelSizeForLayoutSize(screenH)
  const scaleW = screenPxW / designWidth
  const scaleH = screenPxH / designHeight
  scale = Math.min(scaleW, scaleH, 3.1)
}

const ensureMetricsFresh = () => {
  const currentRatio = PixelRatio.get() || 1
  const currentFontScale = PixelRatio.getFontScale() || 1
  if (screenW <= 0 || pixelRatio !== currentRatio || fontScale !== currentFontScale) {
    updateScreenMetrics()
  }
}

updateScreenMetrics()
windowSizeTools.onSizeChanged(updateScreenMetrics)

/**
 * 设置text
 * @param size  px
 * @returns dp
 */
export function getTextSize(size: number) {
  ensureMetricsFresh()
  const scaleWidth = screenW / designWidth
  const scaleHeight = screenH / designHeight
  const textScale = Math.min(scaleWidth, scaleHeight, 1.3)
  size = Math.floor((size * textScale) / fontScale)
  return size
}
export function setSpText(size: number) {
  return getTextSize(size) * global.lx.fontSize
}

/**
 * 设置高度
 * @param size  px
 * @returns dp
 */
export function scaleSizeH(size: number) {
  ensureMetricsFresh()
  const scaleHeight = size * scale
  size = Math.floor(scaleHeight / pixelRatio)
  return size * global.lx.fontSize
}

/**
 * 设置宽度
 * @param size  px
 * @returns dp
 */
export function scaleSizeW(size: number) {
  ensureMetricsFresh()
  const scaleWidth = size * scale
  size = Math.floor(scaleWidth / pixelRatio)
  return size * global.lx.fontSize
}

export const scaleSizeWR = (size: number) => {
  return size * 2 - scaleSizeW(size)
}

export const scaleSizeHR = (size: number) => {
  return size * 2 - scaleSizeH(size)
}

export const scaleSizeAbsHR = (size: number) => {
  ensureMetricsFresh()
  const scaleHeight = size * scale
  return size * 2 - Math.floor(scaleHeight / pixelRatio)
}
