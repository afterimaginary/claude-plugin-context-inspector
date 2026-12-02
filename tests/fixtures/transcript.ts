/**
 * A synthetic transcript with the row shapes Claude Code 2.1.327 writes: two compactions of a made-up
 * recipes app, the setup rows around each, the request log rows that follow, and a subagent's row.
 * Every value is invented; the field names and nesting are copied from a real 2.1.327 transcript.
 */

export const SESSION = '0b7c4a52-5d0e-4f1e-9a63-2f8e1c7d9b40'
export const CWD = '/home/dev/recipes'
const VERSION = '2.1.327'

let clock = Date.parse('2026-11-28T09:00:00.000Z')
let count = 0
const tick = () => new Date((clock += 7000)).toISOString()
const uuid = () => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`

/** The fields every conversation row of 2.1.327 carries. */
const envelope = (parentUuid: string | null) => ({
  parentUuid,
  isSidechain: false,
  uuid: uuid(),
  timestamp: tick(),
  sessionKind: 'interactive',
  userType: 'external',
  entrypoint: 'cli',
  cwd: CWD,
  sessionId: SESSION,
  version: VERSION,
  gitBranch: 'main',
  dataFlowOn: false,
})

let last: string | null = null
const row = <T extends object>(fields: T) => {
  const one = { ...envelope(last), ...fields }
  last = one.uuid

  return one
}

const user = (content: unknown, uuidOf?: string) =>
  row({ type: 'user', promptId: 'p-1', message: { role: 'user', content }, ...(uuidOf ? { uuid: uuidOf } : {}) })
const assistant = (content: unknown[], uuidOf?: string) =>
  row({
    type: 'assistant',
    message: { id: `msg_${count}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: 'end_turn' },
    requestId: `req_${count}`,
    ...(uuidOf ? { uuid: uuidOf } : {}),
  })
const attachment = (body: object) => row({ type: 'attachment', attachment: body, rendered: [{ content: '' }], renderedRole: 'user' })

/** The rows Claude Code writes between turns that are not part of the conversation. */
const requestLog = (n: number) => [
  { type: 'api-request-shape', sessionId: SESSION, shapeHash: 'shape-1', timestamp: tick(), version: VERSION, shape: { system: [{ type: 'text', text: 'You are Claude Code.' }], tools: [] } },
  ...Array.from({ length: n }, (_, i) => ({
    type: 'api-request-blob',
    sessionId: SESSION,
    hash: `blob-${count}-${i}`,
    message: { role: i % 2 ? 'assistant' : 'user', content: [{ type: 'text', text: `earlier turn ${i}` }] },
  })),
  { type: 'tools-used', tools: ['Read', 'Edit', 'Bash'], sessionId: SESSION },
]

const boundary = (trigger: string, preTokens: number, postTokens: number, kept: string[]) =>
  row({
    parentUuid: null,
    logicalParentUuid: last,
    type: 'system',
    subtype: 'compact_boundary',
    content: 'Conversation compacted',
    level: 'info',
    compactMetadata: {
      trigger,
      preTokens,
      postTokens,
      cumulativeDroppedTokens: preTokens - postTokens,
      durationMs: 41250,
      precomputed: false,
      preCompactDiscoveredTools: ['mcp__docs__query-docs', 'WebFetch'],
      preCompactArtifactReadVersions: [],
      preservedSegment: { headUuid: kept[0], anchorUuid: kept[0], tailUuid: kept[kept.length - 1] },
      preservedMessages: { anchorUuid: kept[0], uuids: kept, allUuids: kept },
      preCompactOrganizations: [],
    },
    slug: 'recipes-app',
  })

/** The summary row as 2.1.327 wraps it: a preamble, the summary, then closing instructions. */
const summary = (body: string) =>
  row({
    type: 'user',
    promptId: 'p-2',
    message: {
      role: 'user',
      content:
        'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\n' +
        '<system-reminder>\n<tools-used-before-summary>Read, Edit, Bash</tools-used-before-summary>\n</system-reminder>\n' +
        `Summary:\n${body}\n\n\n` +
        `If you need specific details from before compaction (like exact code snippets, error messages, or content you generated), read the full transcript at: /home/dev/.claude/projects/-home-dev-recipes/${SESSION}.jsonl\n` +
        'Continue the conversation from where it left off without asking the user any further questions. Pick up the last task as if the break never happened.\n\n' +
        'The messages after this summary are the most recent messages from before compaction, kept verbatim.',
    },
    isVisibleInTranscriptOnly: true,
    isCompactSummary: true,
    turnPosition: { promptIndex: 3, turnIndex: 0 },
    slug: 'recipes-app',
  })

const file = (path: string, lines: number) =>
  attachment({
    type: 'file',
    filename: path,
    content: { type: 'text', file: { filePath: path, content: 'export const x = 1\n'.repeat(lines), numLines: lines, startLine: 1, totalLines: lines } },
    displayPath: path.replace(`${CWD}/`, ''),
    savedCopyFraming: { enveloped: true },
  })

