/** Supply a durable workspace and a deterministic transcript to the snapshot profile. */
export const name = 'knowledge-library-fixture'
export const inject = ['workspaceRegistry', 'web']

export async function apply(ctx) {
  await ctx.workspaceRegistry.create(process.cwd())
  ctx.web.registerFetchProvider({
    id: 'knowledge-fixture',
    available: () => true,
    async fetch({ url }) {
      return { url, statusCode: 200, truncated: false, body: { kind: 'text',
        content: '## Transcript\n[18:27](https://www.youtube.com/watch?v=b_Fz1-fdNNE&t=1107s) The first citations appeared after two to three days.' } }
    },
  })
}
