/** Durable, workspace-scoped knowledge collections and evidence revisions. */

import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { z } from 'zod'
import { normalizeQuote } from './transcript.ts'
import type { EntryId } from './types.ts'

const sourceSchema = z.object({
  id: z.string(),
  url: z.string(),
  transcriptUrl: z.string(),
  transcript: z.array(z.object({ seconds: z.number().int().nonnegative(), text: z.string() })),
})
const evidenceSchema = z.object({
  videoId: z.string(),
  url: z.string(),
  transcriptUrl: z.string(),
  seconds: z.number().int().nonnegative(),
  quote: z.string(),
  relation: z.enum(['supports', 'qualifies', 'contradicts', 'retells']),
  originalVideoId: z.string().optional(),
})
const entrySchema = z.object({
  id: z.string().regex(/^[a-f0-9]{20}$/).transform(value => brandString<EntryId>(value)),
  topic: z.string(),
  title: z.string(),
  claim: z.string(),
  background: z.string().optional(),
  version: z.number().int().positive(),
  evidence: z.array(evidenceSchema).min(1),
})
const collectionSchema = z.object({
  mounted: z.boolean().default(false),
  sources: z.array(sourceSchema).default([]),
  entries: z.array(entrySchema).default([]),
})

/** The transcript and immutable claim evidence retained by a collection. */
export type Source = z.infer<typeof sourceSchema>
/** A reusable claim with original evidence and append-only revisions. */
export type Entry = z.infer<typeof entrySchema>
/** Evidence from an already imported video segment. */
export type Evidence = z.infer<typeof evidenceSchema>
/** One workspace collection or the personal collection. */
export type Collection = z.infer<typeof collectionSchema>
/** Storage namespace used by the opt-in Knowledge Library plugin. */
export const spec = defineDomain({
  name: 'knowledge_library',
  version: 1,
  tables: { collections: domainTable<WorkspaceId | 'personal', Collection>(collectionSchema) },
})

/** An expected rejection with a stable code and a user-readable recovery message. */
export class KnowledgeError extends Error {
  /**
   * @param code - stable rejection reason.
   * @param message - recovery guidance.
   */
  constructor(readonly code: string, message: string) {
    super(message)
  }
}

const emptyCollection: Readonly<Collection> = { mounted: false, sources: [], entries: [] }

/** Single writer for the entire open library. Each operation commits one collection record. */
export class Library {
  private readonly table
  private pending = Promise.resolve()

  /** @param domain - open domain owned by the invoking plugin. */
  constructor(domain: Domain<typeof spec>) {
    this.table = domain.table('collections')
  }

  /**
   * @param scope - exact authorized workspace or personal collection.
   * @returns The current collection.
   */
  read(scope: WorkspaceId | 'personal'): Readonly<Collection> {
    return this.table.get(scope) ?? emptyCollection
  }

  /**
   * Set whether a workspace can search the personal library.
   * @param scope - owning workspace.
   * @param mounted - whether personal entries are visible.
   * @param signal - cancellation before the update starts.
   * @returns The committed collection.
   */
  setMounted(scope: WorkspaceId, mounted: boolean, signal: AbortSignal): Promise<Readonly<Collection>> {
    return this.write(scope, current => ({ ...current, mounted }), signal)
  }

  /**
   * Copy the workspace's current revision of an entry into the personal library.
   * @param scope - owning workspace.
   * @param id - identifier of the workspace entry.
   * @param signal - cancellation before the update starts.
   * @returns The shared entry, or undefined if it does not belong to the workspace.
   */
  async share(scope: WorkspaceId, id: string, signal: AbortSignal): Promise<Entry | undefined> {
    let shared: Entry | undefined
    await this.write('personal', (current) => {
      shared = this.read(scope).entries.find(item => item.id === id)
      return shared === undefined ? current : { ...current, entries: [...current.entries.filter(item => item.id !== id), shared] }
    }, signal)
    return shared
  }

