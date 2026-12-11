import { addPlayedList, clearPlayedList } from '@/core/player/playedList'
import { pause, playNext } from '@/core/player/player'
import { setStatusText, setIsPlay } from '@/core/player/playStatus'
// import { resetPlayerMusicInfo } from '@/core/player/playInfo'
import { setStop, updateOptions } from '@/plugins/player'
import { isCurrentMusicLiked } from '@/plugins/player/utils'
import { delayUpdateMusicInfo } from '@/plugins/player/playList'
import { LIST_IDS } from '@/config/constant'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'

export default async (setting: LX.AppSetting) => {
  let lastOptionLyric: boolean | null = null
  let lastOptionLiked: boolean | null = null

  // [Fork] Keep Control Center & Fluid Cloud button icons synchronized with lyric & favorite state
  const syncNotificationOptions = (force = false, lyricOverride?: boolean) => {
    const isLyricEnabled = lyricOverride ?? settingState.setting['desktopLyric.enable']
    const isLiked = isCurrentMusicLiked()
    if (!force && lastOptionLyric === isLyricEnabled && lastOptionLiked === isLiked) return
    lastOptionLyric = isLyricEnabled
    lastOptionLiked = isLiked
    void updateOptions(isLyricEnabled, isLiked).then(() => {
      if (playerState.playMusicInfo.musicInfo) {
        delayUpdateMusicInfo(playerState.musicInfo, playerState.lastLyric)
      }
    })
  }

  const handleMyListMusicUpdate = (ids: string[]) => {
    if (ids.includes(LIST_IDS.LOVE)) {
      syncNotificationOptions()
    }
  }

  const setPlayStatus = () => {
    setIsPlay(true)
  }
  const setPauseStatus = () => {
    setIsPlay(false)
    if (global.lx.isPlayedStop) void pause()
  }

  const handleEnded = () => {
    // setTimeout(() => {
    if (global.lx.isPlayedStop) {
      setStatusText(global.i18n.t('player__end'))
      return
    }
    // resetPlayerMusicInfo()
    // global.app_event.stop()
    // global.app_event.setProgress(0)
    setStatusText(global.i18n.t('player__end'))
    void playNext(true)
    // })
  }

  const setStopStatus = () => {
    setIsPlay(false)
    setStatusText('')
    void setStop()
  }

  const updatePic = () => {
    if (playerState.playMusicInfo.musicInfo && playerState.musicInfo.pic) {
      delayUpdateMusicInfo(playerState.musicInfo, playerState.lastLyric)
    }
  }

  const handleConfigUpdated: typeof global.state_event.configUpdated = (keys, settings) => {
    if (keys.includes('player.togglePlayMethod')) {
      const newValue = settings['player.togglePlayMethod']
      if (playerState.playedList.length) clearPlayedList()
      const playMusicInfo = playerState.playMusicInfo
      if (newValue == 'random' && playMusicInfo.musicInfo && !playMusicInfo.isTempPlay)
        addPlayedList({ ...(playMusicInfo as LX.Player.PlayMusicInfo) })
    }
    if (keys.includes('desktopLyric.enable')) {
      syncNotificationOptions(true, settings['desktopLyric.enable'] as boolean)
    }
    if (keys.includes('player.isShowNotificationImage') && playerState.playMusicInfo.musicInfo) {
      delayUpdateMusicInfo(playerState.musicInfo, playerState.lastLyric)
    }
  }

  global.app_event.on('play', setPlayStatus)
  global.app_event.on('pause', setPauseStatus)
  global.app_event.on('error', setPauseStatus)
  global.app_event.on('stop', setStopStatus)
  global.app_event.on('playerEnded', handleEnded)
  global.app_event.on('picUpdated', updatePic)
  global.app_event.on('musicToggled', () => { syncNotificationOptions() })
  global.app_event.on('myListMusicUpdate', handleMyListMusicUpdate)
  global.state_event.on('wyLikedListChanged', () => { syncNotificationOptions() })
  global.state_event.on('configUpdated', handleConfigUpdated)
}
