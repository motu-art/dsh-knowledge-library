/** JSON requests and values of the Knowledge Library Remote. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'

/** Identifier of a retained knowledge entry. */
export type EntryId = Branded<'KnowledgeEntryId'>
/** Readable collection within one workspace. */
export type Scope = 'workspace' | 'personal'
/** A registered workspace's selector label and identity. */
export interface WorkspaceOption { id: WorkspaceId; title: string }
/** One page of titles from a collection. */
export interface ListRequest { workspaceId: WorkspaceId; scope: Scope; query: string; offset: number }
/** One page of an entry's evidence at a chosen revision. */
export interface DetailRequest { workspaceId: WorkspaceId; scope: Scope; id: EntryId; version?: number; offset: number }
/** Personal collection visibility for one workspace. */
export interface MountRequest { workspaceId: WorkspaceId; mounted: boolean }
/** Workspace entry to copy to the personal collection. */
export interface ShareRequest { workspaceId: WorkspaceId; id: EntryId }
/** Identity, title and latest revision of one listed entry. */
export interface Summary { id: EntryId; title: string; topic: string; version: number }
/** Loaded titles and personal collection visibility for this workspace. */
export interface Catalog { mounted: boolean; entries: Summary[]; next?: number }
/** Cited segment retained in an entry revision. */
export interface KnowledgeEvidence {
  videoId: string
  transcriptUrl: string
  seconds: number
  quote: string
  relation: 'supports' | 'qualifies' | 'contradicts' | 'retells'
}
/** Claim and evidence of one selected entry revision. */
export interface Detail extends Summary {
  latest: number
  claim: string
  background?: string
  disputed: boolean
  evidence: KnowledgeEvidence[]
  next?: number
}
