import { NativeModules, Platform } from 'react-native'
import TrackPlayer, { State as TPState, Event as TPEvent } from 'react-native-track-player'
// import { store } from '@/store'
// import { action as playerAction, STATUS } from '@/store/modules/player'
import { isTempId, isEmpty, isCurrentMusicLiked } from './utils'
// import { play as lrcPlay, pause as lrcPause } from '@/core/lyric'
import { exitApp } from '@/core/common'
import { getCurrentTrackId } from './playList'
import { pause, play, playList, playNext, playPrev, collectMusic, uncollectMusic } from '@/core/player/player'
import { getListMusics } from '@/core/list'
import { LIST_IDS } from '@/config/constant'
import { bootLog } from '@/utils/bootLog'
import { showDesktopLyric, hideDesktopLyric } from '@/core/desktopLyric'
import { updateSetting } from '@/core/common'
import settingState from '@/store/setting/state'
import playerState from '@/store/player/state'
import userState from '@/store/user/state'
import { addWyLikedSong, removeWyLikedSong } from '@/store/user/action'
import wyUserApi from '@/utils/musicSdk/wy/user'
import { toast } from '@/utils/tools'
import { onWidgetPlayPause, onWidgetPrev, onWidgetNext } from '@/utils/nativeModules/musicWidget'

let isInitialized = false
let isTogglingLike = false
let coldStartCoreInit: (() => Promise<unknown>) | null = null

// let retryTrack: LX.Player.Track | null = null
// let retryGetUrlId: string | null = null
// let retryGetUrlNum = 0
// let errorTime = 0
// let prevDuration = 0
// let isPlaying = false

// 销毁播放器并退出
const handleExitApp = async (reason: string) => {
  global.lx.isPlayedStop = false
  exitApp(reason)
}

// [Fork] Toggle like/favorite for current track from Fluid Cloud / Control Center button
const handleToggleCurrentFavorite = async () => {
  if (isTogglingLike) return
  const playMusicInfo = playerState.playMusicInfo.musicInfo
  if (!playMusicInfo) return
  const musicInfo = 'progress' in playMusicInfo ? playMusicInfo.metadata.musicInfo : playMusicInfo
  if (musicInfo.source === 'wy' && settingState.setting['common.wy_cookie']) {
    const songId = (musicInfo as any)?.meta?.songId
    if (songId == null) return
    const like = !userState.wy_liked_song_ids.has(String(songId))
    isTogglingLike = true
    try {
      await wyUserApi.likeSong(songId, like)
      if (like) {
        addWyLikedSong(songId)
        toast('喜欢成功')
      } else {
        removeWyLikedSong(songId)
        toast('取消喜欢成功')
      }
    } catch (error: any) {
      toast(`操作失败: ${error?.message || '请稍后重试'}`)
    } finally {
      isTogglingLike = false
    }
    return
  }
  if (isCurrentMusicLiked()) {
    uncollectMusic()
  } else {
    collectMusic()
  }
}

