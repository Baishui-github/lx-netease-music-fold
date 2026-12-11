const fs = require('node:fs')
const path = require('node:path')

const MARKER = '// [Fork] LXN media resumption v1'

const replaceExact = (source, anchor, replacement, label) => {
  const parts = source.split(anchor)
  if (parts.length !== 2) {
    throw new Error(`Media resume patch anchor mismatch (${label}): found ${parts.length - 1} occurrences`)
  }
  return parts[0] + replacement + parts[1]
}

const patchHeadlessJsTaskService = (source) => {
  if (source.includes(MARKER)) return source
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  let text = source.replace(/\r\n/g, '\n')

  text = replaceExact(
    text,
    'import android.app.Service;',
    `${MARKER}\nimport androidx.media.MediaBrowserServiceCompat;`,
    'HeadlessJsTaskService import'
  )

  text = replaceExact(
    text,
    'public abstract class HeadlessJsTaskService extends Service implements HeadlessJsTaskEventListener {',
    'public abstract class HeadlessJsTaskService extends MediaBrowserServiceCompat implements HeadlessJsTaskEventListener {',
    'HeadlessJsTaskService extends'
  )

  text = replaceExact(
    text,
    '  @Override\n  public @Nullable IBinder onBind(Intent intent) {\n    return null;\n  }',
    '  @Override\n  public @Nullable IBinder onBind(Intent intent) {\n    return super.onBind(intent);\n  }',
    'HeadlessJsTaskService onBind'
  )

  text = replaceExact(
    text,
    '      reactInstanceManager.createReactContextInBackground();',
    '      if (!reactInstanceManager.hasStartedCreatingInitialContext()) {\n        reactInstanceManager.createReactContextInBackground();\n      }',
    'HeadlessJsTaskService createReactContextInBackground'
  )

  return text.replace(/\n/g, eol)
}

