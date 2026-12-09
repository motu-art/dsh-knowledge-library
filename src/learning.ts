/** Persistent workspace playlist and its single playback worker. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { applyLearningPlan, organizeVideo } from './organize.ts'
import { transcribePlayback } from './playback.ts'
import type { PlaybackConfig } from './playback.ts'
import { KnowledgeError } from './store.ts'
import type { Collection, LearningTask, Library, Source } from './store.ts'
import { videoLink, youtubeWatchUrl } from './video-links.ts'
import { identifyVideo, resolveVideoSource } from './video-source.ts'
import type { LearningActionRequest, LearningId, LearningItem, LearningList, LearningProgress } from './types.ts'

const statusSignal = new AbortController().signal

function taskUrl(task: Pick<LearningTask, 'videoId' | 'videoUrl'>): string | undefined {
  if (task.videoUrl) return task.videoUrl
  if (/^[\w-]{11}$/.test(task.videoId)) return youtubeWatchUrl(task.videoId)
}

interface ActiveTask {
  workspaceId: WorkspaceId
  id: LearningId
  stop: AbortController
  progress?: LearningProgress
}

/** Owns one isolated browser and organizer at a time for every workspace in the profile. */
export class LearningQueue {
  private readonly lifetime = new AbortController()
  private readonly observers = new Map<WorkspaceId, Set<() => void>>()
  private active: ActiveTask | undefined
  private running: Promise<void> | undefined
  private fault = false

  /**
   * @param ctx - plugin lifetime, workspace registry and Agent factory.
   * @param library - shared workspace transaction writer.
   * @param playback - configured independent browser, or unavailable.
   */
  constructor(private readonly ctx: Context, private readonly library: Library, private readonly playback: PlaybackConfig | undefined) {}

  /**
   * Mark abandoned attempts and keep their workspaces paused for explicit recovery.
   * @returns after repair and admission of any previously authorized pending work.
   */
  async recover(): Promise<void> {
    for (const { id } of this.ctx.workspaceRegistry.list()) {
      await this.update(id, (learning) => {
        if (!learning.tasks.some(task => task.status === 'playing' || task.status === 'organizing')) return learning
        return { paused: true, tasks: learning.tasks.map(task =>
          task.status === 'playing' || task.status === 'organizing' ? { ...task, status: 'interrupted', updatedAt: Date.now() } : task) }
      }, this.lifetime.signal)
    }
    this.kick()
  }

  /**
   * Stop admission, cancel the current attempt and join resource cleanup.
   * @returns after the worker and its final status commit settle.
   */
  async close(): Promise<void> {
    this.lifetime.abort()
    await this.running
  }

  /**
   * @param workspaceId - workspace whose queue was authorized by the caller.
   * @returns Playlist and current progress without transcript or private model fields.
   */
  list(workspaceId: WorkspaceId): LearningList {
    const learning = this.library.read(workspaceId).learning
    return { paused: learning.paused, playbackReady: this.playback !== undefined, blocked: this.fault,
      items: learning.tasks.map(task => this.item(workspaceId, task)) }
  }

  /**
   * @param workspaceId - authorized workspace.
   * @param signal - lifetime of the Remote stream.
   * @returns Initial playlist and coalesced subsequent changes.
   */
  async *follow(workspaceId: WorkspaceId, signal: AbortSignal): AsyncGenerator<LearningList> {
    const observers = this.observers.get(workspaceId) ?? new Set<() => void>()
    this.observers.set(workspaceId, observers)
    const lifetime = AbortSignal.any([signal, this.lifetime.signal])
    let changed = Promise.withResolvers<void>()
    const wake = (): void => { changed.resolve() }
    observers.add(wake)
    lifetime.addEventListener('abort', wake, { once: true })
    try {
      while (!lifetime.aborted) {
        changed = Promise.withResolvers<void>()
        yield this.list(workspaceId)
        if (!lifetime.aborted) await changed.promise
      }
    } finally {
      lifetime.removeEventListener('abort', wake)
      observers.delete(wake)
      if (observers.size === 0) this.observers.delete(workspaceId)
    }
  }

