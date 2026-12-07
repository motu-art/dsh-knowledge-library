/** Mount the owner’s Knowledge Library page and navigation while the plugin is enabled. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { IconListPenOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import contribution from '@deepseek-ai/dsh-knowledge-library/remote'
import { NS, en, zh } from './locales.ts'
import { LibraryPage } from './page.tsx'

const panel = 'knowledge-library'

/** Services that own the page and its Remote. */
export const inject = ['remote', 'slots', 'locale']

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
  const ui = ctx.inject(['remote.knowledgeLibrary', 'slots', 'locale'], (scope) => {
    scope.effect(() => scope.locale.register(NS, { zh, en }), 'knowledge library labels')
    scope.effect(() => scope.slots.inject('main', () => scope.slots.register({
      name: 'main', key: panel, locale: NS,
      inject: () => ({ api: scope.remote.knowledgeLibrary }),
    }, LibraryPage)), 'knowledge library page')
    scope.effect(() => scope.slots.inject('sidebar.panellist', () => scope.slots.register({
      name: 'sidebar.panellist', id: panel, order: 20, locale: NS,
      label: () => scope.locale.bind(NS)('title'),
    }, SidebarIcon)), 'knowledge library navigation')
  })
  try { await ui } catch (error) { await ui.dispose(); await stopRemote(); throw error }
  return async () => { await ui.dispose(); await stopRemote() }
}
