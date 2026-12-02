import type { Elements, RenderChildren, RenderSurface } from 'claude-code'

import type { Compaction, ContextItem, Tab, View } from '../types'
import type { InlineLine, SectionChange } from './parse'
import { formatTokens, formatWhen, inlineDiff, sectionsOf } from './parse'

/** A surface's element table, as `$.ui.resolve(e)` hands it to the pane's hook. */
export type Ui = Elements[RenderSurface]

/** What the pane's controls do; the hook binds each to the plugin's state. */
export type Actions = {
  pick: (index: number) => Promise<unknown>
  setView: (view: View) => Promise<unknown>
  setTab: (tab: Tab) => Promise<unknown>
  toggle: (id: string) => Promise<unknown>
}

// Theme keys only color text; the bar and swatches need raw colors to draw as backgrounds too.
const COLORS = {
  summary: '#D97757',
  kept: '#E0B45A',
  files: '#6FA8E8',
  skills: '#6CC29A',
  plan: '#B08CE0',
  instructions: '#D98BB8',
  other: '#8A8884',
  rest: '#4A4A4A',
}

/** "1. Primary Request and Intent:" at the left edge → a heading, so sections stand above their bullets. */
const asHeadings = (summary: string) =>
  summary.replace(/^\d+\.\s+(.+?):?\s*$/gm, (_, title: string) => `### ${title.replace(/\*\*/g, '')}`)

const statsOf = (c: Compaction) =>
  [
    formatWhen(c.at),
    c.trigger,
    c.durationMs === undefined ? undefined : `${Math.round(c.durationMs / 1000)}s`,
    c.preTokens === undefined ? undefined : `${formatTokens(c.preTokens)} before`,
  ]
    .filter(Boolean)
    .join(' · ')

const dayOf = (c: Compaction) => formatWhen(c.at).replace(/,.*$/, '')

/** "#3 · 3:38 PM (latest)", with the date as well once the compactions span more than one day. */
const optionLabel = (c: Compaction, i: number, list: readonly Compaction[]) => {
  const oneDay = list.every(one => dayOf(one) === dayOf(c))
  const when = oneDay ? formatWhen(c.at).replace(/^\w+ \d+, /, '') : formatWhen(c.at)

  return `#${i + 1} · ${when}${i === list.length - 1 ? ' (latest)' : ''}`
}

// The desktop pane clips long Text without an ellipsis, so preview lines are shortened here.
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…` : text)

/** A summary line as plain text: list markers and markdown emphasis taken off. */
const plain = (line: string) => line.replace(/\*\*|`/g, '').replace(/^[-*]\s+/, '')

/** "~/…/hooks/parse.ts": the home folder shortened and only the last two folders kept. */
const shortPath = (path: string) => {
  const home = path.replace(/^\/(Users|home)\/[^/]+/, '~')
  const parts = home.split('/')

  return parts.length > 4 ? `${parts[0]}/…/${parts.slice(-3).join('/')}` : home
}

const sizeOf = (items: readonly ContextItem[]) => items.reduce((sum, item) => sum + (item.tokens ?? 0), 0)
const approx = (n: number) => `~${formatTokens(n)}`
const plural = (n: number, one: string) => `${n} ${one}${n > 1 ? 's' : ''}`

/** Lines added, removed and changed across a diff's sections. */
export const tally = (changes: readonly SectionChange[]) => ({
  added: changes.reduce((sum, ch) => sum + ch.added.length, 0),
  removed: changes.reduce((sum, ch) => sum + ch.removed.length, 0),
  changed: changes.reduce((sum, ch) => sum + ch.changed.length, 0),
})
type Tally = ReturnType<typeof tally>

