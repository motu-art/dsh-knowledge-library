/** Install the Android companion and start a phone study in the selected workspace. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type { MobileLearningRequest, MobileSetupStatus, PhonePlatform } from '../types.ts'
import css from './page.module.css'
import type { StartStudy } from './learning.tsx'

type Api = TypertClientRemote['knowledgeLibrary']
type Copy = PropsLocale<'knowledge.library'>['t']
type Phase = MobileSetupStatus['phase']
type Action = 'check' | 'install' | 'study'
const studySkill = '/phone-topic-study'

function setupText(phase: Phase, t: Copy): string {
  return t(`mobile.phase.${phase}`)
}

/**
 * @param props - playback app, workspace, owner-scoped calls and queue navigation.
 * @returns Setup instructions, connection check and explicit study controls.
 */
export function MobilePanel({ api, workspaceId, platform, startStudy, setupRevision, onInstalled, t }: {
  api: Api; workspaceId: MobileLearningRequest['workspaceId']; platform: PhonePlatform; startStudy: StartStudy
  setupRevision: number; onInstalled: () => void; t: Copy
}) {
  const [setup, setSetup] = useState<MobileSetupStatus>()
  const [topic, setTopic] = useState('')
  const [count, setCount] = useState(3)
  const [currentVideo, setCurrentVideo] = useState(false)
  const [action, setAction] = useState<Action>()
  const [notice, setNotice] = useState<string>()
  const pending = useRef<AbortController | null>(null)
  const [installError, setInstallError] = useState<string>()
  const douyin = platform === 'douyin'
  const needsInstall = setup?.phase === 'assistant-missing' || setup?.phase === 'assistant-outdated' || setup?.phase === 'assistant-incomplete'

  const run = useCallback(async (kind: Action, job: (signal: AbortSignal) => Promise<void>): Promise<void> => {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setAction(kind)
    setNotice(undefined)
    try { await job(controller.signal) }
    catch (error) {
      if (!controller.signal.aborted) {
        setNotice(error instanceof Error ? error.message : t('learningActionFailed'))
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setAction(undefined)
      }
    }
  }, [t])

  const check = useCallback(() => run('check', async (signal) => {
    setInstallError(undefined)
    const response = await (douyin ? api.douyinStatus(signal) : api.mobileStatus(signal))
    if (signal.aborted) return
    if (!response.ok) {
      setSetup(undefined)
      throw Error(t('mobile.phase.check-failed'))
    }
    setSetup(response.value)
  }), [api, douyin, run, t])

  useEffect(() => { void check() }, [check, setupRevision])
  useEffect(() => () => {
    pending.current?.abort()
    pending.current = null
  }, [])

  const install = () => run('install', async (signal) => {
    setInstallError(undefined)
    const response = await api.installMobileCompanion({ platform }, signal)
    if (signal.aborted) return
    if (!response.ok) {
      const issue = response.error.code === 'knowledgeLibrary/mobile-request' ? response.error.details.issue : undefined
      if (issue === 'mobile-install-signature') setInstallError(t('mobileInstallSignature'))
      else if (issue === 'mobile-installer-unavailable') setInstallError(t('mobileInstallerUnavailable'))
      else if (issue === 'android-study-busy') setInstallError(t('mobileBusy'))
      else setInstallError(t('mobileInstallUnconfirmed'))
      return
    }
    setSetup(response.value)
    onInstalled()
  })

  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (setup?.phase !== 'ready' || !topic.trim()) return
    const prompt = douyin ? t('mobileDouyinStudyPrompt', { topic: topic.trim(), count })
      : t(currentVideo ? 'mobileChannelsStudyPrompt' : 'mobileChannelsSearchPrompt', { topic: topic.trim(), count })
    void run('study', signal => startStudy(workspaceId, `${studySkill} ${prompt}`, signal))
  }

  return <section className={`${css.detail} ${css.mobile}`}>
    <div className={css.detailHeader}>
      <h2>{t(douyin ? 'mobileDouyin' : 'mobileChannels')}</h2>
      <div className={css.actions}>
        {needsInstall && <Button variant="primary" onClick={() => { void install() }} disabled={!!action || !setup?.installerReady}>
          {t(setup?.installedVersion ? 'mobileUpdate' : 'mobileInstall')}
        </Button>}
        <Button onClick={() => { void check() }} disabled={!!action}>{t('mobileCheck')}</Button>
      </div>
    </div>
    <div className={css.mobileStatus} role="status">
      {action === 'install' && t('mobileInstalling')}
      {action === 'check' && t('mobileChecking')}
      {action !== 'install' && action !== 'check' && setup && (setup.phase === 'ready'
        ? t(douyin ? 'mobileDouyinReady' : currentVideo ? 'mobile.phase.ready' : 'mobileChannelsSearchReady')
        : setupText(setup.phase, t))}
      {needsInstall && !setup?.installerReady && <span>{t('mobileInstallerUnavailable')}</span>}
    </div>
    {installError && <p role="alert" className={css.mobileStatus}>{installError}</p>}
    <form className={css.mobileForm} onSubmit={start}>
      {!douyin && <label className={css.field}>{t('mobileStudyMode')}
        <select value={currentVideo ? 'current' : 'search'} disabled={action === 'study'}
          onChange={event => { setCurrentVideo(event.target.value === 'current') }}>
          <option value="search">{t('mobileStudyBySearch')}</option>
          <option value="current">{t('mobileStudyCurrentVideo')}</option>
        </select>
      </label>}
      <label className={css.mobileField}>{t('mobileTopic')}
        <Input value={topic} onChange={event => { setTopic(event.target.value) }} maxLength={100} disabled={action === 'study'} placeholder={t('mobileTopicHint')} />
      </label>
      {(douyin || !currentVideo) && <label className={css.field}>{t(douyin ? 'mobileCount' : 'mobileStudyCount')}
        <select value={count} disabled={action === 'study'} onChange={event => { setCount(Number(event.target.value)) }}>
          {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </label>}
      <Button type="submit" variant="primary" disabled={!!action || setup?.phase !== 'ready' || !topic.trim()}>{t('learningStart')}</Button>
    </form>
    {action === 'study' && <p className={css.mobileStatus} role="status">{t('mobileOpeningStudy')}</p>}
    {notice && <p className={css.mobileStatus} role="alert">{notice}</p>}
    <p className={css.mobileStatus}>{t('mobileSlashHint', { command: studySkill })}</p>
    <details className={css.mobileGuide}>
      <summary>{t('mobileSetup')}</summary>
      <ol className={css.mobileSteps}>
        <li>{t('mobileConnectStep')}</li>
        <li>{t('mobileInstallStep')}</li>
        <li>{t(douyin ? 'mobileDouyinAuthorizeStep' : 'mobileAuthorizeStep')}</li>
      </ol>
      {setup?.installedVersion && <p className={css.mobileStatus}>{t('mobileVersion', { version: setup.installedVersion, minimum: setup.requiredVersion })}</p>}
    </details>
  </section>
}