  /** Wait for an admitted task to settle, with a bounded wait for an active queue.
   * @param workspaceId - workspace owning the task.
   * @param id - exact learning task ID.
   * @param signal - cancellation of the wait without cancelling the queue task.
   * @returns Latest task state, including saved evidence decisions when complete.
   */
  async waitForOutcome(workspaceId: WorkspaceId, id: LearningId, signal: AbortSignal): Promise<LearningItem> {
    const scope = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    for await (const list of this.follow(workspaceId, scope)) {
      const task = list.items.find(item => item.id === id)
      if (!task) throw new KnowledgeError('learning-task-missing', 'Choose a known learning task in this workspace.')
      if (list.paused || list.blocked || !['queued', 'playing', 'organizing'].includes(task.status)) return task
    }
    signal.throwIfAborted()
    const latest = this.list(workspaceId).items.find(item => item.id === id)
    if (!latest) throw new KnowledgeError('learning-task-missing', 'Choose a known learning task in this workspace.')
    return latest
  }

  /**
   * Deduplicate canonical video identities and append all valid new links atomically.
   * @param workspaceId - workspace that owns the requested learning.
   * @param urls - submitted video or player-page links.
   * @param signal - cancellation of admission before the write.
   * @param origin - optional chat that requested learning.
   * @returns Submitted and existing task identities in input order.
   */
  async add(workspaceId: WorkspaceId, urls: string[], signal: AbortSignal, origin?: Agent): Promise<LearningItem[]> {
    this.assertAvailable()
    if (urls.length === 0 || urls.length > 25) throw new KnowledgeError('learning-batch-size', 'Add between 1 and 25 video links at a time.')
    const sources = await Promise.all(urls.map(url => resolveVideoSource(url, signal)))
    const model = origin?.model.current()
    const submitted: LearningTask[] = []
    await this.update(workspaceId, (learning) => {
      const tasks = [...learning.tasks]
      for (const source of sources) {
        const existing = tasks.find(task => task.videoId === source.id)
        if (existing) {
          submitted.push(existing)
          continue
        }
        const task: LearningTask = {
          id: brandString<LearningId>(randomUUID()), videoId: source.id, title: '', status: 'queued', updatedAt: Date.now(),
          ...(source.kind === 'youtube' ? {} : { videoUrl: source.url }),
          origin: origin?.id, model: model && { provider: model.provider, model: model.model }, priorAttempts: [],
        }
        tasks.push(task)
        submitted.push(task)
      }
      return tasks.length === learning.tasks.length ? learning : { ...learning, tasks }
    }, signal)
    this.kick()
    return submitted.map(task => this.item(workspaceId, task))
  }

  /**
   * Commit one citeable mobile transcript and enqueue its organization in the same transaction.
   * @param workspaceId - workspace that requested the capture.
   * @param title - title visible in the phone player.
   * @param source - verified link, captured transcript and sampled frames.
   * @param origin - chat requesting the study, or undefined for the library page.
   * @param signal - cancellation before the transaction.
   * @returns The existing or newly enqueued learning task.
   */
  async addCaptured(workspaceId: WorkspaceId, title: string, source: Source, origin: Agent | undefined, signal: AbortSignal): Promise<LearningItem> {
    this.assertWorkerAvailable()
    const model = origin?.model.current()
    const task: LearningTask = {
      id: brandString<LearningId>(randomUUID()), videoId: source.id, videoUrl: source.url, title,
      status: 'queued', updatedAt: Date.now(), origin: origin?.id,
      model: model && { provider: model.provider, model: model.model }, priorAttempts: [],
    }
    const collection = await this.library.write(workspaceId, current => {
      if (current.learning.tasks.some(row => row.videoId === source.id)) return current
      return { ...current, sources: [...current.sources, source],
        learning: { ...current.learning, tasks: [...current.learning.tasks, task] } }
    }, signal)
    this.publish(workspaceId)
    this.kick()
    const accepted = collection.learning.tasks.find(row => row.videoId === source.id)
    if (!accepted) throw Error('Committed mobile learning task is missing')
    return this.item(workspaceId, accepted)
  }

