/** Durable, workspace-scoped knowledge collections and evidence revisions. */

import { createHash } from 'node:crypto'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import { z } from 'zod'
import { normalizeQuote } from './transcript.ts'
import { mobileCitationUrl, videoLink } from './video-links.ts'
import type { EntryId, LearningId } from './types.ts'

const pixelSize = z.object({ width: z.number().int().positive(), height: z.number().int().positive() })
const storedFrame = z.object({
  seconds: z.number().int().nonnegative(),
  attachment: pixelSize.extend({
    attachmentId: z.string().min(1).max(256).transform(AttachmentId),
    mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
    bytes: z.number().int().positive(),
  }),
})

const sourceSchema = z.object({
  id: z.string(),
  url: z.string().optional(),
  transcriptUrl: z.string().optional(),
  playback: z.literal(true).optional(),
  playbackRate: z.union([z.literal(1), z.literal(1.5)]).optional(),
  keyframes: z.array(storedFrame).max(8).optional(),
  transcript: z.array(z.object({ seconds: z.number().nonnegative(), endSeconds: z.number().nonnegative().optional(), text: z.string() })
    .refine(block => block.endSeconds === undefined || block.endSeconds >= block.seconds)),
}).refine(source => source.url !== undefined && source.transcriptUrl !== undefined
  || (source.id.startsWith('wechat-channels:') && source.playback === true && source.url === undefined && source.transcriptUrl === undefined))
const evidenceSchema = z.object({
  videoId: z.string(),
  url: z.string().optional(),
  transcriptUrl: z.string().optional(),
  playback: z.literal(true).optional(),
  seconds: z.number().nonnegative(),
  frameSeconds: z.number().int().nonnegative().optional(),
  quote: z.string(),
  relation: z.enum(['supports', 'qualifies', 'contradicts', 'retells']),
  originalVideoId: z.string().optional(),
}).refine(proof => proof.url !== undefined && proof.transcriptUrl !== undefined
  || (proof.videoId.startsWith('wechat-channels:') && proof.playback === true && proof.url === undefined && proof.transcriptUrl === undefined))
const entrySchema = z.object({
  id: z.string().regex(/^[a-f0-9]{20}$/).transform(value => brandString<EntryId>(value)),
  topic: z.string(),
  title: z.string(),
  claim: z.string(),
  background: z.string().optional(),
  version: z.number().int().positive(),
  evidence: z.array(evidenceSchema).min(1),
})
const learningChangeSchema = z.object({
  id: entrySchema.shape.id,
  title: z.string(),
  kind: z.enum(['added', 'supplemented', 'duplicate', 'review']),
})
const attemptSchema = z.object({
  status: z.enum(['failed', 'cancelled', 'interrupted']),
  at: z.number(),
  issue: z.string().optional(),
})
const learningTaskSchema = z.object({
  id: z.uuid().transform(value => brandString<LearningId>(value)),
  videoId: z.string().regex(/^(?:[\w-]{11}|bilibili:BV[a-zA-Z0-9]{10}:[1-9]\d*|(?:web|douyin|wechat-channels):[a-f0-9]{64})$/),
  videoUrl: z.string().refine(url => !!(videoLink(url) ?? mobileCitationUrl(url))).optional(),
  title: z.string(),
  status: z.enum(['queued', 'playing', 'organizing', 'completed', 'failed', 'cancelled', 'interrupted']),
  updatedAt: z.number(),
  origin: z.string().optional(),
  model: z.object({ provider: z.string(), model: z.string() }).optional(),
  priorAttempts: z.array(attemptSchema),
  changes: z.array(learningChangeSchema).optional(),
  rejected: z.array(z.object({ title: z.string().max(150), seconds: z.number().nonnegative(), reason: z.string().max(240) })).max(12).optional(),
  issue: z.string().optional(),
})
const learningSchema = z.object({ paused: z.boolean(), tasks: z.array(learningTaskSchema) })
const collectionSchema = z.object({
  mounted: z.boolean().default(false),
  sources: z.array(sourceSchema).default([]),
  entries: z.array(entrySchema).default([]),
  learning: learningSchema.default(() => ({ paused: false, tasks: [] })),
})

/** The transcript and immutable claim evidence retained by a collection. */
export type Source = z.infer<typeof sourceSchema>
/** A reusable claim with original evidence and append-only revisions. */
export type Entry = z.infer<typeof entrySchema>
/** Evidence from an already imported video segment. */
export type Evidence = z.infer<typeof evidenceSchema>
/** One durable source learning task and its previous attempts. */
export type LearningTask = z.infer<typeof learningTaskSchema>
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
   * @param options - diagnostic cause, when supplied by a dependency.
   */
  constructor(readonly code: string, message: string, options?: ErrorOptions) {
    super(message, options)
  }
}

const emptyCollection: Readonly<Collection> = { mounted: false, sources: [], entries: [], learning: { paused: false, tasks: [] } }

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
 * Show a captured excerpt with up to five adjacent speech blocks without changing the saved transcript.
 * @param source - video containing the original timestamped transcript.
 * @param segment - original block at the displayed citation time.
 * @returns The original block or its text with contiguous mobile speech appended.
 */
export function transcriptExcerpt(source: Source, segment: Source['transcript'][number]): Source['transcript'][number] {
  if (!source.id.startsWith('douyin:') && !source.id.startsWith('wechat-channels:')) return segment
  const start = source.transcript.indexOf(segment)
  let previous = segment
  let text = segment.text
  for (const next of source.transcript.slice(start + 1, start + 6)) {
    const adjacent = previous.endSeconds === undefined
      ? next.seconds - previous.seconds <= 3
      : next.seconds - previous.endSeconds <= 1
    if (next.seconds <= previous.seconds || !adjacent) break
    const separator = previous.endSeconds !== undefined && /^\p{Script=Han}/u.test(next.text) ? '' : ' '
    text += separator + next.text
    previous = next
  }
  return { seconds: segment.seconds, text: normalizeQuote(text) }
}

/**
 * Resolve a verbatim quote that starts in the saved timestamp block.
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
  if (!source || !segment || quote.length < 12 || quote.length > 400) {
    throw new KnowledgeError('evidence-mismatch', 'Use a verbatim 12–400 character excerpt from the imported timestamp block in this workspace.')
  }
  const excerpt = transcriptExcerpt(source, segment)
  const start = excerpt.text.indexOf(quote)
  if (start < 0 || (excerpt !== segment && start >= normalizeQuote(segment.text).length)) {
    throw new KnowledgeError('evidence-mismatch', `The quote does not begin in the ${input.seconds}s block. Copy the exact wording and use the timestamp of the block containing its first words.`)
  }
  if (input.relation === 'retells' && input.originalVideoId === input.videoId) {
    throw new KnowledgeError('retelling-self', 'Choose a different video as the original for a retelling.')
  }
  if (input.frameSeconds !== undefined && !source.keyframes?.some(frame => frame.seconds === input.frameSeconds)) {
    throw new KnowledgeError('evidence-frame-mismatch', 'Choose a keyframe saved for this video.')
  }
  return { ...input, quote, ...(source.url && { url: source.url, transcriptUrl: source.transcriptUrl }), ...(source.playback && { playback: true }) }
}
