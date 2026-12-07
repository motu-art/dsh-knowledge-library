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

`knowledge_import_video`、`knowledge_record` 和 `knowledge_find` 返回分页字幕片段、证据变更结果，以及可见条目及其版本和来源。GEO Skill 加载时提供分类和检索规则。

#### Token 影响

工具 schema 可见时带来固定开销。工具结果有长度限制，加载的 Skill 增加固定上下文。

#### KV 缓存影响

工具结果追加到会话。启停插件可能改变可见工具 schema。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 收录需要带 YouTube 时间戳链接的公开发布方逐字稿。视频音频及画面暂未纳入收录。
- 收录在工具调用期间执行。知识库存储在本地 DSH 主目录，使用关键词检索。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者备注</summary>

需要本地安装包时，在已构建的 DSH 检出目录运行 `pnpm -C packages/experimental/knowledge-library pack`。

</details>
