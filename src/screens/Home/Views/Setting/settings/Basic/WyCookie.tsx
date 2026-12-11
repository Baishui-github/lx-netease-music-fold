import { memo, useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import InputItem, { type InputItemProps } from '../../components/InputItem';
import { useI18n } from '@/lang';
import { useSettingValue } from '@/store/setting/hook';
import { useTheme } from '@/store/theme/hook';
import { updateSetting } from '@/core/common';
import { createStyle, toast } from '@/utils/tools';
import Button from '../../components/Button';
import Text from '@/components/common/Text';
// 手动设置与自动续期共用凭据保存流程。
import {
  getWyRefreshStatus,
  loadWyRefreshStatus,
  refreshWySession,
  setWyCookie,
  subscribeWyRefreshStatus,
  type WyRefreshStatus,
} from '@/core/wySession';

const formatTime = (timestamp: number | null) => {
  if (!timestamp) return '暂无';
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default memo(() => {
  const t = useI18n();
  const theme = useTheme();
  const cookie = useSettingValue('common.wy_cookie');
  const serpApiKey = useSettingValue('common.wy_serpapi_key');
  const [refreshStatus, setRefreshStatus] = useState<WyRefreshStatus>(() => getWyRefreshStatus());
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeWyRefreshStatus(setRefreshStatus);
    void loadWyRefreshStatus().then(setRefreshStatus);
    return unsubscribe;
  }, []);

  const setCookie = useCallback((val: string) => {
    // 本地先保存，原生同步失败时保留凭据供应用请求使用。
    void setWyCookie(val).catch(() => {
      toast('Cookie 已保存，网页登录 Cookie 同步失败', 'long');
    });
  }, []);

  const handleChanged: InputItemProps['onChanged'] = useCallback((text, callback) => {
    const cleaned = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
    callback(cleaned);
    setCookie(cleaned);
  }, [setCookie]);

  const handleSerpApiKeyChanged: InputItemProps['onChanged'] = useCallback((text, callback) => {
    const cleaned = String(text ?? '').trim();
    callback(cleaned);
    updateSetting({ 'common.wy_serpapi_key': cleaned });
  }, []);

  const handleShowLoginModal = () => {
    // 触发全局事件
    global.app_event.emit('showWebLogin');
  };

  const handleClearCookie = () => {
    if (!cookie) {
      toast('当前 Cookie 已为空');
      return;
    }
    setCookie('');
    toast('已清空网易云 Cookie');
  };

  const handleManualRefresh = () => {
    if (!cookie) {
      toast('请先登录或填入网易云 Cookie');
      return;
    }
    if (refreshing) return;
    setRefreshing(true);
    void refreshWySession({ force: true })
      .then(() => {
        const latest = getWyRefreshStatus();
        if (latest.lastMessage) toast(latest.lastMessage);
      })
      .finally(() => {
        setRefreshing(false);
      });
  };

  return (
    <View style={styles.content}>
      <InputItem
        value={cookie}
        label={t('setting_basic_wy_cookie')}
        onChanged={handleChanged}
        placeholder={t('setting_basic_wy_cookie_placeholder')}
      />
      <InputItem
        value={serpApiKey}
        label="SerpApi API Key"
        onChanged={handleSerpApiKeyChanged}
        placeholder="用于网易云搜索补充 Google 搜索结果"
      />
      <View style={styles.btnContainer}>
        <Button onPress={handleShowLoginModal}>网页登录</Button>
        <Button onPress={handleManualRefresh} disabled={refreshing}>
          {refreshing ? '续期中...' : '立即续期'}
        </Button>
        <Button onPress={handleClearCookie}>清空</Button>
      </View>
      <View style={styles.statusContainer}>
        <Text size={12} color={theme['c-font-label']}>
          {`上次尝试续期：${formatTime(refreshStatus.lastAttemptAt)}`}
        </Text>
        <Text size={12} color={theme['c-font-label']}>
          {`上次续期成功：${formatTime(refreshStatus.lastSuccessAt)}`}
        </Text>
        <Text size={12} color={theme['c-font-label']}>
          {`上次续期状态：${refreshStatus.lastMessage || '待续期'}`}
        </Text>
      </View>
    </View>
  );
});

const styles = createStyle({
  content: {
    // marginTop: 10,
  },
  btnContainer: {
    marginBottom: 5,
    paddingLeft: 20,
    flexDirection: 'row',
  },
  statusContainer: {
    paddingLeft: 20,
    paddingRight: 20,
    marginBottom: 8,
    gap: 2,
  },
});
