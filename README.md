# tde

A terminal development environment. `tde` opens a single pane with two tabs: `Files`, a browser for the working tree that opens any file as a read-only view, and `Git`, a review-first view of what changed that stages whole files, shows a file's diff, and commits a one-line message. The pane opens on `Files`, `tab` moves between the tabs, and each tab keeps its own place. It runs as an ordinary terminal program — inside a Rex split, `tmux`, or any PTY — and leaves the alternate screen exactly as it found it.

- **Browse without leaving the terminal**: a lazily expanded tree of the repository, with the same gutter, tab expansion and wrapping the diff view uses.
- **Review before committing**: see every change, stage whole files, read a diff, write one line, commit.
- **Pull and push without prompts**: `p` fast-forwards, `P` pushes and sets the upstream on a first push.
- **Never stale**: the pane watches the worktree and the repository, so changes made anywhere show up without a keypress.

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
tde                  # open the pane in the current directory
tde git              # same
tde git -C <path>    # open another repository
tde git --no-watch   # open without filesystem watching
tde git --once       # plain-text status dump, no terminal modes; exits 0, or 1 outside a repo
```

Opening a pane in a repository subdirectory works: every git call runs against the repository root, so paths are always root-relative.

## The Files tab

The tree lists the repository root and expands lazily: a directory is read the first time it is unfolded, and its children are reused until the next refresh. `.git` is never listed, while ignored paths such as `node_modules/` and `dist/` are browsable — they are read only when expanded. Directories show `▸` or `▾`, symlinks show `↳` and are never expanded, and the header reports the repository name, how many files are loaded so far, and `truncated` when a listed directory was capped.

Selecting a file opens a read-only view with the diff view's gutter, tab expansion, wrapping and scrolling. A file is read up to 1 MiB and 20,000 lines; a capped file ends with `… file truncated`, and a file with a NUL byte in its first 8 KiB renders `binary file (skipped)`. A deleted file renders an error line in place of its content and keeps focus, and `esc` or `backspace` returns to the tree with the cursor on the same path. Files under ignored paths refresh with `r` rather than automatically, because the watcher drops git-ignored paths.

## The Git tab

The file list shows what `git status` reports, with untracked files grouped under `untracked (N)`. `space` stages or unstages the selected file, `a` stages every change, and `enter` opens the file's diff. A click on a row's checkbox stages it; a click anywhere else on the row opens its diff. Staged state always comes from `git status`, so a `git add` in another pane shows up on `r`. A clean working tree renders `✓ nothing to commit`.

The diff view numbers the lines from the correct side of the change and marks additions and deletions by color. `j`/`k` and the page keys scroll it, `esc` or `backspace` returns to the list, and `c` focuses the commit box.

The commit box holds one line: `enter` commits, `esc` cancels. Submitting with nothing staged or an empty message does not run git; the footer says which it is. On success the message clears, the list reloads, and the footer shows `committed <sha>`. A failing hook or git error opens a scrollable log with the combined output: `j`/`k` and the page keys scroll it, `esc` or `q` dismisses it, and `c` focuses the message box so the commit can be retried.

`p` pulls and `P` pushes. Pulling is `git pull --ff-only`, so a diverged branch is reported instead of being merged: the log view shows git's hint, and the working tree is left untouched. Pushing a branch that has never been pushed sets its upstream to `origin/<branch>` automatically, and the footer reports `pushed N commits` or `already up to date`. Neither operation can prompt: `GIT_TERMINAL_PROMPT=0` and `ssh -o BatchMode=yes` make git fail fast instead of taking over the pane, so credentials have to be set up beforehand (agent, credential helper, or `git` in another pane). Failures show the first line in the footer and the full output in the log view.

## Debug mode

`tde git --once` prints the `Git` tab's status as plain text and never touches terminal modes:

```
branch main (ahead 0, behind 0)
.M README.md
?? src/git.ts
```

It exits 0 after printing. Outside a repository it writes one error line to stderr and exits 1; a bad argument exits 2 with the usage line.

## Keys

The pane opens on the `Files` tab. `tab` and `shift+tab` switch between `Files` and `Git` from either tab's panes, and switching back restores the view that tab was left in. The `Git` tab keeps its file list, diff, and log; clicking a tab label works too. `ctrl+shift+f` searches what the pane is showing (`enter` next match, `esc` closes), and `q` or `ctrl+c` quits from any tab.

The Files tree:

| Key                      | Action                                     |
| ------------------------ | ------------------------------------------ |
| `j` / `k`, `↓` / `↑`     | Move the cursor                            |
| `home` / `end`           | Jump to the first or last row              |
| `pageup` / `pagedown`    | Move one window                            |
| `ctrl+home` / `ctrl+end` | Jump to the first or last row              |
| `→`, `l`                 | Expand a directory                         |
| `←`, `h`                 | Collapse a directory or jump to its parent |
| `enter`                  | Open a directory, or a file's content      |
| `space`                  | Fold or unfold a directory                 |
| `tab`, `shift+tab`       | Switch to the `Git` tab                    |
| `r`                      | Refresh the tree and the open preview      |
| `q`, `ctrl+c`            | Quit                                       |

A click on a directory toggles it, and a click on a file opens it.

The Files preview:

| Key                      | Action                        |
| ------------------------ | ----------------------------- |
| `j` / `k`, `↓` / `↑`     | Scroll one line               |
| `pageup` / `pagedown`    | Scroll one page               |
| `ctrl+home` / `ctrl+end` | Jump to the top or bottom     |
| `esc`, `backspace`       | Back to the tree, cursor kept |
| `tab`, `shift+tab`       | Switch to the `Git` tab       |
| `q`, `ctrl+c`            | Quit                          |

The Git tab — file list:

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
| `tab`, `shift+tab`       | Switch to the `Files` tab          |
| `esc`                    | Clear the status line              |
| `q`, `ctrl+c`            | Quit                               |

The diff view:

| Key                      | Action                       |
| ------------------------ | ---------------------------- |
| `j` / `k`, `↓` / `↑`     | Scroll one line              |
| `pageup` / `pagedown`    | Scroll one page              |
| `ctrl+home` / `ctrl+end` | Jump to the top or bottom    |
| `esc`, `backspace`       | Back to the list             |
| `c`                      | Focus the commit message box |
| `p` / `P`                | Pull / push                  |
| `tab`, `shift+tab`       | Switch to the `Files` tab    |
| `q`, `ctrl+c`            | Quit                         |

The commit message box:

| Key     | Action                        |
| ------- | ----------------------------- |
| `enter` | Commit what is staged         |
| `esc`   | Cancel and return to the list |

## Live updates

The pane watches the repository and refreshes itself, so edits, `git add`, commits, branch switches, and pulls made in another pane or outside the terminal show up without a keypress. `r` still refreshes on demand, and `--no-watch` turns watching off. `--once` never starts a watcher.

A refresh is triggered by worktree changes (file content, creation, deletion, rename) and by repository state changes: `.git/index`, `.git/HEAD`, everything under `.git/refs`, `packed-refs`, and the `MERGE_HEAD`, `REBASE_HEAD`, and `CHERRY_PICK_HEAD` markers of an operation in progress.

Events are debounced: a burst of changes runs one `git status` 250 ms after the last event, and a stream that never settles still refreshes at least once per second. Paths under `.git` never reach the worktree watcher, and editor noise (`*~`, `.#*`, `*.swp`, `*.swx`, `.DS_Store`, `4913`) is dropped. Each status read also hands git's own ignore rules to the watcher, so writes under `node_modules/`, `dist/`, and other ignored paths cause no refresh; a new pattern in `.gitignore` takes effect after the next refresh.

