import type { EngineInterface } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { cleanSummary, parseGoTo, sectionsOf } from '../hooks/parse'
import { FORMAT_PROBLEM } from '../hooks/register'
import { findTranscript, forEachLine, readCompactions } from '../hooks/transcript'
import { CHANGED_FORMAT, CWD, FIRST_SUMMARY, SECOND_SUMMARY, SESSION, TRANSCRIPT } from './fixtures/transcript'

type On = Parameters<TestBody>[1]

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const MIB = 1024 * 1024

/** Byte ranges of a file as the engine reads them: a range that cuts a character gives U+FFFD at that edge. */
const rangeOf = (bytes: Uint8Array, offset = 0, length = bytes.length) => decoder.decode(bytes.slice(offset, offset + length))

/** A stand-in `$` for the reading functions alone: one file, its folder, the environment and the session id. */
const fakeEngine = (opts: { files?: Record<string, string>; env?: Record<string, string>; session?: string }) => {
  const files = new Map(Object.entries(opts.files ?? {}).map(([path, text]) => [path, encoder.encode(text)]))
  const engine = {
    env: { get: async (name: string) => opts.env?.[name] },
    session: { id: async () => opts.session ?? '' },
    fs: {
      list: async (dir: string) => {
        const names = new Set([...files.keys()].filter(p => p.startsWith(`${dir}/`)).map(p => p.slice(dir.length + 1).split('/')[0]!))
        return [...names].map(name => ({ name, kind: [...files.keys()].some(p => p.startsWith(`${dir}/${name}/`)) ? 'dir' : 'file', size: 0, mtimeMs: 0, isLink: false }))
      },
      stat: async (path: string) => {
        const bytes = files.get(path)
        if (!bytes) throw new Error(`ENOENT: ${path}`)
        return { kind: 'file', size: bytes.length, mtimeMs: 0, isLink: false }
      },
      read: async (path: string, range: { offset?: number; length?: number } = {}) => rangeOf(files.get(path)!, range.offset, range.length),
    },
  }

  return engine as unknown as EngineInterface
}

const PATH = `/home/dev/.claude/projects/-home-dev-recipes/${SESSION}.jsonl`
const longestLine = Math.max(...TRANSCRIPT.split('\n').map(line => encoder.encode(line).length))

test('reads both compactions from a 2.1.327 transcript', async () => {
  const { compactions, boundaries } = await readCompactions(fakeEngine({ files: { [PATH]: TRANSCRIPT } }), PATH)
  expect(boundaries).toBe(2)
  expect(compactions.length).toBe(2)
  const [first, second] = compactions
  expect(first?.trigger).toBe('auto')
  expect(first?.preTokens).toBe(168420)
  expect(first?.postTokens).toBe(21880)
  expect(first?.summary).toBe(FIRST_SUMMARY)
  expect(second?.summary).toBe(SECOND_SUMMARY)
  expect(first?.context.files.map(f => [f.name.replace(`${CWD}/`, ''), f.isNameOnly === true])).toEqual([
    ['src/db/schema.ts', false],
    ['src/app/new/page.tsx', false],
    ['pnpm-lock.yaml', true],
  ])
  expect(first?.context.files[0]?.lines).toBe(40)
  expect(first?.context.tasks.map(t => t.name)).toEqual(['pnpm dev (running)'])
  expect(first?.context.tools).toEqual(['mcp__docs__query-docs', 'WebFetch'])
  expect(first?.context.kept.map(m => [m.role, m.text])).toEqual([
    ['user', 'Keep the steps in their own table, please 🙂'],
    ['assistant', 'Moved steps to a table of their own — schema updated.'],
  ])
  // The subagent's reply inside the second compaction's rows doesn't cut them short.
  expect(second?.trigger).toBe('manual')
  expect(second?.context.files.map(f => f.name)).toEqual([`${CWD}/src/app/search/page.tsx`])
  expect(second?.context.kept.map(m => m.text)).toEqual(['Search should match ingredients too.'])
})

test('reading in small ranges gives the same compactions as one read', async () => {
  const engine = fakeEngine({ files: { [PATH]: TRANSCRIPT } })
  const whole = await readCompactions(engine, PATH)
  for (const chunk of [longestLine + 1, longestLine + 37, 2 * longestLine + 5, 3 * longestLine - 11]) {
    expect(await readCompactions(engine, PATH, chunk), `ranges of ${chunk} bytes`).toEqual(whole)
  }
})