  /**
   * Pause admission after the active task, or resume queue processing.
   * @param workspaceId - workspace whose queue is affected.
   * @param paused - requested admission state.
   * @param signal - cancellation before committing.
   * @returns The committed pause state.
   */
  async pause(workspaceId: WorkspaceId, paused: boolean, signal: AbortSignal): Promise<boolean> {
    if (!paused) this.assertWorkerAvailable()
    await this.update(workspaceId, current => ({ ...current, paused }), signal)
    this.kick()
    return paused
  }

  /**
   * Reorder a pending task, cancel a pending or active task, or retry a finished attempt.
   * @param request - action and workspace-owned task.
   * @param signal - cancellation of admission before the write.
   * @returns Whether the action was accepted.
   */
  async act(request: LearningActionRequest, signal: AbortSignal): Promise<boolean> {
    const { workspaceId, id, action } = request
    if (action === 'retry') this.assertWorkerAvailable()
    let accepted = false
    const interactive = await this.update(workspaceId, (learning) => {
      const tasks = [...learning.tasks]
      const index = tasks.findIndex(task => task.id === id)
      const task = tasks[index]
      if (!task) throw new KnowledgeError('learning-task-missing', 'Choose a task in this workspace.')
      if (action === 'earlier' && task.status === 'queued') {
        const sibling = tasks.findLastIndex((row, offset) => offset < index && row.status === 'queued')
        if (sibling >= 0) {
          tasks.splice(index, 1)
          tasks.splice(sibling, 0, task)
          accepted = true
          return { ...learning, tasks }
        }
      }
      if (action === 'cancel' && task.status === 'queued') {
        tasks[index] = { ...task, status: 'cancelled', updatedAt: Date.now() }
        accepted = true
        return { ...learning, tasks }
      }
      if (action === 'retry' && (task.status === 'failed' || task.status === 'cancelled' || task.status === 'interrupted')) {
        tasks.splice(index, 1)
        tasks.push({ ...task, status: 'queued', updatedAt: Date.now(), issue: undefined,
          priorAttempts: [...task.priorAttempts, { status: task.status, at: task.updatedAt, issue: task.issue }] })
        accepted = true
        return { ...learning, tasks }
      }
      return learning
    }, signal)
    const task = interactive.tasks.find(row => row.id === id)
    const active = this.active
    if (action === 'cancel' && active?.workspaceId === workspaceId && active.id === id
      && (task?.status === 'playing' || task?.status === 'organizing')) {
      active.stop.abort()
      accepted = true
      this.publish(workspaceId)
    }
    this.kick()
    return accepted
  }

  private assertAvailable(): void {
    this.assertWorkerAvailable()
    if (!this.playback) throw new KnowledgeError('learning-playback-disabled', 'Configure the independent browser before adding video links.')
  }

  private assertWorkerAvailable(): void {
    if (this.fault) throw new KnowledgeError('learning-queue-stopped', 'The learning queue could not save progress. Restart the application before retrying.')
    this.lifetime.signal.throwIfAborted()
  }

