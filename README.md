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

Set `knowledge-library.playback.executablePath` to an isolated Chromium executable in the profile patch to study public HTTPS YouTube, Bilibili, web video or MP4 links. In **Knowledge library → Learning**, select a workspace and choose a channel. **Start learning** opens a workspace conversation and sends the study request to its Agent. WeChat Channels and Douyin use the same Android companion. The Agent chooses search words and visible results on Douyin and WeChat Channels. WeChat Channels can also study the current public video. All channels use local speech recognition and share the learning queue and history with the workspace chat. Links are deduplicated by video identity and Bilibili part number.

Open a task to see playback progress, organization status, previous attempts, and links to saved entries. Paste the address of the desired Bilibili part, or a Bilibili share link that redirects to that video page. YouTube and Bilibili citations request a seek to the cited timestamp. MP4 citations use media fragments. Other webpage citations show the original page and timestamp. Pause after the active task, cancel a task, or retry it. A retry reuses a saved transcript when available. The organizer uses the chat's model for chat submissions and the profile's default model for submissions from the list.

The [Android Douyin pilot](android/README.md) captures playback from a USB-authorized Android phone. On the learning page, connection requirements are under **Phone setup and permissions**. **Start learning** invokes `/phone-topic-study`. You can also send `/phone-topic-study Study practical GEO techniques on Douyin` or `/phone-topic-study Study the current WeChat Channels video for practical GEO techniques` in a workspace conversation. For Channels topic search, open the Channels home and choose **Search by topic**, or ask for a topic in a workspace conversation. Select **Study current video** to use the work already playing. Confirm Android playback capture in the phone companion before recording. The Agent checks the visible work and capture permission with `knowledge_inspect_channels` before starting `knowledge_learn_current_channels`. An unsuccessful check leaves the phone's capture permission available for another attempt. Direct calls to `knowledge_mobile_learn` require `platform`. Selected recordings enter the same learning list with captured excerpts, a keyframe and the copied Douyin link when available.

Videos play at 1.5× by default. Set `playback.playbackRate` to 1 for regular speed. Progress and citations use the original video time. Spoken footage is transcribed. For screen demonstrations, the task also displays distinct keyframes when captured. Set `playback.captureKeyframes` to false to keep only the transcript.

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

For learning tasks, [a separate Agent turn](src/review.ts) compares each proposed claim and relationship with its exact excerpt and any cited frame. After a rejection, the Agent gets one chance to identify a repeated report, evidence for a matching claim, or a distinct case. A separate review checks every replacement against its cited excerpts before it can be saved. Unresolved proposals appear in task history with a reason. If the first review cannot finish, retry from the saved source. If reconsideration cannot finish, the original verdicts still apply.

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

`knowledge_import_video`, `knowledge_record`, and `knowledge_find` return bounded transcript pages, evidence changes, and visible claims with their versions and sources. `knowledge_learn` submits videos and `knowledge_learning_status` reads their progress and saved results. `knowledge_import_video` continues to return transcript blocks for saved videos and explicit publisher transcripts. The GEO skill provides classification and retrieval instructions when loaded.

#### Token effect

The tool schemas add a fixed cost when visible. Tool responses and any loaded skill add bounded or fixed context respectively.

#### KV Cache effect

Tool results append to the session. Enabling or disabling the plugin can change the set of visible tool schemas.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Playback imports accept accessible, unprotected videos up to `playback.maxVideoSeconds` of source time (30 minutes by default). The time budget per active queue attempt with playback configured is `playback.importTimeoutMs` (45 minutes by default), including transcription and organization. Transcription covers speech and keeps audio in memory. If the player discards its media, the worker reopens the same video once for that segment, checks its duration and resumes at the recorded source position. Advertisements, inaccessible streams and timeline changes stop the import before any source is saved.
- Playback and Agent organization run in the background, one video at a time per profile. Tasks and knowledge stay in the local DSH home. Playback and speech recognition run locally. The organizer may send transcript excerpts to the configured model.
- A generic page must expose one visible HTML5 video. Use an individual player page or MP4 link when several videos are visible. Cross-origin player restrictions can limit audio or screen capture. To import a longer YouTube video, give the workspace Agent the video link and a public publisher transcript page with timestamps linking back to the same video. This uses the supplied transcript and skips playback.
- Keyframe capture samples around the end of each recording segment and keeps up to eight visually distinct screen frames. Brief demonstrations and layouts without clear horizontal and vertical edges may be missed. Models with image input can receive keyframes for organization and review.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer notes</summary>

To make a local installation archive, run `pnpm -C packages/experimental/knowledge-library pack` in the built DSH checkout.

</details>
