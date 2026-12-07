---
description: "整理带时间戳的视频证据，在多个工作区复用已审阅条目。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-knowledge-library

[English](README.md) | 中文

## 概述

收录视频资料，为每条主张保留来源片段，并在多个工作区复用已审阅的条目。知识库可在 Web profile 中按需启用，并内置 GEO Skill。每个工作区默认使用自己的私有库。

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

在此仓库维护插件源码，在独立的兼容 DSH 检出目录中构建和测试。使用满足 DSH 要求的 Node.js `^24.22.3 || >=26.13.1` 和 pnpm `11.28.5`。

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git ../dsh-knowledge-build
git -C ../dsh-knowledge-build checkout --detach da0d9842537f4ce472691d53ad9467eaa5a0b0a8
node scripts/stage-in-dsh.mjs ../dsh-knowledge-build
cd ../dsh-knowledge-build
pnpm install --frozen-lockfile
pnpm run build:artifacts
pnpm run build:check
pnpm run test:e2e packages/experimental/knowledge-library/tests/web.e2e.ts
pnpm run test:snapshot -t knowledge-library
```

构建完成后，在 DSH 根目录运行 `node apps/cli/lib/bin.js plugin --profile web add "link:$PWD/packages/experimental/knowledge-library" --offline --ignore-scripts`，再用 `node apps/cli/lib/bin.js web` 启动。收录公开 YouTube 视频时，可同时提供带时间戳的发布方逐字稿，例如 [Red Fridge Society 工作坊](https://fridgeatx.com/fridgeside/optimize-your-website-for-ai-search-an-aeo-geo-workshop/)。

在左侧打开**知识库**并选择工作区。可搜索标题、主张或证据，打开条目查看历史版本与带时间戳的原始证据。点击**共享最新版本到个人库**可复制条目及其证据。在另一个工作区切到**个人库**并挂载后，即可查看所共享的条目。

你可以询问本次更新内容，也可以查看条目的旧版本。用 `/knowledge share <entry-id>` 将审阅后的条目及当前证据复制到个人库。分别在各工作区执行 `/knowledge mount` 或 `/knowledge unmount`，控制是否检索个人库。要共享后续版本，在原工作区重新运行共享命令。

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
