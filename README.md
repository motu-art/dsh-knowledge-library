---
description: "A DeepSeek Harness knowledge library for timestamped video sources, evidence history, and sharing across workspaces."
kind: "package-bundle"
---

# @deepseek-ai/dsh-knowledge-library

English | [中文](README.zh.md)

## Summary

Collect public YouTube transcripts in conversation and review their evidence in the **Knowledge library** sidebar of DeepSeek Harness (DSH) Web. The bundled GEO skill helps turn excerpts into claims with source timestamps. Each registered workspace starts with a private collection.

- Search titles, claims, and evidence, or open an entry to inspect a previous revision and jump to its original video timestamp.
- Share a reviewed revision to your personal library. Mount that library in another workspace when you want its shared entries to appear.
- Browse, filter, and manage saved knowledge directly in DSH Web. To collect and organize a new source through chat, configure a model first.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

### Build and enable

Run these commands from this repository’s root. The build targets DSH `0.2.3-alpha.4` and uses Node.js `^24.22.3 || >=26.13.1` and pnpm `11.28.5`.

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

### Try the GEO example

1. Open a registered workspace, then start a conversation. Give the agent the [workshop video](https://www.youtube.com/watch?v=b_Fz1-fdNNE) and its [publisher transcript](https://fridgeatx.com/fridgeside/optimize-your-website-for-ai-search-an-aeo-geo-workshop/). Ask it to save one GEO claim with an exact quote and a timestamp.
2. Open **Knowledge library** in the sidebar. Search the workspace library for the claim, open it, and follow its timestamp to check the source.
3. Select **Share latest version to personal library**. In another workspace, open **Personal library** and mount it to retrieve the shared entry.

The same sharing controls are available in conversation. Use `/knowledge share <entry-id>` to copy the latest saved revision from its original workspace. Use `/knowledge mount` or `/knowledge unmount` to control personal results in the current workspace. Share again when you want to copy a later revision.

If collection cannot find evidence, provide a public publisher transcript with links to timestamps in the same YouTube video. The library keeps existing records when it cannot retrieve or parse the transcript.

### Verify the build

From the built DSH checkout, run the Web integration check and the keyless session replay. The integration check covers source import, workspace isolation, sharing, and persistence across restarts.

```sh
pnpm run build:check
pnpm run test:e2e packages/experimental/knowledge-library/tests/web.e2e.ts
pnpm run test:snapshot -t knowledge-library
```

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [patch](cordis.patch.yml) registers the [host plugin](src/index.ts), which uses the session's original registered workspace. The [store](src/store.ts) verifies excerpts against saved timestamp blocks and commits collection updates through DSH storage. Unavailable or malformed transcripts leave the collection unchanged. Existing entries retain their claim text and record incoming counterevidence as a new version.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Workspace scoping](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/workspace/workspace/README.md)
- [Durable domain storage](https://github.com/deepseek-ai/deepseek-harness/blob/da0d9842537f4ce472691d53ad9467eaa5a0b0a8/packages/storage/storage-domain/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Research tools and GEO skill

#### What the model sees

`knowledge_import_video`, `knowledge_record`, and `knowledge_find` return bounded transcript pages, evidence changes, and visible claims with their versions and sources. The GEO skill provides classification and retrieval instructions when loaded.

#### Token effect

The tool schemas add a fixed cost when visible. Tool responses and any loaded skill add bounded or fixed context respectively.

#### KV Cache effect

Tool results append to the session. Enabling or disabling the plugin can change the set of visible tool schemas.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Imports require a public publisher transcript with YouTube timestamp links. Video audio and visuals are outside the import.
- Imports run during a tool call. The library uses the local DSH home and keyword retrieval.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer notes</summary>

To make a local installation archive, run `pnpm -C packages/experimental/knowledge-library pack` in the built DSH checkout.

</details>
