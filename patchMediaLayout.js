const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/metadata/MetadataManager.java');

try {
    let buf = fs.readFileSync(file);
    let str = buf.toString('utf8');

    if (str.includes('ACTION_REWIND') && str.includes('ACTION_SKIP_TO_PREVIOUS')) {
        // We aim to swap:
        // addAction(previousAction, PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS, compact);
        // addAction(rewindAction, PlaybackStateCompat.ACTION_REWIND, compact);

        // With regex to handle any newline (\r, \n, \r\n), any spaces
        let regex = /(addAction\(previousAction,\s*PlaybackStateCompat\.ACTION_SKIP_TO_PREVIOUS,\s*compact\);)([\s\r\n]*)(addAction\(rewindAction,\s*PlaybackStateCompat\.ACTION_REWIND,\s*compact\);)/g;

        if (regex.test(str)) {
            console.log('Found the lines to swap. Doing replacement...');
            str = str.replace(regex, "$3$2$1");
            fs.writeFileSync(file, str, 'utf8');
            console.log('Successfully swapped REWIND and SKIP_TO_PREVIOUS lines in java file.');
        } else {
            console.log('Regex did not match. Let me check if they are already swapped.');
            let regexSwapped = /(addAction\(rewindAction,\s*PlaybackStateCompat\.ACTION_REWIND,\s*compact\);)([\s\r\n]*)(addAction\(previousAction,\s*PlaybackStateCompat\.ACTION_SKIP_TO_PREVIOUS,\s*compact\);)/g;
            if (regexSwapped.test(str)) {
                console.log('They are ALREADY swapped!');
            } else {
                console.log('Could not find the lines at all. Here is a snippet around addAction:');
                let index = str.indexOf('addAction(');
                console.log(str.substring(index - 50, index + 300));
            }
        }
    } else {
        console.log('File does not contain expected ACTION strings.');
    }

    if (!str.includes('setShowWhen(false)')) {
        let target = 'builder = new NotificationCompat.Builder(service, channel);';
        if (str.includes(target)) {
            str = str.replace(target, 'builder = new NotificationCompat.Builder(service, channel).setShowWhen(false).setColorized(false);');
            console.log('Successfully removed timestamp from notification.');
            fs.writeFileSync(file, str, 'utf8');
        } else {
            let fallback = 'builder.setSmallIcon(R.drawable.play);';
            if (str.includes(fallback)) {
                str = str.replace(fallback, fallback + '\\n        builder.setShowWhen(false);\\n        builder.setColorized(false);');
                console.log('Patched via fallback setSmallIcon to remove timestamp');
                fs.writeFileSync(file, str, 'utf8');
            }
        }
    } else {
        console.log('Timestamp already removed!');
    }

    if (str.includes('setColorized(true)')) {
        str = str.replace(/setColorized\(true\)/g, 'setColorized(false)');
        console.log('Disabled media notification colorization.');
        fs.writeFileSync(file, str, 'utf8');
    }

    if (!str.includes('setColorized(false)')) {
        let showWhenTarget = 'setShowWhen(false);';
        if (str.includes(showWhenTarget)) {
            str = str.replace(showWhenTarget, 'setShowWhen(false).setColorized(false);');
            console.log('Successfully disabled media notification colorization.');
            fs.writeFileSync(file, str, 'utf8');
        } else {
            let fallback = 'builder.setCategory(NotificationCompat.CATEGORY_TRANSPORT);';
            if (str.includes(fallback)) {
                str = str.replace(fallback, fallback + '\\n        builder.setColorized(false);');
                console.log('Patched via category fallback to disable media notification colorization.');
                fs.writeFileSync(file, str, 'utf8');
            }
        }
    } else {
        console.log('Media notification colorization already disabled!');
    }

    if (str.includes('withNotificationTextColor(') || str.includes('METADATA_KEY_DISPLAY_TITLE')) {
        str = str
            .replace(/import static android\.support\.v4\.media\.MediaMetadataCompat\.METADATA_KEY_DISPLAY_TITLE;\r?\n/g, '')
            .replace(/import static android\.support\.v4\.media\.MediaMetadataCompat\.METADATA_KEY_DISPLAY_SUBTITLE;\r?\n/g, '')
            .replace(/import static android\.support\.v4\.media\.MediaMetadataCompat\.METADATA_KEY_DISPLAY_DESCRIPTION;\r?\n/g, '')
            .replace(/import android\.content\.res\.Configuration;\r?\n/g, '')
            .replace(/import android\.graphics\.Color;\r?\n/g, '')
            .replace(/import android\.text\.SpannableString;\r?\n/g, '')
            .replace(/import android\.text\.Spanned;\r?\n/g, '')
            .replace(/import android\.text\.style\.ForegroundColorSpan;\r?\n/g, '')
            .replace(/\n    private int getNotificationTextColor\(\) \{[\s\S]*?    private CharSequence withNotificationTextColor\(String text\) \{[\s\S]*?    \}\n\n    public MediaSessionCompat getSession\(\) \{/,
                '\n    public MediaSessionCompat getSession() {')
            .replace(/        metadata\.putText\(METADATA_KEY_DISPLAY_TITLE, withNotificationTextColor\(track\.title\)\);\r?\n/g, '')
            .replace(/        metadata\.putText\(METADATA_KEY_DISPLAY_SUBTITLE, withNotificationTextColor\(track\.artist\)\);\r?\n/g, '')
            .replace(/        metadata\.putText\(METADATA_KEY_DISPLAY_DESCRIPTION, withNotificationTextColor\(track\.album\)\);\r?\n/g, '')
            .replace(/      metadata\.putText\(METADATA_KEY_DISPLAY_TITLE, withNotificationTextColor\(title\)\);\r?\n/g, '')
            .replace(/      metadata\.putText\(METADATA_KEY_DISPLAY_SUBTITLE, withNotificationTextColor\(artist\)\);\r?\n/g, '')
            .replace(/      metadata\.putText\(METADATA_KEY_DISPLAY_DESCRIPTION, withNotificationTextColor\(album\)\);\r?\n/g, '')
            .replace(/metadata\.putText\(METADATA_KEY_TITLE, withNotificationTextColor\(track\.title\)\);/g, 'metadata.putString(METADATA_KEY_TITLE, track.title);')
            .replace(/metadata\.putText\(METADATA_KEY_ARTIST, withNotificationTextColor\(track\.artist\)\);/g, 'metadata.putString(METADATA_KEY_ARTIST, track.artist);')
            .replace(/metadata\.putText\(METADATA_KEY_ALBUM, withNotificationTextColor\(track\.album\)\);/g, 'metadata.putString(METADATA_KEY_ALBUM, track.album);')
            .replace(/metadata\.putText\(METADATA_KEY_TITLE, withNotificationTextColor\(title\)\);/g, 'metadata.putString(METADATA_KEY_TITLE, title);')
            .replace(/metadata\.putText\(METADATA_KEY_ARTIST, withNotificationTextColor\(artist\)\);/g, 'metadata.putString(METADATA_KEY_ARTIST, artist);')
            .replace(/metadata\.putText\(METADATA_KEY_ALBUM, withNotificationTextColor\(album\)\);/g, 'metadata.putString(METADATA_KEY_ALBUM, album);')
            .replace(/builder\.setContentTitle\(withNotificationTextColor\(track\.title\)\);/g, 'builder.setContentTitle(track.title);')
            .replace(/builder\.setContentText\(withNotificationTextColor\(track\.artist\)\);/g, 'builder.setContentText(track.artist);')
            .replace(/builder\.setSubText\(withNotificationTextColor\(track\.album\)\);/g, 'builder.setSubText(track.album);');
        console.log('Removed unreliable notification text color span patch.');
        fs.writeFileSync(file, str, 'utf8');
    } else {
        console.log('Notification text color span patch is not present.');
    }

    // [Fork] Put forwardAction (Favorite) after nextAction so Control Center 5-slot layout is:
    // [0: Rewind/Lyric] [1: Prev] [2: Play/Pause] [3: Next] [4: Forward/Favorite]
    if (str.includes('ACTION_FAST_FORWARD') && str.includes('ACTION_SKIP_TO_NEXT')) {
        let forwardNextRegex = /(addAction\(forwardAction,\s*PlaybackStateCompat\.ACTION_FAST_FORWARD,\s*compact\);)([\s\r\n]*)(addAction\(nextAction,\s*PlaybackStateCompat\.ACTION_SKIP_TO_NEXT,\s*compact\);)/g;
        if (forwardNextRegex.test(str)) {
            str = str.replace(forwardNextRegex, '$3$2$1');
            fs.writeFileSync(file, str, 'utf8');
            console.log('Successfully swapped FAST_FORWARD and SKIP_TO_NEXT lines in MetadataManager.java.');
        } else {
            let forwardNextSwapped = /(addAction\(nextAction,\s*PlaybackStateCompat\.ACTION_SKIP_TO_NEXT,\s*compact\);)([\s\r\n]*)(addAction\(forwardAction,\s*PlaybackStateCompat\.ACTION_FAST_FORWARD,\s*compact\);)/g;
            if (forwardNextSwapped.test(str)) {
                console.log('FAST_FORWARD and SKIP_TO_NEXT are already swapped!');
            }
        }
    }

    // [Fork] Publish PlaybackStateCompat.CustomAction entries so Android 13+ / ColorOS 17 Fluid Cloud
    // renders the left favorite slot (and lockscreen/modern media surfaces render both custom buttons).
    let metadataChanged = false;
    if (!str.includes('private int customLoveIcon')) {
        const actionFieldsTarget = 'private Action previousAction, rewindAction, playAction, pauseAction, stopAction, forwardAction, nextAction;';
        if (str.includes(actionFieldsTarget)) {
            str = str.replace(
                actionFieldsTarget,
                actionFieldsTarget + '\n    private int customLoveIcon = 0;\n    private int customLyricIcon = 0;'
            );
            metadataChanged = true;
            console.log('Added custom icon fields to MetadataManager.java.');
        }
    }

    if (!str.includes('customLoveIcon = forwardAction')) {
        const ratingTarget = 'session.setRatingType(ratingType);';
        if (str.includes(ratingTarget)) {
            str = str.replace(
                ratingTarget,
                ratingTarget +
                '\n\n        customLoveIcon = forwardAction != null ? getIcon(options, "forwardIcon", R.drawable.forward) : 0;' +
                '\n        customLyricIcon = rewindAction != null ? getIcon(options, "rewindIcon", R.drawable.rewind) : 0;' +
                '\n        ExoPlayback playback = manager.getPlayback();' +
                '\n        if (playback != null) {' +
                '\n            updatePlayback(Utils.isPlaying(playback.getState()));' +
                '\n            updatePlaybackState(playback);' +
                '\n        }'
            );
            metadataChanged = true;
            console.log('Patched updateOptions to refresh custom actions and notification immediately.');
        }
    }

    if (!str.includes('LX_TOGGLE_LOVE')) {
        const bufferedTarget = 'pb.setBufferedPosition(playback.getBufferedPosition());';
        if (str.includes(bufferedTarget)) {
            str = str.replace(
                bufferedTarget,
                bufferedTarget +
                '\n        if (customLoveIcon != 0) {' +
                '\n            pb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(' +
                '\n                    "LX_TOGGLE_LOVE", "Favorite", customLoveIcon).build());' +
                '\n        }' +
                '\n        if (customLyricIcon != 0) {' +
                '\n            pb.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(' +
                '\n                    "LX_TOGGLE_LYRIC", "Lyrics", customLyricIcon).build());' +
                '\n        }'
            );
            metadataChanged = true;
            console.log('Patched updatePlaybackState to attach PlaybackStateCompat.CustomAction buttons.');
        }
    }

    if (metadataChanged) {
        fs.writeFileSync(file, str, 'utf8');
    }

} catch (e) {
    console.error("Error patching MetadataManager.java:", e.message);
}

// [Fork] Route MediaSessionCompat.Callback.onCustomAction to existing JumpForward / JumpBackward JS events.
const buttonEventsFile = path.join(__dirname, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/metadata/ButtonEvents.java');
try {
    let btnStr = fs.readFileSync(buttonEventsFile, 'utf8');
    if (!btnStr.includes('onCustomAction(')) {
        const ratingEndTarget = '        service.emit(MusicEvents.BUTTON_SET_RATING, bundle);\n    }';
        const ratingEndTargetCrlf = '        service.emit(MusicEvents.BUTTON_SET_RATING, bundle);\r\n    }';
        const customActionMethod =
            '\n\n    @Override\n' +
            '    public void onCustomAction(String action, Bundle extras) {\n' +
            '        if ("LX_TOGGLE_LOVE".equals(action)) {\n' +
            '            onFastForward();\n' +
            '        } else if ("LX_TOGGLE_LYRIC".equals(action)) {\n' +
            '            onRewind();\n' +
            '        }\n' +
            '    }';
        if (btnStr.includes(ratingEndTarget)) {
            btnStr = btnStr.replace(ratingEndTarget, ratingEndTarget + customActionMethod);
            fs.writeFileSync(buttonEventsFile, btnStr, 'utf8');
            console.log('Patched ButtonEvents.java with onCustomAction handler.');
        } else if (btnStr.includes(ratingEndTargetCrlf)) {
            btnStr = btnStr.replace(ratingEndTargetCrlf, ratingEndTargetCrlf + customActionMethod);
            fs.writeFileSync(buttonEventsFile, btnStr, 'utf8');
            console.log('Patched ButtonEvents.java with onCustomAction handler (CRLF).');
        } else {
            console.warn('Could not find insertion anchor in ButtonEvents.java.');
        }
    } else {
        console.log('ButtonEvents.java already patched with onCustomAction!');
    }
} catch (e) {
    console.error("Error patching ButtonEvents.java:", e.message);
}

