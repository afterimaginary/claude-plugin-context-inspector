import type { Compaction, CompactionContext, KeptMessage, Tab, View } from '../types'

type Row = Record<string, unknown>

// Engine text that wraps the summary itself; the summary ends before the first of these.
const TAIL_MARKERS = [
  'Please continue the conversation',
  'Continue the conversation from',
  'Pick up the last task',
  'The messages after this summary',
  'If you need specific details from before compaction',
]

const parseRow = (line: string): Row | undefined => {
  try {
    const row: unknown = JSON.parse(line)
    return row !== null && typeof row === 'object' ? (row as Row) : undefined
  } catch {
    // A live transcript can end on a half-written line.
    return undefined
  }
}

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''

  return content
    .map(block =>
      block && typeof block === 'object' && typeof block.text === 'string' ? block.text : '',
    )
    .join('\n')
}

const metaOf = (row: Row): Row => {
  const meta = row.compactMetadata
  if (typeof meta === 'string') return parseRow(meta) ?? {}

  return meta && typeof meta === 'object' ? (meta as Row) : {}
}

const num = (value: unknown) => (typeof value === 'number' ? value : undefined)
const str = (value: unknown) => (typeof value === 'string' ? value : '')
const list = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((v): v is Row => v !== null && typeof v === 'object') : []

/** How many lines of a plan the overview shows. */
const PREVIEW_LINES = 6

/** About four characters to a token: close enough to size things against each other. */
export const estimateTokens = (text: string) => Math.round(text.length / 4)

const emptyContext = (meta: Row): CompactionContext => ({
  files: [],
  skills: [],
  instructions: [],
  tasks: [],
  tools: Array.isArray(meta.preCompactDiscoveredTools)
    ? meta.preCompactDiscoveredTools.filter((t): t is string => typeof t === 'string')
    : [],
  keptIds: list([meta.preservedMessages]).flatMap(kept =>
    Array.isArray(kept.uuids) ? kept.uuids.filter((id): id is string => typeof id === 'string') : [],
  ),
  kept: [],
})

/** Adds one attachment row to what the compaction brought back; other kinds are setup, left out. */
const addAttachment = (context: CompactionContext, attachment: Row) => {
  const file = (attachment.content as Row | undefined)?.file as Row | undefined
  switch (attachment.type) {
    case 'file':
      context.files.push({
        name: str(attachment.filename),
        lines: num(file?.numLines),
        tokens: estimateTokens(str(file?.content)),
      })
      break
    case 'compact_file_reference':
      context.files.push({ name: str(attachment.filename), isNameOnly: true })
      break
    case 'invoked_skills':
      for (const skill of list(attachment.skills)) {
        context.skills.push({ name: str(skill.name), tokens: estimateTokens(str(skill.content)) })
      }
      break
    case 'instructions':
      for (const one of list(attachment.files)) {
        context.instructions.push({ name: str(one.path), tokens: estimateTokens(str(one.content)) })
      }
      break
    case 'nested_memory':
      context.instructions.push({
        name: str(attachment.path),
        tokens: estimateTokens(str((attachment.content as Row | undefined)?.content)),
      })
      break
    case 'plan_file_reference':
      context.plan = {
        name: str(attachment.planFilePath),
        tokens: estimateTokens(str(attachment.planContent)),
        preview: str(attachment.planContent)
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean)
          .slice(0, PREVIEW_LINES),
      }
      break
    case 'task_status':
      context.tasks.push({ name: `${str(attachment.description)} (${str(attachment.status)})` })
      break
  }
}

/** The summary as Claude wrote it, without the engine's preamble and closing instructions. */
export const cleanSummary = (raw: string): string => {
  const start = raw.indexOf('Summary:\n')
  let text = start >= 0 ? raw.slice(start + 'Summary:\n'.length) : raw
  const cuts = TAIL_MARKERS.map(marker => text.indexOf(marker)).filter(at => at >= 0)
  if (cuts.length > 0) {
    const cut = Math.min(...cuts)
    const paragraph = text.lastIndexOf('\n\n', cut)
    text = text.slice(0, paragraph >= 0 ? paragraph : cut)
  }

  return text.trim()
}

/**
 * Pairs each compact_boundary row with the summary row that follows it, in file order.
 * Only main-conversation rows count; a subagent's transcript is a file of its own.
 * The app can write earlier rows into the file again, so a summary is counted once, by uuid.
 */