/** The pane before any compaction, or when the transcript couldn't be read. */
export const Empty = ({ ui, problem }: { ui: Ui; problem: string | null }) => {
  const { Box, Text } = ui
  if (problem) {
    return (
      <Box flexDirection="column" gap="sm">
        <Text color="warning">{problem}</Text>
        <Text dimColor>Claude Code may have changed how it writes compactions. The conversation itself is unaffected.</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap="sm">
      <Text>This conversation has not been compacted yet.</Text>
      <Text dimColor>When it is, the summary Claude kept shows up here.</Text>
    </Box>
  )
}

/** "+3 −1 ~2": lines added, removed and changed, each in its diff colour; zeros left out. */
const Counts = ({ ui, added, removed, changed }: { ui: Ui } & Tally) => {
  const { Text } = ui
  const parts = [
    added > 0 && <Text color="success">+{added}</Text>,
    removed > 0 && <Text color="error">−{removed}</Text>,
    changed > 0 && <Text color="warning">~{changed}</Text>,
  ].filter(Boolean)

  return <Text>{parts.flatMap((part, i) => (i === 0 ? [part] : [' ', part]))}</Text>
}

/** The arrows and menu that step between compactions; hidden with only one, as there is nothing to step through. */
export const Picker = ({ ui, list, index, actions }: { ui: Ui; list: readonly Compaction[]; index: number; actions: Actions }) => {
  if (list.length < 2) return null
  const { Box, Text, Button } = ui
  // The phone apps draw no Select yet; there the arrows alone move between compactions.
  const Select = 'Select' in ui ? ui.Select : undefined
  const go = (i: number) => () => {
    if (i >= 0 && i < list.length) actions.pick(i)
  }

  return (
    <Box flexDirection="row" gap="xs" alignItems="center">
      <Button key="prev" label="‹" dimColor={index === 0} onPress={go(index - 1)} />
      {Select ? (
        <Select
          key="pick"
          options={list.map((one, i) => ({ value: String(i), label: optionLabel(one, i, list) }))}
          value={String(index)}
          onSelect={(value: string) => actions.pick(Number(value))}
        />
      ) : (
        <Text>
          #{index + 1} of {list.length}
        </Text>
      )}
      <Button key="next" label="›" dimColor={index === list.length - 1} onPress={go(index + 1)} />
    </Box>
  )
}

const MARK: Record<InlineLine['kind'], string> = { same: ' ', add: '+', remove: '−', change: '~' }
const MARK_COLOR = { same: 'error', add: 'success', remove: 'error', change: 'warning' } as const

/** Text as a diff colours it: added in green, removed struck through, kept as it was. */
const DiffText = ({ ui, kind, text }: { ui: Ui; kind: 'same' | 'add' | 'remove'; text: string }) => {
  const { Text } = ui
  if (kind === 'add') return <Text color="success">{plain(text)}</Text>
  if (kind === 'remove') {
    return (
      <Text dimColor strikethrough>
        {plain(text)}
      </Text>
    )
  }

  return <Text>{plain(text)}</Text>
}

/** One diff line: a fixed column for its mark, and its text wrapping under itself, not under the mark. */
const DiffLine = ({ ui, id, line }: { ui: Ui; id: string; line: InlineLine }) => {
  const { Box, Text } = ui
  const body =
    line.kind === 'change' ? (
      <Text>
        {line.parts.flatMap((part, i) => [
          i === 0 ? '' : ' ',
          part.kind === 'same' ? plain(part.text) : <DiffText ui={ui} kind={part.kind} text={part.text} />,
        ])}
      </Text>
    ) : (
      <DiffText ui={ui} kind={line.kind} text={line.text} />
    )

  return (
    <Box key={id} flexDirection="row" gap="xs" alignItems="flex-start">
      <Box width={2} minWidth={2} flexShrink={0}>
        <Text color={MARK_COLOR[line.kind]}>{MARK[line.kind]}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1}>
        {body}
      </Box>
    </Box>
  )
}

/** The compaction a diff compares against, and its number counted from 1. */
type Against = { c: Compaction; number: number }

const ComparedWith = ({ ui, c, number }: { ui: Ui } & Against) => (
  <ui.Text dimColor>
    Compared with #{number} · {formatWhen(c.at)}
  </ui.Text>
)

/** Each section that changed, with its lines removed, changed and added, then the names of those that didn't. */
const SectionsDiff = ({ ui, changes, against }: { ui: Ui; changes: readonly SectionChange[]; against: Against }) => {
  const { Box, Text } = ui
  const count = (ch: SectionChange) => ch.added.length + ch.removed.length + ch.changed.length
  const same = changes.filter(ch => count(ch) === 0)

  return (
    <Box flexDirection="column" gap="sm">
      <ComparedWith ui={ui} {...against} />
      {changes
        .filter(ch => count(ch) > 0)
        .map(ch => (
          <Box key={`chg-${ch.title}`} flexDirection="column">
            <Text weight="semibold">
              {ch.title} <Counts ui={ui} added={ch.added.length} removed={ch.removed.length} changed={ch.changed.length} />
            </Text>
            {ch.removed.map((text, i) => (
              <DiffLine id={`r-${ch.title}-${i}`} ui={ui} line={{ text, kind: 'remove' }} />
            ))}
            {ch.changed.map((one, i) => (
              <DiffLine id={`c-${ch.title}-${i}`} ui={ui} line={{ text: one.after, kind: 'change', parts: one.parts }} />
            ))}
            {ch.added.map((text, i) => (
              <DiffLine id={`a-${ch.title}-${i}`} ui={ui} line={{ text, kind: 'add' }} />
            ))}
          </Box>
        ))}
      {same.length > 0 && <Text dimColor>Unchanged: {same.map(ch => ch.title).join(', ')}</Text>}
    </Box>
  )
}

