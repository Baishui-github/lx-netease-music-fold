import { AppState, Platform } from 'react-native'
import CookieManager from '@react-native-cookies/cookies'
import settingState from '@/store/setting/state'
import { updateSetting } from '@/core/common'
import { getData, saveData } from '@/plugins/storage'
import { confirmDialog, toMD5 } from '@/utils/tools'
import { setWySessionExpiredHandler } from '@/utils/request'
import wyUserApi from '@/utils/musicSdk/wy/user'
import { parseCookie } from '@/utils/musicSdk/wy/loginCookie'

// 正常每十二小时续期，失败至少等待半小时；时间戳跨应用重启保留。
const REFRESH_INTERVAL = 12 * 60 * 60 * 1000
const RETRY_INTERVAL = 30 * 60 * 1000
const EXPIRED_PROMPT_COOLDOWN = 10 * 60 * 1000
const REFRESH_KEY = '@wy_session_refresh_v1'
const COOKIE_URL = 'https://music.163.com'
const MUSIC_COOKIE_NAMES = ['MUSIC_U', '__csrf', '__remember_me']
// 这些父域 Cookie 曾被错误复制到音乐子域，会遮蔽网页登录新签发的 .163.com 会话。
const LEGACY_PARENT_COOKIE_NAMES = ['P_INFO', 'S_INFO', 'NTES_YD_SESS', '_ntes_nnid', '_ntes_nuid']

export type WyRefreshState = 'idle' | 'success' | 'failed' | 'expired'

export interface WyRefreshStatus {
  lastAttemptAt: number | null
  lastSuccessAt: number | null
  lastStatus: WyRefreshState
  lastMessage: string
  nextAttemptAt: number | null
}

// 只记录凭据摘要和续期状态元数据，绝不保存明文 Cookie。
interface RefreshRecord {
  cookieHash: string
  nextAttemptAt: number
  lastAttemptAt?: number
  lastSuccessAt?: number
  lastStatus?: WyRefreshState
  lastMessage?: string
}

// 合并启动、前台切换和定时检查触发的并发请求。
let pendingRefresh: Promise<void> | null = null
let refreshRecord: RefreshRecord | null = null
let recordLoaded = false
let initialized = false
// 原生 Cookie 写入按顺序执行，避免旧账号的写入覆盖新账号。
let nativeQueue = Promise.resolve()
let webLoginCount = 0
let lastExpiredPromptAt = 0
let expiredPromptVisible = false
const statusListeners = new Set<(status: WyRefreshStatus) => void>()

const toPublicStatus = (record: RefreshRecord | null): WyRefreshStatus => ({
  lastAttemptAt: record?.lastAttemptAt ?? null,
  lastSuccessAt: record?.lastSuccessAt ?? null,
  lastStatus: record?.lastStatus ?? 'idle',
  lastMessage: record?.lastMessage ?? '',
  nextAttemptAt: record?.nextAttemptAt ?? null,
})

const emitRefreshStatus = () => {
  const snapshot = toPublicStatus(refreshRecord)
  for (const listener of statusListeners) {
    listener(snapshot)
  }
}

const loadRefreshRecord = async () => {
  if (!recordLoaded) {
    refreshRecord = await getData<RefreshRecord>(REFRESH_KEY).catch(() => null)
    recordLoaded = true
    emitRefreshStatus()
  }
  return refreshRecord
}

export const getWyRefreshStatus = (): WyRefreshStatus => toPublicStatus(refreshRecord)

export const loadWyRefreshStatus = async (): Promise<WyRefreshStatus> => {
  await loadRefreshRecord()
  return getWyRefreshStatus()
}

export const subscribeWyRefreshStatus = (listener: (status: WyRefreshStatus) => void) => {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}

