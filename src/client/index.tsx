/** Mount the owner’s Knowledge Library page and navigation while the plugin is enabled. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconListPenOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import contribution from '@deepseek-ai/dsh-knowledge-library/remote'
import { NS, en, zh } from './locales.ts'
import { LibraryPage } from './page.tsx'
import type { FollowLearning, StartStudy } from './learning.tsx'
import type { LearningList } from '../types.ts'

const panel = 'knowledge-library'

/** Services that own the page and its Remote. */
export const inject = ['remote', 'slots', 'locale', 'sessions', 'uiWorkspace']

function SidebarIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconListPenOutlineRegular size={size} />
}

/**
 * Register the navigation row and page after mounting the generated Remote.
 * @param ctx - client context.
 * @returns Disposal of the page and Remote registrations.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const stopRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.knowledgeLibrary', 'slots', 'locale', 'sessions', 'uiWorkspace'], (scope) => {
    const followLearning: FollowLearning = async function* (request, signal) {
      const stream = scope.remote.$stream<LearningList>({
        name: 'Knowledge learning',
        open: caller => scope.remote.knowledgeLibrary.followLearning(request, caller),
        ended: () => new Error('Knowledge learning stream ended'),
      })
      const close = (): void => { void stream.dispose().catch(error => scope.logger.warn('Knowledge learning observation did not close.', error)) }
      signal.addEventListener('abort', close, { once: true })
      try {
        signal.throwIfAborted()
        for await (const item of stream) {
          item.accept()
          yield item.value
        }
      } finally {
        signal.removeEventListener('abort', close)
        await stream.dispose()
      }
    }
    const startStudy: StartStudy = async (workspaceId, text, signal) => {
      signal.throwIfAborted()
      const sessionId = await scope.sessions.create({ workspaceId })
      signal.throwIfAborted()
      await scope.sessions.using(sessionId, { source: 'workspaceOperation', signal }, async ({ binding }) => {
        const result = await binding.session.prompt([{ type: 'text', text }], 'queue', signal)
        if (!result.ok) throw Error(result.error.message)
        if (!signal.aborted) scope.uiWorkspace.openSession(sessionId)
      })
    }
    scope.effect(() => scope.locale.register(NS, { zh, en }), 'knowledge library labels')
    scope.effect(() => scope.slots.inject('main', () => scope.slots.register({
      name: 'main', key: panel, locale: NS,
      inject: () => ({ api: scope.remote.knowledgeLibrary, followLearning, startStudy }),
    }, LibraryPage)), 'knowledge library page')
    scope.effect(() => scope.slots.inject('sidebar.panellist', () => scope.slots.register({
      name: 'sidebar.panellist', id: panel, order: 20, locale: NS,
      label: () => scope.locale.bind(NS)('title'),
    }, SidebarIcon)), 'knowledge library navigation')
  })
  try { await ui } catch (error) { await ui.dispose(); await stopRemote(); throw error }
  return async () => { await ui.dispose(); await stopRemote() }
}
