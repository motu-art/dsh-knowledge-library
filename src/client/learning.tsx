/** Workspace playlist, measured progress and retained learning results. */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { RemoteResult, TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type { EntryId, LearningFrameImage, LearningList, LearningListRequest, LearningTranscriptBlock } from '../types.ts'
import { videoCitation } from '../video-links.ts'
import css from './page.module.css'
import { MobilePanel } from './mobile.tsx'

type Api = TypertClientRemote['knowledgeLibrary']
type Copy = PropsLocale<'knowledge.library'>['t']
type Item = LearningList['items'][number]

const phoneChannels = ['wechat', 'douyin'] as const
const channels = [...phoneChannels, 'youtube', 'bilibili', 'web', 'mp4'] as const
type Channel = typeof channels[number]
type PhoneChannel = typeof phoneChannels[number]

/** Workspace-scoped stream supplied by the plugin's Client gateway. */
export type FollowLearning = (request: LearningListRequest, signal: AbortSignal) => AsyncIterable<LearningList>

/** Open a normal workspace conversation and submit its first learning request. */
export type StartStudy = (workspaceId: LearningListRequest['workspaceId'], text: string, signal: AbortSignal) => Promise<void>

/**
 * @param seconds - position in the source or recorded clip.
 * @param precise - include fractional seconds for timed speech citations.
 * @returns A minutes-and-seconds label.
 */
export function timestamp(seconds: number, precise = false): string {
  const total = Math.max(0, Math.floor(seconds))
  const whole = `${Math.floor(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`
  const fraction = Math.round(seconds * 1000) % 1000
  return precise && fraction > 0 ? `${whole}.${String(fraction).padStart(3, '0').replace(/0+$/u, '')}` : whole
}

function issueText(issue: string | undefined, t: Copy): string {
  switch (issue) {
    case 'unsupported-video': return t('learningInvalidLink')
    case 'video-share-unavailable': return t('learningShareUnavailable')
    case 'playback-multiple-videos': return t('learningMultipleVideos')
    case 'playback-no-video': return t('learningNoVideo')
    case 'playback-part-mismatch': return t('learningPartMismatch')
    case 'learning-batch-size': return t('learningBatchLimit')
    case 'local-asr-required': return t('learningLocalAsr')
    case 'learning-playback-disabled':
    case 'playback-browser-unavailable': return t('learningBrowser')
    case 'playback-duration': return t('learningTooLong')
    case 'playback-unavailable':
    case 'playback-timeline':
    case 'playback-source-changed': return t('learningPlaybackFailed')
    case 'playback-no-speech': return t('learningNoSpeech')
    case 'learning-agent-incomplete':
    case 'learning-review-incomplete':
    case 'learning-organizing-failed': return t('learningOrganizeFailed')
    case 'learning-queue-stopped': return t('learningQueueStopped')
    default: return t('learningActionFailed')
  }
}

const active = (row: Item): boolean => row.status === 'playing' || row.status === 'organizing'
const pending = (row: Item): boolean => active(row) || row.status === 'queued'

/**
 * Show learning channels and their shared workspace queue.
 * @param props - scoped workspace, remote transport, and navigation to saved entries.
 * @returns Queue controls, history and selected-video detail.
 */
export function LearningPanel({ workspaceId, api, follow, startStudy, openEntry, initialSelection, t }: {
  workspaceId: LearningListRequest['workspaceId']
  api: Api
  follow: FollowLearning
  startStudy: StartStudy
  openEntry: (id: EntryId) => void
  initialSelection: Item['id'] | undefined
  t: Copy
}) {
  const [value, setValue] = useState<LearningList>()
  const [revision, setRevision] = useState(0)
  const [offline, setOffline] = useState(false)
  const [links, setLinks] = useState('')
  const [channel, setChannel] = useState<Channel>()
  const [openedPhones, setOpenedPhones] = useState<Partial<Record<PhoneChannel, true>>>({})
  const [phoneSetupRevision, setPhoneSetupRevision] = useState(0)
  const [selected, setSelected] = useState(initialSelection)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string>()
  const mutation = useRef<AbortController | undefined>(undefined)
  const queueHeading = useRef<HTMLHeadingElement>(null)
  useEffect(() => () => { mutation.current?.abort() }, [])
  useEffect(() => { if (initialSelection) queueHeading.current?.focus() }, [initialSelection])
  useEffect(() => {
    const observation = new AbortController()
    void (async () => {
      try {
        for await (const current of follow({ workspaceId }, observation.signal)) {
          if (observation.signal.aborted) return
          setValue(current)
          setOffline(false)
        }
      } catch (_error) {
        if (observation.signal.aborted) return
      }
      if (!observation.signal.aborted) setOffline(true)
    })()
    return () => { observation.abort() }
  }, [follow, revision, workspaceId])

  async function change(action: (signal: AbortSignal) => Promise<RemoteResult<object | boolean>>, onSuccess?: () => void): Promise<void> {
    if (mutation.current) return
    const controller = new AbortController()
    mutation.current = controller
    setBusy(true)
    setFeedback(undefined)
    try {
      const reply = await action(controller.signal)
      if (!controller.signal.aborted) {
        if (reply.ok) onSuccess?.()
        else setFeedback(issueText(reply.error.code === 'knowledgeLibrary/learning-request' ? reply.error.details.issue : undefined, t))
      }
    } catch (_error) {
      if (!controller.signal.aborted) setFeedback(t('learningActionFailed'))
    } finally {
      mutation.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const urls = links.trim().split(/\s+/).filter(Boolean)
    void change(async signal => {
      if (value?.paused) return api.addLearning({ workspaceId, urls }, signal)
      await startStudy(workspaceId, t('learningLinksStudy', { urls: urls.join('\n') }), signal)
      return { ok: true, value: true }
    }, () => {
      setLinks('')
      setSelected(undefined)
    })
  }
  const queued = value?.items.filter(pending) ?? []
  const history = value?.items.filter(row => !pending(row)).sort((a, b) => b.updatedAt - a.updatedAt) ?? []
  const current = value?.items.find(row => row.id === selected) ?? queued.find(active) ?? queued[0] ?? history[0]
  const disabled = busy || offline || value?.blocked === true
  const ready = !disabled && value?.playbackReady === true
  const status = (row: Item): string => {
    if (row.stopping) return t('learning.stopping')
    if (row.reviewRequired) return t('learningReviewRequired')
    return t(`learning.${row.status}`)
  }
  const renderRows = (rows: Item[]) => <ol className={css.rows}>{rows.map(row => <li key={row.id}>
    <button type="button" className={css.row} aria-pressed={row.id === current?.id} onClick={() => { setSelected(row.id) }}>
      <span>{row.title}</span><small>{status(row)}</small>
    </button>
  </li>)}</ol>

  return <section aria-label={t('learningTitle')} className={css.learning}>
    <section aria-labelledby="knowledge-learning-channels" className={css.learningSources}>
      <h2 id="knowledge-learning-channels">{t('learningChannels')}</h2>
      <div className={css.channelActions} role="group" aria-labelledby="knowledge-learning-channels">
        {channels.map(value => <Button key={value} type="button" aria-pressed={value === channel} aria-controls="knowledge-learning-source"
          variant={channel === value ? 'primary' : 'outline'} onClick={() => {
            setChannel(value)
            if (value === 'wechat' || value === 'douyin') setOpenedPhones(opened => ({ ...opened, [value]: true }))
          }}>{t(`learning.channel.${value}`)}</Button>)}
      </div>
      <div id="knowledge-learning-source">
        {channel !== 'wechat' && channel !== 'douyin' && <form className={css.learningForm} onSubmit={submit}>
          <label htmlFor="knowledge-video-links">{t('learningLinks')}</label>
          <textarea id="knowledge-video-links" rows={2}
            placeholder={channel ? t(`learning.hint.${channel}`) : t('learningLinksHint')} maxLength={8000}
            value={links} onChange={event => { setLinks(event.target.value) }} />
          <div className={css.actions}>
            <Button type="submit" variant="primary" disabled={!ready || links.trim().length === 0}>
              {t(value?.paused ? 'learningAdd' : 'learningStart')}
            </Button>
          </div>
          {value && !value.playbackReady && <p className={css.learningStatus} role="status">{t('learningBrowser')}</p>}
        </form>}
        {phoneChannels.map(value => openedPhones[value] && <div key={value} hidden={channel !== value}>
          <MobilePanel platform={value === 'wechat' ? 'wechat-channels' : value} workspaceId={workspaceId}
            api={api} startStudy={startStudy} setupRevision={phoneSetupRevision}
            onInstalled={() => { setPhoneSetupRevision(revision => revision + 1) }} t={t} />
        </div>)}
      </div>
    </section>
    <div className={css.toolbar}>
      <h2 className={css.learningHeading} tabIndex={-1} ref={queueHeading}>{t('learningQueue')}</h2>
      {value && <Button disabled={disabled || (!value.paused && queued.length === 0)} onClick={() => {
        void change(signal => api.pauseLearning({ workspaceId, paused: !value.paused }, signal))
      }}>{t(value.paused ? 'learningResume' : 'learningPause')}</Button>}
    </div>
    {feedback && <p role="alert" className={css.warning}>{feedback}</p>}
    {offline && <div className={css.actions}><p role="alert">{t('loadFailed')}</p>
      <Button onClick={() => { setRevision(n => n + 1) }}>{t('retry')}</Button></div>}
    {value?.blocked && <p role="alert" className={css.warning}>{t('learningQueueStopped')}</p>}
    {value?.paused && <p role="status">{t('learningPaused')}</p>}
    {!value && !offline && <p role="status">{t('loading')}</p>}
    {value && <div className={current ? css.columns : undefined}>
      <div className={css.list}>
        <h3>{t('learningCurrent')}</h3>
        {queued.length === 0 ? <p>{t('learningQueueEmpty')}</p> : renderRows(queued)}
        <h3>{t('learningHistory')}</h3>
        {history.length === 0 ? <p>{t('learningHistoryEmpty')}</p> : renderRows(history)}
      </div>
      {current && <div className={css.detail}>
        <article aria-label={t('learningVideo')}>
          <h2>{current.title}</h2>
          <p className={css.learningMeta}><span role="status">{status(current)}</span>
            {current.playbackRate && <span>{current.playbackRate}×</span>}
            <time dateTime={new Date(current.updatedAt).toISOString()}>{new Date(current.updatedAt).toLocaleString()}</time></p>
          {current.progress && current.status === 'playing' && <div className={css.learningProgress}>
            <progress aria-label={t('learningPlaybackProgress')} value={current.progress.seconds} max={current.progress.duration} />
            <span>{timestamp(current.progress.seconds)} / {timestamp(current.progress.duration)}</span>
          </div>}
          {current.issue && <p role="alert" className={css.warning}>{issueText(current.issue, t)}</p>}
          <div className={css.actions}>
            {current.url ? <a href={current.url} target="_blank" rel="noreferrer">{t('learningOpenVideo')}</a>
              : <span>{t('learningLocalRecording')}</span>}
            {pending(current) && <Button disabled={disabled || current.stopping === true}
              onClick={() => { void change(signal => api.actLearning({ workspaceId, id: current.id, action: 'cancel' }, signal)) }}>
              {t('learningCancel')}
            </Button>}
            {current.status === 'queued' && queued.filter(row => row.status === 'queued')[0]?.id !== current.id &&
              <Button disabled={disabled} onClick={() => {
                void change(signal => api.actLearning({ workspaceId, id: current.id, action: 'earlier' }, signal))
              }}>{t('learningEarlier')}</Button>}
            {['failed', 'interrupted', 'cancelled'].includes(current.status) &&
              <Button disabled={disabled || (!!current.url && !ready)} onClick={() => {
                void change(signal => api.actLearning({ workspaceId, id: current.id, action: 'retry' }, signal))
              }}>{t('learningRetry')}</Button>}
          </div>
          {!!current.frameTimes?.length && <Keyframes key={`frames:${current.id}`} row={current} api={api} workspaceId={workspaceId} t={t} />}
          {!current.url && <LocalTranscript key={`transcript:${current.id}`} row={current} api={api} workspaceId={workspaceId} t={t} />}
          {current.changes && <section>
            <h3>{t('learningResults')}</h3>
            {current.changes.length === 0 ? <p>{t(current.reviewRequired ? 'learningReviewNoClaims' : 'learningNoClaims')}</p> : <ol className={css.rows}>
              {current.changes.map(({ id, title, kind }, index) => <li key={`${id}:${index}`}>
                <button type="button" className={css.row} onClick={() => { openEntry(id) }}>
                  <span>{title}</span><small>{t(`learning.change.${kind}`)}</small>
                </button>
              </li>)}
            </ol>}
          </section>}
          {!!current.rejected?.length && <details>
            <summary>{t('rejectedEvidence', { count: current.rejected.length })}</summary>
            <ol>{current.rejected.map(({ title, seconds, reason }, index) => <li key={index}>
              <strong>{title}</strong> · {timestamp(seconds, true)}<p>{reason}</p>
            </li>)}</ol>
          </details>}
          {current.priorAttempts.length > 0 && <section>
            <h3>{t('learningAttempts', { count: current.attempt })}</h3>
            <ol>{current.priorAttempts.map((attempt, index) => <li key={index}>
              {t(`learning.${attempt.status}`)} · <time dateTime={new Date(attempt.at).toISOString()}>
                {new Date(attempt.at).toLocaleString()}
              </time>{attempt.issue && ` · ${issueText(attempt.issue, t)}`}
            </li>)}</ol>
          </section>}
        </article>
      </div>}
    </div>}
  </section>
}

function LocalTranscript({ row, api, workspaceId, t }: { row: Item; api: Api; workspaceId: LearningListRequest['workspaceId']; t: Copy }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<LearningTranscriptBlock[] | 'failed'>()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void api.learningTranscript({ workspaceId, id: row.id }, controller.signal).then(reply => {
      if (!controller.signal.aborted) setResult(reply.ok ? reply.value : 'failed')
    }, () => { if (!controller.signal.aborted) setResult('failed') })
    return () => { controller.abort() }
  }, [api, open, row.id, workspaceId])
  return <details onToggle={event => { setOpen(event.currentTarget.open) }}>
    <summary>{t('learningViewTranscript')}</summary>
    {result === 'failed' && <p role="alert">{t('loadFailed')}</p>}
    {result === undefined && <p role="status">{t('loading')}</p>}
    {Array.isArray(result) && (result.length === 0 ? <p>{t('learningNoSpeech')}</p> : <ol>
      {result.map(({ text, seconds }) => <li key={seconds}><time>{timestamp(seconds, true)}</time> {text}</li>)}
    </ol>)}
  </details>
}