const registerPlaybackService = async () => {
  if (isInitialized) {
    await handleColdStartResume()
    return
  }

  console.log('reg services...')
  TrackPlayer.addEventListener(TPEvent.RemotePlay, () => {
    // console.log('remote-play')
    play()
  })

  TrackPlayer.addEventListener(TPEvent.RemotePause, () => {
    // console.log('remote-pause')
    void pause()
  })

  TrackPlayer.addEventListener(TPEvent.RemoteNext, () => {
    // console.log('remote-next')
    void playNext()
  })

  // SkipToPrevious -> Previous track (standard)
  TrackPlayer.addEventListener(TPEvent.RemotePrevious, () => {
    // console.log('remote-previous -> prev track')
    void playPrev()
  })

  // JumpBackward (Rewind slot / CustomAction) -> LRC toggle
  TrackPlayer.addEventListener(TPEvent.RemoteJumpBackward, () => {
    // console.log('remote-jump-backward -> toggle lyric')
    const isEnable = !settingState.setting['desktopLyric.enable']
    if (isEnable) {
      void showDesktopLyric().then(() => {
        updateSetting({ 'desktopLyric.enable': true })
      }).catch(() => { })
    } else {
      void hideDesktopLyric().then(() => {
        updateSetting({ 'desktopLyric.enable': false })
      })
    }
  })

  // [Fork] JumpForward (Forward slot / Fluid Cloud left CustomAction) -> Favorite/Like toggle
  TrackPlayer.addEventListener(TPEvent.RemoteJumpForward, () => {
    void handleToggleCurrentFavorite()
  })

  // Stop is triggered by notification swipe-to-dismiss
  TrackPlayer.addEventListener(TPEvent.RemoteStop, () => {
    // console.log('remote-stop -> exit app')
    void handleExitApp('Notification Dismissed')
  })

  // Widget button handlers
  onWidgetPlayPause(() => {
    void TrackPlayer.getState().then(state => {
      if (state === TPState.Playing) {
        void pause()
      } else {
        play()
      }
    })
  })
  onWidgetPrev(() => {
    void playPrev()
  })
  onWidgetNext(() => {
    void playNext()
  })

  // TrackPlayer.addEventListener(TPEvent.RemoteDuck, async({ permanent, paused, ducking }) => {
  //   console.log('remote-duck')
  //   if (paused) {
  //     store.dispatch(playerAction.setStatus({ status: STATUS.pause, text: '已暂停' }))
  //     lrcPause()
  //   } else {
  //     store.dispatch(playerAction.setStatus({ status: STATUS.playing, text: '播放中...' }))
  //     TrackPlayer.getPosition().then(position => {
  //       lrcPlay(position * 1000)
  //     })
  //   }
  // })

  TrackPlayer.addEventListener(TPEvent.PlaybackError, async (err: any) => {
    console.log('playback-error', err)
    global.app_event.error()
    global.app_event.playerError()
  })

  TrackPlayer.addEventListener(TPEvent.RemoteSeek, async ({ position }) => {
    global.app_event.setProgress(position as number)
  })

  TrackPlayer.addEventListener(TPEvent.PlaybackState, async (info) => {
    if (global.lx.gettingUrlId || isTempId()) return
    // let currentIsPlaying = false

    switch (info.state) {
      case TPState.None:
        // console.log('state', 'State.NONE')
        break
      case TPState.Ready:
      case TPState.Stopped:
      case TPState.Paused:
        global.app_event.playerPause()
        global.app_event.pause()
        break
      case TPState.Playing:
        global.app_event.playerPlaying()
        global.app_event.play()
        break
      case TPState.Buffering:
        global.app_event.pause()
        global.app_event.playerWaiting()
        break
      case TPState.Connecting:
        global.app_event.playerLoadstart()
        break
      default:
        // console.log('playback-state', info)
        break
    }
    if (global.lx.isPlayedStop) return handleExitApp('Timeout Exit')

    // console.log('currentIsPlaying', currentIsPlaying, global.lx.playInfo.isPlaying)
    // void updateMetaData(global.lx.store_playMusicInfo.musicInfo, currentIsPlaying)
  })
  TrackPlayer.addEventListener(TPEvent.PlaybackTrackChanged, async (info) => {
    // console.log('PlaybackTrackChanged====>', info)
    global.lx.playerTrackId = await getCurrentTrackId()
    if (info.track == null) return
    if (global.lx.isPlayedStop) return handleExitApp('Timeout Exit')

    // console.log('global.lx.playerTrackId====>', global.lx.playerTrackId)
    if (isEmpty()) {
      // console.log('====TEMP PAUSE====')
      await TrackPlayer.pause()
      global.app_event.playerPause()
      global.app_event.pause()
      if (global.lx.playerError) {
        // 如果是因错误导致的切换，则重置标志位，不触发播放结束事件
        global.lx.playerError = false
      } else {
        // 否则，认为是正常播放结束
        global.app_event.playerEnded()
      }
      global.app_event.playerEmptied()
      // if (retryTrack) {
      //   if (retryTrack.musicId == retryGetUrlId) {
      //     if (++retryGetUrlNum > 1) {
      //       store.dispatch(playerAction.playNext(true))
      //       retryGetUrlId = null
      //       retryTrack = null
      //       return
      //     }
      //   } else {
      //     retryGetUrlId = retryTrack.musicId
      //     retryGetUrlNum = 0
      //   }
      //   store.dispatch(playerAction.refreshMusicUrl(global.lx.playInfo.currentPlayMusicInfo, errorTime))
      // } else {
      //   store.dispatch(playerAction.playNext(true))
      // }
    }
    //   // if (!info.nextTrack) return
    //   // if (info.track) {
    //   //   const track = info.track.substring(0, info.track.lastIndexOf('__//'))
    //   //   const nextTrack = info.track.substring(0, info.nextTrack.lastIndexOf('__//'))
    //   //   console.log(nextTrack, track)
    //   //   if (nextTrack == track) return
    //   // }
    //   // const track = await TrackPlayer.getTrack(info.nextTrack)
    //   // if (!track) return
    //   // let newTrack
    //   // if (track.url == defaultUrl) {
    //   //   TrackPlayer.pause().then(async() => {
    //   //     isRefreshUrl = true
    //   //     retryGetUrlId = track.id
    //   //     retryGetUrlNum = 0
    //   //     try {
    //   //       newTrack = await updateTrackUrl(track)
    //   //       console.log('++++newTrack++++', newTrack)
    //   //     } catch (error) {
    //   //       console.log('error', error)
    //   //       if (error.message != '跳过播放') TrackPlayer.skipToNext()
    //   //       isRefreshUrl = false
    //   //       retryGetUrlId = null
    //   //       return
    //   //     }
    //   //     retryGetUrlId = null
    //   //     isRefreshUrl = false
    //   //     console.log(await TrackPlayer.getQueue(), null, 2)
    //   //     await TrackPlayer.play()
    //   //   })
    //   // }
    //   // store.dispatch(playerAction.playNext())
  })
  // TrackPlayer.addEventListener('playback-queue-ended', async info => {
  //   // console.log('playback-queue-ended', info)
  //   store.dispatch(playerAction.playNext())
  //   // if (!info.nextTrack) return
  //   // const track = await TrackPlayer.getTrack(info.nextTrack)
  //   // if (!track) return
  //   // // if (track.url == defaultUrl) {
  //   // //   TrackPlayer.pause()
  //   // //   getMusicUrl(track.original).then(url => {
  //   // //     TrackPlayer.updateMetadataForTrack(info.nextTrack, {
  //   // //       url,
  //   // //     })
  //   // //     TrackPlayer.play()
  //   // //   })
  //   // // }
  //   // if (!track.artwork) {
  //   //   getMusicPic(track.original).then(url => {
  //   //     console.log(url)
  //   //     TrackPlayer.updateMetadataForTrack(info.nextTrack, {
  //   //       artwork: url,
  //   //     })
  //   //   })
  //   // }
  // })
  // TrackPlayer.addEventListener('playback-destroy', async() => {
  //   console.log('playback-destroy')
  //   store.dispatch(playerAction.destroy())
  // })
  isInitialized = true
  await handleColdStartResume()
}