  /**
   * Apply a single atomic collection update, serialized with other writes.
   * @param scope - collection whose state the caller is authorized to update.
   * @param update - pure state transformation.
   * @param signal - AbortSignal checked before executing this queued change.
   * @returns The committed collection.
   */
  write(scope: WorkspaceId | 'personal', update: (current: Readonly<Collection>) => Readonly<Collection>, signal: AbortSignal): Promise<Readonly<Collection>> {
    const operation = this.pending.then(async () => {
      signal.throwIfAborted()
      const current = this.read(scope)
      const next = update(current)
      if (next !== current) await this.table.put(scope, next)
      return next
    })
    this.pending = operation.then(() => undefined, () => undefined)
    return operation
  }
}

/**
 * Rank current entries by matched terms, breaking ties in favor of recent changes.
 * @param items - entries in newest-first order.
 * @param query - text entered by the reader.
 * @returns Entries matching at least one term, or all entries for an empty query.
 */
export function rankEntries<T extends { readonly entry: Entry }>(items: readonly T[], query = ''): T[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 12)
  return items.map((item) => {
    const { entry } = item
    const text = [entry.topic, entry.title, entry.claim, ...entry.evidence.map(proof => proof.quote)].join(' ').toLowerCase()
    return { item, score: words.filter(word => text.includes(word)).length }
  }).filter(row => words.length === 0 || row.score > 0)
    .sort((a, b) => b.score - a.score).map(row => row.item)
}

/**
 * Record a claim or append validated evidence without changing the existing claim.
 * @param current - workspace collection.
 * @param scope - owning workspace identity.
 * @param claim - claim content and optional existing identifier.
 * @param proof - snapshot of the admitted source excerpt.
 * @returns Updated collection and entry, or the current values for a duplicate.
 */
export function recordEvidence(
  current: Readonly<Collection>,
  scope: WorkspaceId,
  claim: Pick<Entry, 'topic' | 'title' | 'claim' | 'background'> & { id?: string },
  proof: Evidence,
): { collection: Readonly<Collection>; entry: Entry; changed: boolean } {
  const id = claim.id ?? createHash('sha256').update(JSON.stringify([
    scope, claim.topic.toLowerCase(), claim.claim, proof.videoId, proof.seconds, proof.quote,
  ])).digest('hex').slice(0, 20)
  const existing = current.entries.find(entry => entry.id === id)
  if (claim.id !== undefined && existing === undefined) {
    throw new KnowledgeError('entry-missing', 'The entry must belong to this workspace. Search for a local entry or create a new claim.')
  }
  if (proof.relation === 'retells' && !existing?.evidence.some(item => item.videoId === proof.originalVideoId && item.relation !== 'retells')) {
    throw new KnowledgeError('original-missing', 'A retelling requires an original video already attached as evidence to this entry.')
  }
  if (existing?.evidence.some(item => item.videoId === proof.videoId && item.seconds === proof.seconds && item.quote === proof.quote)) {
    return { collection: current, entry: existing, changed: false }
  }
  const entry: Entry = existing === undefined
    ? {
      id: brandString<EntryId>(id), topic: claim.topic, title: claim.title, claim: claim.claim,
      background: claim.background, version: 1, evidence: [proof],
    }
    : { ...existing, version: existing.version + 1, evidence: [...existing.evidence, proof] }
  return { collection: { ...current, entries: [...current.entries.filter(item => item.id !== id), entry] }, entry, changed: true }
}

/**
 * Resolve a verbatim quote to one stored timestamp block.
 * @param current - workspace collection from which the proof must originate.
 * @param input - evidence request containing a claimed video, timestamp, and excerpt.
 * @returns Verified excerpt and provenance, carrying the requested relationship.
 */
export function verifyEvidence(
  current: Readonly<Collection>,
  input: Omit<Evidence, 'url' | 'transcriptUrl'>,
): Evidence {
  const source = current.sources.find(item => item.id === input.videoId)
  const segment = source?.transcript.find(item => item.seconds === input.seconds)
  const quote = normalizeQuote(input.quote)
  if (!source || !segment || quote.length < 12 || quote.length > 400 || !segment.text.includes(quote)) {
    throw new KnowledgeError('evidence-mismatch', 'Use a verbatim 12–400 character excerpt from the imported timestamp block in this workspace.')
  }
  if (input.relation === 'retells' && input.originalVideoId === input.videoId) {
    throw new KnowledgeError('retelling-self', 'Choose a different video as the original for a retelling.')
  }
  return { ...input, quote, url: source.url, transcriptUrl: source.transcriptUrl }
}