export const parseCompactions = (lines: readonly string[]): Compaction[] => {
  const found: Compaction[] = []
  let boundary: Row | undefined
  // The compaction whose attachments are still arriving: until Claude's next reply.
  let open: Compaction | undefined
  const seen = new Set<unknown>()

  for (const line of lines) {
    const row = parseRow(line)
    if (!row || row.isSidechain === true) continue

    if (row.type === 'system' && row.subtype === 'compact_boundary') {
      boundary = row
      open = undefined
      continue
    }
    if (row.type === 'assistant') open = undefined
    if (open && row.type === 'attachment' && row.attachment && typeof row.attachment === 'object') {
      addAttachment(open.context, row.attachment as Row)
      continue
    }

    if (row.isCompactSummary !== true) continue
    if (seen.has(row.uuid)) {
      boundary = undefined
      continue
    }
    if (row.uuid !== undefined) seen.add(row.uuid)
    const message = row.message as Row | undefined
    const meta = boundary ? metaOf(boundary) : {}
    const prompts = Array.isArray(row.summarizedTurnPromptUuids)
      ? row.summarizedTurnPromptUuids.length
      : undefined
    const raw = textOf(message?.content)
    open = {
      at: String(boundary?.timestamp ?? row.timestamp ?? ''),
      trigger: typeof meta.trigger === 'string' ? meta.trigger : 'unknown',
      preTokens: num(meta.preTokens),
      postTokens: num(meta.postTokens),
      durationMs: num(meta.durationMs),
      prompts,
      summary: cleanSummary(raw),
      summaryTokens: estimateTokens(raw),
      context: emptyContext(meta),
    }
    found.push(open)
    boundary = undefined
  }

  return found
}

const blockText = (block: Row) => {
  if (block.type === 'text') return str(block.text)
  if (block.type === 'thinking' || block.type === 'redacted_thinking') return '(thinking)'
  if (block.type === 'tool_use') return `(${str(block.name)} call)`
  if (block.type === 'tool_result') return '(tool result)'

  return ''
}

/** The messages a compaction kept word for word, in the order `ids` gives them. */
export const keptMessages = (lines: readonly string[], ids: readonly string[]): KeptMessage[] => {
  const byId = new Map<string, KeptMessage>()
  for (const line of lines) {
    const row = parseRow(line)
    if (!row || typeof row.uuid !== 'string' || !ids.includes(row.uuid)) continue
    const message = row.message as Row | undefined
    if (row.type !== 'user' && row.type !== 'assistant') continue
    const content = message?.content
    const text = typeof content === 'string' ? content : list(content).map(blockText).filter(Boolean).join(' ')
    byId.set(row.uuid, {
      role: row.type,
      text: text.replace(/\s+/g, ' ').trim(),
      tokens: estimateTokens(JSON.stringify(content ?? '')),
    })
  }

  return ids.flatMap(id => byId.get(id) ?? [])
}

export type Section = { title: string; lines: string[] }

