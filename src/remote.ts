/** Owner-facing browsing and management over the same collections as the knowledge tools. */
import type { Context } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { rankEntries } from './store.ts'
import type { Entry, Library } from './store.ts'
import type { Catalog, Detail, DetailRequest, ListRequest, MountRequest, Scope, ShareRequest, WorkspaceOption } from './types.ts'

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
   * @param library - shared domain instance owned by the knowledge plugin.
   */
  constructor(ctx: Context, private readonly library: Library) { super(ctx, 'knowledgeLibrary') }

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
    const workspace = this.library.read(id)
    const entries = scope === 'workspace' ? workspace.entries : workspace.mounted ? this.library.read('personal').entries : []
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
    const evidence = entry.evidence.slice(offset, Math.min(version, offset + 20))
      .map(({ videoId, transcriptUrl, seconds, quote, relation }) => ({ videoId, transcriptUrl, seconds, quote, relation }))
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
    return (await this.library.setMounted(request.workspaceId, request.mounted, signal)).mounted
  }

  /**
   * @param request - workspace and entry to copy.
   * @param signal - cancellation before writing.
   * @returns The revision copied into the personal library.
   */
  @Remote({ resources: { workspace: (request: ShareRequest) => request.workspaceId } })
  async share(request: ShareRequest, signal: AbortSignal): Promise<number> {
    this.checkWorkspace(request.workspaceId)
    const entry = await this.library.share(request.workspaceId, request.id, signal)
    if (entry === undefined) throw new RemoteError('knowledgeLibrary/entry-missing', 'Choose an entry owned by this workspace.', {})
    return entry.version
  }

  private pageOffset(offset: number): number {
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new RemoteError('knowledgeLibrary/invalid-page', 'Choose a valid page.', {})
    }
    return offset
  }
}
