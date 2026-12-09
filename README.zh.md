---
description: "DeepSeek Harness 知识库插件，支持带时间戳的视频证据、历史版本及跨工作区共享。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-knowledge-library

[English](README.md) | 中文

## 概述

在 DeepSeek Harness（DSH）的对话中收录公开 YouTube 逐字稿，再从 Web 左侧的**知识库**核查证据。内置 GEO Skill 可将逐字摘录整理成带来源和时间戳的主张。每个已注册的工作区默认拥有自己的私有库。

- 搜索标题、主张或证据。打开条目可查看历史版本，也能直接跳到原视频的对应时间。
- 将审阅过的版本共享到个人库。在另一个工作区挂载个人库后，即可查看共享条目。
- 浏览、检索和管理已保存的知识可直接在 DSH Web 完成。通过对话收录和整理新资料前，需要先配置模型。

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

在本仓库根目录执行以下命令。构建目标为 DSH `0.2.3-alpha.4`，使用 Node.js `^24.22.3 || >=26.13.1` 和 pnpm `11.28.5`。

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

### 试用 GEO 示例

1. 在已注册的工作区里新建对话，把[工作坊视频](https://www.youtube.com/watch?v=b_Fz1-fdNNE)和[发布方逐字稿](https://fridgeatx.com/fridgeside/optimize-your-website-for-ai-search-an-aeo-geo-workshop/)交给助手，请它保存一条 GEO 主张，并附原文摘录和时间戳。
2. 打开左侧**知识库**，在工作区私有库里搜索这条主张，再打开条目，点击时间戳核对原始证据。
3. 点击**共享最新版本到个人库**。切到另一个工作区，打开**个人库**并挂载，即可检索刚共享的条目。

在对话里也可以管理共享。用 `/knowledge share <entry-id>` 从原工作区复制条目的最新版本。用 `/knowledge mount` 或 `/knowledge unmount` 控制当前工作区能否检索个人库。条目更新后，再次共享即可复制新版本。

如果收录时找不到证据，请提供公开的发布方逐字稿，逐字稿里的时间戳链接需要指向同一个 YouTube 视频。逐字稿获取或解析失败时，已保存的条目会保留。

在 Profile 补丁中将 `knowledge-library.playback.executablePath` 设为独立 Chromium 的可执行文件路径，即可收录公开的 HTTPS YouTube、B 站、网页视频或 MP4 链接。在**知识库 → 学习**选择工作区和渠道。点击「开始学习」后，会在该工作区的 DSH 对话中提交学习请求。视频号和抖音共用一个 Android 采集助手。Agent 可在抖音和视频号自行换关键词并选择公开搜索结果。视频号也支持学习当前打开的作品。各渠道都使用本地语音识别，与工作区对话共用学习队列和历史。链接按视频身份去重，B 站分 P 单独识别。

打开任务可查看播放进度、整理状态、历史尝试和已保存条目的链接。B 站请粘贴目标分 P 的页面地址，或能跳转到该视频页的站内分享短链。YouTube 和 B 站引用请求跳到原片时间点，MP4 使用媒体片段时间，普通网页引用显示原页和时间点。可以暂停后续任务、取消任务或重试。重试会优先复用已保存的转写。对话提交使用该会话的模型，列表提交使用 Profile 的默认模型完成整理。

[Android 抖音试用版](android/README.zh.md)通过已授权 USB 调试的 Android 手机收录播放内容。学习页的**手机连接与授权指引**提供连接步骤。点击**开始学习**会调用 `/phone-topic-study`。也可以在工作区对话发送 `/phone-topic-study 在抖音学习 GEO 的实操经验` 或 `/phone-topic-study 从当前视频号作品学习 GEO 实操经验`。视频号可从首页选择「按主题搜索」，也可以在工作区对话中直接提出搜索主题。已有作品时可选择「学习当前作品」。录制前，请在手机上确认视频号采集授权。Agent 先用 `knowledge_inspect_channels` 检查画面和采集权限，再用 `knowledge_learn_current_channels` 学习当前作品。若检查未通过，手机上的采集授权仍可用于下一次尝试。直接调用 `knowledge_mobile_learn` 时必须显式传入 `platform`。筛选通过的视频进入同一学习列表，保留录制片段转写、关键帧以及可用的抖音分享链接。

视频默认以 1.5 倍速播放。将 `playback.playbackRate` 设为 1 可使用原速。进度和引用沿用原视频时间轴。口播部分转写为文本。有屏幕演示时，任务还会显示捕获的不同画面。将 `playback.captureKeyframes` 设为 false 可只保留转写。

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

</details>
