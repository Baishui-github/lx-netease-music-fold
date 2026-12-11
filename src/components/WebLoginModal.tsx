import { forwardRef, useImperativeHandle, useRef, useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Platform, View, StyleSheet, TouchableOpacity } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Modal, { type ModalType } from '@/components/common/Modal';
import WebView, { type WebViewNavigation } from 'react-native-webview';
import { useTheme } from '@/store/theme/hook';
import { useStatusbarHeight } from '@/store/common/hook';
import { Icon } from '@/components/common/Icon';
import Text from '@/components/common/Text';
import { toast } from '@/utils/tools';
import wyApi from '@/utils/musicSdk/wy/user';
import CookieManager from '@react-native-cookies/cookies';
// 登录成功后直接持久化，不依赖设置页面是否仍挂载。
import { beginWyWebLogin, setWyCookie } from '@/core/wySession';
import { generateQrMatrix, type QrMatrix } from '@/utils/qrCode';


const LOGIN_PAGES = {
  mobile: {
    url: 'https://music.163.com/m/login',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  },
  desktop: {
    url: 'https://music.163.com/#/login',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  },
};
type LoginMode = keyof typeof LOGIN_PAGES | 'qr';
const isNeteasePage = (url: string) => /^https:\/\/music\.163\.com(?:[/?#]|$)/i.test(url);

const MODE_LABELS: Array<{ key: LoginMode; label: string }> = [
  { key: 'mobile', label: '手机版' },
  { key: 'desktop', label: '网页版' },
  { key: 'qr', label: 'PC扫码(长效)' },
];

export interface WebLoginModalType {
  show: () => void;
}

const Header = ({ onClose, loginMode, onSelectMode }: {
  onClose: () => void;
  loginMode: LoginMode;
  onSelectMode: (mode: LoginMode) => void;
}) => {
  const theme = useTheme();
  const statusBarHeight = useStatusbarHeight();

  return (
    <View style={{ backgroundColor: theme['c-content-background'] }}>
      <View style={[styles.header, { height: 50 + statusBarHeight, paddingTop: statusBarHeight }]}>
        <TouchableOpacity onPress={onClose} style={styles.backButton}>
          <Icon name="chevron-left" size={24} color={theme['c-font']} />
        </TouchableOpacity>
        <Text size={18} style={styles.title} numberOfLines={1}>网易云音乐登录</Text>
        <View style={styles.backButton} />
      </View>
      <View style={[styles.modeBar, { borderBottomColor: theme['c-border-background'] }]}>
        {MODE_LABELS.map(item => {
          const active = loginMode === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              onPress={() => onSelectMode(item.key)}
              style={[
                styles.modeTab,
                active && { borderBottomWidth: 2, borderBottomColor: theme['c-primary-font'] },
              ]}
              accessibilityRole="button"
            >
              <Text
                size={13}
                color={active ? theme['c-primary-font'] : theme['c-font-label']}
              >
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};
export default forwardRef<WebLoginModalType, {}>((props, ref) => {
  const modalRef = useRef<ModalType>(null);
  const webViewRef = useRef<WebView>(null);
  const loggedInRef = useRef(false);
  const isCheckingRef = useRef(false);
  const loginSessionRef = useRef<ReturnType<typeof beginWyWebLogin> | null>(null);
  const pageVersionRef = useRef(0);
  const checkedCookieRef = useRef('');
  const cookieCheckedAtRef = useRef(0);
  const cookiePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qrPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const qrKeyRef = useRef('');
  const qrPollingBusyRef = useRef(false);
  const loginModeRef = useRef<LoginMode>('mobile');
  const [loginMode, setLoginMode] = useState<LoginMode>('mobile');
  const [qrMatrix, setQrMatrix] = useState<QrMatrix | null>(null);
  const [qrLoading, setQrLoading] = useState(false);
  const [qrStatusText, setQrStatusText] = useState('正在生成 PC 协议二维码...');
  const [qrExpired, setQrExpired] = useState(false);
  const theme = useTheme();

  const stopQrPolling = useCallback(() => {
    if (qrPollRef.current !== null) {
      clearInterval(qrPollRef.current);
      qrPollRef.current = null;
    }
    qrKeyRef.current = '';
    qrPollingBusyRef.current = false;
  }, []);

  const finishLogin = useCallback(() => {
    if (cookiePollRef.current !== null) {
      clearInterval(cookiePollRef.current);
      cookiePollRef.current = null;
    }
    stopQrPolling();
    const session = loginSessionRef.current;
    loginSessionRef.current = null;
    session?.finish();
  }, [stopQrPolling]);
  useEffect(() => finishLogin, [finishLogin]);

  const handleClose = useCallback(() => {
    modalRef.current?.setVisible(false);
  }, []);

  const readNativeNeteaseCookie = async (prependPc = false): Promise<string> => {
    if (Platform.OS === 'android') await CookieManager.flush().catch(() => {});
    const merged = new Map<string, string>();
    for (const url of ['https://music.163.com', 'https://interface.music.163.com']) {
      try {
        const cookies = await CookieManager.get(url, true);
        for (const item of Object.values(cookies)) {
          if (item?.name && item?.value) merged.set(item.name, item.value);
        }
      } catch {
        // 忽略单个域名读取异常
      }
    }
    if (prependPc && !merged.has('os')) merged.set('os', 'pc');
    return [...merged].map(([k, v]) => `${k}=${v}`).join('; ');
  };

  const pollQrOnce = useCallback(async (unikey: string, pageVersion: number, session: ReturnType<typeof beginWyWebLogin> | null, manual = false) => {
    if (!unikey || loggedInRef.current || isCheckingRef.current || qrKeyRef.current !== unikey || qrPollingBusyRef.current) return;
    qrPollingBusyRef.current = true;
    if (manual) setQrStatusText('正在检查扫码结果...');
    try {
      const res = await wyApi.checkQrLoginStatus(unikey);
      if (pageVersionRef.current !== pageVersion || loginSessionRef.current !== session || qrKeyRef.current !== unikey) return;
      if (res.code === 800) {
        stopQrPolling();
        setQrExpired(true);
        setQrStatusText('二维码已过期，请点击下方按钮重新获取');
      } else if (res.code === 801) {
        setQrStatusText(manual ? '尚未检测到扫码，请确认已用网易云 App 扫码并点击确认' : '请使用网易云音乐 App 扫码登录');
      } else if (res.code === 802) {
        setQrStatusText(res.nickname ? `已扫码（${res.nickname}），请在 App 内确认登录` : '已扫码，请在网易云音乐 App 内确认登录');
      } else if (res.code === 803) {
        stopQrPolling();
        isCheckingRef.current = true;
        setQrStatusText('扫码成功，正在校验登录凭据...');
        try {
          let cookie = res.cookie;
          if (!cookie && res.needNativeFallback) {
            cookie = await readNativeNeteaseCookie(true);
          }
          if (!cookie || !/(?:^|;\s*)MUSIC_U=[^;]+/.test(cookie)) {
            throw new Error('未获取到有效 MUSIC_U');
          }
          await wyApi.getUid(cookie, 0, true, { silent: true });
          if (pageVersionRef.current !== pageVersion || loginSessionRef.current !== session) return;
          loggedInRef.current = true;
          await setWyCookie(cookie, { syncNative: true });
          toast('PC 协议扫码登录成功！');
          handleClose();
        } catch (err: any) {
          setQrExpired(true);
          setQrStatusText(`登录校验失败：${err?.message || '请刷新重试'}`);
        } finally {
          if (pageVersionRef.current === pageVersion) isCheckingRef.current = false;
        }
      } else {
        stopQrPolling();
        setQrExpired(true);
        const detail = res.message ? `${res.message} ` : '';
        setQrStatusText(`网易云风控或状态异常（code: ${res.code}）${detail}，请改用「手机版」登录`);
      }
    } catch (err: any) {
      if (manual && pageVersionRef.current === pageVersion) {
        setQrStatusText(`检查失败：${err?.message || '网络异常，请重试'}`);
      }
    } finally {
      qrPollingBusyRef.current = false;
    }
  }, [handleClose, stopQrPolling]);

  const startQrLogin = useCallback(async () => {
    stopQrPolling();
    const pageVersion = pageVersionRef.current;
    const session = loginSessionRef.current;
    setQrLoading(true);
    setQrExpired(false);
    setQrMatrix(null);
    setQrStatusText('正在获取 PC 协议登录二维码...');
    try {
      const { unikey, url } = await wyApi.createQrLoginKey();
      if (pageVersionRef.current !== pageVersion || loginSessionRef.current !== session) return;
      const matrix = generateQrMatrix(url);
      qrKeyRef.current = unikey;
      setQrMatrix(matrix);
      setQrStatusText('请使用网易云音乐 App 扫码登录');
      setQrLoading(false);

      qrPollRef.current = setInterval(() => {
        void pollQrOnce(unikey, pageVersion, session, false);
      }, 2000);
    } catch (err: any) {
      if (pageVersionRef.current !== pageVersion) return;
      setQrLoading(false);
      setQrExpired(true);
      setQrStatusText(err?.message || '二维码获取失败，请重试');
    }
  }, [pollQrOnce, stopQrPolling]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active' || !loginSessionRef.current || loggedInRef.current) return;
      if (loginModeRef.current === 'qr' && qrKeyRef.current) {
        void pollQrOnce(qrKeyRef.current, pageVersionRef.current, loginSessionRef.current, true);
      } else if (loginModeRef.current !== 'qr') {
        void readLoginCookies();
      }
    });
    return () => {
      sub.remove();
    };
  }, [pollQrOnce]);

  useImperativeHandle(ref, () => ({
    show() {
      pageVersionRef.current += 1;
      checkedCookieRef.current = '';
      stopQrPolling();
      loginModeRef.current = 'mobile';
      setLoginMode('mobile');
      loggedInRef.current = false;
      isCheckingRef.current = false;
      const session = loginSessionRef.current ?? (loginSessionRef.current = beginWyWebLogin());
      void session.ready.then(() => {
        if (loginSessionRef.current !== session) return;
        modalRef.current?.setVisible(true);
        // 网页脚本可能未注入或登录后不跳转，由 App 自己检查原生 Cookie。
        if (cookiePollRef.current === null) {
          cookiePollRef.current = setInterval(() => { void readLoginCookies(); }, 1500);
        }
        void readLoginCookies();
      });
    },
  }));

  const selectLoginMode = (nextMode: LoginMode) => {
    if (nextMode === loginModeRef.current) return;
    // 重新创建 WebView，使地址和 UA 一起切换，并丢弃旧页面的异步校验结果。
    pageVersionRef.current += 1;
    checkedCookieRef.current = '';
    loggedInRef.current = false;
    isCheckingRef.current = false;
    stopQrPolling();
    loginModeRef.current = nextMode;
    setLoginMode(nextMode);
    if (nextMode === 'qr') {
      void startQrLogin();
    }
  };

  const readLoginCookies = async () => {
    if (!loginSessionRef.current || loggedInRef.current || isCheckingRef.current || loginModeRef.current === 'qr') return;
    const pageVersion = pageVersionRef.current;
    try {
      const cookieString = await readNativeNeteaseCookie(false);
      if (pageVersion !== pageVersionRef.current) return;
      // 桌面页登录可能不跳转；限制重复校验，但允许短暂断网后重试。
      if (cookieString === checkedCookieRef.current && Date.now() - cookieCheckedAtRef.current < 15000) return;
      checkedCookieRef.current = cookieString;
      cookieCheckedAtRef.current = Date.now();
      await handleMessage({ nativeEvent: { data: cookieString } });
    } catch {
      // 原生 Cookie 暂不可读时等待下一次页面通知，不输出凭据。
    }
  };

  const handleNavigationStateChange = async (navState: WebViewNavigation) => {
    const url = navState.url;
    const isLoggedIn = isNeteasePage(url) && !url.includes('/login');
    if (isLoggedIn) {
      await readLoginCookies();
    }
  };
  const handleMessage = async (event: any) => {
    // 登录消息包含敏感凭据，不写入日志。
    console.log('Web登录: 收到登录凭据');
    if (loggedInRef.current || isCheckingRef.current) return;

    const cookie = event.nativeEvent.data;
    // 兼容原来的 S_INFO 入口和 MUSIC_U，是否有效仍由账户接口校验。
    if (typeof cookie !== 'string' || !/(?:^|;\s*)(?:MUSIC_U|S_INFO)=[^;]+/.test(cookie)) return;

    isCheckingRef.current = true;
    const session = loginSessionRef.current;
    const pageVersion = pageVersionRef.current;
    try {
      // 登录过程中旧 Cookie 失效是正常状态，轮询及其重试均不弹出过期提示。
      await wyApi.getUid(cookie, 0, true, { silent: true });
      if (!session || loginSessionRef.current !== session || pageVersionRef.current !== pageVersion) return;

      // 验证成功
      loggedInRef.current = true;
      // Cookie 已由网页登录正确写入，保存到应用即可，不能丢弃域和属性后再次覆盖。
      await setWyCookie(cookie, { syncNative: false });
      toast('登录成功，已自动获取Cookie！');
      handleClose();
    } catch (error) {
      // Cookie 无效，静默处理，等待用户后续操作
      console.log('Web登录: Cookie验证失败:', (error as Error).message);
    } finally {
      if (pageVersionRef.current === pageVersion) isCheckingRef.current = false;
    }
  };

  const injectedJavaScriptBeforeContentLoaded = `
    (function() {
      if (window.__lxNeteaseLoginTouchPatch) return true;
      window.__lxNeteaseLoginTouchPatch = true;

      var originalAddEventListener = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function(type, listener, options) {
        var isCapture = options === true || !!(options && options.capture);
        var isBodyTouchMove = type === 'touchmove' && isCapture && (this === document || this === document.body);
        if (isBodyTouchMove && typeof listener === 'function') {
          var wrappedListener = function(event) {
            var yidun = document.querySelector('.yidun');
            if (yidun && !yidun.contains(event.target)) return;
            return listener.call(this, event);
          };
          return originalAddEventListener.call(this, type, wrappedListener, options);
        }
        return originalAddEventListener.call(this, type, listener, options);
      };

      var touchStartX = 0;
      var touchStartY = 0;

      document.addEventListener('touchstart', function(event) {
        if (!event.touches || event.touches.length !== 1) return;
        touchStartX = event.touches[0].clientX;
        touchStartY = event.touches[0].clientY;
      }, true);

      document.addEventListener('touchend', function(event) {
        if (!event.changedTouches || event.changedTouches.length !== 1) return;
        var touch = event.changedTouches[0];
        if (Math.abs(touch.clientX - touchStartX) > 8 || Math.abs(touch.clientY - touchStartY) > 8) return;

        var target = event.target;
        if (!target || !target.closest) return;
        if (target.closest('a[href*="official-terms"]')) return;

        var clickable = target.closest('span,label');
        if (!clickable) return;

        var terms = clickable.parentElement;
        if (
          !terms ||
          !terms.textContent ||
          terms.textContent.indexOf('同意') === -1 ||
          !terms.querySelector('a[href*="official-terms"]')
        ) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        clickable.dispatchEvent(new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          view: window,
        }));
      }, true);

      return true;
    })();
  `;
  // 只通知原生层检查 Cookie；HttpOnly 登录凭据由 CookieManager 读取。
  const injectedJavaScript = loginMode === 'desktop' ? `
    (function() {
      if (window.__lxLoginCookieTimer) return;
      window.__lxLoginCookieTimer = setInterval(function() {
        window.ReactNativeWebView.postMessage('lx-check-login');
      }, 1500);
    })();
    true;
  ` : 'true;';

  return (
    <Modal ref={modalRef} onHide={finishLogin} statusBarPadding={false} bgHide={false}>
      <View style={[styles.container, { backgroundColor: theme['c-content-background'] }]}>
        <Header onClose={handleClose} loginMode={loginMode} onSelectMode={selectLoginMode} />
        {loginMode === 'qr' ? (
          <View style={styles.qrContainer}>
            <View style={styles.qrCard}>
              {qrLoading ? (
                <View style={styles.qrPlaceholder}>
                  <ActivityIndicator size="large" color={theme['c-primary-font']} />
                </View>
              ) : qrMatrix ? (
                <Svg
                  width={220}
                  height={220}
                  viewBox={`-4 -4 ${qrMatrix.size + 8} ${qrMatrix.size + 8}`}
                >
                  <Path d={qrMatrix.svgPath} fill="#000000" />
                </Svg>
              ) : (
                <View style={styles.qrPlaceholder}>
                  <Text size={13} color="#666666">二维码暂不可用</Text>
                </View>
              )}
            </View>
            <Text size={15} style={styles.qrStatus} color={theme['c-font']}>
              {qrStatusText}
            </Text>
            <Text size={12} style={styles.qrTip} color={theme['c-font-label']}>
              签发 PC 客户端长效会话（os=pc），更稳定不易过期。单机可截屏后在网易云音乐 App 内「扫一扫 → 相册」扫码确认。
            </Text>
            <View style={styles.qrActions}>
              {!qrExpired && qrKeyRef.current ? (
                <TouchableOpacity
                  onPress={() => {
                    void pollQrOnce(qrKeyRef.current, pageVersionRef.current, loginSessionRef.current, true);
                  }}
                  style={[styles.qrRefreshBtn, { backgroundColor: theme['c-primary-background'] }]}
                  activeOpacity={0.7}
                >
                  <Text size={14} color={theme['c-primary-font']}>我已确认，立即检查</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                onPress={() => { void startQrLogin(); }}
                style={[styles.qrRefreshBtn, { backgroundColor: theme['c-button-background'] }]}
                activeOpacity={0.7}
              >
                <Text size={14} color={theme['c-button-font']}>
                  {qrExpired ? '重新获取二维码' : '刷新二维码'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <WebView
            key={loginMode}
            ref={webViewRef}
            source={{ uri: LOGIN_PAGES[loginMode].url }}
            onMessage={event => {
              if (event.nativeEvent.data === 'lx-check-login' && isNeteasePage(event.nativeEvent.url)) {
                void readLoginCookies();
              }
            }}
            injectedJavaScriptBeforeContentLoaded={loginMode === 'mobile' ? injectedJavaScriptBeforeContentLoaded : 'true;'}
            injectedJavaScript={injectedJavaScript}
            onNavigationStateChange={handleNavigationStateChange}
            userAgent={LOGIN_PAGES[loginMode].userAgent}
          />
        )}
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'column',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  backButton: {
    padding: 5,
    width: 40,
  },
  title: {
    flex: 1,
    textAlign: 'center',
  },
  modeBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
  },
  modeTab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
  qrContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  qrCard: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 12,
    elevation: 4,
    marginBottom: 20,
  },
  qrPlaceholder: {
    width: 220,
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrStatus: {
    textAlign: 'center',
    marginBottom: 10,
  },
  qrTip: {
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 20,
  },
  qrActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  qrRefreshBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 6,
  },
});
