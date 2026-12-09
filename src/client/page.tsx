/** Knowledge collection browser with workspace selection and revision evidence. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { videoCitation } from '../video-links.ts'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import css from './page.module.css'
import { LearningPanel, timestamp } from './learning.tsx'
import type { StartStudy } from './learning.tsx'
import type { FollowLearning } from './learning.tsx'
import type { LearningId } from '../types.ts'

type Api = TypertClientRemote['knowledgeLibrary']
type DetailRequest = Parameters<Api['detail']>[0]
type CatalogRequest = Parameters<Api['catalog']>[0]
type WorkspaceId = CatalogRequest['workspaceId']
type EntryId = DetailRequest['id']
type Scope = CatalogRequest['scope']
type Choice = Pick<DetailRequest, 'id' | 'version' | 'offset'>
type Copy = PropsLocale<'knowledge.library'>['t']
type Reply<T> = { readonly ok: true; readonly value: T } | { readonly ok: false }
type Request<T> = (signal: AbortSignal) => Promise<Reply<T>>
type Result<T> = { readonly status: 'loaded'; readonly value: T; readonly refreshing?: true } | { readonly status: 'pending' | 'failed' }

function useLoad<T>(request: Request<T>, revision: number, retainKey?: string): Result<T> {
  const [settled, setSettled] = useState<{ request: Request<T>; revision: number; result: Result<T>; retainKey: string | undefined }>()
  useEffect(() => {
    const controller = new AbortController()
    const finish = (result: Result<T>) => {
      if (!controller.signal.aborted) setSettled({ request, revision, result, retainKey })
    }
    void request(controller.signal).then(
      (reply) => { finish(reply.ok ? { status: 'loaded', value: reply.value } : { status: 'failed' }) },
      () => { finish({ status: 'failed' }) },
    )
    return () => { controller.abort() }
  }, [request, revision, retainKey])
  if (settled?.request === request && settled.revision === revision) return settled.result
  if (retainKey !== undefined && settled?.retainKey === retainKey && settled.result.status === 'loaded') {
    return { ...settled.result, refreshing: true }
  }
  return { status: 'pending' }
}

function LoadFeedback({ status, retry, t }: { status: 'pending' | 'failed'; retry: () => void; t: Copy }) {
  return status === 'pending'
    ? <p role="status" className={css.empty}>{t('loading')}</p>
    : <div className={css.empty}><p role="alert">{t('loadFailed')}</p><Button onClick={retry}>{t('retry')}</Button></div>
}

function PageButtons({ back, next, change, t }: {
  back: number | undefined
  next: number | undefined
  change: (offset: number) => void
  t: Copy
}) {
  const previousPage = useCallback(() => { if (back !== undefined) change(back) }, [back, change])
  const nextPage = useCallback(() => { if (next !== undefined) change(next) }, [next, change])
  return back === undefined && next === undefined ? null : <div className={css.actions}>
    {back !== undefined && <Button onClick={previousPage}>{t('previous')}</Button>}
    {next !== undefined && <Button onClick={nextPage}>{t('next')}</Button>}
  </div>
}

/**
 * Display knowledge without a model request, using the owner-scoped Remote.
 * @param props - locale and library action surface of the main panel.
 * @returns Workspace picker and selected collection.
 */