const patchMetadataManager = (source) => {
  if (source.includes(MARKER)) return source
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  let text = source.replace(/\r\n/g, '\n')

  text = replaceExact(
    text,
    'import android.app.NotificationManager;',
    `${MARKER}\nimport android.app.Notification;\nimport android.app.NotificationManager;\nimport android.content.SharedPreferences;`,
    'MetadataManager imports'
  )

  text = replaceExact(
    text,
    '    private final MusicService service;',
    `    public static final String RESUME_PREFS = "LxMediaResumePrefs";
    public static final String KEY_TITLE = "title";
    public static final String KEY_ARTIST = "artist";
    public static final String KEY_ALBUM = "album";
    public static final String KEY_ARTWORK_URI = "artworkUri";
    private static final long BASE_RESUME_ACTIONS =
            PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
            | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
            | PlaybackStateCompat.ACTION_STOP;

    private final MusicService service;`,
    'MetadataManager constants'
  )

  text = replaceExact(
    text,
    '        // Make it visible in the lockscreen\n        builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);\n    }',
    `        // Make it visible in the lockscreen
        builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);

        initResumeSessionState();
    }

    private void initResumeSessionState() {
        actions = BASE_RESUME_ACTIONS;
        SharedPreferences prefs = service.getApplicationContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE);
        String cachedTitle = prefs.getString(KEY_TITLE, null);
        String cachedArtist = prefs.getString(KEY_ARTIST, null);
        String cachedAlbum = prefs.getString(KEY_ALBUM, null);
        String cachedArtwork = prefs.getString(KEY_ARTWORK_URI, null);

        if (cachedTitle != null && !cachedTitle.trim().isEmpty()) {
            MediaMetadataCompat.Builder meta = new MediaMetadataCompat.Builder();
            meta.putString(METADATA_KEY_TITLE, cachedTitle);
            if (cachedArtist != null) meta.putString(METADATA_KEY_ARTIST, cachedArtist);
            if (cachedAlbum != null) meta.putString(METADATA_KEY_ALBUM, cachedAlbum);
            if (cachedArtwork != null && !cachedArtwork.trim().isEmpty()) {
                meta.putString(METADATA_KEY_ALBUM_ART_URI, cachedArtwork);
            }
            session.setMetadata(meta.build());
            builder.setContentTitle(cachedTitle);
            if (cachedArtist != null) builder.setContentText(cachedArtist);
        }

        PlaybackStateCompat.Builder pb = new PlaybackStateCompat.Builder();
        pb.setActions(BASE_RESUME_ACTIONS);
        pb.setState(PlaybackStateCompat.STATE_PAUSED, 0, 0f);
        session.setPlaybackState(pb.build());
    }

    private void saveResumeMetadata(@Nullable String title, @Nullable String artist, @Nullable String album, @Nullable String artworkUri) {
        if (title == null || title.trim().isEmpty() || "Unknow".equals(title)) return;
        SharedPreferences prefs = service.getApplicationContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        editor.putString(KEY_TITLE, title);
        if (artist != null) editor.putString(KEY_ARTIST, artist);
        if (album != null) editor.putString(KEY_ALBUM, album);
        if (artworkUri != null && !artworkUri.trim().isEmpty()) {
            editor.putString(KEY_ARTWORK_URI, artworkUri);
        }
        editor.apply();
    }

    public Notification buildColdStartNotification() {
        SharedPreferences prefs = service.getApplicationContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE);
        String title = prefs.getString(KEY_TITLE, "LX-N Music");
        String artist = prefs.getString(KEY_ARTIST, "正在恢复播放...");
        builder.setContentTitle(title);
        builder.setContentText(artist);
        MediaStyle style = new MediaStyle();
        style.setMediaSession(session.getSessionToken());
        builder.setStyle(style);
        return builder.build();
    }

    public void enterColdStartBuffering() {
        PlaybackStateCompat.Builder pb = new PlaybackStateCompat.Builder();
        pb.setActions(actions != 0 ? (actions | PlaybackStateCompat.ACTION_PLAY_PAUSE) : BASE_RESUME_ACTIONS);
        pb.setState(PlaybackStateCompat.STATE_BUFFERING, PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, 1.0f);
        session.setPlaybackState(pb.build());
        if (!session.isActive()) {
            session.setActive(true);
        }
        service.startForeground(1, buildColdStartNotification());
    }

    public void exitColdStartBufferingIfIdle() {
        ExoPlayback playback = manager.getPlayback();
        if (playback != null && Utils.isPlaying(playback.getState())) return;
        PlaybackStateCompat.Builder pb = new PlaybackStateCompat.Builder();
        pb.setActions(actions != 0 ? (actions | PlaybackStateCompat.ACTION_PLAY_PAUSE) : BASE_RESUME_ACTIONS);
        pb.setState(PlaybackStateCompat.STATE_PAUSED, 0, 0f);
        session.setPlaybackState(pb.build());
    }`,
    'MetadataManager constructor end'
  )

  text = replaceExact(
    text,
    '        session.setMetadata(metadata.build());\n\n        updatePlayback(isPlaying);',
    `        session.setMetadata(metadata.build());
        if (track.artwork != null) {
            SharedPreferences prefs = service.getApplicationContext().getSharedPreferences(RESUME_PREFS, Context.MODE_PRIVATE);
            SharedPreferences.Editor editor = prefs.edit();
            editor.putString(KEY_ARTWORK_URI, track.artwork.toString());
            if (!prefs.contains(KEY_TITLE) && track.title != null && !track.title.trim().isEmpty()) {
                editor.putString(KEY_TITLE, track.title);
                if (track.artist != null) editor.putString(KEY_ARTIST, track.artist);
                if (track.album != null) editor.putString(KEY_ALBUM, track.album);
            }
            editor.apply();
        }

        updatePlayback(isPlaying);`,
    'MetadataManager updateMetadata persist'
  )

  text = replaceExact(
    text,
    '      session.setMetadata(metadata.build());\n      updatePlaybackState(playback);',
    `      session.setMetadata(metadata.build());
      saveResumeMetadata(title, artist, album, prevArtwork != null ? prevArtwork.toString() : null);
      updatePlaybackState(playback);`,
    'MetadataManager updateNowPlayingTitles persist'
  )

  text = replaceExact(
    text,
    '        pb.setActions(actions);\n        pb.setState(playback.getState(), playback.getPosition(), playback.getRate());',
    `        pb.setActions(actions | PlaybackStateCompat.ACTION_PLAY_PAUSE);
        int state = playback.getState();
        if (service.isColdStartInProgress()) {
            if (Utils.isPlayingState(state)) {
                service.clearColdStartInProgress();
            } else if (Utils.isStopped(state) || state == PlaybackStateCompat.STATE_PAUSED) {
                state = PlaybackStateCompat.STATE_BUFFERING;
            }
        }
        pb.setState(state, playback.getPosition(), playback.getRate());`,
    'MetadataManager updatePlaybackState'
  )

  return text.replace(/\n/g, eol)
}

