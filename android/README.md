---
description: "Build the Android companions and test Douyin playback capture with a local knowledge library."
kind: "tutorial"
---

# Android Douyin study pilot

English | [中文](README.zh.md)

Use a real phone with Android 10 or later, a signed-in Douyin app, and authorized USB debugging. The DSH Host needs local speech recognition and a chat model. The companion captures only audio played by Douyin. The same companion includes Douyin control inspection and WeChat Channels playback capture.

## Install the local companion

Install a JDK, Android SDK API 35, and Android Build Tools. Set `JAVA_HOME`, `ANDROID_JAR`, and `ANDROID_BUILD_TOOLS` to their respective locations, then build and install the local test APK.

```sh
sh android/build.sh /tmp/motu-android-test
adb install --no-incremental -r /tmp/motu-android-test/motu-knowledge-capture.apk
```

Merge these settings into the knowledge library Host profile patch. Put any existing Chromium settings under `config` in the same patch entry. Run `adb devices -l` to find the USB device serial.

```yaml
- id: knowledge-library
  config:
    android:
      adbPath: /absolute/path/to/adb
      serial: YOUR_USB_DEVICE_SERIAL
      sampleSeconds: 6
      clipSeconds: 24
```

In **Knowledge library → Learning → Douyin (Android)**, connect the unlocked phone over USB and select **Check connection**. Use **Install on phone** or **Update phone companion** if offered and approve any prompt on the phone. The desktop installs its bundled Motu Phone Capture APK and checks the device again. Douyin requires version 1.1.0 or later. Open Douyin Home. Enter a topic and select **Start learning**. The desktop opens the companion on the phone. Choose Douyin and approve Android’s capture prompt once per study. The same workspace Agent can start this study from chat, choose search terms, compare visible results, and refine its search. It opens selected videos, screens the transcribed previews, and tracks accepted recordings in the workspace learning queue. Search and copying source links use the phone’s clipboard. Set `clipSeconds` up to 150 when a short clip contains only the introduction.

The Host checks video identity every three seconds and retains the verified audio as one recording. Local SenseVoice detects speech breaks and returns recording-relative positions for each excerpt. The chat model screens the transcript, then the learning queue organizes accepted recordings and checks exact evidence. A quote can span adjacent speech excerpts and uses the position of the excerpt containing its first words. Douyin imports require a specific source link, a verified video identity, and recognizable speech. Cancelling ends capture and USB inspection. Saved tasks remain available in the learning list.

## Study a WeChat Channels feed

In the macOS desktop app, open **Knowledge library → Learning → WeChat Channels (Android)**, enable USB debugging on an Android 10 or newer phone and connect it by USB. Run **Check connection** to see the installed and minimum versions. If setup offers **Install on phone** or **Update phone companion**, select it and confirm any prompt on the phone. The desktop package includes the macOS player reader. It uses `adb` from Android Platform-Tools, with macOS SDK and Homebrew locations checked automatically. The `android.adbPath`, `android.serial`, and `android.channelsPlayerPath` overrides can pin the tools or the phone for a development profile.

To use a reader compiled from a source checkout, set `android.channelsPlayerPath` to its absolute path.

```sh
swiftc android/channels-player.swift -o /tmp/motu-channels-player
```

In the Android companion, choose WeChat Channels playback capture, approve Android's prompt once per study, and open a public Channels video with a visible caption. Start a topic from the Channels panel and choose up to five videos. Profiles with an `android` configuration can also start a study from the workspace chat. The tool stops recording before a swipe and resumes after two screenshots show a different card with a stationary caption and control bar. It enqueues relevant recordings with a transcript and keyframes. If the player switches early, the tool can keep the verified portion of a relevant recording.

Open WeChat in the same Android profile as Motu Phone Capture. If the player is in a cloned app or another Android profile, the study stops before recording and asks you to switch to the primary WeChat app. A recording with no usable audio signal or no recognizable speech stays out of the queue, and the study reports which check failed. To keep the captured track for review, ask in the workspace chat to save the raw WAV. By default the learning task saves the transcript and keyframes.

Open a recording in Learning history to read its transcript and select keyframes by recording time. Entries link back to the recording in the same workspace. Tasks with insufficient evidence remain in Learning history with the status Needs review. Links from prior verified WeChat Channels recordings still open their official previews.

To discover videos by topic, open WeChat Channels Home or its public search page and select **Search by topic** on the learning page. Each search scans up to five screens and returns up to eight distinct candidates. The study limit applies to videos selected for learning. The Agent rechecks the selected public video before capture.

## Package the mobile assets

On macOS, build the Host and Client, then run `sh android/build-desktop-assets.sh lib/mobile release` before packaging the plugin. Set `MOTU_ANDROID_KEYSTORE`, `MOTU_ANDROID_KEY_ALIAS`, `MOTU_ANDROID_KEYSTORE_PASS`, and `MOTU_ANDROID_KEY_PASS` to the release signing credentials. For local packages, use `local-test` and set `MOTU_ANDROID_TEST_KEYSTORE` to a persistent local test keystore outside the package. Use the same signing identity to install an APK over an existing companion. The package contains one signed APK for both apps and the universal macOS reader.
