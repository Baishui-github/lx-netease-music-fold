import { httpFetch } from '../../request'
import { eapi, weapi } from './utils/crypto'
import { getWyUidCache, saveWyUidCache } from '@/utils/data'
import { toast, toMD5 } from '@/utils/tools'
import settingState from "@/store/setting/state";
import { setWyVipType } from "@/store/user/action";
// 续期时合并服务器返回的登录凭据。
import { mergeLoginCookies, parseCookie } from './loginCookie'

const WY_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const WY_DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/3.1.29.205117'
const WY_PC_COOKIE = 'os=pc; appver=3.1.17.204416'

const WY_DEVICE_ID = toMD5('lx-netease-music-fold-pc-device')

const buildPcEapiHeader = (cookie) => {
  const parsed = parseCookie(cookie)
  const csrfToken = parsed.get('__csrf') || ''
  const musicU = parsed.get('MUSIC_U') || ''
  const header = {
    osver: parsed.get('osver') || 'Microsoft-Windows-10-Professional-build-19045-64bit',
    deviceId: parsed.get('deviceId') || WY_DEVICE_ID,
    os: parsed.get('os') || 'pc',
    appver: parsed.get('appver') || '3.1.17.204416',
    versioncode: parsed.get('versioncode') || '140',
    mobilename: '',
    buildver: String(Math.floor(Date.now() / 1000)),
    resolution: '1920x1080',
    __csrf: csrfToken,
    channel: parsed.get('channel') || 'netease',
    requestId: `${Date.now()}_${String(Math.floor(Math.random() * 1000)).padStart(4, '0')}`,
  }
  if (musicU) header.MUSIC_U = musicU
  const nmtid = parsed.get('NMTID')
  if (nmtid) header.NMTID = nmtid
  return header
}

