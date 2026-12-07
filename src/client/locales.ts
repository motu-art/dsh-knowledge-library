/** Locale-owned knowledge library navigation, controls and feedback. */
export const NS = 'knowledge.library'

/** Simplified Chinese copy. */
export const zh = {
  title: '知识库', workspace: '工作区', private: '工作区私有库', personal: '个人库',
  mount: '挂载个人库', unmount: '卸载个人库', refresh: '刷新', search: '搜索标题、主张或证据',
  empty: '暂无知识条目。可以在对话中收录带时间戳的公开逐字稿。',
  noMatches: '没有匹配的条目。', noWorkspace: '请先添加工作区。',
  unmounted: '挂载个人库后，可以在此工作区查看已共享的知识。',
  chooseEntry: '选择条目查看证据', loading: '正在加载…', retry: '重试',
  loadFailed: '无法加载知识库，请重试。', updateFailed: '无法更新知识库，请重试。',
  shared: '已将版本 {version} 共享到个人库。', share: '共享最新版本到个人库',
  version: '版本 {version}', revisions: '版本', previous: '上一页', next: '下一页',
  claim: '主张', background: '背景说明', evidence: '原始证据', newEvidence: '存在不同结论',
  watch: '观看 {time} 处原视频', transcript: '发布方逐字稿',
  supports: '支持', qualifies: '补充适用条件', contradicts: '不同结论', retells: '转述',
}

/** English copy with the same keys. */
export const en: Record<keyof typeof zh, string> = {
  title: 'Knowledge library', workspace: 'Workspace', private: 'Private workspace library', personal: 'Personal library',
  mount: 'Mount personal library', unmount: 'Unmount personal library', refresh: 'Refresh', search: 'Search titles, claims, or evidence',
  empty: 'No entries yet. To add knowledge, collect a public timestamped transcript in a conversation.',
  noMatches: 'No matching entries.', noWorkspace: 'Add a workspace first.',
  unmounted: 'Mount your personal library to see shared entries in this workspace.',
  chooseEntry: 'Select an entry to see its evidence', loading: 'Loading…', retry: 'Retry',
  loadFailed: 'Could not load the knowledge library. Try again.', updateFailed: 'Could not update the knowledge library. Try again.',
  shared: 'Shared version {version} to your personal library.', share: 'Share latest version to personal library',
  version: 'Version {version}', revisions: 'Versions', previous: 'Previous page', next: 'Next page',
  claim: 'Claim', background: 'Background', evidence: 'Source evidence', newEvidence: 'Conflicting conclusions',
  watch: 'Watch the original video at {time}', transcript: 'Publisher transcript',
  supports: 'Supports', qualifies: 'Qualifies', contradicts: 'Contradicts', retells: 'Retells',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { [NS]: keyof typeof zh }
}