/** The whole later summary, section by section, its lines marked against the earlier one. */
const InlineDiff = ({ ui, after, against }: { ui: Ui; after: string; against: Against }) => {
  const { Box, Text } = ui

  return (
    <Box flexDirection="column" gap="sm">
      <ComparedWith ui={ui} {...against} />
      {inlineDiff(against.c.summary, after).map(section => (
        <Box key={`inl-${section.title}`} flexDirection="column">
          <Text weight="semibold">{section.title}</Text>
          {section.lines.map((line, i) => (
            <DiffLine id={`l-${section.title}-${i}`} ui={ui} line={line} />
          ))}
        </Box>
      ))}
    </Box>
  )
}

type PageProps = {
  ui: Ui
  c: Compaction
  prev: Compaction | undefined
  index: number
  changes: readonly SectionChange[]
  actions: Actions
  picker: RenderChildren
}

/** The full summary as a page of its own, with tabs for its changes since the compaction before. */
export const SummaryPage = ({ ui, c, prev, index, changes, actions, picker, tab }: PageProps & { tab: Tab }) => {
  const { Box, Text, Button, Markdown } = ui
  const { added, removed, changed } = tally(changes)
  const tabs: { id: Tab; label: string }[] = [
    { id: 'summary', label: 'Summary' },
    { id: 'sections', label: `By section +${added} −${removed}${changed > 0 ? ` ~${changed}` : ''}` },
    { id: 'inline', label: 'Inline' },
  ]
  // Without an earlier compaction there is nothing to compare with, so only the summary shows.
  const shown = prev ? tab : 'summary'
  let body
  if (!prev || shown === 'summary') body = <Markdown key="summary" text={asHeadings(c.summary)} />
  else if (shown === 'sections') body = <SectionsDiff ui={ui} changes={changes} against={{ c: prev, number: index }} />
  else body = <InlineDiff ui={ui} after={c.summary} against={{ c: prev, number: index }} />

  return (
    <Box flexDirection="column" gap="sm">
      <Box flexDirection="row" gap="xs" alignItems="center">
        <Button key="back" label="‹ Overview" onPress={() => actions.setView('overview')} />
        <Box flexGrow={1} />
        {picker}
      </Box>
      <Box flexDirection="row" gap="xs">
        <Text weight="semibold">Summary of earlier work</Text>
        <Box flexGrow={1} />
        <Text dimColor>
          {approx(c.summaryTokens)} · {sectionsOf(c.summary).length} sections
        </Text>
      </Box>
      {prev && (
        <Box flexDirection="row" gap="xs">
          {tabs.map(t => (
            <Button
              key={`tab-${t.id}`}
              variant={t.id === shown ? 'primary' : 'secondary'}
              label={t.label}
              onPress={() => actions.setTab(t.id)}
            />
          ))}
        </Box>
      )}
      {body}
    </Box>
  )
}

type RowProps = {
  ui: Ui
  id: string
  color: string
  label: string
  size: string
  isOpen: boolean
  actions: Actions
  children?: RenderChildren
}

/** Nothing to draw; JSX hands a row with nothing inside it an empty list of children. */
const isEmpty = (children: RenderChildren): boolean =>
  Array.isArray(children) ? children.every(isEmpty) : children === undefined || children === null || children === false

/** One overview row: swatch, label, size, then a fixed slot for the open/close control; its contents beneath when open. */
const Row = ({ ui, id, color, label, size, isOpen, actions, children }: RowProps) => {
  const { Box, Text, Button } = ui
  const hasDetail = !isEmpty(children)

  return (
    <Box key={`row-${id}`} flexDirection="column" gap="xs">
      <Box flexDirection="row" gap="sm" alignItems="center">
        <Text color={color}>■</Text>
        <Box flexGrow={1} flexShrink={1}>
          <Text wrap="truncate-end">{label}</Text>
        </Box>
        <Text dimColor tabular>
          {size}
        </Text>
        <Box width={3} justifyContent="flex-end">
          {hasDetail ? <Button key={`toggle-${id}`} plain dimColor label={isOpen ? '▾' : '▸'} onPress={() => actions.toggle(id)} /> : null}
        </Box>
      </Box>
      {hasDetail && isOpen ? (
        <Box flexDirection="column" paddingLeft="lg" paddingBottom="sm" overflow="hidden">
          {children}
        </Box>
      ) : null}
    </Box>
  )
}