An auto-refresh does not interrupt: the selected file, the diff scroll position, the commit message, `committed <sha>`, and an existing error line survive it. Watch events that arrive while the pane's own git commands (`space`, `a`, `c`, `p`, `P`) are running are deferred, and every reload mutes the watcher for one debounce window, so the pane never runs two `git status` calls at once and its own index writes do not trigger a second refresh. If the file shown in the diff view is deleted, the diff view renders the error line and keeps focus.

A refresh while the `Files` tab is active re-reads the root and every expanded directory, so creates and deletes land in the tree with the expansion and the cursor preserved, and the open preview reloads with it. Ignored paths stay out of the watcher, so a file under `node_modules/` or `dist/` updates on `r` only.

Watching fails soft. If the repository cannot be watched, the pane reports `filesystem watching stopped — press r to refresh` and keeps working with `r`.

## Colors

The palette is pi's own (`okhsl` values from the dark and light themes), resolved through `@earendil-works/pi-tui` at startup: truecolor when the terminal supports it, 256-color otherwise. The pane picks the dark or light set from the terminal background (OSC 11) and follows live color-scheme reports, so there is nothing to configure.

## Limits

- The Files tab lists up to 2000 entries per directory and reads up to 1 MiB or 20,000 lines per file.
- Symlinks are shown as leaves and never expanded, so the tree cannot loop; a symlink that resolves outside the repository is refused on open.
- One pane, one repository at a time.

## Out of scope

Hunk and line staging, branch switching, log and graph views, stash, merge and rebase strategies, force push, amend, multi-line commit messages, editing files in the pane, agent integration, a config file, themes, remote or server mode, and Windows.

## Development

```sh
npm run typecheck
npm test
npm run format        # Prettier at printWidth 120
npm run format:check
```

There is no build step: Node strips the types from `src/*.ts` directly, and the tests run on `node --test`.