const buildHeaderCookieString = (header) =>
  Object.entries(header)
    .filter(([, value]) => value !== undefined && value !== null && String(value) !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('; ')

const parseRefreshBody = (body) => {
  if (body && typeof body === 'object') return body
  if (typeof body !== 'string') return null
  const trimmed = body.trim()
  if (!trimmed) return {}
  try {
    return JSON.parse(trimmed)
  } catch {
    const boundary = trimmed.indexOf('}{')
    if (boundary > 0) {
      try {
        return JSON.parse(trimmed.slice(0, boundary + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

const normalizeRefreshResult = (cookie, { body, statusCode, headers }, channelLabel) => {
  const parsed = parseRefreshBody(body)
  const rawCode = parsed?.code ?? parsed?.bizCode
  const numCode = rawCode !== undefined && rawCode !== null && rawCode !== '' ? Number(rawCode) : NaN

  if (numCode === 301 || statusCode === 401 || statusCode === 403) {
    const err = new Error('网易云登录已过期 (301)')
    err.code = 301
    err.diag = `${channelLabel}:301`
    throw err
  }

  const isExplicitOk = statusCode === 200 && numCode === 200
  const isEmptyOk = statusCode === 200 && parsed && Object.keys(parsed).length === 0
  if (!isExplicitOk && !isEmptyOk) {
    const tag = Number.isFinite(numCode)
      ? `${numCode}`
      : parsed === null
        ? `http${statusCode}-nonjson`
        : `http${statusCode}-nocode`
    const err = new Error(`网易云登录续期失败 (${tag})`)
    err.code = Number.isFinite(numCode) ? numCode : statusCode
    err.diag = `${channelLabel}:${tag}`
    throw err
  }

  try {
    return { cookie: mergeLoginCookies(cookie, headers), source: `headers:${channelLabel}` }
  } catch {
    return { cookie: null, source: `native_fallback:${channelLabel}` }
  }
}

export default {
  // PC 客户端协议二维码登录：使用新版 interface + type=3 接口，避免旧 weapi type=1 触发静默风控
  async createQrLoginKey() {
    const { body, statusCode } = await httpFetch('https://interface.music.163.com/api/login/qrcode/unikey', {
      method: 'post',
      headers: {
        'User-Agent': WY_USER_AGENT,
        cookie: WY_PC_COOKIE,
        Referer: 'https://music.163.com',
        origin: 'https://music.163.com',
      },
      form: { type: 3 },
    }).promise
    if (statusCode !== 200 || body?.code !== 200 || !body?.unikey) {
      const reason = body?.message ? `${body.message} (${body.code})` : `HTTP ${statusCode}`
      throw new Error(`获取登录二维码失败：${reason}`)
    }
    return {
      unikey: body.unikey,
      url: `https://music.163.com/login?codekey=${body.unikey}`,
    }
  },

  // PC 客户端协议二维码登录：轮询扫码状态（800 过期 / 801 等待 / 802 待确认 / 803 成功 / 其余为风控或异常码）
  async checkQrLoginStatus(key) {
    const { body, statusCode, headers } = await httpFetch('https://interface.music.163.com/api/login/qrcode/client/login', {
      method: 'post',
      headers: {
        'User-Agent': WY_USER_AGENT,
        cookie: WY_PC_COOKIE,
        Referer: 'https://music.163.com',
        origin: 'https://music.163.com',
      },
      form: { type: 3, key },
    }).promise
    if (statusCode !== 200 || !body || typeof body !== 'object') {
      throw new Error(`检查扫码状态失败 (HTTP ${statusCode})`)
    }
    if (body.code === 803) {
      try {
        return {
          code: 803,
          cookie: mergeLoginCookies(WY_PC_COOKIE, headers),
          needNativeFallback: false,
          message: body.message || '登录成功',
        }
      } catch {
        return {
          code: 803,
          cookie: null,
          needNativeFallback: true,
          message: body.message || '登录成功',
        }
      }
    }
    return {
      code: body.code,
      nickname: body.nickname || '',
      message: body.message || '',
      cookie: null,
      needNativeFallback: false,
    }
  },

  // 在凭据到期前请求续期：PC 协议会话优先走 eapi/api，网页会话优先走 weapi，并在失败时自动回退。
  async refreshLogin(cookie) {
    const csrfToken = (cookie.match(/(?:^|;\s*)__csrf=([^;]*)/) || [])[1] || ''
    const isPcSession = /(?:^|;\s*)os=pc(?:;|$)/i.test(cookie)

    const tryEapi = async () => {
      const header = buildPcEapiHeader(cookie)
      const resp = await httpFetch('https://interfacepc.music.163.com/eapi/login/token/refresh', {
        method: 'post',
        headers: {
          'User-Agent': WY_DESKTOP_USER_AGENT,
          cookie: buildHeaderCookieString(header),
        },
        form: eapi('/api/login/token/refresh', { e_r: false, header }),
      }).promise
      return normalizeRefreshResult(cookie, resp, 'eapi')
    }

    const tryApi = async () => {
      const header = buildPcEapiHeader(cookie)
      const resp = await httpFetch('https://interface.music.163.com/api/login/token/refresh', {
        method: 'post',
        headers: {
          'User-Agent': WY_DESKTOP_USER_AGENT,
          cookie: buildHeaderCookieString(header),
        },
        form: { csrf_token: csrfToken },
      }).promise
      return normalizeRefreshResult(cookie, resp, 'api')
    }

    const tryWeapi = async () => {
      const resp = await httpFetch('https://music.163.com/weapi/login/token/refresh', {
        method: 'post',
        headers: {
          'User-Agent': WY_USER_AGENT,
          cookie,
          Referer: 'https://music.163.com',
          origin: 'https://music.163.com',
        },
        form: weapi({ csrf_token: csrfToken }),
      }).promise
      return normalizeRefreshResult(cookie, resp, 'weapi')
    }

    const strategies = isPcSession
      ? [
          { name: 'eapi', fn: tryEapi },
          { name: 'api', fn: tryApi },
          { name: 'weapi', fn: tryWeapi },
        ]
      : [
          { name: 'weapi', fn: tryWeapi },
          { name: 'eapi', fn: tryEapi },
          { name: 'api', fn: tryApi },
        ]
    const diags = []
    let lastError = null
    for (const strategy of strategies) {
      try {
        return await strategy.fn()
      } catch (err) {
        if (err?.code === 301) throw err
        diags.push(err?.diag || `${strategy.name}:err`)
        lastError = err
      }
    }
    const summary = diags.join(' / ')
    const finalErr = new Error(`续期未通过 (${summary})`)
    finalErr.code = lastError?.code
    finalErr.diagSummary = summary
    throw finalErr
  },

  // 网页登录验证可跳过 UID 缓存，避免把旧缓存误认为有效登录。
  async getUid(cookie, retryNum = 0, bypassCache = false, { silent = false } = {}) {
    if (!cookie) throw new Error('Cookie is required to get UID');
    const maxRetries = 3;
    const retryDelay = 200;

    try {
      const hashedCookie = toMD5(cookie);
      const cachedData = bypassCache ? null : await getWyUidCache(hashedCookie);
      if (cachedData) {
        setWyVipType(cachedData.vipType);
        return cachedData.uid;
      }

      const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
      const request = httpFetch('https://music.163.com/weapi/nuser/account/get', {
        method: 'post',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
          origin: 'https://music.163.com',
          Referer: 'https://music.163.com',
          cookie,
        },
        form: weapi({
          csrf_token: csrfToken || '',
        }),
      });
      const { body, statusCode } = await request.promise;

      if (statusCode !== 200 || body.code !== 200) throw new Error('获取UID失败');
      if (!body.account) {
        if (!silent) toast('登录已过期或Cookie无效', 'long');
        throw new Error('登录已过期或Cookie无效');
      }

      const uid = body.account.id;
      setWyVipType(body.account.vipType);
      await saveWyUidCache(hashedCookie, String(uid), body.account.vipType);
      return uid;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.getUid(cookie, retryNum + 1, bypassCache, { silent });
      } else {
        console.error('获取UID失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async likeSong(songId, like, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    const cookie = settingState.setting['common.wy_cookie'];
    if (!cookie) return Promise.reject(new Error('未设置Cookie'));

    const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
    const data = {
      trackId: songId,
      like,
      time: 3,
      alg: 'itembased',
      csrf_token: csrfToken || '',
    };

    const requestObj = httpFetch('https://music.163.com/weapi/song/like', {
      method: 'post',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
        origin: 'https://music.163.com',
        Referer: 'https://music.163.com',
        cookie,
      },
      form: weapi(data),
    });

    try {
      const { body, statusCode } = await requestObj.promise;
      if (statusCode !== 200 || body.code !== 200) {
        throw new Error((body && body.message) || '操作失败');
      }
      return body;
    } catch (error) {
      if (retryNum < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.likeSong(songId, like, retryNum + 1);
      } else {
        throw error;
      }
    }
  },

  async getLikedSongList(uid, cookie, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;

    try {
      const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
      const request = httpFetch('https://music.163.com/weapi/song/like/get', {
        method: 'post',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0',
          origin: 'https://music.163.com',
          Referer: 'https://music.163.com',
          cookie,
        },
        form: weapi({
          uid: String(uid), // 确保uid是字符串
          csrf_token: csrfToken || '',
        }),
      });
      const { body, statusCode } = await request.promise;
      if (statusCode !== 200 || body.code !== 200) throw new Error('获取喜欢列表歌曲失败');
      return body.ids || [];
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.getLikedSongList(uid, cookie, retryNum + 1);
      } else {
        console.error('获取喜欢列表歌曲失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async getUserPlaylists(uid, cookie, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    try {
      const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
      const requestObj = httpFetch('https://music.163.com/weapi/user/playlist', {
        method: 'post',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
          origin: 'https://music.163.com',
          Referer: `https://music.163.com/user/home?id=${uid}`,
          cookie,
        },
        form: weapi({
          uid,
          limit: 1000,
          offset: 0,
          includeVideo: true,
          csrf_token: csrfToken || '',
        }),
      });
      const { body } = await requestObj.promise;
      if (body.code !== 200) throw new Error('获取用户歌单失败');
      return body.playlist;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.getUserPlaylists(uid, cookie, retryNum + 1);
      } else {
        console.error('获取用户歌单失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async createPlaylist(name, privacy = '10', retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    try {
      const data = {
        name,
        privacy, // 0 普通歌单,默认 10 隐私歌单
        type: 'NORMAL',
      };
      const cookie = settingState.setting['common.wy_cookie'];
      const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
      const { body } = await httpFetch('https://music.163.com/weapi/playlist/create', {
        method: 'post',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
          origin: 'https://music.163.com',
          Referer: 'https://music.163.com',
          cookie,
        },
        form: weapi({ ...data, csrf_token: csrfToken || '' }),
      }).promise;
      if (body.code !== 200) throw new Error(body.message || '创建歌单失败');
      return body.playlist;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.createPlaylist(name, privacy, retryNum + 1);
      } else {
        console.error('创建歌单失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async deletePlaylist(id, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    try {
      const data = {
        ids: '[' + id + ']',
      };
      const cookie = settingState.setting['common.wy_cookie'];
      const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
      const { body } = await httpFetch('https://music.163.com/weapi/playlist/remove', {
        method: 'post',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
          origin: 'https://music.163.com',
          Referer: 'https://music.163.com',
          cookie,
        },
        form: weapi({ ...data, csrf_token: csrfToken || '' }),
      }).promise;
      if (body.code !== 200) throw new Error(body.message || '删除歌单失败');
      return body;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.deletePlaylist(id, retryNum + 1);
      } else {
        console.error('删除歌单失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async updatePlaylist(id, name, desc = '', retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    try {
      const data = {
        '/api/playlist/desc/update': `{"id":${id},"desc":"${desc}"}`,
        '/api/playlist/update/name': `{"id":${id},"name":"${name}"}`,
      };
      const cookie = settingState.setting['common.wy_cookie'];
      const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
      const { body } = await httpFetch('https://music.163.com/weapi/batch', {
        method: 'post',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36 Edg/108.0.1462.54',
          origin: 'https://music.163.com',
          Referer: 'https://music.163.com',
          cookie,
        },
        form: weapi({ ...data, csrf_token: csrfToken || '' }),
      }).promise;
      if (body.code !== 200) throw new Error(body.message || '编辑歌单失败');
      return body;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.updatePlaylist(id, name, desc, retryNum + 1);
      } else {
        console.error('编辑歌单失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async manipulatePlaylistTracks(op, pid, tracks, retryNum = 0) {
    const maxRetries = 3
    const retryDelay = 200

    const trackIds = Array.isArray(tracks) ? tracks.map(String) : [String(tracks)]
    const data = {
      op, // 'add' or 'del'
      pid,
      trackIds: JSON.stringify(trackIds),
      imme: 'true',
    }
    const cookie = settingState.setting['common.wy_cookie']

    const doRequest = (requestData) => {
      return httpFetch('https://music.163.com/weapi/playlist/manipulate/tracks', {
        method: 'post',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
          origin: 'https://music.163.com',
          Referer: 'https://music.163.com',
          cookie,
        },
        form: weapi(requestData),
      }).promise
    }

    try {
      const { body } = await doRequest(data).catch(error => {
        // 网易云返回512代码时，表示歌曲已存在，此时重发一次请求（将歌曲id发两次）可以解决这个问题
        if (error.body && error.body.code === 512) {
          const doubleTrackIdsData = { ...data, trackIds: JSON.stringify([...trackIds, ...trackIds]) }
          return doRequest(doubleTrackIdsData)
        }
        throw error
      })

      if (body.code !== 200 && body.code !== 201) throw new Error(body.message || '操作失败')
      return body
    } catch (error) {
      console.error(`歌曲操作失败 (尝试 ${retryNum + 1}/${maxRetries}):`, error)
      if (retryNum < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay))
        return this.manipulatePlaylistTracks(op, pid, tracks, retryNum + 1)
      } else {
        console.error('歌曲操作失败 (已达最大重试次数)', error)
        throw error
      }
    }
  },

  /**
   * 获取关注的歌手列表
   * @param {number} limit
   * @param {number} offset
   */
  async getSublist(limit = 100, offset = 0, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    try {
      const requestObj = httpFetch('https://music.163.com/weapi/artist/sublist', {
        method: 'post',
        form: weapi({
          limit,
          offset,
          total: true,
        }),
      });
      const { body } = await requestObj.promise;
      if (body.code !== 200) throw new Error('获取关注歌手列表失败');
      return body.data;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.getSublist(limit, offset, retryNum + 1);
      } else {
        console.error('获取关注歌手列表失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  async getSubAlbumList(limit = 100, offset = 0, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    try {
      const requestObj = httpFetch('https://music.163.com/weapi/album/sublist', {
        method: 'post',
        form: weapi({
          limit,
          offset,
          total: true,
        }),
      });
      const { body } = await requestObj.promise;
      if (body.code !== 200) throw new Error('获取收藏专辑列表失败');
      return body.data;
    } catch (error) {
      if (retryNum < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.getSubAlbumList(limit, offset, retryNum + 1);
      } else {
        console.error('获取收藏专辑列表失败 (重试次数已达上限)', error);
        throw error;
      }
    }
  },

  /**
   * 获取所有关注的歌手（自动分页）
   */
  async getAllSublist() {
    let allArtists = [];
    let offset = 0;
    const limit = 100;
    while (true) {
      const artists = await this.getSublist(limit, offset);
      allArtists = allArtists.concat(artists);
      if (artists.length < limit) break;
      offset += limit;
    }
    return allArtists;
  },

  /**
   * 获取所有收藏的专辑（自动分页）
   */
  async getAllSubAlbumList() {
    let allAlbums = [];
    let offset = 0;
    const limit = 100;
    while (true) {
      const albums = await this.getSubAlbumList(limit, offset);
      allAlbums = allAlbums.concat(albums);
      if (albums.length < limit) break;
      offset += limit;
    }
    return allAlbums;
  },

  /**
   * 关注/取消关注歌手
   * @param {string} id 歌手ID
   * @param {boolean} isFollow true为关注, false为取消关注
   */
  async followSinger(id, isFollow, retryNum = 0) {
    const maxRetries = 3
    const retryDelay = 200
    const cookie = settingState.setting['common.wy_cookie']
    if (!cookie) return Promise.reject(new Error('未设置Cookie'))

    const action = isFollow ? 'sub' : 'unsub'
    const requestObj = httpFetch(`https://music.163.com/weapi/artist/${action}`, {
      method: 'post',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
        origin: 'https://music.163.com',
        Referer: 'https://music.163.com',
        cookie,
      },
      form: weapi({
        artistId: id,
        artistIds: `['${id}']`,
      }),
    })

    try {
      const { body, statusCode } = await requestObj.promise
      if (statusCode !== 200 || body.code !== 200) {
        throw new Error((body && body.message) || '操作失败')
      }
      return body
    } catch (error) {
      if (retryNum < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay))
        return this.followSinger(id, isFollow, retryNum + 1)
      } else {
        throw error
      }
    }
  },

  async subAlbum(id, isSub, retryNum = 0) {
    const maxRetries = 3
    const retryDelay = 200
    const cookie = settingState.setting['common.wy_cookie'];
    if (!cookie) return Promise.reject(new Error('未设置Cookie'));

    const action = isSub ? 'sub' : 'unsub';
    const requestObj = httpFetch(`https://music.163.com/weapi/album/${action}`, {
      method: 'post',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
        origin: 'https://music.163.com',
        Referer: 'https://music.163.com',
        cookie,
      },
      form: weapi({
        id,
      }),
    });

    try {
      const { body, statusCode } = await requestObj.promise;
      if (statusCode !== 200 || body.code !== 200) {
        throw new Error((body && body.message) || '操作失败');
      }
      return body;
    } catch (error) {
      if (retryNum < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.subAlbum(id, isSub, retryNum + 1);
      } else {
        throw error;
      }
    }
  },


  async subPlaylist(id, isSub, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 200;
    const cookie = settingState.setting['common.wy_cookie'];
    if (!cookie) return Promise.reject(new Error('未设置Cookie'));

    const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
    const action = isSub ? 'subscribe' : 'unsubscribe';
    const requestObj = httpFetch(`https://music.163.com/weapi/playlist/${action}`, {
      method: 'post',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
        origin: 'https://music.163.com',
        Referer: 'https://music.163.com',
        cookie,
      },
      form: weapi({
        id,
        csrf_token: csrfToken || '',
      }),
    });

    try {
      const { body, statusCode } = await requestObj.promise;
      if (statusCode !== 200 || body.code !== 200) {
        throw new Error((body && body.message) || '操作失败');
      }
      return body;
    } catch (error) {
      if (retryNum < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.subPlaylist(id, isSub, retryNum + 1);
      } else {
        throw error;
      }
    }
  },

  async scrobble(songId, sourceId, duration, retryNum = 0) {
    const maxRetries = 3;
    const retryDelay = 500;

    const cookie = settingState.setting['common.wy_cookie'];
    if (!cookie) return Promise.reject(new Error('未设置Cookie'));
    const csrfToken = (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1];
    const payload = {
      logs: JSON.stringify([{
        action: 'play',
        json: {
          id: songId,
          download: 0,
          type: 'song',
          sourceId: String(sourceId), // 歌单或专辑 id
          time: Math.floor(duration), // 播放时长（秒）
          end: 'playend',
          wifi: 0,
        },
      }]),
    }

    const requestObj = httpFetch('https://music.163.com/weapi/feedback/weblog', {
      method: 'post',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Edg/108.0.1462.54',
        origin: 'https://music.163.com',
        Referer: 'https://music.163.com',
        cookie,
      },
      form: weapi({
        ...payload,
        csrf_token: csrfToken || '',
      }),
    })

    try {
      const { body, statusCode } = await requestObj.promise;
      if (statusCode !== 200 || body.code !== 200) {
        throw new Error((body && body.message) || '歌曲打点失败');
      }
      console.log('歌曲打点成功:', songId);
      return body;
    } catch (error) {
      console.error(`歌曲打点失败 (尝试 ${retryNum + 1}/${maxRetries}):`, error);
      if (retryNum < maxRetries - 1) {
        await new Promise(resolve => setTimeout(resolve, retryDelay));
        return this.scrobble(songId, sourceId, duration, retryNum + 1);
      } else {
        console.error('歌曲打点失败 (已达最大重试次数)', error);
        throw error;
      }
    }
  },
}
