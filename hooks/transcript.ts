import type { EngineInterface } from 'claude-code'

import type { Compaction } from '../types'
import { keptMessages, parseCompactions } from './parse'

/** The Claude Code version whose transcript rows this was checked against; a later one may write them differently. */
export const TESTED_ON = '2.1.327'

/** One `$.fs.read` answers at most 4 MiB, so a transcript is read in ranges of that size. */
const CHUNK_BYTES = 4 * 1024 * 1024

/** The most rows a compaction's window holds, should Claude's reply never come. */
const WINDOW_ROWS = 2000

/**
 * A test and development hook: CONTEXT_INSPECTOR_FIXTURE names a transcript to read in place of the
 * session's own, and opens the pane as the session starts. Normal use never sets it.
 */
export function fixtureOf($: EngineInterface) {
  return $.env.get('CONTEXT_INSPECTOR_FIXTURE')
}

// Kept with the session it belongs to, so a new or resumed session looks its own transcript up again.
let found: { session: string; path: string } | undefined

/** The session's transcript under ~/.claude/projects, found by session id; undefined until Claude Code writes it. */
export async function findTranscript($: EngineInterface) {
  const session = await $.session.id()
  if (found?.session === session) return found.path
  found = undefined
  const fixture = await fixtureOf($)
  if (fixture) return (found = { session, path: fixture }).path
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE'))
  if (!home || !session) return undefined
  // Found by session id, never by newest file: that could be another project's conversation.
  const projects = `${home}/.claude/projects`
  const folders = await $.fs.list(projects).catch(() => [])
  for (const folder of folders) {
    if (folder.kind !== 'dir') continue
    const path = `${projects}/${folder.name}/${session}.jsonl`
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat?.kind === 'file') return (found = { session, path }).path
  }

  return undefined
}

/**
 * Calls `onLine` with each line of a file, read a range at a time so a transcript of any size fits.
 * Each range after the first starts just past a newline, so no character is ever cut at its start;
 * one cut at its end lies past the last newline and is read again with the next range.
 */
export async function forEachLine(
  $: EngineInterface,
  file: string,
  onLine: (line: string) => void,
  chunkBytes = CHUNK_BYTES,
) {
  const { size } = await $.fs.stat(file)
  const encoder = new TextEncoder()
  // Set while inside a line longer than a whole range: too long to be a row this reads, so it is passed over.
  let isSkipping = false
  const emit = (text: string) => {
    const lines = text.split('\n')
    if (isSkipping) lines.shift()
    for (const line of lines) if (line) onLine(line)
  }

  for (let offset = 0; offset < size; ) {
    const text = await $.fs.read(file, { offset, length: chunkBytes })
    if (offset + chunkBytes >= size) {
      emit(text)
      return
    }
    const end = text.lastIndexOf('\n') + 1
    if (end === 0) {
      isSkipping = true
      offset += chunkBytes
      continue
    }
    const whole = text.slice(0, end)
    emit(whole)
    isSkipping = false
    offset += encoder.encode(whole).length
  }
}

/** A reply of Claude's in the main conversation, which ends a compaction's rows; a subagent's doesn't. */
const isAssistantRow = (line: string) => {
  try {
    const row = JSON.parse(line) as { type?: unknown; isSidechain?: unknown } | null
    return row?.type === 'assistant' && row.isSidechain !== true
  } catch {
    return false
  }
}

export type TranscriptRead = {
  compactions: Compaction[]
  /** compact_boundary rows seen: more than none with no compaction read means the format changed. */
  boundaries: number
}

/**
 * The compactions in a transcript. Only the rows from each compact_boundary to Claude's next reply
 * are kept and parsed; a second pass picks up the messages each compaction kept word for word.
 */
export async function readCompactions($: EngineInterface, file: string, chunkBytes = CHUNK_BYTES): Promise<TranscriptRead> {
  const rows: string[] = []
  let boundaries = 0
  let rowsLeft = 0
  await forEachLine(
    $,
    file,
    line => {
      // A cheap test first; the parser checks the row properly.
      if (line.includes('"subtype":"compact_boundary"')) {
        boundaries++
        rowsLeft = WINDOW_ROWS
      }
      if (rowsLeft === 0) return
      rows.push(line)
      rowsLeft = isAssistantRow(line) ? 0 : rowsLeft - 1
    },
    chunkBytes,
  )
  const compactions = parseCompactions(rows)

  const ids = new Set(compactions.flatMap(c => c.context.keptIds))
  if (ids.size > 0) {
    const kept: string[] = []
    await forEachLine(
      $,
      file,
      line => {
        for (const match of line.matchAll(/"uuid":"([^"]+)"/g)) {
          if (ids.has(match[1]!)) {
            kept.push(line)
            return
          }
        }
      },
      chunkBytes,
    )
    for (const c of compactions) c.context.kept = keptMessages(kept, c.context.keptIds)
  }

  return { compactions, boundaries }
}