function Keyframes({ row, api, workspaceId, t }: { row: Item; api: Api; workspaceId: LearningListRequest['workspaceId']; t: Copy }) {
  const [time, setTime] = useState<number>()
  const [preview, setPreview] = useState<LearningFrameImage>()
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (time === undefined) return
    const controller = new AbortController()
    void api.learningFrame({ workspaceId, id: row.id, seconds: time }, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (result.ok) setPreview(result.value)
      else setFailed(true)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => { controller.abort() }
  }, [api, revision, row.id, time, workspaceId])
  const source = time === undefined || row.url === undefined ? undefined : videoCitation(row.url, time)
  return <section>
    <h3>{t('keyframes')}</h3>
    <div className={css.actions}>{row.frameTimes?.map(seconds => <Button key={seconds} aria-pressed={time === seconds}
      onClick={() => { setPreview(undefined); setFailed(false); setTime(seconds); setRevision(value => value + 1) }}>
      {timestamp(seconds)}
    </Button>)}</div>
    {failed && <p role="alert">{t('frameFailed')}</p>}
    {time !== undefined && !failed && !preview && <p role="status">{t('loading')}</p>}
    {time !== undefined && preview && <figure className={css.keyframe}>
      <img src={`data:${preview.mediaType};base64,${preview.data}`} alt={t('framePreview', { time: timestamp(time) })} />
      <figcaption>{source ? <a href={source.href} target="_blank" rel="noreferrer">{t(source.capture ? 'mobileFrame' : source.seeks ? 'frameWatch' : 'frameSourceAtTime', { time: timestamp(time) })}</a>
        : t('framePreview', { time: timestamp(time) })}</figcaption>
    </figure>}
  </section>
}