const HEADING = /^(?:(#{1,4})|(\d+)\.)\s+(.+)$/

/**
 * "Files and Code Sections (since the last summary): text" → title "Files and Code Sections",
 * rest "text". Titles end at the first colon, a period before a space, or an aside in parentheses.
 */
const splitHeading = (text: string) => {
  const plain = text.replace(/\*\*/g, '')
  const end = plain.search(/:|\.(\s|$)|\s\(/)
  const title = (end >= 0 ? plain.slice(0, end) : plain).trim()
  const rest = end >= 0 ? plain.slice(end).replace(/^(\s*\([^)]*\))?\s*[:.]?\s*/, '') : ''

  return { title, rest: rest.trim() }
}

/**
 * Splits a summary into its sections, each with its non-empty lines. A numbered line opens a
 * section only when it is the next number in sequence, so a numbered list inside a section stays put.
 */
export const sectionsOf = (summary: string): Section[] => {
  const sections: Section[] = []
  let current: Section = { title: 'Summary', lines: [] }
  // The last numbered heading's number: lines before the first heading don't count as a section here.
  let numbered = 0

  for (const raw of summary.split('\n')) {
    const isTopLevel = raw.length > 0 && raw[0] !== ' ' && raw[0] !== '\t'
    const heading = isTopLevel ? HEADING.exec(raw) : null
    const isNext = heading !== null && (heading[1] !== undefined || Number(heading[2]) === numbered + 1)
    if (heading && isNext) {
      if (current.lines.length > 0 || current.title !== 'Summary') sections.push(current)
      if (heading[2] !== undefined) numbered = Number(heading[2])
      const { title, rest } = splitHeading(heading[3] ?? '')
      current = { title, lines: rest ? [rest] : [] }
      continue
    }
    const line = raw.trim()
    if (line) current.lines.push(line)
  }
  if (current.lines.length > 0 || current.title !== 'Summary') sections.push(current)

  return sections
}

const norm = (line: string) =>
  line
    .replace(/^[-*]\s+|^\d+\.\s+/, '')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

export type WordPart = { text: string; kind: 'same' | 'add' | 'remove' }

/** Longest-common-subsequence diff of two lists, compared by `key`. */
const lcsDiff = <T,>(before: readonly T[], after: readonly T[], key: (item: T) => string) => {
  const a = before.map(key)
  const b = after.map(key)
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const out: { item: T; kind: 'same' | 'add' | 'remove' }[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ item: after[j]!, kind: 'same' })
      i++
      j++
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ item: before[i++]!, kind: 'remove' })
    } else {
      out.push({ item: after[j++]!, kind: 'add' })
    }
  }
  while (i < a.length) out.push({ item: before[i++]!, kind: 'remove' })
  while (j < b.length) out.push({ item: after[j++]!, kind: 'add' })

  return out
}

/** A word as compared: case and trailing punctuation don't count, so "form," matches "form". */
const wordKey = (word: string) => word.toLowerCase().replace(/[.,;:!?)]+$/, '')

/**
 * What changed inside one line, word by word. Each run of changes reads as the old words, then
 * the new: a lone short word the two happen to share ("and", "a") doesn't split a run in two.
 */
export const wordDiff = (before: string, after: string): WordPart[] => {
  const raw = lcsDiff(before.split(/\s+/).filter(Boolean), after.split(/\s+/).filter(Boolean), wordKey)
  const isChange = (i: number) => raw[i] !== undefined && raw[i]!.kind !== 'same'
  const parts: WordPart[] = []
  let removed: string[] = []
  let added: string[] = []
  const flush = () => {
    if (removed.length > 0) parts.push({ text: removed.join(' '), kind: 'remove' })
    if (added.length > 0) parts.push({ text: added.join(' '), kind: 'add' })
    removed = []
    added = []
  }
  raw.forEach(({ item, kind }, i) => {
    const isFiller = kind === 'same' && wordKey(item).length <= 3 && isChange(i - 1) && isChange(i + 1)
    if (kind === 'remove') removed.push(item)
    else if (kind === 'add') added.push(item)
    else if (isFiller) {
      removed.push(item)
      added.push(item)
    } else {
      flush()
      const last = parts[parts.length - 1]
      if (last && last.kind === 'same') last.text += ` ${item}`
      else parts.push({ text: item, kind })
    }
  })
  flush()

  return parts
}

/** "src/db/schema.ts: what it holds" → "src/db/schema.ts": a line about the same thing as another. */
const subjectOf = (line: string) => /^(\S+):\s/.exec(norm(line))?.[1]

const wordsOf = (line: string) => new Set(norm(line).split(' '))

/** How alike two lines are: 1 for the same subject, else the share of words they have in common. */
const likeness = (a: string, b: string) => {
  const subject = subjectOf(a)
  if (subject !== undefined && subject === subjectOf(b)) return 1
  const wa = wordsOf(a)
  const wb = wordsOf(b)
  const shared = [...wa].filter(w => wb.has(w)).length

  return shared / (wa.size + wb.size - shared)
}

export type LineChange = { before: string; after: string; parts: WordPart[] }

/** Pairs each removed line with the added line most like it, when they are alike enough to be one line changed. */
export const pairChanges = (removed: readonly string[], added: readonly string[]) => {
  const left = [...added]
  const changed: LineChange[] = []
  const unpaired: string[] = []
  for (const before of removed) {
    let best = -1
    let score = 0.5
    left.forEach((after, i) => {
      const like = likeness(before, after)
      if (like >= score) {
        best = i
        score = like
      }
    })
    if (best < 0) {
      unpaired.push(before)
      continue
    }
    const after = left.splice(best, 1)[0]!
    changed.push({ before, after, parts: wordDiff(before, after) })
  }

  return { changed, removed: unpaired, added: left }
}

