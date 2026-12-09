/** Owner-facing browsing and management over the same collections as the knowledge tools. */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { KnowledgeError, rankEntries } from './store.ts'
import type { LearningQueue } from './learning.ts'
import type { MobileSetup } from './mobile-setup.ts'
import type { MobileStudy } from './mobile-study.ts'
import type { Entry, Library } from './store.ts'
import type { Catalog, Detail, DetailRequest, LearningActionRequest, LearningAddRequest, LearningItem, LearningList, LearningListRequest, LearningPauseRequest, ListRequest, MountRequest, Scope, ShareRequest, WorkspaceOption } from './types.ts'
import type { LearningId, LearningTranscriptBlock } from './types.ts'
import type { LearningFrameImage, LearningFrameRequest } from './types.ts'
import type { MobileInstallRequest, MobileLearningRequest, MobileSetupStatus, MobileStudyResult } from './types.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'knowledgeLibrary/owner-required': Record<string, never>
    'knowledgeLibrary/workspace-missing': Record<string, never>
    'knowledgeLibrary/entry-missing': Record<string, never>
    'knowledgeLibrary/invalid-page': Record<string, never>
  }
}

/** Read and manage knowledge owned by the local Harness installation. */
export class KnowledgeRemote extends TypertRemoteService {
  /**
   * @param ctx - Host context supplying the workspace registry and invocation.
   * @param state - workspace records and learning queue owned by the plugin.
   */
  constructor(ctx: Context, private readonly state: { library: Library; learning: LearningQueue; mobileSetup: MobileSetup; mobile: MobileStudy }) {
    super(ctx, 'knowledgeLibrary')
  }

