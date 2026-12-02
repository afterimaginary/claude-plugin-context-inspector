import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Actions } from './pane'
import { Empty, Overview, Picker, SummaryPage } from './pane'
import { diffSummaries, parseGoTo } from './parse'
import { TESTED_ON, findTranscript, fixtureOf, readCompactions } from './transcript'

const PANE = 'compaction'
const TITLE = 'Compaction'
// The desktop app caps the pane at about a third of the window and ignores requests outside a set range; 100 columns gets that third.
const PANE_COLUMNS = 100

// Change the tag when Compaction's fields change: it declines what an earlier version stored.
const compactions = atom({ plugin: 'context-inspector', key: 'compactions' } as const, [], {
  shape: 'compactions-3',
})
const selected = atom({ plugin: 'context-inspector', key: 'selected' } as const, null)
const view = atom({ plugin: 'context-inspector', key: 'view' } as const, 'overview')
const summaryTab = atom({ plugin: 'context-inspector', key: 'summaryTab' } as const, 'summary')
const open = atom({ plugin: 'context-inspector', key: 'open' } as const, ['summary'])
const problem = atom({ plugin: 'context-inspector', key: 'problem' } as const, null)

export const FORMAT_PROBLEM = `Couldn't read this transcript's format (tested on Claude Code ${TESTED_ON}).`

/** Shows a problem in the pane and writes it, with the error behind it, to the debug log. */
async function report($: EngineInterface, text: string, error?: unknown) {
  const detail = error === undefined ? '' : `: ${error instanceof Error ? error.message : String(error)}`
  $.ui.log(`context-inspector: ${text}${detail}`, { to: 'debug' })
  await update($, problem, () => text)
}

/**
 * Reads the session's compactions into state. `isCompacted`: the session is known to have compacted,
 * so finding none is a problem to show rather than a conversation that hasn't compacted yet.
 */
async function scan($: EngineInterface, isCompacted = false) {
  const file = await findTranscript($)
  if (!file) {
    // A new session's transcript is written with its first message; until then there is nothing to read.
    await update($, compactions, () => [])
    if (isCompacted) await report($, "Couldn't find this session's transcript under ~/.claude/projects.")
    return
  }
  const read = await readCompactions($, file)
  await update($, compactions, () => read.compactions)
  if (read.compactions.length === 0 && (read.boundaries > 0 || isCompacted)) await report($, FORMAT_PROBLEM)
  else await update($, problem, () => null)
}

/** Runs a scan, showing what went wrong instead of dropping it. */
const scanShowingErrors = ($: EngineInterface, isCompacted = false) =>
  scan($, isCompacted).catch((error: unknown) => report($, "Couldn't read this session's transcript", error))

async function current($: EngineInterface) {
  const list = await read($, compactions)
  const picked = await read($, selected)
  const index = picked !== null && picked < list.length ? picked : list.length - 1

  return { list, index, c: list[index], prev: list[index - 1] }
}

// No scan here: session.start and each compaction keep the list current, and a scan landing
// after the pane opens redraws it while the person is reaching for its edge.
async function openPane($: EngineInterface) {
  if ((await read($, selected)) !== null) await update($, selected, () => null)
  if ((await read($, view)) !== 'overview') await update($, view, () => 'overview')
  // The desktop keeps no dragged width, so every open asks for a roomy one; it caps the dock at a share of the window.
  const opened = await $.ui.open({ id: PANE, title: TITLE, columns: PANE_COLUMNS })
  $.ui.status(undefined)

  return opened
}

async function rescanAfterCompaction($: EngineInterface) {
  // The summary row reaches the transcript file just after the compaction settles.
  await $.clock.sleep(1500)
  await scanShowingErrors($, true)
  await update($, selected, () => null)
  $.ui.toast('Conversation compacted · /compacted shows what Claude kept')
}

/** `/compacted inline 2`: opens straight to a page, a tab and a compaction. */
async function goTo($: EngineInterface, args: string, count: number) {
  const to = parseGoTo(args, count)
  if (to.index !== undefined) await update($, selected, () => to.index!)
  if (to.view !== undefined) await update($, view, () => to.view!)
  if (to.tab !== undefined) await update($, summaryTab, () => to.tab!)
}

const actionsFor = ($: EngineInterface): Actions => ({
  pick: index => update($, selected, () => index),
  setView: page => update($, view, () => page),
  setTab: tab => update($, summaryTab, () => tab),
  toggle: id => update($, open, ids => (ids.includes(id) ? ids.filter(one => one !== id) : [...ids, id])),
})

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'compacted',
      description: 'Show what Claude kept when it compacted this conversation',
      argumentHint: '[summary|sections|inline] [#]',
    })
    // With a test transcript loaded, the pane opens as the session starts.
    const isFixture = Boolean(await fixtureOf($))
    void scanShowingErrors($)
      .then(() => (isFixture ? openPane($) : undefined))
      .catch((error: unknown) => report($, "Couldn't open the compaction pane", error))

    return started
  })

  on('command.run', { command: 'compacted' }, async ($, e) => {
    const opened = await openPane($)
    const { list } = await current($)
    if (list.length === 0) {
      return { text: (await read($, problem)) ?? 'This conversation has not been compacted yet.' }
    }
    await goTo($, e.args, list.length)

    return {
      text: opened.isPlaced
        ? `Compaction pane opened (${list.length} compaction${list.length > 1 ? 's' : ''}).`
        : 'The compaction pane is waiting for room to open.',
    }
  })

  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (result.skip !== undefined || e.agentId !== undefined || e.trigger === 'precompute') {
      return result
    }
    void rescanAfterCompaction($).catch((error: unknown) => report($, "Couldn't update after the compaction", error))

    return result
  })

  // The footer badge: the count in a circle, shown once the conversation has compacted.
  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    const list = await read($, compactions)
    if (list.length === 0) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)

    return (
      <Box flexDirection="row" gap={1}>
        {e.props.modes.length > 0 && <Text dimColor>{e.props.modes.join(' & ')}</Text>}
        <Button key="compacted-chip" plain label={` ${list.length}× `} onPress={() => openPane($)} />
      </Box>
    )
  })

  // The pane: an overview of what is in context now, and the full summary as a page of its own.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { list, index, c, prev } = await current($)
    if (!c) return <Empty ui={ui} problem={await read($, problem)} />

    const actions = actionsFor($)
    const changes = prev ? diffSummaries(prev.summary, c.summary) : []
    const picker = <Picker ui={ui} list={list} index={index} actions={actions} />
    const page = { ui, c, prev, changes, actions, picker }
    if ((await read($, view)) === 'summary') {
      return <SummaryPage {...page} index={index} tab={await read($, summaryTab)} />
    }

    return <Overview {...page} opened={await read($, open)} columns={e.props.bodyColumns} surface={e.surface} />
  })
}
