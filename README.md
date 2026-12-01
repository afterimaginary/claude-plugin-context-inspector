# Context Inspector

A Claude Code plugin and mod that shows the summaries Claude Code writes when it compacts a conversation. Claude Code never shows them.

When a conversation gets long, Claude Code compacts it: it replaces the earlier messages with a
summary that Claude writes, and from then on that summary is all Claude remembers of them. The
interface shows only a "compacted" marker, never the summary itself, so you can't see what Claude kept,
what it dropped, or how its picture of the work changed from one compaction to the next.

It installs as a plugin, and as a mod it adds a panel to Claude Code's own interface, beside the conversation, that shows:

- **The summary** from the latest compaction, in full.
- **Past compactions.** Every summary from the conversation, not only the latest.
- **Diffs between compactions.** What each summary added and dropped compared with the one before.
- **What else is in context.** The files, skills and recent messages attached again after the
  compaction, and how much room each takes.

<img src="docs/overview.png" alt="The panel's overview: the latest compaction's summary, with the rest of what Claude has in context listed by size" width="560">

## What's in the panel

- **Overview.** How much is in context after the compaction, as a bar and a list:
  - the summary of earlier work;
  - the recent messages kept word for word;
  - the files read again (and those kept by name only);
  - skills, the plan, instructions, background tasks and loaded tools.
  - Each row opens to show its contents.
- **Full summary.** The summary Claude wrote, with three tabs:
  - **Summary:** the text itself.
  - **By section:** what each section gained and lost since the previous compaction.
  - **Inline:** the whole summary with added and removed lines marked.
- **Every compaction.** Step through earlier compactions with the arrows or the menu.

It works in the Claude Code terminal, where the panel docks beside the transcript, and in the Claude desktop app. Open it with the `N×` badge in the footer (it appears once the conversation has compacted) or
with `/compacted`. `/compacted inline 2` opens compaction #2's summary on the Inline tab; the
words `summary`, `sections`, `inline` and `overview` and a compaction number work in any order.
Sizes are estimates, at about four characters to a token.

In the terminal, the overview and `/compacted inline 3`:

<img src="docs/terminal-overview.png" alt="Claude Code in a terminal with the panel docked on the right, showing the overview of what is in context after compaction #3" width="800">

<img src="docs/terminal-inline.png" alt="The same terminal with the panel on the Inline tab: compaction #3's summary with added, removed and changed lines marked against #2" width="800">

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install compaction-viewer --marketplace afterimaginary/claude-plugin-context-inspector
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```bash
claude plugin install compaction-viewer --marketplace afterimaginary/claude-plugin-context-inspector
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box,
then **Plugins**, **Add marketplace** with `afterimaginary/claude-plugin-context-inspector`,
then **Add plugin**.

## How it works

It's a plugin whose hooks module is a Claude Code mod: it draws its own pane, footer badge and `/compacted` command inside Claude Code's interface, rather than a separate app or web page. It reads the current session's transcript under `~/.claude/projects/`, found by session
id. It reads it at session start and again after each compaction, and only the rows around each
compaction boundary. Nothing leaves your machine.

## Development

```bash
claude plugin validate .
claude plugin test .
```

To run it from this folder while you change it, start Claude Code with `--plugin-dir .`.

## License

MIT