const patchMusicService = (source) => {
  if (source.includes(MARKER)) return source
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  let text = source.replace(/\r\n/g, '\n')

  text = replaceExact(
    text,
    `import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;
import androidx.localbroadcastmanager.content.LocalBroadcastManager;
import androidx.media.session.MediaButtonReceiver;
import androidx.media3.common.util.UnstableApi;

import com.facebook.react.ReactInstanceManager;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.ReactContext;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;

import javax.annotation.Nullable;`,
    `${MARKER}
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.support.v4.media.MediaBrowserCompat;
import android.support.v4.media.MediaDescriptionCompat;
import android.util.Log;
import android.view.KeyEvent;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.localbroadcastmanager.content.LocalBroadcastManager;
import androidx.media.session.MediaButtonReceiver;
import androidx.media3.common.util.UnstableApi;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.jstasks.HeadlessJsTaskConfig;
import com.guichaguri.trackplayer.module.MusicEvents;
import com.guichaguri.trackplayer.service.metadata.MetadataManager;

import java.util.Collections;
import java.util.List;

import javax.annotation.Nullable;`,
    'MusicService imports'
  )

  text = replaceExact(
    text,
    `    MusicManager manager;
    Handler handler;`,
    `    private static final String RESUME_ROOT_ID = "lx_recent_root";
    private static final String BROWSE_ROOT_ID = "lx_browse_root";
    private static final String RESUME_MEDIA_ID = "lx_last_played";
    private static final String ACTION_COLD_WAKE = "com.lxnetease.music.mobile.action.COLD_WAKE";
    private static final long COLD_START_TTL_MS = 30_000L;
    private static final long COLD_START_TIMEOUT_MS = 18_000L;
    private static final long COLD_START_DEDUP_MS = 1_500L;

    private static volatile MusicService activeInstance = null;

    MusicManager manager;
    Handler handler;
    private volatile boolean jsPlaybackReady = false;
    private volatile String pendingColdStartEvent = null;
    private volatile long pendingColdStartAtMs = 0L;
    private volatile boolean coldStartInProgress = false;
    private boolean headlessTaskRequested = false;

    private final Runnable coldStartTimeoutRunnable = () -> {
        if (coldStartInProgress) {
            coldStartInProgress = false;
            pendingColdStartEvent = null;
            if (manager != null) {
                manager.getMetadata().exitColdStartBufferingIfIdle();
            }
        }
    };

    public static String consumePendingColdStartEventStatic() {
        MusicService service = activeInstance;
        if (service == null) return null;
        return service.consumePendingColdStartEvent();
    }

    public static void markJsPlaybackNotReadyStatic() {
        MusicService service = activeInstance;
        if (service != null) {
            service.setJsPlaybackReady(false);
        }
    }

    private void ensureManager() {
        if (handler == null) {
            handler = new Handler(Looper.getMainLooper());
        }
        if (manager == null) {
            manager = new MusicManager(this);
            if (getSessionToken() == null) {
                setSessionToken(manager.getMetadata().getSession().getSessionToken());
            }
        }
    }

    public boolean isJsPlaybackReady() {
        return jsPlaybackReady;
    }

    public void setJsPlaybackReady(boolean ready) {
        jsPlaybackReady = ready;
        if (!ready) {
            headlessTaskRequested = false;
        }
    }

    public boolean isColdStartInProgress() {
        return coldStartInProgress;
    }

    public void clearColdStartInProgress() {
        coldStartInProgress = false;
        if (handler != null) {
            handler.removeCallbacks(coldStartTimeoutRunnable);
        }
    }

    public String consumePendingColdStartEvent() {
        jsPlaybackReady = true;
        String event = pendingColdStartEvent;
        long atMs = pendingColdStartAtMs;
        pendingColdStartEvent = null;
        pendingColdStartAtMs = 0L;
        if (event != null && (SystemClock.elapsedRealtime() - atMs) <= COLD_START_TTL_MS) {
            return event;
        }
        clearColdStartInProgress();
        return null;
    }

    public void handleColdStartMediaCommand(String event) {
        ensureManager();
        long now = SystemClock.elapsedRealtime();
        if (coldStartInProgress && event.equals(pendingColdStartEvent) && (now - pendingColdStartAtMs) < COLD_START_DEDUP_MS) {
            return;
        }
        pendingColdStartEvent = event;
        pendingColdStartAtMs = now;
        coldStartInProgress = true;

        try {
            Intent wakeIntent = new Intent(this, MusicService.class);
            wakeIntent.setAction(ACTION_COLD_WAKE);
            ContextCompat.startForegroundService(this, wakeIntent);
        } catch (Exception e) {
            Log.w(Utils.LOG, "Cold wake startForegroundService fallback: " + e.getMessage());
        }

        manager.getMetadata().enterColdStartBuffering();

        if (handler != null) {
            handler.removeCallbacks(coldStartTimeoutRunnable);
            handler.postDelayed(coldStartTimeoutRunnable, COLD_START_TIMEOUT_MS);
        }

        UiThreadUtil.runOnUiThread(() -> {
            if (!headlessTaskRequested) {
                headlessTaskRequested = true;
                HeadlessJsTaskConfig config = getTaskConfig(null);
                if (config != null) {
                    startTask(config);
                }
            }
        });
    }

    private String mapColdStartKeyEvent(@Nullable KeyEvent keyEvent) {
        if (keyEvent == null) return null;
        switch (keyEvent.getKeyCode()) {
            case KeyEvent.KEYCODE_MEDIA_PLAY:
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
                return MusicEvents.BUTTON_PLAY;
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                return MusicEvents.BUTTON_SKIP_NEXT;
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                return MusicEvents.BUTTON_SKIP_PREVIOUS;
            default:
                return null;
        }
    }

    @Nullable
    @Override
    public BrowserRoot onGetRoot(@NonNull String clientPackageName, int clientUid, @Nullable Bundle rootHints) {
        ensureManager();
        boolean isRecent = rootHints != null && rootHints.getBoolean(BrowserRoot.EXTRA_RECENT, false);
        Bundle extras = new Bundle();
        if (isRecent) {
            extras.putBoolean(BrowserRoot.EXTRA_RECENT, true);
            return new BrowserRoot(RESUME_ROOT_ID, extras);
        }
        return new BrowserRoot(BROWSE_ROOT_ID, extras);
    }

    @Override
    public void onLoadChildren(@NonNull String parentId, @NonNull Result<List<MediaBrowserCompat.MediaItem>> result) {
        SharedPreferences prefs = getApplicationContext().getSharedPreferences(MetadataManager.RESUME_PREFS, Context.MODE_PRIVATE);
        String title = prefs.getString(MetadataManager.KEY_TITLE, null);
        String artist = prefs.getString(MetadataManager.KEY_ARTIST, null);
        String artworkUri = prefs.getString(MetadataManager.KEY_ARTWORK_URI, null);

        if (title == null || title.trim().isEmpty()) {
            title = "LX-N Music";
        }
        if (artist == null || artist.trim().isEmpty()) {
            artist = "点击恢复播放";
        }

        MediaDescriptionCompat.Builder desc = new MediaDescriptionCompat.Builder()
                .setMediaId(RESUME_MEDIA_ID)
                .setTitle(title)
                .setSubtitle(artist);
        if (artworkUri != null && !artworkUri.trim().isEmpty()) {
            try {
                desc.setIconUri(Uri.parse(artworkUri));
            } catch (Exception ignored) {}
        }

        MediaBrowserCompat.MediaItem item = new MediaBrowserCompat.MediaItem(
                desc.build(),
                MediaBrowserCompat.MediaItem.FLAG_PLAYABLE
        );
        result.sendResult(Collections.singletonList(item));
    }`,
    'MusicService fields and helpers'
  )

  text = replaceExact(
    text,
    `    public void destroy() {
        if(handler != null) {
            handler.removeMessages(0);
            handler = null;
        }

        if(manager != null) {
            manager.destroy();
            manager = null;
        }
    }`,
    `    public void destroy() {
        clearColdStartInProgress();
        pendingColdStartEvent = null;
        headlessTaskRequested = false;

        if(handler != null) {
            handler.removeCallbacksAndMessages(null);
            handler = null;
        }

        if(manager != null) {
            manager.destroy();
            manager = null;
        }
    }`,
    'MusicService destroy'
  )

  text = replaceExact(
    text,
    `    private void onStartForeground() {
        boolean serviceForeground = false;

        if(manager != null) {
            // The session is only active when the service is on foreground
            serviceForeground = manager.getMetadata().getSession().isActive();
        }

        if(!serviceForeground) {
            ReactInstanceManager reactInstanceManager = getReactNativeHost().getReactInstanceManager();
            ReactContext reactContext = reactInstanceManager.getCurrentReactContext();

            // Checks whether there is a React activity
            if(reactContext == null || !reactContext.hasCurrentActivity()) {
                String channel = Utils.getNotificationChannel(this);

                // Sets the service to foreground with an empty notification
                startForeground(1, new NotificationCompat.Builder(this, channel).build());
                // Stops the service right after
                stopSelf();
            }
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        if(Utils.CONNECT_INTENT.equals(intent.getAction())) {
            return new MusicBinder(this, manager);
        }

        return super.onBind(intent);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if(intent != null && Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) {
            // Check if the app is on background, then starts a foreground service and then ends it right after
            onStartForeground();

            if(manager != null) {
                MediaButtonReceiver.handleIntent(manager.getMetadata().getSession(), intent);
            }

            return START_NOT_STICKY;
        }

        manager = new MusicManager(this);
        handler = new Handler();

        super.onStartCommand(intent, flags, startId);
        return START_NOT_STICKY;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        String channel = Utils.getNotificationChannel(this);
        startForeground(1, new NotificationCompat.Builder(this, channel).build());
    }

    @Override
    public void onDestroy() {
        super.onDestroy();

        destroy();
        stopForeground(true);
    }`,
    `    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        if (intent != null && Utils.CONNECT_INTENT.equals(intent.getAction())) {
            ensureManager();
            return new MusicBinder(this, manager);
        }

        return super.onBind(intent);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureManager();

        if (intent != null && ACTION_COLD_WAKE.equals(intent.getAction())) {
            startForeground(1, manager.getMetadata().buildColdStartNotification());
            return START_NOT_STICKY;
        }

        if (intent != null && Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) {
            // Satisfy startForegroundService() contract immediately on Android 8+.
            if (!manager.getMetadata().getSession().isActive()) {
                startForeground(1, manager.getMetadata().buildColdStartNotification());
            }

            KeyEvent keyEvent = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
            if (!jsPlaybackReady) {
                String coldEvent = mapColdStartKeyEvent(keyEvent);
                if (coldEvent != null) {
                    handleColdStartMediaCommand(coldEvent);
                } else if (!coldStartInProgress && !manager.getMetadata().getSession().isActive()) {
                    stopForeground(true);
                    stopSelf();
                }
                return START_NOT_STICKY;
            }

            MediaButtonReceiver.handleIntent(manager.getMetadata().getSession(), intent);
            return START_NOT_STICKY;
        }

        if (!headlessTaskRequested) {
            headlessTaskRequested = true;
            super.onStartCommand(intent, flags, startId);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        ensureManager();
    }

    @Override
    public void onDestroy() {
        super.onDestroy();

        if (activeInstance == this) {
            activeInstance = null;
        }
        jsPlaybackReady = false;
        destroy();
        stopForeground(true);
    }`,
    'MusicService lifecycle methods'
  )

  return text.replace(/\n/g, eol)
}

