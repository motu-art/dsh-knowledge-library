---
description: "Study Douyin, WeChat Channels, YouTube, Bilibili, and web videos in DeepSeek Harness. Save knowledge with timestamped evidence."
kind: "package-bundle"
---

# DSH Knowledge Library

English | [中文](README.zh.md)

## Summary

Study public videos in DeepSeek Harness (DSH). Give the agent a topic and it can search **Douyin and WeChat Channels (视频号)** on a connected Android phone, compare results, and refine its search terms. You can also start from a video link or ask it to study the WeChat Channels video already open on the phone.

The plugin transcribes playback locally. The agent extracts claims, checks them against exact excerpts and any captured keyframes, and saves supported findings with timestamps in the workspace’s private library. Browse the learning history to review originals and results, or share a reviewed revision through a personal library mounted in other workspaces.

| Channel | How to start |
| --- | --- |
| **Douyin** | Give the agent a topic to search public videos on a connected Android phone. |
| **WeChat Channels** | Search by topic or study the current public video. Review saved transcript excerpts and keyframes even when an original link is unavailable. |
| **YouTube** | Paste a public video link, or provide a public publisher transcript with timestamps for a long video. |
| **Bilibili** | Paste a public video link or the address of a specific part (分 P). |
| **Web video and MP4** | Paste the URL of a page with one visible video or a direct MP4 link. |

[Study from a phone](#phone-study) · [Study from a link](#learn-from-links)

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

Build the `@deepseek-ai/dsh-knowledge-library` plugin from this repository’s root. The build targets DSH `0.2.3-alpha.4` and uses Node.js `^24.22.3 || >=26.13.1` and pnpm `11.28.5`.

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
### Study Douyin and WeChat Channels

Open **Knowledge library → Learning**, select a workspace and phone channel, then check the USB connection. Both channels use one Android capture companion. Android 10 or newer, USB debugging, and playback capture approval are required. WeChat Channels uses the macOS player reader and the main WeChat app. Follow the setup steps for your channel. [Android setup and capture guide](android/README.md)

Enter a topic for Douyin. In WeChat Channels, choose **Search by topic** or **Study current video**. **Start learning** opens a DSH conversation in the selected workspace. You can also start there by sending `/phone-topic-study Find practical GEO measurement methods on Douyin` or `/phone-topic-study Study the current WeChat Channels video for practical GEO techniques`.

The agent compares visible search results, changes keywords when needed, and picks public videos to capture. Confirm Android playback capture once per study round. Open a task in the learning history to inspect the transcript, keyframes when available, and the source link when retained. Evidence for a WeChat Channels recording can be opened from the workspace history.

<a id="learn-from-links"></a>
### Study a video link

Set `knowledge-library.playback.executablePath` to the path of a dedicated Chromium executable in the profile patch. Choose YouTube, Bilibili, Web video, or Direct MP4 in **Knowledge library → Learning** and paste public HTTPS links. The same request can start in a workspace conversation. Video identities are deduplicated, with each Bilibili part tracked separately.

Browser playback runs at 1.5× by default. Set `playback.playbackRate` to 1 for normal speed. Citations use the original video time. YouTube and Bilibili citations seek to that time, MP4 citations use media fragments, and other webpage citations show the page URL and timestamp. For screen demonstrations, the task can keep distinct keyframes. Set `playback.captureKeyframes` to false for transcript-only imports.

Both entry points use the same workspace learning queue. Open a task to check playback, organization progress, past attempts, and saved entries. You can pause the queue after the active task, cancel a task, or retry with a saved transcript where available. Configure a model before starting a study.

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

For a release, push the `v<package-version>` tag, then run **Build knowledge library** for that tag. Check out the tag on the signing Mac and run the command below with `RUN_ID` set to the successful Actions run ID. The Mac needs Node.js, the authenticated GitHub CLI, Xcode command-line tools, JDK 21, Android platform 35, and Android Build Tools 35.0.0. Set `JAVA_HOME`, `ANDROID_JAR`, and `ANDROID_BUILD_TOOLS` if the tools are in custom locations.

```sh
gh workflow run build-knowledge-library.yml --ref v0.2.3-alpha.4
sh scripts/release-macos.sh v0.2.3-alpha.4 "$RUN_ID" "$HOME/Downloads/Motu releases"
```

The script loads the release password from the macOS login keychain, signs the Android companion, verifies its certificate, and uploads the plugin and SHA-256 checksum to a GitHub Release draft. Add `--prepare-only` to keep the verified files on the Mac for testing. Install the resulting `.tgz` in Motu under **Capability Center → Plugins → Add plugin** before publishing the draft. The public Actions workflow uses a temporary test key.

</details>
