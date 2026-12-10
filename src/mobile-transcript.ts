/** Convert timed local speech into evidence for a verified phone recording. */
import type { Transcript } from '@deepseek-ai/dsh-experimental-speech-to-text/types'
import { KnowledgeError } from './store.ts'
import type { Source } from './store.ts'

type TimedTranscript = Transcript & {
  readonly segments?: readonly {
    readonly startSeconds: number
    readonly endSeconds: number
    readonly text: string
  }[]
}

/**
 * Use the recognizer's recording-relative timing for each original excerpt.
 * @param result - recognition result for a continuous, verified recording.
 * @returns Timestamped excerpts in the same order as the audio.
 */
export function mobileTranscript(result: TimedTranscript): Source['transcript'] {
  if (!result.text.trim()) return []
  if (!result.segments?.length) {
    throw new KnowledgeError('local-asr-timestamps-required', '请更新本地语音识别组件。手机学习需要带语音时间戳的转写。')
  }
  const transcript: Source['transcript'] = []
  for (const segment of result.segments) {
    const seconds = Number(segment.startSeconds.toFixed(3))
    const endSeconds = Number(segment.endSeconds.toFixed(3))
    const last = transcript.at(-1)
    if (last?.seconds === seconds) {
      last.endSeconds = Math.max(last.endSeconds ?? seconds, endSeconds)
      last.text += ' ' + segment.text
    } else {
      transcript.push({ seconds, endSeconds, text: segment.text })
    }
  }
  return transcript
}