test('a range that cuts a character mid-way still gives every line whole', async () => {
  const lines = ['aé', 'ééx', '🙂', 'b🙂', 'ü', 'last']
  for (const text of [`${lines.join('\n')}\n`, lines.join('\n')]) {
    const engine = fakeEngine({ files: { '/f': text } })
    for (let chunk = 6; chunk <= 14; chunk++) {
      const got: string[] = []
      await forEachLine(engine, '/f', line => got.push(line), chunk)
      expect(got, `ranges of ${chunk} bytes`).toEqual(lines)
    }
  }
})

test('a line longer than a whole range is passed over, and the lines around it kept', async () => {
  const engine = fakeEngine({ files: { '/f': `short\n${'x'.repeat(50)}\nafter\n${'y'.repeat(40)}` } })
  const got: string[] = []
  await forEachLine(engine, '/f', line => got.push(line), 16)
  expect(got).toEqual(['short', 'after'])
})

test('findTranscript finds the session by id, never another file, and looks again for a new session', async () => {
  const files = {
    '/home/dev/.claude/projects/-home-dev-other/11111111-aaaa.jsonl': '',
    '/home/dev/.claude/projects/-home-dev-recipes/11111111-aaaa.jsonl': '',
    '/home/dev/.claude/projects/-home-dev-recipes/22222222-bbbb.jsonl': '',
    '/home/dev/.claude/projects/stray.jsonl': '',
  }
  const env = { HOME: '/home/dev' }
  expect(await findTranscript(fakeEngine({ files, env, session: '22222222-bbbb' }))).toBe(
    '/home/dev/.claude/projects/-home-dev-recipes/22222222-bbbb.jsonl',
  )
  // The path found is kept for its own session alone: /clear or a resume brings a new id, looked up afresh.
  expect(await findTranscript(fakeEngine({ files, env, session: '33333333-cccc' }))).toBeUndefined()
  expect(await findTranscript(fakeEngine({ files, env: {}, session: '22222222-bbbb' }))).toBeUndefined()
  expect(await findTranscript(fakeEngine({ files, env: { USERPROFILE: '/home/dev' }, session: '22222222-bbbb' }))).toBe(
    '/home/dev/.claude/projects/-home-dev-recipes/22222222-bbbb.jsonl',
  )
  expect(
    await findTranscript(fakeEngine({ files, env: { ...env, CONTEXT_INSPECTOR_FIXTURE: '/samples/three.jsonl' }, session: '44444444-dddd' })),
  ).toBe('/samples/three.jsonl')
})

/** Answers the engine's file and session calls from memory, recording each read. */
const serve = (on: On, files: Record<string, string>, { failReads = false } = {}) => {
  const bytes = new Map(Object.entries(files).map(([path, text]) => [path, encoder.encode(text)]))
  const reads: number[] = []
  mock.env(on, { HOME: '/home/dev' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.id', () => ({ value: SESSION }))
  on('fs.list', () => ({ value: [{ name: '-home-dev-recipes', kind: 'dir', size: 0, mtimeMs: 0, isLink: false }] }))
  on('fs.stat', (_, e) => {
    const file = bytes.get(e.path)
    if (!file) throw new Error(`ENOENT: ${e.path}`)
    return { value: { kind: 'file', size: file.length, mtimeMs: 0, isLink: false } }
  })
  on('fs.read', (_, e) => {
    if (failReads) throw new Error('EACCES: permission denied')
    const text = rangeOf(bytes.get(e.path)!, e.offset, e.length)
    reads.push(encoder.encode(text).length)
    return { value: text }
  })
  on('process.run', () => {
    throw new Error('the plugin should not run a process')
  })

  return reads
}

const startSession = ($: Parameters<TestBody>[0]) => $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

const PANE_PROPS = { title: 'Compaction', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as const
const mountPane = ($: Parameters<TestBody>[0]) =>
  $.ui.mount({ plugin: 'context-inspector', component: 'Pane', requestId: 'compaction', surface: 'terminal', props: PANE_PROPS })

test('a transcript over 4 MiB is read in ranges, with no process run', async ($, on) => {
  // Long tool output between the start and the first compaction, as a long session has.
  const filler = JSON.stringify({ type: 'api-request-blob', sessionId: SESSION, hash: 'h', message: { role: 'user', content: [{ type: 'text', text: 'z'.repeat(10000) }] } })
  const lines = TRANSCRIPT.split('\n')
  const big = [...lines.slice(0, 4), ...new Array<string>(600).fill(filler), ...lines.slice(4)].join('\n')
  expect(encoder.encode(big).length > 5 * MIB).toBe(true)
  const reads = serve(on, { [PATH]: big })

  await startSession($)
  const ui = await mountPane($)
  expect((await ui.find({ type: 'Text', text: /Claude has ~24\.3k in context/ }))?.text).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: /1 recent message, word for word/ })).toBeTruthy()
  expect(reads.length > 2).toBe(true)
  expect(reads.every(n => n <= 4 * MIB)).toBe(true)
  await ui.unmount()
})