/** A name and its size, lined up with the rows above it. */
const SizedName = ({ ui, id, name, size }: { ui: Ui; id: string; name: string; size: string }) => {
  const { Box, Text } = ui

  return (
    <Box key={id} flexDirection="row" gap="sm" alignItems="center">
      <Box flexGrow={1} flexShrink={1}>
        <Text wrap="truncate-end">{shortPath(name)}</Text>
      </Box>
      <Text dimColor tabular>
        {size}
      </Text>
      <Box width={3} />
    </Box>
  )
}

type Part = { label: string; tokens: number; color: string }

/** What the compaction brought back, as one bar split by size. The setup is most of the context and the same each time, so it is left out. */
const SizeBar = ({ ui, parts, known, rest, surface }: { ui: Ui; parts: Part[]; known: number; rest: number; surface: RenderSurface }) => {
  const { Box, Text } = ui
  // A terminal draws whole rows only and would round a thin bar away.
  const height = surface === 'terminal' ? 1 : 0.3

  return (
    <Box flexDirection="column" gap="xs">
      <Box flexDirection="row" height={height} overflow="hidden">
        {parts
          .filter(p => p.tokens > 0)
          .map(p => (
            <Box key={`bar-${p.label}`} flexGrow={Math.max(1, Math.round((p.tokens / known) * 1000))} height={height} backgroundColor={p.color} />
          ))}
      </Box>
      <Text dimColor>
        {approx(known)} brought back{rest > 0 ? ` · ${approx(rest)} system prompt and setup` : ''}
      </Text>
    </Box>
  )
}

/** The summary row's contents: the first lines of its first sections, and the way to the full page. */
const SummaryPreview = ({ ui, c, prev, changes, columns, actions }: Omit<PageProps, 'index' | 'picker'> & { columns: number }) => {
  const { Box, Text, Button } = ui
  const sections = sectionsOf(c.summary)

  return (
    <Box flexDirection="column" gap="sm">
      {sections.slice(0, 2).map(section => (
        <Box key={`pre-${section.title}`} flexDirection="column">
          <Text weight="semibold">{section.title}</Text>
          {section.lines.slice(0, 2).map((line, i) => (
            <Box key={`pre-${section.title}-${i}`} flexShrink={1} overflow="hidden">
              <Text dimColor wrap="truncate-end">
                {clip(plain(line), columns - 8)}
              </Text>
            </Box>
          ))}
        </Box>
      ))}
      <Box flexDirection="row" gap="sm" alignItems="center">
        <Button key="summary-open" variant="primary" label="Open full summary" onPress={() => actions.setView('summary')} />
        <Text dimColor wrap="truncate-end">
          {sections.length} sections
          {prev && (
            <Text>
              {' · '}
              <Counts ui={ui} {...tally(changes)} />
            </Text>
          )}
        </Text>
      </Box>
    </Box>
  )
}

