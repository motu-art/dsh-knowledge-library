/** JSON requests and values of the Knowledge Library Remote. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-typert-protocol'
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
  url?: string
  transcriptUrl?: string
  learningId?: LearningId
  playback?: true
  seconds: number
  frameSeconds?: number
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

/** Identifier of a video learning task within its workspace. */
export type LearningId = Branded<'KnowledgeLearningId'>

/** Durable phase of a learning task. */
export type LearningStatus = 'queued' | 'playing' | 'organizing' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

/** A knowledge entry linked from a completed task. */
export interface LearningChange {
  id: EntryId
  title: string
  kind: 'added' | 'supplemented' | 'duplicate' | 'review'
}

/** Browser progress measured on the source timeline. */
export interface LearningProgress { title: string; seconds: number; duration: number }

/** Proposal withheld because the source did not substantiate its claim. */
export interface LearningRejection { title: string; seconds: number; reason: string }

/** Public progress and result of one task. */
export interface LearningItem {
  id: LearningId
  url?: string
  title: string
  status: LearningStatus
  attempt: number
  updatedAt: number
  priorAttempts: { status: 'failed' | 'cancelled' | 'interrupted'; at: number; issue?: string }[]
  progress?: LearningProgress
  changes?: LearningChange[]
  rejected?: LearningRejection[]
  frameTimes?: number[]
  playbackRate?: 1 | 1.5
  issue?: string
  reviewRequired?: true
  stopping?: true
}

/** Current work and retained history of one workspace. */
export interface LearningList { paused: boolean; playbackReady: boolean; blocked: boolean; items: LearningItem[] }

/** Read or stream the learning list of a workspace. */
export interface LearningListRequest { workspaceId: WorkspaceId }

/** Add links to the selected workspace. */
export interface LearningAddRequest extends LearningListRequest { urls: string[] }

/** Change playback admission for the workspace. */
export interface LearningPauseRequest extends LearningListRequest { paused: boolean }

/** Apply an action to one identified task. */
export interface LearningActionRequest extends LearningListRequest { id: LearningId; action: 'cancel' | 'retry' | 'earlier' }

/** An exact frame previously saved for a task in the selected workspace. */
export interface LearningFrameRequest extends LearningListRequest { id: LearningId; seconds: number }

/** One timestamped portion of a saved local recording transcript. */
export interface LearningTranscriptBlock { seconds: number; text: string }

/** Verified image bytes for a frame selected from a workspace's learning history. */
export interface LearningFrameImage { mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; data: string }

/** Result of checking the desktop and the connected Android phone without starting capture. */
export interface MobileSetupStatus {
  phase: 'unsupported-host' | 'reader-missing' | 'adb-missing' | 'device-missing' | 'device-unauthorized'
    | 'multiple-devices' | 'assistant-missing' | 'assistant-outdated' | 'assistant-incomplete' | 'asr-missing' | 'check-failed' | 'ready'
  requiredVersion: string
  installedVersion?: string
  installerReady: boolean
}

/** Android playback app selected for a study. */
export type PhonePlatform = 'wechat-channels' | 'douyin'

/** Channel whose Android companion requirement should be checked after installation. */
export interface MobileInstallRequest { platform: PhonePlatform }

/** Explicit phone study. An omitted platform starts from the open WeChat Channels player. */
export interface MobileLearningRequest extends LearningListRequest { topic: string; count: number; platform?: PhonePlatform }

/** Result of screening one public phone video. */
export interface MobileStudyOutcome {
  title: string
  decision: 'queued' | 'skipped' | 'missing-source' | 'no-speech' | 'changed-video'
  reason: string
  url?: string
  taskId?: string
  audioPath?: string
}

/** Completed portion of a study and the reason for any early stop. */
export interface MobileStudyResult {
  videos: MobileStudyOutcome[]
  remaining?: number
  outcomes?: LearningItem[]
  interrupted?: { code: string; message: string }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'knowledgeLibrary/learning-request': { issue: string }
    'knowledgeLibrary/mobile-request': { issue: string }
  }
}