  private assertOwner(): void {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') {
      throw new RemoteError('knowledgeLibrary/owner-required', 'Open the local knowledge library as its owner.', {})
    }
  }

  private checkWorkspace(id: WorkspaceId): void {
    this.assertOwner()
    if (!this.ctx.workspaceRegistry.get(id)) throw new RemoteError('knowledgeLibrary/workspace-missing', 'Choose a registered workspace.', {})
  }

  private entries(id: WorkspaceId, scope: Scope): { mounted: boolean; entries: Entry[] } {
    this.checkWorkspace(id)
    const workspace = this.state.library.read(id)
    const entries = scope === 'workspace' ? workspace.entries : workspace.mounted ? this.state.library.read('personal').entries : []
    return { mounted: workspace.mounted, entries }
  }

  /**
   * @param signal - cancellation of the listing.
   * @returns Registered workspace names and identities for the local owner.
   */
  @Remote('workspaces')
  workspaces(signal: AbortSignal): WorkspaceOption[] {
    signal.throwIfAborted()
    this.assertOwner()
    return this.ctx.workspaceRegistry.list().map(({ id, title }) => ({ id, title }))
  }

  /**
   * @param signal - cancellation of the local connection inspection.
   * @returns The Channels setup status, without exposing the phone's serial or host paths.
   */
  @Remote('mobileStatus')
  async mobileStatus(signal: AbortSignal): Promise<MobileSetupStatus> {
    this.assertOwner()
    return (await this.state.mobileSetup.inspect('wechat-channels', signal)).status
  }

  /**
   * @param signal - cancellation of the local connection inspection.
   * @returns The Douyin setup status, including the USB control checker requirement.
   */
  @Remote('douyinStatus')
  async douyinStatus(signal: AbortSignal): Promise<MobileSetupStatus> {
    this.assertOwner()
    return (await this.state.mobileSetup.inspect('douyin', signal)).status
  }

  /**
   * @param request - app selected in the phone setup panel.
   * @param signal - cancellation of the USB install request.
   * @returns Readiness after attempting to install the bundled companion.
   */
  @Remote('installMobileCompanion')
  async installMobileCompanion(request: MobileInstallRequest, signal: AbortSignal): Promise<MobileSetupStatus> {
    this.assertOwner()
    try { return await this.state.mobile.install(request.platform, signal) }
    catch (error) {
      if (error instanceof KnowledgeError) throw new RemoteError('knowledgeLibrary/mobile-request', error.message, { issue: error.code })
      throw error
    }
  }

  /**
   * @param request - destination workspace, study topic and maximum videos to swipe through.
   * @param signal - study lifetime, including cancellation from the setup page.
   * @returns Screening outcomes and the IDs of recordings added to the shared learning queue.
   */
  @Remote({ resources: { workspace: (request: MobileLearningRequest) => request.workspaceId } })
  async startMobile(request: MobileLearningRequest, signal: AbortSignal): Promise<MobileStudyResult> {
    this.checkWorkspace(request.workspaceId)
    const topic = request.topic.trim()
    if (!topic || topic.length > 100 || !Number.isSafeInteger(request.count) || request.count < 1 || request.count > 5) {
      throw new RemoteError('knowledgeLibrary/mobile-request', 'Enter a topic and choose between one and five videos.', { issue: 'invalid-input' })
    }
    try {
      const platform = request.platform ?? 'wechat-channels'
      return await this.state.mobile.run(request.workspaceId, undefined,
        { topic, count: request.count, current: platform === 'wechat-channels', platform }, signal)
    } catch (error) {
      if (error instanceof KnowledgeError) throw new RemoteError('knowledgeLibrary/mobile-request', error.message, { issue: error.code })
      throw error
    }
  }

  /**
   * @param request - workspace, collection, terms and page offset.
   * @param signal - cancellation of the listing.
   * @returns One matching page and the workspace's personal-library state.
   */
  @Remote({ resources: { workspace: (request: ListRequest) => request.workspaceId } })
  catalog(request: ListRequest, signal: AbortSignal): Catalog {
    signal.throwIfAborted()
    const collection = this.entries(request.workspaceId, request.scope)
    const offset = this.pageOffset(request.offset)
    const rows = rankEntries(collection.entries.slice().reverse().map(entry => ({ entry })), request.query.slice(0, 300))
    const entries = rows.slice(offset, offset + 30).map(({ entry: { id, title, topic, version } }) => ({ id, title, topic, version }))
    const next = offset + entries.length
    return { mounted: collection.mounted, entries, ...(rows.length > next ? { next } : {}) }
  }

  /**
   * @param request - owning workspace, collection, entry, revision and evidence page offset.
   * @param signal - cancellation of the detail read.
   * @returns The requested revision and evidence page.
   */
  @Remote({ resources: { workspace: (request: DetailRequest) => request.workspaceId } })
  detail(request: DetailRequest, signal: AbortSignal): Detail {
    signal.throwIfAborted()
    const entry = this.entries(request.workspaceId, request.scope).entries.find(item => item.id === request.id)
    const version = request.version ?? entry?.version
    if (entry === undefined || version === undefined || !Number.isSafeInteger(version) || version < 1 || version > entry.version) {
      throw new RemoteError('knowledgeLibrary/entry-missing', 'Choose a saved entry and revision.', {})
    }
    const offset = this.pageOffset(request.offset)
    const recordings = request.scope === 'workspace' ? this.state.library.read(request.workspaceId).learning.tasks : []
    const evidence = entry.evidence.slice(offset, Math.min(version, offset + 20))
      .map(({ videoId, url, transcriptUrl, playback, seconds, frameSeconds, quote, relation }) => {
        const learningId = url === undefined ? recordings.find(task => task.videoId === videoId)?.id : undefined
        return { videoId, seconds, quote, relation, ...(url && { url }), ...(transcriptUrl && { transcriptUrl }), ...(learningId && { learningId }),
          ...(playback && { playback }), ...(frameSeconds === undefined ? {} : { frameSeconds }) }
      })
    const next = offset + evidence.length
    return {
      id: entry.id, title: entry.title, topic: entry.topic, version, latest: entry.version,
      claim: entry.claim, ...(entry.background === undefined ? {} : { background: entry.background }),
      disputed: entry.evidence.slice(0, version).some(item => item.relation === 'contradicts'),
      evidence, ...(version > next ? { next } : {}),
    }
  }

  /**
   * @param request - workspace and requested visibility of the personal library.
   * @param signal - cancellation before writing.
   * @returns The committed mount state.
   */
  @Remote({ resources: { workspace: (request: MountRequest) => request.workspaceId } })
  async mount(request: MountRequest, signal: AbortSignal): Promise<boolean> {
    this.checkWorkspace(request.workspaceId)
    return (await this.state.library.setMounted(request.workspaceId, request.mounted, signal)).mounted
  }

  /**
   * @param request - workspace and entry to copy.
   * @param signal - cancellation before writing.
   * @returns The revision copied into the personal library.
   */
  @Remote({ resources: { workspace: (request: ShareRequest) => request.workspaceId } })
  async share(request: ShareRequest, signal: AbortSignal): Promise<number> {
    this.checkWorkspace(request.workspaceId)
    const entry = await this.state.library.share(request.workspaceId, request.id, signal)
    if (entry === undefined) throw new RemoteError('knowledgeLibrary/entry-missing', 'Choose an entry owned by this workspace.', {})
    return entry.version
  }

  /**
   * @param request - workspace that owns the list.
   * @param signal - client observation lifetime.
   * @returns Initial progress and subsequent playlist updates.
   */
  @Remote({ mode: 'stream', resources: { workspace: (request: LearningListRequest) => request.workspaceId } })
  async *followLearning(request: LearningListRequest, signal: AbortSignal): AsyncIterable<LearningList> {
    this.checkWorkspace(request.workspaceId)
    yield* this.state.learning.follow(request.workspaceId, signal)
  }

  /**
   * @param request - workspace, job, and source time of the selected keyframe.
   * @param signal - cancellation of the verified image read.
   * @returns Saved image bytes for the selected frame.
   */
  @Remote({ resources: { workspace: (request: LearningFrameRequest) => request.workspaceId } })
  async learningFrame(request: LearningFrameRequest, signal: AbortSignal): Promise<LearningFrameImage> {
    this.checkWorkspace(request.workspaceId)
    const collection = this.state.library.read(request.workspaceId)
    const task = collection.learning.tasks.find(row => row.id === request.id)
    const source = collection.sources.find(row => row.id === task?.videoId)
    const frame = source?.keyframes?.find(row => row.seconds === request.seconds)
    if (!frame) throw new RemoteError('knowledgeLibrary/learning-request', 'Choose a keyframe saved for this task.', { issue: 'learning-frame-missing' })
    const { data, ref } = await this.ctx.attachments.readImage(frame.attachment, signal)
    return { mediaType: ref.mediaType, data: Buffer.from(data).toString('base64') }
  }

  /**
   * @param request - workspace and task owning the saved phone recording.
   * @param signal - cancellation before reading.
   * @returns Timestamped text from the local recording.
   */
  @Remote({ resources: { workspace: (request: LearningListRequest) => request.workspaceId } })
  learningTranscript(request: LearningListRequest & { id: LearningId }, signal: AbortSignal): LearningTranscriptBlock[] {
    this.checkWorkspace(request.workspaceId)
    signal.throwIfAborted()
    const collection = this.state.library.read(request.workspaceId)
    const task = collection.learning.tasks.find(row => row.id === request.id)
    const source = collection.sources.find(row => row.id === task?.videoId)
    if (!source || source.url !== undefined) throw new RemoteError('knowledgeLibrary/learning-request', 'Choose a task with a saved local transcript.', { issue: 'learning-transcript-missing' })
    return source.transcript
  }

  /**
   * @param request - links and their destination workspace.
   * @param signal - cancellation of admission.
   * @returns Existing or accepted tasks.
   */
  @Remote({ resources: { workspace: (request: LearningAddRequest) => request.workspaceId } })
  async addLearning(request: LearningAddRequest, signal: AbortSignal): Promise<LearningItem[]> {
    this.checkWorkspace(request.workspaceId)
    try { return await this.state.learning.add(request.workspaceId, request.urls, signal) }
    catch (error) { throw this.learningError(error) }
  }

  /**
   * @param request - workspace and requested pause state.
   * @param signal - cancellation of admission.
   * @returns Persisted pause state.
   */
  @Remote({ resources: { workspace: (request: LearningPauseRequest) => request.workspaceId } })
  async pauseLearning(request: LearningPauseRequest, signal: AbortSignal): Promise<boolean> {
    this.checkWorkspace(request.workspaceId)
    try { return await this.state.learning.pause(request.workspaceId, request.paused, signal) }
    catch (error) { throw this.learningError(error) }
  }

  /**
   * @param request - authorized workspace, task, and action.
   * @param signal - cancellation of admission.
   * @returns Whether the action was accepted.
   */
  @Remote({ resources: { workspace: (request: LearningActionRequest) => request.workspaceId } })
  async actLearning(request: LearningActionRequest, signal: AbortSignal): Promise<boolean> {
    this.checkWorkspace(request.workspaceId)
    try { return await this.state.learning.act(request, signal) }
    catch (error) { throw this.learningError(error) }
  }

  private learningError(error: unknown): unknown {
    return error instanceof KnowledgeError ? new RemoteError('knowledgeLibrary/learning-request', error.message, { issue: error.code }) : error
  }

  private pageOffset(offset: number): number {
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new RemoteError('knowledgeLibrary/invalid-page', 'Choose a valid page.', {})
    }
    return offset
  }
}