const patchButtonEvents = (source) => {
  if (source.includes(MARKER)) return source
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  let text = source.replace(/\r\n/g, '\n')

  text = replaceExact(
    text,
    `    @Override
    public void onPlay() {
        service.emit(MusicEvents.BUTTON_PLAY, null);
    }

    @Override
    public void onPause() {
        service.emit(MusicEvents.BUTTON_PAUSE, null);
    }

    @Override
    public void onStop() {
        service.emit(MusicEvents.BUTTON_STOP, null);
    }


    @Override
    public void onPlayFromMediaId(String mediaId, Bundle extras) {
        Bundle bundle = new Bundle();
        bundle.putString("id", mediaId);
        service.emit(MusicEvents.BUTTON_PLAY_FROM_ID, bundle);
    }`,
    `    ${MARKER}
    @Override
    public void onPlay() {
        if (!service.isJsPlaybackReady()) {
            service.handleColdStartMediaCommand(MusicEvents.BUTTON_PLAY);
            return;
        }
        service.emit(MusicEvents.BUTTON_PLAY, null);
    }

    @Override
    public void onPause() {
        service.clearColdStartInProgress();
        if (!service.isJsPlaybackReady()) {
            return;
        }
        service.emit(MusicEvents.BUTTON_PAUSE, null);
    }

    @Override
    public void onStop() {
        service.clearColdStartInProgress();
        if (!service.isJsPlaybackReady()) {
            service.stopForeground(true);
            service.stopSelf();
            return;
        }
        service.emit(MusicEvents.BUTTON_STOP, null);
    }

    @Override
    public void onPlayFromMediaId(String mediaId, Bundle extras) {
        if (!service.isJsPlaybackReady()) {
            service.handleColdStartMediaCommand(MusicEvents.BUTTON_PLAY);
            return;
        }
        Bundle bundle = new Bundle();
        bundle.putString("id", mediaId);
        service.emit(MusicEvents.BUTTON_PLAY_FROM_ID, bundle);
    }`,
    'ButtonEvents play/pause/stop'
  )

  text = replaceExact(
    text,
    `    @Override
    public void onSkipToPrevious() {
        service.emit(MusicEvents.BUTTON_SKIP_PREVIOUS, null);
    }

    @Override
    public void onSkipToNext() {
        service.emit(MusicEvents.BUTTON_SKIP_NEXT, null);
    }`,
    `    @Override
    public void onSkipToPrevious() {
        if (!service.isJsPlaybackReady()) {
            service.handleColdStartMediaCommand(MusicEvents.BUTTON_SKIP_PREVIOUS);
            return;
        }
        service.emit(MusicEvents.BUTTON_SKIP_PREVIOUS, null);
    }

    @Override
    public void onSkipToNext() {
        if (!service.isJsPlaybackReady()) {
            service.handleColdStartMediaCommand(MusicEvents.BUTTON_SKIP_NEXT);
            return;
        }
        service.emit(MusicEvents.BUTTON_SKIP_NEXT, null);
    }`,
    'ButtonEvents prev/next'
  )

  return text.replace(/\n/g, eol)
}