const sanitizeRefreshError = (err: unknown): { isExpired: boolean; message: string } => {
  const rawMessage = err instanceof Error ? err.message : String(err ?? '')
  const code = (err as { code?: number } | null)?.code
  const isExpired = code === 301 || rawMessage.includes('301') || rawMessage.includes('已过期')
  if (isExpired) {
    return { isExpired: true, message: '登录已过期 (301)，请重新登录' }
  }
  // 截断并剥离任何潜在键值对，确保不会暴露凭据片段。
  const brief = rawMessage.replace(/[\r\n]+/g, ' ').replace(/\S+=\S+/g, '***').trim().slice(0, 60)
  return { isExpired: false, message: brief || '网络异常或风控拒绝，将稍后重试' }
}

const mergeNativeMusicCookies = (
  cookie: string,
  nativeCookies: Record<string, { value?: string } | undefined> | null | undefined
): string | null => {
  const nativeMusicU = nativeCookies?.MUSIC_U?.value?.trim()
  if (!nativeMusicU) return null
  const cookies = parseCookie(cookie) as Map<string, string>
  for (const name of MUSIC_COOKIE_NAMES) {
    const val = nativeCookies?.[name]?.value?.trim()
    if (val) cookies.set(name, val)
  }
  return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ')
}

export const notifyWySessionExpired = () => {
  if (webLoginCount || expiredPromptVisible) return
  const cookie = settingState.setting['common.wy_cookie']
  if (!parseCookie(cookie).get('MUSIC_U')) return
  const now = Date.now()
  if (now - lastExpiredPromptAt < EXPIRED_PROMPT_COOLDOWN) return
  lastExpiredPromptAt = now

  const cookieHash = toMD5(cookie)
  refreshRecord = {
    cookieHash,
    nextAttemptAt: now + RETRY_INTERVAL,
    lastAttemptAt: now,
    lastSuccessAt: refreshRecord?.cookieHash === cookieHash ? refreshRecord.lastSuccessAt : undefined,
    lastStatus: 'expired',
    lastMessage: '登录已过期 (301)，请重新登录',
  }
  emitRefreshStatus()
  void saveData(REFRESH_KEY, refreshRecord).catch(() => {})

  expiredPromptVisible = true
  void confirmDialog({
    title: '网易云登录已过期',
    message: '当前网易云 Cookie 已失效，是否立即重新登录？',
    cancelButtonText: '稍后',
    confirmButtonText: '去登录',
  })
    .then((confirmed) => {
      if (confirmed) {
        ;(global.app_event as unknown as { emit: (event: string) => void }).emit('showWebLogin')
      }
    })
    .finally(() => {
      expiredPromptVisible = false
    })
}

const deleteMusicCookie = async (name: string) => {
  if (Platform.OS === 'android') {
    // 直接传递过期响应头，避免 Cookie 桥接库转换日期后留下空值会话 Cookie。
    await CookieManager.setFromResponse(COOKIE_URL,
      `${name}=; Domain=.music.163.com; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure`)
  } else {
    await CookieManager.set(COOKIE_URL, {
      name, value: '', domain: '.music.163.com', path: '/', expires: '2000-01-01T00:00:00.000Z',
    }, true)
  }
}

const clearLegacyParentCookies = async () => {
  for (const name of LEGACY_PARENT_COOKIE_NAMES) {
    // 只删除错误的子域副本，不删除 .163.com 的真实会话，也不清空其他站点。
    await deleteMusicCookie(name)
  }
  if (Platform.OS === 'android') await CookieManager.flush()
}

// 手动登录独占浏览器会话，等已有请求和 Cookie 写入结束后才加载登录页。
export const beginWyWebLogin = () => {
  webLoginCount += 1
  let finished = false
  return {
    ready: Promise.allSettled([pendingRefresh, nativeQueue]).then(async () => {
      nativeQueue = nativeQueue.catch(() => {}).then(clearLegacyParentCookies)
      await nativeQueue.catch(() => { console.warn('网页登录旧 Cookie 清理失败') })
    }),
    finish() {
      if (finished) return
      finished = true
      webLoginCount -= 1
      if (!webLoginCount) void refreshWySession()
    },
  }
}