export type SectionChange = { title: string; added: string[]; removed: string[]; changed: LineChange[]; kept: number }

/** What each section gained and lost between two summaries, matched by section title. */
export const diffSummaries = (before: string, after: string): SectionChange[] => {
  const old = new Map(sectionsOf(before).map(s => [norm(s.title), s]))
  const changes: SectionChange[] = []

  for (const section of sectionsOf(after)) {
    const key = norm(section.title)
    const prev = old.get(key)
    old.delete(key)
    const prevSet = new Set((prev?.lines ?? []).map(norm))
    const nextSet = new Set(section.lines.map(norm))
    const paired = pairChanges(
      (prev?.lines ?? []).filter(line => !nextSet.has(norm(line))),
      section.lines.filter(line => !prevSet.has(norm(line))),
    )
    changes.push({ title: section.title, ...paired, kept: section.lines.filter(line => prevSet.has(norm(line))).length })
  }
  for (const section of old.values()) {
    changes.push({ title: section.title, added: [], removed: section.lines, changed: [], kept: 0 })
  }

  return changes
}

export type InlineLine =
  | { text: string; kind: 'same' | 'add' | 'remove' }
  | { text: string; kind: 'change'; parts: WordPart[] }
export type InlineSection = { title: string; lines: InlineLine[] }

/**
 * One section's lines in order, with what the earlier summary had in their place: a line diff by
 * LCS, where a removed line and an added one that are alike enough show as one line changed.
 */
const lineDiff = (before: readonly string[], after: readonly string[]): InlineLine[] => {
  const lines: InlineLine[] = []
  let removed: string[] = []
  let added: string[] = []
  const flush = () => {
    const paired = pairChanges(removed, added)
    for (const text of paired.removed) lines.push({ text, kind: 'remove' })
    for (const change of paired.changed) lines.push({ text: change.after, kind: 'change', parts: change.parts })
    for (const text of paired.added) lines.push({ text, kind: 'add' })
    removed = []
    added = []
  }
  for (const { item, kind } of lcsDiff(before, after, norm)) {
    if (kind === 'remove') removed.push(item)
    else if (kind === 'add') added.push(item)
    else {
      flush()
      lines.push({ text: item, kind })
    }
  }
  flush()

  return lines
}

/** The later summary section by section, each line marked kept, added or removed against the earlier one. */
export const inlineDiff = (before: string, after: string): InlineSection[] => {
  const old = new Map(sectionsOf(before).map(s => [norm(s.title), s]))
  const sections: InlineSection[] = []
  for (const section of sectionsOf(after)) {
    const key = norm(section.title)
    const prev = old.get(key)
    old.delete(key)
    sections.push({ title: section.title, lines: lineDiff(prev?.lines ?? [], section.lines) })
  }
  for (const section of old.values()) {
    sections.push({ title: section.title, lines: section.lines.map(text => ({ text, kind: 'remove' })) })
  }

  return sections
}

export const formatTokens = (n: number | undefined) =>
  n === undefined ? '?' : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n)

const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Oct 22, 11:37 PM" in the machine's local time. */
export const formatWhen = (iso: string) => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'unknown time'
  const hours = date.getHours() % 12 || 12
  const half = date.getHours() < 12 ? 'AM' : 'PM'

  return `${MONTHS[date.getMonth()]} ${date.getDate()}, ${hours}:${pad(date.getMinutes())} ${half}`
}

const TABS: readonly string[] = ['summary', 'sections', 'inline'] satisfies Tab[]

export type GoTo = { index?: number; view?: View; tab?: Tab }

/**
 * `/compacted inline 2`: a page, a tab and a compaction (counted from 1), in any order; a later word
 * wins over an earlier one, and a word it doesn't know, or a number past `count`, is passed over.
 */
export const parseGoTo = (args: string, count: number): GoTo => {
  const to: GoTo = {}
  for (const word of args.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    const n = Number(word.replace(/^#/, ''))
    if (Number.isInteger(n) && n >= 1 && n <= count) {
      to.index = n - 1
    } else if (word === 'overview') {
      to.view = 'overview'
    } else if (TABS.includes(word)) {
      to.view = 'summary'
      to.tab = word as Tab
    }
  }

  return to
}
