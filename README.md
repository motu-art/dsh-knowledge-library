---
description: "Organize timestamped video evidence and reuse reviewed entries across workspaces."
kind: "package-bundle"
---

# @deepseek-ai/dsh-knowledge-library

English | [中文](README.zh.md)

## Summary

Collect video research, keep source excerpts with each claim, and reuse reviewed entries across workspaces. The library is opt-in for the Web profile and includes a GEO skill. Each workspace starts with its own private collection.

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

Work with the plugin source here. Build and test it in a separate checkout of the compatible DSH source. Use Node.js `^24.22.3 || >=26.13.1` and pnpm `11.28.5`, as required by the pinned DSH build.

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

After building, run `node apps/cli/lib/bin.js plugin --profile web add "link:$PWD/packages/experimental/knowledge-library" --offline --ignore-scripts` from the DSH checkout and launch `node apps/cli/lib/bin.js web`. When collecting a public YouTube video, include its publisher’s timestamped transcript when needed, such as the [Red Fridge Society workshop](https://fridgeatx.com/fridgeside/optimize-your-website-for-ai-search-an-aeo-geo-workshop/).

Open **Knowledge library** in the left sidebar, then select a workspace. Search titles, claims, and evidence, or open an entry to browse its revisions and timestamped citations. Use **Share latest version to personal library** to copy the latest workspace revision and its evidence. In another workspace, choose **Personal library** and mount it to see the shared entries.

Ask what changed or request an earlier version of an entry. Use `/knowledge share <entry-id>` to copy the reviewed entry and its current evidence to your personal library. Use `/knowledge mount` or `/knowledge unmount` in each workspace to control personal results there. To share a later revision, run the share command again from the originating workspace.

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