export function LibraryPage({ api, followLearning, startStudy, t }: PropsRuntime<'main'> & InjectFace<{ api: Api; followLearning: FollowLearning; startStudy: StartStudy }> & PropsLocale<'knowledge.library'>) {
  const [selected, setSelected] = useState<WorkspaceId>()
  const [view, setView] = useState<'entries' | 'learning'>('entries')
  const [entry, setEntry] = useState<EntryId>()
  const [recording, setRecording] = useState<LearningId>()
  const openEntry = (id: EntryId): void => { setEntry(id); setView('entries') }
  const openRecording = (id: LearningId): void => { setRecording(id); setView('learning') }
  const [revision, setRevision] = useState(0)
  const reload = useCallback(() => { setRevision(value => value + 1) }, [])
  const request = useCallback((signal: AbortSignal) => api.workspaces(signal), [api])
  const result = useLoad(request, revision)
  const items = result.status === 'loaded' ? result.value : []
  const workspace = items.find(item => item.id === selected) ?? items[0]
  return <main className={css.page}>
    <header className={css.header}>
      <h1>{t('title')}</h1>
      {workspace && <label className={css.field}>{t('workspace')}
        <select aria-label={t('workspace')} value={workspace.id} onChange={(event) => { setEntry(undefined); setRecording(undefined); setSelected(items.find(item => item.id === event.target.value)?.id) }}>
          {items.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>}
    </header>
    {result.status !== 'loaded' ? <LoadFeedback status={result.status} retry={reload} t={t} />
      : workspace ? <>
        <div className={css.views} role="group" aria-label={t('libraryViews')}>
          <Button aria-pressed={view === 'entries'} variant={view === 'entries' ? 'primary' : 'ghost'}
            onClick={() => { setEntry(undefined); setView('entries') }}>{t('entriesTitle')}</Button>
          <Button aria-pressed={view === 'learning'} variant={view === 'learning' ? 'primary' : 'ghost'}
            onClick={() => { setView('learning') }}>{t('learningTitle')}</Button>
        </div>
        {view === 'entries' && <Collection key={`entries:${workspace.id}`} workspaceId={workspace.id} api={api} t={t} entry={entry} openRecording={openRecording} />}
        {view === 'learning' && <LearningPanel key={`learning:${workspace.id}`} workspaceId={workspace.id} api={api} follow={followLearning} startStudy={startStudy} openEntry={openEntry} initialSelection={recording} t={t} />}
      </>
        : <div className={css.empty}><p>{t('noWorkspace')}</p><Button onClick={reload}>{t('refresh')}</Button></div>}
  </main>
}

function Collection({ workspaceId, api, t, entry, openRecording }: {
  workspaceId: WorkspaceId; api: Api; t: Copy; entry: EntryId | undefined; openRecording: (id: LearningId) => void
}) {
  const [scope, setScope] = useState<Scope>('workspace')
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [selection, choose] = useState<Choice | undefined>(entry === undefined ? undefined : { id: entry, offset: 0 })
  const [revision, setRevision] = useState(0)
  const [mutation, setMutation] = useState<'pending' | 'failed' | number>()
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => { pending.current?.abort() }, [])
  const refresh = useCallback(() => { setRevision(value => value + 1) }, [])
  const request = useCallback((signal: AbortSignal) => api.catalog({ workspaceId, scope, query, offset }, signal),
    [api, workspaceId, scope, query, offset])
  const result = useLoad(request, revision)
  const info = result.status === 'loaded' ? result.value : undefined

  const selectScope = useCallback((value: Scope): void => {
    setScope(value)
    setOffset(0)
    choose(undefined)
  }, [])
  const showWorkspace = useCallback(() => { selectScope('workspace') }, [selectScope])
  const showPersonal = useCallback(() => { selectScope('personal') }, [selectScope])
  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value)
    setOffset(0)
  }, [])

  const runMutation = useCallback((action: (signal: AbortSignal) => Promise<Reply<number | boolean>>): void => {
    if (pending.current !== null) return
    const controller = new AbortController()
    pending.current = controller
    setMutation('pending')
    const finish = (outcome: 'failed' | number | undefined) => {
      if (controller.signal.aborted) return
      pending.current = null
      setMutation(outcome)
      if (outcome !== 'failed') refresh()
    }
    void action(controller.signal).then(
      (reply) => { finish(reply.ok ? typeof reply.value === 'number' ? reply.value : undefined : 'failed') },
      () => { finish('failed') },
    )
  }, [refresh])
  const mounted = info?.mounted
  const toggleMount = useCallback(() => {
    if (mounted !== undefined) runMutation(signal => api.mount({ workspaceId, mounted: !mounted }, signal))
  }, [mounted, runMutation, api, workspaceId])
  const shareLatest = useCallback((id: EntryId) => {
    runMutation(signal => api.share({ workspaceId, id }, signal))
  }, [runMutation, api, workspaceId])

  return <>
    <div className={css.toolbar}>
      <div className={css.actions}>
        <Button aria-pressed={scope === 'workspace'} onClick={showWorkspace}>{t('private')}</Button>
        <Button aria-pressed={scope === 'personal'} onClick={showPersonal}>{t('personal')}</Button>
      </div>
      <div className={css.actions}>
        <Button disabled={!info || mutation === 'pending'} onClick={toggleMount}>{t(mounted ? 'unmount' : 'mount')}</Button>
        <Button onClick={refresh}>{t('refresh')}</Button>
      </div>
    </div>
    {mutation === 'failed' && <p role="alert" className={css.notice}>{t('updateFailed')}</p>}
    {typeof mutation === 'number' && <p role="status" className={css.notice}>{t('shared', { version: mutation })}</p>}
    <div className={css.columns}>
      <section className={css.list} aria-label={t(scope === 'workspace' ? 'private' : 'personal')}>
        <Input type="search" value={query} aria-label={t('search')} placeholder={t('search')} maxLength={300} onChange={changeQuery} />
        {result.status !== 'loaded' ? <LoadFeedback status={result.status} retry={refresh} t={t} />
          : scope === 'personal' && !result.value.mounted ? <p className={css.empty}>{t('unmounted')}</p>
            : result.value.entries.length === 0 ? <p className={css.empty}>{t(query.trim() === '' ? 'empty' : 'noMatches')}</p>
              : <ul className={css.rows}>{result.value.entries.map(item => <li key={item.id}>
                <button type="button" aria-pressed={selection?.id === item.id} className={css.row}
                  onClick={() => { choose({ id: item.id, offset: 0 }) }}>
                  <span>{item.title}</span><small>{item.topic} · {t('version', { version: item.version })}</small>
                </button>
              </li>)}</ul>}
        <PageButtons t={t} back={offset === 0 ? undefined : Math.max(0, offset - 30)} next={info?.next} change={setOffset} />
      </section>
      <section className={css.detail} aria-label={t('evidence')}>
        {selection && (scope === 'workspace' || info?.mounted) ? <EntryDetail t={t} api={api}
          workspaceId={workspaceId} scope={scope} selection={selection} choose={choose} revision={revision} refresh={refresh}
          openRecording={openRecording} share={mutation === 'pending' ? undefined : shareLatest} />
          : <p className={css.empty}>{t('chooseEntry')}</p>}
      </section>
    </div>
  </>
}