  private item(workspaceId: WorkspaceId, task: LearningTask): LearningItem {
    const active = this.active?.workspaceId === workspaceId && this.active.id === task.id ? this.active : undefined
    const { id, title, status, updatedAt, changes, issue, priorAttempts, rejected } = task
    const source = this.library.read(workspaceId).sources.find(row => row.id === task.videoId)
    const playbackRate = source?.playbackRate ?? (status === 'playing' ? this.playback?.playbackRate : undefined)
    const url = taskUrl(task)
    return {
      id, title: active?.progress?.title || title || (task.videoUrl ? new URL(task.videoUrl).hostname : task.videoId), status, updatedAt,
      ...(url && { url }),
      ...(!url && status === 'completed' && (!changes?.length || !!rejected?.length) ? { reviewRequired: true as const } : {}),
      attempt: priorAttempts.length + 1,
      priorAttempts: priorAttempts.map(({ status, at, issue }) => ({ status, at, ...(issue === undefined ? {} : { issue }) })),
      ...(changes === undefined ? {} : { changes }),
      ...(rejected === undefined ? {} : { rejected }),
      ...(source?.keyframes?.length ? { frameTimes: source.keyframes.map(frame => frame.seconds) } : {}),
      ...(playbackRate === undefined ? {} : { playbackRate }),
      ...(issue === undefined ? {} : { issue }),
      ...(active?.progress ? { progress: active.progress } : {}),
      ...(active?.stop.signal.aborted && (status === 'organizing' || status === 'playing') ? { stopping: true as const } : {}),
    }
  }

  private publish(workspaceId: WorkspaceId): void {
    for (const wake of this.observers.get(workspaceId) ?? []) wake()
  }

  private async update(
    workspaceId: WorkspaceId, update: (learning: Collection['learning']) => Collection['learning'], signal: AbortSignal,
  ): Promise<Collection['learning']> {
    const collection = await this.library.write(workspaceId, (current) => {
      const learning = update(current.learning)
      return learning === current.learning ? current : { ...current, learning }
    }, signal)
    this.publish(workspaceId)
    return collection.learning
  }

  private next(): { workspaceId: WorkspaceId; task: LearningTask } | undefined {
    for (const workspace of this.ctx.workspaceRegistry.list()) {
      const learning = this.library.read(workspace.id).learning
      if (learning.paused) continue
      const task = learning.tasks.find(row => row.status === 'queued')
      if (task) return { workspaceId: workspace.id, task }
    }
    return undefined
  }

  private kick(): void {
    if (this.running || this.fault || this.lifetime.signal.aborted || !this.next()) return
    this.running = this.drain().catch((error: unknown) => {
      this.fault = true
      this.ctx.logger.error('Knowledge learning stopped because its state could not be saved.', error)
      for (const workspaceId of this.observers.keys()) this.publish(workspaceId)
    }).finally(() => {
      this.running = undefined
      if (!this.fault && !this.lifetime.signal.aborted && this.next()) this.kick()
    })
  }

  private async drain(): Promise<void> {
    while (!this.lifetime.signal.aborted) {
      const next = this.next()
      if (!next) return
      await this.run(next.workspaceId, next.task)
    }
  }

