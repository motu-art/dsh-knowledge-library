---
description: "构建 Android 采集助手，在本地知识库测试抖音播放采集。"
kind: "tutorial"
---

# Android 抖音专题学习试用

[English](README.md) | 中文

需要 Android 10 或更高版本的真机、已登录的抖音、已授权的 USB 调试，以及 DSH Host 的本地语音识别和可用的对话模型。采集助手仅读取抖音应用的播放音轨。同一个助手内置抖音控件识别和视频号播放采集。

## 安装本地助手

准备 JDK、Android SDK API 35 和 Android Build Tools。把 `JAVA_HOME`、`ANDROID_JAR`、`ANDROID_BUILD_TOOLS` 指向对应工具，然后构建并安装本地测试 APK。

```sh
sh android/build.sh /tmp/motu-android-test
adb install --no-incremental -r /tmp/motu-android-test/motu-knowledge-capture.apk
```

在知识库的 Host Profile 补丁中合并以下设置。已有 Chromium 设置也放在这条补丁的 `config` 下。设备序列号可从 `adb devices -l` 获取。

```yaml
- id: knowledge-library
  config:
    android:
      adbPath: /absolute/path/to/adb
      serial: YOUR_USB_DEVICE_SERIAL
      sampleSeconds: 6
      clipSeconds: 24
```

在「知识库 → 学习 → 抖音（Android）」通过 USB 连接已解锁的手机，点击「检查连接」。如果页面提示安装或更新，在桌面点相应按钮，并在手机上确认系统提示。桌面会安装内置的「Motu 手机采集」，完成后自动检查连接。抖音需要 1.1.0 或更高版本。接着打开抖音首页。输入主题并点击「开始学习」，桌面会打开手机助手。在助手中选择抖音，每轮确认一次系统采集授权。同一个工作区 Agent 也可从对话里发起学习。它会制定搜索词、比较可见结果并按需换词，打开选中的视频，筛选转写内容，并在工作区学习队列跟踪收录结果。搜索和复制来源会用到手机剪贴板。短片段只录到开场时，可以把 `clipSeconds` 调到最多 150 秒。

桌面每 3 秒核验一次作品身份，将验证通过的音频保留为一段连续录音。本地 SenseVoice 按语音停顿识别，返回每段话相对于录制起点的位置。对话模型筛选转写，学习队列整理通过的录音并校验逐字证据。引用可跨相邻语音段，时间戳取包含引文开头的语音段起点。收录抖音视频需要取得明确的来源链接、确认作品身份并识别到语音。取消会结束 USB 控件检查和采集。已入队条目仍可在学习列表查看。

## 学习微信视频号

在 macOS 桌面端打开「知识库 → 学习 → 视频号（Android）」，在 Android 10 或更新版本的手机上开启 USB 调试并连接数据线。点「检查连接」可查看助手的已安装版本和最低要求。如果页面提示安装或更新，在桌面点相应按钮，并在手机上确认系统提示。桌面插件包内置 macOS 播放器识别工具。桌面需要 Android Platform-Tools 的 `adb`，会自动查找 macOS SDK 和 Homebrew 的常用安装位置。开发配置可通过 `android.adbPath`、`android.serial` 和 `android.channelsPlayerPath` 指定工具或手机。

使用从源码自行编译的识别工具时，将绝对路径填入 `android.channelsPlayerPath`。

```sh
swiftc android/channels-player.swift -o /tmp/motu-channels-player
```

在 Android 采集助手中选择视频号播放音频，每轮确认一次系统授权，再打开一条有可见文案的公开视频。在视频号面板上按主题开始，最多浏览 5 条。在配置了 `android` 的环境中，也可通过工作区对话启动。工具在上滑前停止录音，连续两张截图确认是新卡片且文案和底部操作栏已停稳后，再开始录音。相关录制的转写和关键帧会加入学习队列。播放提前切换时，相关录制中已核验的部分可以保留。

请打开与「Motu 手机采集」处于同一 Android 空间的微信。如果当前播放器在微信分身或其他空间，工具会在录制前提示切换到主微信。音频信号不足或未识别出人声的片段不会入队，工具会说明是哪项检查没有通过。需要人工复听时，可以在工作区对话中要求保存原始 WAV。学习任务默认保存转写和关键帧。

在学习历史打开任务，可按录制时间查看转写和关键帧。知识条目可在同一工作区跳回对应的录制证据，证据不足的任务保留为「待复核」。已有官方链接的视频号录制仍可打开官方预览页。

要自动找作品，先打开微信视频号首页或站内公开搜索页，在学习页选择「按主题搜索」。每次搜索最多浏览五屏，返回最多八条去重后的候选。「最多学习视频数」用于限制选中后实际学习的作品。Agent 会在采集前重新核对选中的公开作品。

## 打包手机学习资源

在 macOS 上完成 Host 与 Client 构建后，打包插件前运行 `sh android/build-desktop-assets.sh lib/mobile release`。通过 `MOTU_ANDROID_KEYSTORE`、`MOTU_ANDROID_KEY_ALIAS`、`MOTU_ANDROID_KEYSTORE_PASS` 和 `MOTU_ANDROID_KEY_PASS` 提供正式签名配置。本地测试使用 `local-test`，将 `MOTU_ANDROID_TEST_KEYSTORE` 指向插件包外持久保存的测试密钥。覆盖安装助手需要使用与原包相同的签名。插件包包含两个渠道共用的签名 APK 和通用 macOS 识别工具。