const sanitizeCookieInput = (raw: string): string =>
  String(raw ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()

// 手动导入只同步音乐凭据；Cookie 字符串没有域和属性，不能整体重建浏览器 Cookie。
export const setWyCookie = (cookie: string, { syncNative = true } = {}): Promise<void> => {
  const normalized = sanitizeCookieInput(cookie)
  // 先同步更新应用状态，让所有后续请求立即使用新凭据。
  const previous = String(settingState.setting['common.wy_cookie'] ?? '')
  if (normalized === previous) return Promise.resolve()
  updateSetting({ 'common.wy_cookie': normalized })
  if (!normalized) {
    refreshRecord = null
    emitRefreshStatus()
    void saveData(REFRESH_KEY, null).catch(() => {})
  }
  if (!syncNative) return Promise.resolve()
  nativeQueue = nativeQueue.catch(() => {}).then(async () => {
    if (settingState.setting['common.wy_cookie'] !== normalized) return
    await clearLegacyParentCookies().catch(() => {})
    // 新旧名称的并集同时覆盖更新及用户清空凭据的情况。
    const cookies = parseCookie(normalized) as Map<string, string>
    const previousCookies = parseCookie(previous) as Map<string, string>
    const names = MUSIC_COOKIE_NAMES.filter(name => previousCookies.has(name) || cookies.has(name))
    for (const name of names) {
      if (settingState.setting['common.wy_cookie'] !== normalized) return
      const val = cookies.get(name)
      if (!val) {
        await deleteMusicCookie(name).catch(() => {})
        continue
      }
      await CookieManager.set(COOKIE_URL, {
        name,
        value: val,
        domain: '.music.163.com',
        path: '/',
        secure: true,
        httpOnly: name === 'MUSIC_U',
      }, true).catch(() => {})
    }
    if (Platform.OS === 'android') await CookieManager.flush().catch(() => {})
  })
  return nativeQueue
}

// 到期才续期；网络故障、账号失效或服务器拒绝时均保留本地原凭据。
export const refreshWySession = ({ force = false } = {}): Promise<void> => {
  if (webLoginCount) return Promise.resolve()
  if (pendingRefresh) return pendingRefresh
  // 固定本次请求的会话，返回时再检查用户是否切换账号或退出。
  const cookie = settingState.setting['common.wy_cookie']
  if (!parseCookie(cookie).get('MUSIC_U')) return Promise.resolve()
  pendingRefresh = (async () => {
    await loadRefreshRecord()
    // 异常的未来时间戳不能导致永久停止续期。
    const cookieHash = toMD5(cookie)
    const now = Date.now()
    if (!force && refreshRecord?.cookieHash === cookieHash &&
      refreshRecord.nextAttemptAt > now && refreshRecord.nextAttemptAt <= now + REFRESH_INTERVAL) return
    await nativeQueue.catch(() => {})
    if (webLoginCount || settingState.setting['common.wy_cookie'] !== cookie) return
    const prevSuccessAt = refreshRecord?.cookieHash === cookieHash ? refreshRecord.lastSuccessAt : undefined
    refreshRecord = {
      cookieHash,
      nextAttemptAt: now + RETRY_INTERVAL,
      lastAttemptAt: now,
      lastSuccessAt: prevSuccessAt,
      lastStatus: refreshRecord?.lastStatus ?? 'idle',
      lastMessage: '正在续期...',
    }
    emitRefreshStatus()
    try {
      const result = await wyUserApi.refreshLogin(cookie)
      if (webLoginCount || settingState.setting['common.wy_cookie'] !== cookie) return

      let nextCookie: string | null = result?.cookie ?? null
      const channelTag = result?.source?.split(':')[1]
      let sourceLabel = channelTag ? `响应头/${channelTag}` : '响应头'
      if (!nextCookie) {
        // Android RN fetch 可能吞掉 Set-Cookie，兜底从原生 CookieManager 跨子域回读。
        if (Platform.OS === 'android') await CookieManager.flush().catch(() => {})
        const mergedNative: Record<string, { value?: string }> = {}
        for (const hostUrl of [COOKIE_URL, 'https://interfacepc.music.163.com', 'https://interface.music.163.com']) {
          const hostCookies = await CookieManager.get(hostUrl, true).catch(() => null)
          if (!hostCookies) continue
          for (const [k, v] of Object.entries(hostCookies)) {
            if (v?.value) mergedNative[k] = v
          }
        }
        if (webLoginCount || settingState.setting['common.wy_cookie'] !== cookie) return
        nextCookie = mergeNativeMusicCookies(cookie, mergedNative)
        sourceLabel = channelTag ? `原生兜底/${channelTag}` : '原生 Cookie 兜底'
      }
      if (!nextCookie) throw new Error('未从响应头或原生 Cookie 获取到有效凭据')

      const successAt = Date.now()
      refreshRecord = {
        cookieHash: toMD5(nextCookie),
        nextAttemptAt: successAt + REFRESH_INTERVAL,
        lastAttemptAt: now,
        lastSuccessAt: successAt,
        lastStatus: 'success',
        lastMessage: `续期成功（${sourceLabel}）`,
      }
      if (nextCookie !== cookie) {
        // RN 网络层已按服务器 Set-Cookie 写入同一个 CookieManager，保留真实域、有效期和 HttpOnly。
        await setWyCookie(nextCookie, { syncNative: false })
      }
    } catch (err) {
      // 不输出凭据或服务器原始响应，也不将短暂断网或刚签发会话的 400 误报为退出登录。
      const { isExpired, message } = sanitizeRefreshError(err)
      if (!isExpired) {
        try {
          await wyUserApi.getUid(cookie, 0, true, { silent: true })
          if (webLoginCount || settingState.setting['common.wy_cookie'] !== cookie) return
          const verifiedAt = Date.now()
          const diag = (err as { diagSummary?: string } | null)?.diagSummary
          refreshRecord = {
            cookieHash,
            nextAttemptAt: verifiedAt + REFRESH_INTERVAL,
            lastAttemptAt: now,
            lastSuccessAt: verifiedAt,
            lastStatus: 'success',
            lastMessage: diag ? `会话有效，暂无需续期 (${diag})` : '会话有效，暂无需续期',
          }
        } catch (verifyErr) {
          if (webLoginCount || settingState.setting['common.wy_cookie'] !== cookie) return
          const verifyInfo = sanitizeRefreshError(verifyErr)
          refreshRecord = {
            cookieHash,
            nextAttemptAt: Date.now() + RETRY_INTERVAL,
            lastAttemptAt: now,
            lastSuccessAt: prevSuccessAt,
            lastStatus: verifyInfo.isExpired ? 'expired' : 'failed',
            lastMessage: verifyInfo.isExpired ? verifyInfo.message : message,
          }
          if (verifyInfo.isExpired) notifyWySessionExpired()
        }
      } else {
        refreshRecord = {
          cookieHash,
          nextAttemptAt: Date.now() + RETRY_INTERVAL,
          lastAttemptAt: now,
          lastSuccessAt: prevSuccessAt,
          lastStatus: 'expired',
          lastMessage: message,
        }
        console.warn('网易云登录已过期，需重新登录')
        notifyWySessionExpired()
      }
    }
    emitRefreshStatus()
    await saveData(REFRESH_KEY, refreshRecord).catch(() => {
      console.warn('网易云续期时间保存失败')
    })
  })().finally(() => {
    pendingRefresh = null
    // 请求过程中更换账号后，为当前账号单独检查，旧响应不能覆盖新凭据。
    if (cookie !== settingState.setting['common.wy_cookie']) void refreshWySession()
  })
  return pendingRefresh
}

// 应用进程内只注册一次；后台不主动唤醒，回到前台立即补查。
export const initWySession = () => {
  if (initialized) return
  initialized = true
  setWySessionExpiredHandler(notifyWySessionExpired)
  void loadRefreshRecord()
  AppState.addEventListener('change', state => {
    if (state === 'active') void refreshWySession()
  })
  setInterval(() => {
    if (AppState.currentState === 'active') void refreshWySession()
  }, 15 * 60 * 1000)
  global.state_event.on('configUpdated', keys => {
    if (keys.includes('common.wy_cookie')) void refreshWySession()
  })
}
