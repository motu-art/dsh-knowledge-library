---
description: "在 DeepSeek Harness 中学习抖音、微信视频号、YouTube、B 站和网页视频，将转写和带时间戳的证据整理入库。"
kind: "package-bundle"
---

# DSH 知识库

[English](README.md) | 中文

## 概述

在 DeepSeek Harness（DSH）中学习公开视频。给 Agent 一个主题，它就能通过连接的 Android 手机在**抖音和微信视频号**搜索、比较结果并按需换关键词。也可以粘贴视频链接，或直接学习手机上正在播放的视频号作品。

插件在本机转写播放音频。Agent 提炼主张，用逐字摘录和已采集的关键帧校验证据，再将有依据的结论和时间戳保存到工作区私有库。可以在学习历史回看资料和处理结果，也可以把审阅过的条目共享到个人库，供其他工作区挂载检索。

| 渠道 | 如何开始 |
| --- | --- |
| **抖音** | 连接 Android 手机，给 Agent 一个主题，搜索并筛选公开视频。 |
| **微信视频号** | 按主题搜索，或学习当前公开作品。没有原片链接时，也能回看已保存的转写和关键帧。 |
| **YouTube** | 粘贴公开视频链接。长视频也可提供带原片时间戳的公开发布方逐字稿。 |
| **B 站** | 粘贴公开视频链接，也可指定具体分 P。 |
| **网页视频与 MP4** | 粘贴含单个可见播放器的网页地址，或直接使用 MP4 链接。 |