const patchMusicModule = (source) => {
  if (source.includes(MARKER)) return source
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  let text = source.replace(/\r\n/g, '\n')

  text = replaceExact(
    text,
    `        if(eventHandler != null) {
            LocalBroadcastManager manager = LocalBroadcastManager.getInstance(context);

            manager.unregisterReceiver(eventHandler);
            eventHandler = null;
        }`,
    `        ${MARKER}
        MusicService.markJsPlaybackNotReadyStatic();
        if(eventHandler != null) {
            LocalBroadcastManager manager = LocalBroadcastManager.getInstance(context);

            manager.unregisterReceiver(eventHandler);
            eventHandler = null;
        }`,
    'MusicModule onCatalystInstanceDestroy'
  )

  text = replaceExact(
    text,
    '    @ReactMethod\n    public void setupPlayer(ReadableMap data, final Promise promise) {',
    `    @ReactMethod
    public void consumePendingColdStartEvent(final Promise promise) {
        promise.resolve(MusicService.consumePendingColdStartEventStatic());
    }

    @ReactMethod
    public void setupPlayer(ReadableMap data, final Promise promise) {`,
    'MusicModule consumePendingColdStartEvent'
  )

  return text.replace(/\n/g, eol)
}

const patchRoot = (rootDir) => {
  const files = [
    ['service/HeadlessJsTaskService.java', patchHeadlessJsTaskService],
    ['service/metadata/MetadataManager.java', patchMetadataManager],
    ['service/MusicService.java', patchMusicService],
    ['service/metadata/ButtonEvents.java', patchButtonEvents],
    ['module/MusicModule.java', patchMusicModule],
  ]

  // Validate every anchor before writing any file.
  const updates = files.map(([rel, fn]) => {
    const target = path.join(rootDir, rel)
    const original = fs.readFileSync(target, 'utf8')
    const patched = fn(original)
    return { target, original, patched }
  })

  for (const { target, original, patched } of updates) {
    if (patched !== original) {
      fs.writeFileSync(target, patched, 'utf8')
    }
  }
  console.log('Media resumption patch applied.')
}

const apply = () => {
  const rootDir = path.join(
    __dirname,
    'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer'
  )
  patchRoot(rootDir)
}

if (require.main === module) apply()
module.exports = { patchRoot }