/** The setup Claude Code attaches around a compaction; the panel leaves it out. */
const setup = () => [
  attachment({ type: 'deferred_tools_delta', addedNames: ['WebFetch'], addedLines: ['WebFetch'], removedNames: [], wireHiddenNames: [], readdedNames: [], pendingMcpServers: [], failedMcpServers: [] }),
  attachment({ type: 'skill_listing', content: '- recipe-style: house style for recipes', skillCount: 1, isInitial: true, names: ['recipe-style'], digests: ['d1'] }),
  attachment({ type: 'environment', snapshot: { workingDirectory: CWD, isWorktree: false, isGitRepo: true, additionalWorkingDirectories: [], platform: 'linux', shell: 'bash', osVersion: 'Linux 6.8' } }),
  attachment({ type: 'model', identity: { modelId: 'claude-opus-5-5', marketingName: 'Claude Opus 5.5', knowledgeCutoff: '2026-06' }, text: '' }),
]

export const FIRST_SUMMARY = [
  '1. **Primary Request and Intent:** Build a small recipes app: a list page, a recipe form and search.',
  '2. Key Technical Concepts:',
  '   - SQLite through Drizzle',
  '   - Server actions for the form',
  '3. Files and Code Sections:',
  '   - src/db/schema.ts: recipes and steps tables',
  '   - src/app/new/page.tsx: the recipe form',
  '4. Pending Tasks:',
  '   - Search by ingredient',
  '   - Photo upload',
].join('\n')

export const SECOND_SUMMARY = [
  '1. **Primary Request and Intent:** Build a small recipes app: a list page, a recipe form and search.',
  '2. Key Technical Concepts:',
  '   - SQLite through Drizzle',
  '   - Server actions for the form',
  '   - Full-text search with FTS5 — “porter” tokenizer',
  '3. Files and Code Sections:',
  '   - src/db/schema.ts: added a search index',
  '   - src/app/new/page.tsx: the recipe form',
  '   - src/app/search/page.tsx: search results',
  '4. Pending Tasks:',
  '   - Photo upload',
].join('\n')

const rows: object[] = [
  { type: 'custom-title', customTitle: 'Recipes app', sessionId: SESSION },
  { type: 'permission-mode', permissionMode: 'default', sessionId: SESSION },
  attachment({ type: 'instructions', files: [{ path: `${CWD}/CLAUDE.md`, type: 'Project', content: 'Use pnpm.' }] }),
  user('Build a recipes app with a list, a form and search.'),
  assistant([{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'pnpm create next-app' } }]),
  user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }]),
  ...requestLog(3),
  user('Keep the steps in their own table, please 🙂', 'kept-user-1'),
  assistant([{ type: 'text', text: 'Moved steps to a table of their own — schema updated.' }], 'kept-assistant-1'),
  { type: 'last-prompt', lastPrompt: 'Keep the steps in their own table', leafUuid: last, sessionId: SESSION },

  boundary('auto', 168420, 21880, ['kept-user-1', 'kept-assistant-1']),
  { type: 'data-flow-records', v: 1, sessionId: SESSION, records: [], snapshot: true },
  attachment({ type: 'instructions', files: [{ path: `${CWD}/CLAUDE.md`, type: 'Project', content: 'Use pnpm.' }] }),
  attachment({ type: 'date', date: '2026-11-28' }),
  summary(FIRST_SUMMARY),
  file(`${CWD}/src/db/schema.ts`, 40),
  file(`${CWD}/src/app/new/page.tsx`, 80),
  attachment({ type: 'compact_file_reference', filename: `${CWD}/pnpm-lock.yaml`, displayPath: 'pnpm-lock.yaml' }),
  attachment({
    type: 'task_status',
    taskId: 'b1',
    taskType: 'local_bash',
    description: 'pnpm dev',
    status: 'running',
    deltaSummary: null,
    outputFilePath: '/tmp/b1.out',
    shell: { command: 'pnpm dev', kind: 'bash', toolUseId: 'toolu_2' },
  }),
  ...setup(),
  ...requestLog(5),
  assistant([{ type: 'text', text: 'Picking up the search work.' }]),
  // After Claude's reply, a file attachment belongs to the conversation, not to the compaction.
  file(`${CWD}/src/lib/search.ts`, 12),

  user('Search should match ingredients too.', 'kept-user-2'),
  boundary('manual', 192034, 24310, ['kept-user-2']),
  summary(SECOND_SUMMARY),
  // A subagent's reply doesn't end the compaction's rows: only the main conversation's does.
  { ...assistant([{ type: 'text', text: 'A subagent looked through the photo libraries.' }]), isSidechain: true },
  file(`${CWD}/src/app/search/page.tsx`, 60),
  ...setup(),
  ...requestLog(2),
  assistant([{ type: 'text', text: 'Continuing with photo upload.' }]),
]

/** The transcript as Claude Code writes it: one JSON row a line, ending in a newline. */
export const TRANSCRIPT = `${rows.map(one => JSON.stringify(one)).join('\n')}\n`

/** The same session as a later Claude Code might write it: compactions whose summary rows this doesn't recognize. */
export const CHANGED_FORMAT = TRANSCRIPT.replaceAll('"isCompactSummary":true', '"compactSummary":{"v":2}')
