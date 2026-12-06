# tde

A terminal development environment. v1 ships one pane: `tde git`, a review-first TUI that shows what changed in the working tree, lets you stage whole files, read a file's diff, type a one-line commit message, and commit. It runs as an ordinary terminal program — inside a Rex split, `tmux`, or any PTY — and leaves the alternate screen exactly as it found it.

## Requirements

- Node `>= 22.19.0` (native TypeScript type stripping; there is no build step)
- `git` (any modern version)

## Install

```sh
npm install
npm link
```

`npm link` puts a `tde` command on your `PATH` through the `bin` entry in `package.json`. Running `node src/main.ts` works too.

## Usage

```sh
tde git              # review the repository in the current directory
tde git -C <path>    # review another repository
tde git --no-watch   # review without filesystem watching
tde                  # same as `tde git`
tde git --once       # plain-text status dump, no terminal modes; exits 0, or 1 outside a repo
```

Opening a pane in a repository subdirectory works: every git call runs against the repository root, so paths are always root-relative.

## Debug mode

`tde git --once` prints the same status the pane shows, as plain text, and never touches terminal modes:

```
branch main (ahead 0, behind 0)
.M README.md
?? src/git.ts
```

It exits 0 after printing. Outside a repository it writes one error line to stderr and exits 1; a bad argument exits 2 with the usage line.

## Keys

The file list:

| Key                      | Action                             |
| ------------------------ | ---------------------------------- |
| `j` / `k`, `↓` / `↑`     | Move the cursor                    |
| `home` / `end`           | Jump to the first or last file     |
| `pageup` / `pagedown`    | Move one window                    |
| `ctrl+home` / `ctrl+end` | Jump to the first or last file     |
| `enter`                  | Open the selected file's diff      |
| `space`                  | Stage or unstage the selected file |
| `a`                      | Stage every change                 |
| `c`                      | Focus the commit message box       |
| `p`                      | Pull (fast-forward only)           |
| `P`                      | Push                               |
| `r`                      | Refresh from `git status`          |
| `esc`                    | Clear the status line              |
| `q`, `ctrl+c`            | Quit                               |

A click on a row's checkbox stages it; a click anywhere else on the row opens its diff.

The diff view:

| Key                      | Action                                            |
| ------------------------ | ------------------------------------------------- |
| `j` / `k`, `↓` / `↑`     | Scroll one line                                   |
| `pageup` / `pagedown`    | Scroll one page                                   |
| `ctrl+home` / `ctrl+end` | Jump to the top or bottom                         |
| `ctrl+shift+f`           | Search the diff (`enter` next match, `esc` close) |
| `esc`, `backspace`       | Back to the list                                  |
| `c`                      | Focus the commit message box                      |
| `p` / `P`                | Pull / push                                       |
| `q`, `ctrl+c`            | Quit                                              |

The commit message box:

| Key     | Action                        |
| ------- | ----------------------------- |
| `enter` | Commit what is staged         |
| `esc`   | Cancel and return to the list |

The message is trimmed to a single line. Submitting with nothing staged or an empty message does not run git; the footer says which it is. On success the message clears, the list reloads, and the footer shows `committed <sha>`. A failing hook or git error opens a scrollable log with the combined output: `j`/`k` and the page keys scroll it, `esc` or `q` dismisses it, and `c` focuses the message box so the commit can be retried.

Staged state always comes from `git status`, so a `git add` in another pane shows up on `r`. A clean working tree renders `✓ nothing to commit`.

`p` pulls and `P` pushes. Pulling is `git pull --ff-only`, so a diverged branch is reported instead of being merged: the log view shows git's hint, and the working tree is left untouched. Pushing a branch that has never been pushed sets its upstream to `origin/<branch>` automatically, and the footer reports `pushed N commits` or `already up to date`. Neither operation can prompt: `GIT_TERMINAL_PROMPT=0` and `ssh -o BatchMode=yes` make git fail fast instead of taking over the pane, so credentials have to be set up beforehand (agent, credential helper, or `git` in another pane). Failures show the first line in the footer and the full output in the log view.

## Live updates

The pane watches the repository and refreshes itself, so edits, `git add`, commits, branch switches, and pulls made in another pane or outside the terminal show up without a keypress. `r` still refreshes on demand, and `--no-watch` turns watching off. `--once` never starts a watcher.

A refresh is triggered by worktree changes (file content, creation, deletion, rename) and by repository state changes: `.git/index`, `.git/HEAD`, everything under `.git/refs`, `packed-refs`, and the `MERGE_HEAD`, `REBASE_HEAD`, and `CHERRY_PICK_HEAD` markers of an operation in progress.

Events are debounced: a burst of changes runs one `git status` 250 ms after the last event, and a stream that never settles still refreshes at least once per second. Paths under `.git` never reach the worktree watcher, and editor noise (`*~`, `.#*`, `*.swp`, `*.swx`, `.DS_Store`, `4913`) is dropped. Each status read also hands git's own ignore rules to the watcher, so writes under `node_modules/`, `dist/`, and other ignored paths cause no refresh; a new pattern in `.gitignore` takes effect after the next refresh.

An auto-refresh does not interrupt: the selected file, the diff scroll position, the commit message, `committed <sha>`, and an existing error line survive it. Watch events that arrive while the pane's own git commands (`space`, `a`, `c`, `p`, `P`) are running are deferred, and every reload mutes the watcher for one debounce window, so the pane never runs two `git status` calls at once and its own index writes do not trigger a second refresh. If the file shown in the diff view is deleted, the diff view renders the error line and keeps focus.

Watching fails soft. If the repository cannot be watched, the pane reports `filesystem watching stopped — press r to refresh` and keeps working with `r`.

## Colors

The palette is pi's own (`okhsl` values from the dark and light themes in
`@earendil-works/pi-coding-agent`), resolved through `@earendil-works/pi-tui` at startup:
truecolor when the terminal supports it, 256-color otherwise. The pane picks the dark or light
set from the terminal background (OSC 11) and follows live color-scheme reports, so there is
nothing to configure.

## Out of scope for v1

Hunk and line staging, branch switching, log and graph views, stash, merge and rebase strategies, force push, amend, multi-line commit messages, browsing unchanged files, agent integration, a config file, themes, remote or server mode, and Windows.

## Development

```sh
npm run typecheck
npm test
npm run format        # Prettier at printWidth 120
npm run format:check
```