// [Fork] Cold-start playback helper: ensures core init finished, consumes pending native media command,
// and starts playback silently without requiring MainActivity to open.
const consumePendingColdStartEvent = async (): Promise<string | null> => {
  if (Platform.OS !== 'android') return null
  const player = NativeModules.TrackPlayerModule
  if (!player?.consumePendingColdStartEvent) return null
  try {
    return (await player.consumePendingColdStartEvent()) as string | null
  } catch {
    return null
  }
}

const playFallbackTrackIfEmpty = async (): Promise<boolean> => {
  if (playerState.playMusicInfo.musicInfo != null) return false
  for (const listId of [LIST_IDS.DEFAULT, LIST_IDS.LOVE]) {
    try {
      const list = await getListMusics(listId)
      if (list.length > 0) {
        await playList(listId, 0)
        return true
      }
    } catch {}
  }
  return false
}

const handleColdStartResume = async () => {
  try {
    if (coldStartCoreInit) {
      await coldStartCoreInit()
    }
    // Wait one tick so handleRestorePlay's setProgress timer applies saved play time before play().
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const pendingEvent = await consumePendingColdStartEvent()
    if (!pendingEvent) return
    bootLog(`Cold start media event: ${pendingEvent}`)
    const startedFallback = await playFallbackTrackIfEmpty()
    if (startedFallback) return
    switch (pendingEvent) {
      case 'remote-next':
        void playNext()
        break
      case 'remote-previous':
        void playPrev()
        break
      case 'remote-play':
      default: {
        // If MusicService restarted while JS stayed warm, native queue may be empty.
        const currentTrack = await TrackPlayer.getCurrentTrack().catch(() => null)
        if (currentTrack == null) {
          global.lx.playerTrackId = ''
        }
        play()
        break
      }
    }
  } catch (err: any) {
    bootLog(`Cold start media resume failed: ${err?.message ?? 'unknown'}`)
  }
}

export default (coreInitFn?: () => Promise<unknown>) => {
  if (coreInitFn) coldStartCoreInit = coreInitFn
  if (global.lx.playerStatus.isRegisteredService) return
  console.log('handle registerPlaybackService...')
  TrackPlayer.registerPlaybackService(() => registerPlaybackService)
  global.lx.playerStatus.isRegisteredService = true
}