function secureLink(value: string | undefined): string | undefined {
  if (!value || !URL.canParse(value)) return undefined
  const url = new URL(value)
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
}

function EntryDetail({ t, api, workspaceId, scope, selection, choose, revision, refresh, share, openRecording }: {
  t: Copy
  api: Api
  workspaceId: WorkspaceId
  scope: Scope
  selection: Choice
  choose: (next: Choice) => void
  revision: number
  refresh: () => void
  share?: ((id: EntryId) => void) | undefined
  openRecording: (id: LearningId) => void
}) {
  const request = useCallback((signal: AbortSignal) => api.detail({ workspaceId, scope, ...selection }, signal),
    [api, workspaceId, scope, selection])
  const result = useLoad(request, revision, `${workspaceId}:${scope}:${selection.id}`)
  const shareEntry = useCallback(() => { share?.(selection.id) }, [share, selection.id])
  const changeEvidencePage = useCallback((offset: number) => { choose({ ...selection, offset }) }, [choose, selection])
  if (result.status !== 'loaded') return <LoadFeedback status={result.status} retry={refresh} t={t} />
  const value = result.value
  return <article aria-busy={result.refreshing}>
    <div className={css.detailHeader}>
      <h2>{value.title}</h2>
      {scope === 'workspace' && <Button disabled={!share} onClick={shareEntry}>{t('share')}</Button>}
    </div>
    <div className={css.toolbar}>
      <label className={css.field}>{t('revisions')}
        <select aria-label={t('revisions')} value={selection.version ?? value.version}
          onChange={(event) => { choose({ id: value.id, offset: 0, version: Number(event.target.value) }) }}>
          {Array.from({ length: value.latest }, (_, index) => value.latest - index).map(version =>
            <option key={version} value={version}>{t('version', { version })}</option>)}
        </select>
      </label>
      {value.disputed && <span>{t('newEvidence')}</span>}
    </div>
    <h3>{t('claim')}</h3><p>{value.claim}</p>
    {value.background && <><h3>{t('background')}</h3><p>{value.background}</p></>}
    <h3>{t('evidence')}</h3>
    <ol className={css.evidence}>{value.evidence.map((proof, index) => {
      const transcript = proof.playback ? undefined : secureLink(proof.transcriptUrl)
      const source = secureLink(proof.url)
      const watch = source && videoCitation(source, proof.seconds)
      const frame = source && proof.frameSeconds !== undefined ? videoCitation(source, proof.frameSeconds) : undefined
      const recording = proof.learningId
      return <li key={selection.offset + index}>
        <small>{t(proof.relation)}</small>
        <blockquote>{proof.quote}</blockquote>
        <div className={css.actions}>
          {watch && <a href={watch.href} target="_blank" rel="noreferrer">
            {t(watch.capture ? 'mobileCitation' : watch.seeks ? 'watch' : 'sourceAtTime', { time: timestamp(proof.seconds, true) })}</a>}
          {!source && <small>{t('learningRecordingTime', { time: timestamp(proof.seconds, true) })}</small>}
          {recording && <Button onClick={() => { openRecording(recording) }}>{t('learningOpenRecording')}</Button>}
          {proof.playback && <small>{t('automaticTranscript')}</small>}
          {frame && proof.frameSeconds !== undefined && <a href={frame.href} target="_blank" rel="noreferrer">
            {t(frame.capture ? 'mobileFrame' : frame.seeks ? 'frameWatch' : 'frameSourceAtTime', { time: timestamp(proof.frameSeconds) })}</a>}
          {transcript && <a href={transcript} target="_blank" rel="noreferrer">{t('transcript')}</a>}
        </div>
      </li>
    })}</ol>
    <PageButtons t={t} back={selection.offset === 0 ? undefined : Math.max(0, selection.offset - 20)}
      next={value.next} change={changeEvidencePage} />
  </article>
}