[从手机学习](#phone-study) · [通过链接学习](#learn-from-links)

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

### 构建与启用

在本仓库根目录构建 `@deepseek-ai/dsh-knowledge-library` 插件。构建目标为 DSH `0.2.3-alpha.4`，使用 Node.js `^24.22.3 || >=26.13.1` 和 pnpm `11.28.5`。

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git ../dsh-knowledge-build
git -C ../dsh-knowledge-build checkout --detach da0d9842537f4ce472691d53ad9467eaa5a0b0a8
node scripts/stage-in-dsh.mjs ../dsh-knowledge-build
cd ../dsh-knowledge-build
pnpm install --frozen-lockfile
pnpm run build:artifacts
node apps/cli/lib/bin.js plugin --profile web add "link:$PWD/packages/experimental/knowledge-library" --offline --ignore-scripts
node apps/cli/lib/bin.js web
```

<a id="phone-study"></a>
### 学习抖音和微信视频号

打开**知识库 → 学习**，选好工作区和手机渠道，再检查 USB 连接。两个渠道共用同一个 Android 采集助手，需要 Android 10 或更新版本、USB 调试和播放音频采集授权。微信视频号使用 macOS 播放器识别工具，并需要在主微信中播放。具体步骤见对应渠道的安装指引。 [Android 连接与采集指南](android/README.zh.md)

在抖音填写学习主题。在视频号选择「按主题搜索」或「学习当前作品」。点击「开始学习」会打开所选工作区的 DSH 对话。也可以在对话中发送 `/phone-topic-study 在抖音找具体的 GEO 效果监测方法` 或 `/phone-topic-study 从当前视频号作品学习 GEO 实操经验`。

Agent 会比较可见的搜索结果，按需换关键词，并选择公开作品进行采集。每轮学习在手机上确认一次 Android 采集授权。在学习历史中打开任务，可检查转写、已采集的关键帧和已保留的原片链接。视频号的录制证据也可从工作区的学习历史打开。

<a id="learn-from-links"></a>
### 通过链接学习视频

在 Profile 补丁中将 `knowledge-library.playback.executablePath` 设为独立 Chromium 的可执行文件路径。在**知识库 → 学习**选择 YouTube、B 站、网页视频或 MP4 直链，并粘贴公开 HTTPS 链接。也可以在工作区对话中发起同样的请求。系统按视频身份去重，B 站各分 P 单独识别。

浏览器默认以 1.5 倍速播放。将 `playback.playbackRate` 设为 1 可使用原速。引用沿用原片时间轴。YouTube 和 B 站可跳到引用时间，MP4 使用媒体片段时间，普通网页显示原页地址和时间点。屏幕演示可保存画面不同的关键帧。将 `playback.captureKeyframes` 设为 false 可仅保留转写。

两个入口共用工作区的学习队列。打开任务可查看播放进度、整理状态、历史尝试和已保存的条目。可以暂停后续任务、取消任务或从已保存的转写重试。开始学习前需配置可用的模型。

### 试用 GEO 示例

1. 在已注册的工作区里新建对话，把[工作坊视频](https://www.youtube.com/watch?v=b_Fz1-fdNNE)和[发布方逐字稿](https://fridgeatx.com/fridgeside/optimize-your-website-for-ai-search-an-aeo-geo-workshop/)交给助手，请它保存一条 GEO 主张，并附原文摘录和时间戳。
2. 打开左侧**知识库**，在工作区私有库里搜索这条主张，再打开条目，点击时间戳核对原始证据。
3. 点击**共享最新版本到个人库**。切到另一个工作区，打开**个人库**并挂载，即可检索刚共享的条目。

在对话里也可以管理共享。用 `/knowledge share <entry-id>` 从原工作区复制条目的最新版本。用 `/knowledge mount` 或 `/knowledge unmount` 控制当前工作区能否检索个人库。条目更新后，再次共享即可复制新版本。

如果收录时找不到证据，请提供公开的发布方逐字稿，逐字稿里的时间戳链接需要指向同一个 YouTube 视频。逐字稿获取或解析失败时，已保存的条目会保留。

### 验证构建

在已构建的 DSH 目录中运行 Web 集成测试和无密钥会话回放。集成测试覆盖资料收录、工作区隔离、共享和重启后的数据恢复。

```sh
pnpm run build:check
pnpm run test:e2e packages/experimental/knowledge-library/tests/web.e2e.ts
pnpm run test:snapshot -t knowledge-library
```

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现细节</summary>

[补丁](cordis.patch.yml)注册[宿主插件](src/index.ts)，以会话原始目录对应的已注册工作区确定归属。[存储层](src/store.ts)对照已保存的时间片段核对摘录，再通过 DSH 存储提交更新。逐字稿无法获取或格式无效时，库中数据保持原状。既有主张保留原文，反向证据记录在新版本中。

学习任务使用[单独的 Agent 轮次](src/review.ts)，核对原文摘录和关联的关键帧是否支持主张及其标注的关系。候选被驳回后，Agent 会再判断一次，识别转述、能补充已有主张的证据，或应独立保存的案例。独立校验会核对改判提议引用的摘录，通过后才会入库。仍有疑问的提议及其原因会显示在任务历史中。首次校验无法完成时，可以从已保存的来源重试。重新判断无法完成时，沿用首次校验的结果。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [工作区归属](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/workspace/workspace/README.zh.md)
- [持久化领域存储](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/storage/storage-domain/README.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

### 资料整理工具与 GEO Skill

#### 模型看到的内容

`knowledge_import_video`、`knowledge_record` 和 `knowledge_find` 返回分页字幕片段、证据变更结果，以及可见条目及其版本和来源。`knowledge_learn` 提交学习任务，`knowledge_learning_status` 查询进度和已保存结果。`knowledge_import_video` 可读取已保存的视频转写，也可导入用户明确指定的发布方逐字稿。GEO Skill 加载时提供分类和检索规则。

#### Token 影响

工具 schema 可见时带来固定开销。工具结果有长度限制，加载的 Skill 增加固定上下文。

#### KV 缓存影响

工具结果追加到会话。启停插件可能改变可见工具 schema。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 播放收录支持可正常播放且无访问保护的视频，原片时长上限 `playback.maxVideoSeconds` 默认 30 分钟。启用播放收录后，每次任务从开始处理起有 `playback.importTimeoutMs` 的时间，默认 45 分钟，涵盖转写和整理。音频仅在内存中处理，用于语音转写。播放器丢失媒体时，当前片段会重新打开同一视频一次，核对时长并从原时间点继续。广告、播放受限或时间轴变更会在保存来源前终止收录。
- 播放和 Agent 整理在后台执行，每个 Profile 同一时间处理一个视频。任务和知识保存在本地 DSH 主目录。播放与语音识别在本机进行，整理时可能向所配置的模型发送转写片段。
- 普通网页须提供一个可见的 HTML5 视频。页面有多个播放器时，可粘贴单个播放器的页面或 MP4 链接。跨域限制可能影响录音或截图。导入更长的 YouTube 视频时，可把视频链接和发布方的公开逐字稿页面一起发给工作区 Agent。逐字稿的时间戳需链接回同一视频，导入时直接使用逐字稿。
- 关键帧在每个录制片段接近结束时抽取，最多保留 8 张画面不同的截图。短暂的演示或横竖边界不明显的界面可能漏采。支持图片输入的模型可接收关键帧供整理和核对。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者备注</summary>

需要本地安装包时，在已构建的 DSH 检出目录运行 `pnpm -C packages/experimental/knowledge-library pack`。

发布时，推送与包版本一致的 `v<包版本>` 标签，再为该标签运行 **Build knowledge library**。在签名 Mac 上检出该标签，将 `RUN_ID` 设为成功的 Actions 运行编号，再执行下面的命令。Mac 需要 Node.js、已登录的 GitHub CLI、Xcode 命令行工具、JDK 21、Android Platform 35 和 Android Build Tools 35.0.0。工具装在自定义目录时，可以设置 `JAVA_HOME`、`ANDROID_JAR` 和 `ANDROID_BUILD_TOOLS`。

```sh
gh workflow run build-knowledge-library.yml --ref v0.2.3-alpha.4
sh scripts/release-macos.sh v0.2.3-alpha.4 "$RUN_ID" "$HOME/Downloads/Motu releases"
```

脚本从 macOS 登录钥匙串读取发布密码，签名 Android 助手并校验证书，再把插件和 SHA-256 校验值上传到 GitHub Release 草稿。加上 `--prepare-only` 可把校验过的文件留在 Mac 上测试。发布草稿前，可在 Motu 的**能力中心 → 插件 → 添加插件**安装生成的 `.tgz` 验收。公开 Actions 工作流使用临时测试密钥。

</details>