/** What is in context after the compaction: a bar by size, and a row for each kind of thing that came back. */
export const Overview = ({
  ui,
  c,
  prev,
  changes,
  actions,
  picker,
  opened,
  columns,
  surface,
}: Omit<PageProps, 'index'> & { opened: readonly string[]; columns: number; surface: RenderSurface }) => {
  const { Box, Text } = ui
  const ctx = c.context
  const keptTokens = ctx.kept.reduce((sum, m) => sum + m.tokens, 0)
  const parts: Part[] = [
    { label: 'Summary', tokens: c.summaryTokens, color: COLORS.summary },
    { label: 'Kept', tokens: keptTokens, color: COLORS.kept },
    { label: 'Files', tokens: sizeOf(ctx.files), color: COLORS.files },
    { label: 'Skills', tokens: sizeOf(ctx.skills), color: COLORS.skills },
    { label: 'Plan', tokens: ctx.plan?.tokens ?? 0, color: COLORS.plan },
    { label: 'Instructions', tokens: sizeOf(ctx.instructions), color: COLORS.instructions },
  ]
  const known = parts.reduce((sum, p) => sum + p.tokens, 0)
  const rest = c.postTokens === undefined ? 0 : Math.max(0, c.postTokens - known)
  const byName = ctx.files.filter(f => f.isNameOnly).length
  const row = (id: string) => ({ ui, id, actions, isOpen: opened.includes(id) })

  return (
    <Box flexDirection="column" gap="sm">
      {picker}
      <Box flexDirection="column">
        <Text dimColor>{statsOf(c)}</Text>
        <Text size="title" weight="semibold">
          Claude has {approx(c.postTokens ?? known + rest)} in context
        </Text>
      </Box>
      <SizeBar ui={ui} parts={parts} known={known} rest={rest} surface={surface} />
      <Box flexDirection="column" gap="xs">
        <Row {...row('summary')} color={COLORS.summary} label="Summary of earlier work" size={approx(c.summaryTokens)}>
          <SummaryPreview ui={ui} c={c} prev={prev} changes={changes} columns={columns} actions={actions} />
        </Row>
        {ctx.kept.length > 0 && (
          <Row {...row('kept')} color={COLORS.kept} label={`${plural(ctx.kept.length, 'recent message')}, word for word`} size={approx(keptTokens)}>
            <Box flexDirection="column">
              {ctx.kept.map((m, i) => (
                <Text key={`kept-${i}`} wrap="truncate-end">
                  <Text dimColor>{m.role === 'user' ? 'You' : 'Claude'} </Text>
                  {clip(m.text || '(empty)', columns - 16)}
                </Text>
              ))}
            </Box>
          </Row>
        )}
        {ctx.files.length > 0 && (
          <Row
            {...row('files')}
            color={COLORS.files}
            label={`${plural(ctx.files.length, 'file')}${byName > 0 ? `, ${byName} by name only` : ''}`}
            size={approx(sizeOf(ctx.files))}
          >
            <Box flexDirection="column">
              {ctx.files.map((f, i) => (
                <SizedName id={`file-${i}`} ui={ui} name={f.name} size={f.isNameOnly ? 'named only' : approx(f.tokens ?? 0)} />
              ))}
            </Box>
          </Row>
        )}
        {ctx.skills.length > 0 && (
          <Row
            {...row('skills')}
            color={COLORS.skills}
            label={ctx.skills.length === 1 ? `${ctx.skills[0]!.name} skill` : `${ctx.skills.length} skills`}
            size={approx(sizeOf(ctx.skills))}
          >
            {ctx.skills.length > 1 ? (
              <Box flexDirection="column">
                {ctx.skills.map((skill, i) => (
                  <Text key={`skill-${i}`}>{skill.name}</Text>
                ))}
              </Box>
            ) : undefined}
          </Row>
        )}
        {ctx.plan && (
          <Row {...row('plan')} color={COLORS.plan} label="Plan" size={approx(ctx.plan.tokens ?? 0)}>
            <Box flexDirection="column">
              <Text dimColor wrap="truncate-start">
                {shortPath(ctx.plan.name)}
              </Text>
              {(ctx.plan.preview ?? []).map((line, i) => (
                <Text key={`plan-${i}`} wrap="truncate-end">
                  {clip(plain(line.replace(/^#+\s*/, '')), columns - 8)}
                </Text>
              ))}
            </Box>
          </Row>
        )}
        {ctx.instructions.length > 0 && (
          <Row
            {...row('instructions')}
            color={COLORS.instructions}
            label={`Instructions: ${ctx.instructions.map(one => one.name.split('/').pop()).join(', ')}`}
            size={approx(sizeOf(ctx.instructions))}
          >
            <Box flexDirection="column">
              {ctx.instructions.map((one, i) => (
                <SizedName id={`ins-${i}`} ui={ui} name={one.name} size={approx(one.tokens ?? 0)} />
              ))}
            </Box>
          </Row>
        )}
        {ctx.tasks.length > 0 && (
          <Row {...row('tasks')} color={COLORS.other} label={plural(ctx.tasks.length, 'background task')} size="">
            <Box flexDirection="column">
              {ctx.tasks.map((task, i) => (
                <Text key={`task-${i}`} wrap="truncate-end">
                  {task.name}
                </Text>
              ))}
            </Box>
          </Row>
        )}
        {ctx.tools.length > 0 && (
          <Row {...row('tools')} color={COLORS.other} label={`${plural(ctx.tools.length, 'tool')} already loaded`} size="">
            <Box>
              <Text dimColor>{ctx.tools.map(t => t.replace(/^mcp__.*?__/, '')).join(', ')}</Text>
            </Box>
          </Row>
        )}
        {rest > 0 && <Row {...row('rest')} color={COLORS.rest} label="System prompt, tool list and setup" size={approx(rest)} />}
      </Box>
    </Box>
  )
}