test('compactions whose rows it no longer recognizes show a plain message, not an empty pane', async ($, on) => {
  serve(on, { [PATH]: CHANGED_FORMAT })
  await startSession($)
  const ui = await mountPane($)
  expect((await ui.find({ type: 'Text', text: FORMAT_PROBLEM }))?.text).toBeTruthy()
  expect(FORMAT_PROBLEM).toBe("Couldn't read this transcript's format (tested on Claude Code 2.1.327).")
  await ui.unmount()
})

test('a conversation that has not compacted is not reported as a problem', async ($, on) => {
  serve(on, { [PATH]: TRANSCRIPT.split('\n').slice(0, 9).join('\n') })
  await startSession($)
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: 'This conversation has not been compacted yet.' })).toBeTruthy()
  await ui.unmount()
})

test('a transcript that cannot be read shows why', async ($, on) => {
  serve(on, { [PATH]: TRANSCRIPT }, { failReads: true })
  await startSession($)
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: /^Couldn't read this session's transcript/ })).toBeTruthy()
  await ui.unmount()
})

test('/compacted arguments pick a page, a tab and a compaction, in any order', async () => {
  expect(parseGoTo('', 3)).toEqual({})
  expect(parseGoTo('inline 2', 3)).toEqual({ index: 1, view: 'summary', tab: 'inline' })
  expect(parseGoTo('  #3   SECTIONS ', 3)).toEqual({ index: 2, view: 'summary', tab: 'sections' })
  expect(parseGoTo('overview 1', 3)).toEqual({ index: 0, view: 'overview' })
  // A number past the last compaction, zero, a fraction or an unknown word is passed over.
  expect(parseGoTo('4 0 1.5 diff', 3)).toEqual({})
  // A later word wins: the tab is still chosen, for when the summary page opens.
  expect(parseGoTo('inline overview', 3)).toEqual({ view: 'overview', tab: 'inline' })
})

test('sectionsOf finds headings, numbered in sequence or marked with #', async () => {
  const sections = sectionsOf(
    [
      'Notes before any heading.',
      '1. **Primary Request and Intent:** Build the app.',
      '   1. A numbered step inside the section',
      '2. Files and Code Sections (since the last summary):',
      '   - src/a.ts',
      '4. Not next in sequence, so a line',
      '3. Errors and fixes. One fixed.',
      '## Pending Tasks',
      '- Ship it',
    ].join('\n'),
  )
  expect(sections.map(s => s.title)).toEqual(['Summary', 'Primary Request and Intent', 'Files and Code Sections', 'Errors and fixes', 'Pending Tasks'])
  expect(sections[1]?.lines).toEqual(['Build the app.', '1. A numbered step inside the section'])
  expect(sections[2]?.lines).toEqual(['- src/a.ts', '4. Not next in sequence, so a line'])
  expect(sections[3]?.lines).toEqual(['One fixed.'])
  expect(sectionsOf('')).toEqual([])
})

test('cleanSummary keeps the whole text when "Summary:" is missing, and still drops the closing instructions', async () => {
  const raw = '1. Request:\n   - Build it\n\nContinue the conversation from where it left off.'
  expect(cleanSummary(raw)).toBe('1. Request:\n   - Build it')
  expect(cleanSummary('  Just a summary.  ')).toBe('Just a summary.')
})