  private async run(workspaceId: WorkspaceId, task: LearningTask): Promise<void> {
    const playback = this.playback
    const active: ActiveTask = { workspaceId, id: task.id, stop: new AbortController() }
    this.active = active
    const signal = AbortSignal.any([active.stop.signal, this.lifetime.signal, AbortSignal.timeout(playback?.importTimeoutMs ?? 1_200_000)])
    let source = this.library.read(workspaceId).sources.find(item => item.id === task.videoId)
    let stage = source ? 'organizing' as const : 'playing' as const
    let claimed = false
    try {
      await this.update(workspaceId, (learning) => {
        if (learning.paused) return learning
        return { ...learning, tasks: learning.tasks.map((row) => {
          if (row.id !== task.id || row.status !== 'queued') return row
          claimed = true
          return { ...row, status: stage, updatedAt: Date.now() }
        }) }
      }, signal)
      if (!claimed) return
      if (!source) {
        if (!playback) throw new KnowledgeError('learning-playback-disabled', 'Configure the independent browser before retrying this link.')
        const url = taskUrl(task)
        const link = url && videoLink(url)
        if (!link) throw new KnowledgeError('unsupported-video', 'The saved video link is no longer supported.')
        const location = identifyVideo(link)
        if (location.id !== task.videoId) throw new KnowledgeError('playback-source-changed', 'The saved address no longer matches the selected video.')
        const { transcript, keyframes } = await transcribePlayback(this.ctx, location, playback, signal, (progress) => {
          active.progress = progress
          this.publish(workspaceId)
        })
        if (transcript.length === 0) throw new KnowledgeError('playback-no-speech', 'The video did not contain recognizable speech.')
        const frames: NonNullable<Source['keyframes']> = []
        for (const frame of keyframes) {
          signal.throwIfAborted()
          const attachment = await this.ctx.attachments.saveImage({ data: Buffer.from(frame.jpeg, 'base64'),
            mediaType: 'image/jpeg', name: `keyframe-${frame.seconds}s.jpg` })
          frames.push({ seconds: frame.seconds, attachment })
        }
        const captured: Source = { id: task.videoId, url: location.url, transcriptUrl: location.url, transcript, playback: true,
          playbackRate: playback.playbackRate, ...(frames.length ? { keyframes: frames } : {}) }
        const saved = await this.library.write(workspaceId, current => ({
          ...current,
          sources: current.sources.some(row => row.id === captured.id) ? current.sources : [...current.sources, captured],
          learning: { ...current.learning, tasks: current.learning.tasks.map(row => row.id === task.id
            ? { ...row, title: active.progress?.title || row.title, status: 'organizing', updatedAt: Date.now() } : row) },
        }), signal)
        stage = 'organizing'
        source = saved.sources.find(row => row.id === task.videoId)
        if (!source) throw new Error('Committed learning transcript is missing')
        this.publish(workspaceId)
      }
      const { plan, rejected } = await organizeVideo(this.ctx, this.library, workspaceId, task, source, signal)
      const captured = source
      await this.library.write(workspaceId, (current) => {
        const { collection, changes } = applyLearningPlan(current, workspaceId, captured, plan)
        return { ...collection, learning: { ...collection.learning, tasks: collection.learning.tasks.map(row => row.id === task.id
          ? { ...row, status: 'completed', changes, rejected, updatedAt: Date.now() } : row) } }
      }, signal)
      this.publish(workspaceId)
    } catch (error) {
      if (!claimed) {
        if (!signal.aborted) throw error
        return
      }
      let status: LearningTask['status'] = 'failed'
      if (this.lifetime.signal.aborted) status = 'interrupted'
      else if (active.stop.signal.aborted) status = 'cancelled'
      const issue = status === 'failed' ? (error instanceof KnowledgeError ? error.code : `learning-${stage}-failed`) : undefined
      if (status === 'failed') this.ctx.logger.warn('Knowledge learning attempt failed.', error)
      await this.update(workspaceId, current => ({ ...current, tasks: current.tasks.map(row => row.id === task.id
        ? { ...row, status, issue, title: active.progress?.title || row.title, updatedAt: Date.now() } : row) }), statusSignal)
    } finally {
      this.active = undefined
      this.publish(workspaceId)
    }
    this.notify(workspaceId, task, this.library.read(workspaceId).learning.tasks.find(row => row.id === task.id))
  }

  private notify(workspaceId: WorkspaceId, task: LearningTask, final: LearningTask | undefined): void {
    if (this.lifetime.signal.aborted || !task.origin || !final) return
    const owner = this.ctx.agents.get(brandString<Agent['id']>(task.origin))
    if (!owner) return
    const detail = final.changes?.map(({ title, kind }) => `${kind}: ${title}`).join('\n')
    const item = this.item(workspaceId, final)
    const text = `Video learning task ${task.id}: ${item.reviewRequired ? 'needs review' : final.status}. ${item.url ?? 'Local recording.'}${detail ? `\n${detail}` : ''}`
    try {
      owner.inject(createUserMessage({ source: { kind: 'knowledge-learning', form: 'notice', summary: 'Video learning result' },
        content: [{ type: 'text', text }] }))
    } catch (error) {
      this.ctx.logger.warn('The originating chat could not receive the saved learning result.', error)
    }
  }
}
