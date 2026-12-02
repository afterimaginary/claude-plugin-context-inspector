# Context Inspector

[![CI](https://github.com/afterimaginary/claude-plugin-context-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/afterimaginary/claude-plugin-context-inspector/actions/workflows/ci.yml)

A Claude Code plugin and mod that shows the summaries Claude Code writes when it compacts a conversation. Claude Code never shows them.

**Status:** experimental. It depends on Claude Code's plugin and mod API, which is still changing, so a Claude Code update can break it. Tested on Claude Code 2.1.327.

When a conversation gets long, Claude Code compacts it: it replaces the earlier messages with a summary that Claude writes, and from then on that summary is all Claude remembers of them. The interface shows only a "compacted" marker, never the summary itself, so you can't see what Claude kept, what it dropped, or how its picture of the work changed from one compaction to the next.

It installs as a plugin, and as a mod it adds a panel to Claude Code's own interface, beside the conversation, that shows:

- **The summary** from the latest compaction, in full.
- **Past compactions.** Every summary from the conversation, not only the latest.
- **Diffs between compactions.** What each summary added and dropped compared with the one before.
- **What else is in context.** The files, skills and recent messages attached again after the compaction, and how much room each takes.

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

It works in the Claude Code terminal, where the panel docks beside the transcript, and in the Claude desktop app. Open it with the `N×` badge in the footer (it appears once the conversation has compacted) or with `/compacted`. `/compacted inline 2` opens compaction #2's summary on the Inline tab; the words `summary`, `sections`, `inline` and `overview` and a compaction number work in any order. Sizes are estimates, at about four characters to a token. The screenshots come from a synthetic sample project, not a real conversation.

In the terminal, the overview and `/compacted inline 3`:

<img src="docs/terminal-overview.png" alt="Claude Code in a terminal with the panel docked on the right, showing the overview of what is in context after compaction #3" width="800">

<img src="docs/terminal-inline.png" alt="The same terminal with the panel on the Inline tab: compaction #3's summary with added, removed and changed lines marked against #2" width="800">

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install context-inspector --marketplace afterimaginary/claude-plugin-context-inspector
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```bash
claude plugin install context-inspector --marketplace afterimaginary/claude-plugin-context-inspector
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `afterimaginary/claude-plugin-context-inspector`, then **Add plugin**.

## How it works

It's a plugin whose hooks module is a Claude Code mod: it draws its own pane, footer badge and `/compacted` command inside Claude Code's interface, rather than a separate app or web page. It reads the current session's transcript under `~/.claude/projects/`, found by session id, at session start and again after each compaction. It reads the file 4 MiB at a time, so a transcript of any size fits, and parses only the rows around each compaction boundary. Nothing leaves your machine.

The transcript format is Claude Code's own and undocumented. If a later version writes compactions in a way this doesn't recognize, the panel says so ("Couldn't read this transcript's format") instead of showing nothing.

## Development

The code is TypeScript and TSX in `hooks/`, run by Claude Code itself: there is no build step and no npm dependencies. `claude plugin validate .` checks the manifests and type-checks the hooks, types and tests against the plugin API typings that ship with Claude Code. `claude plugin test .` runs the tests in `tests/`.

```bash
claude plugin validate --strict .
claude plugin test .
```

CI runs both on every push and pull request, with the Claude Code version pinned to the one tested above. Neither needs a Claude login.

To run it from this folder while you change it, start Claude Code with `--plugin-dir .`. To try it on a sample, set `CONTEXT_INSPECTOR_FIXTURE` to a transcript's path: the plugin reads that file instead of the session's own and opens the panel at start. It is a development and test hook only. Editors pick up the typings from `tsconfig.json` once Claude Code has written them to `.claude-plugin/types/`.

The code is in three parts: `hooks/transcript.ts` finds and reads the transcript, `hooks/parse.ts` turns its rows into compactions and diffs, and `hooks/pane.tsx` draws them. The tests use a synthetic transcript in `tests/fixtures/` with the row shapes Claude Code 2.1.327 writes.

## How this was built

A small experiment built quickly with Claude Code; I reviewed the diffs.

## License

MIT
