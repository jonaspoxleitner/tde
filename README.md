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
| `q`, `ctrl+c`            | Quit                                              |

The commit message box:

| Key     | Action                        |
| ------- | ----------------------------- |
| `enter` | Commit what is staged         |
| `esc`   | Cancel and return to the list |

The message is trimmed to a single line. Submitting with nothing staged or an empty message does not run git; the footer says which it is. On success the message clears, the list reloads, and the footer shows `committed <sha>`. A failing hook or git error opens a scrollable log with the combined output: `j`/`k` and the page keys scroll it, `esc` or `q` dismisses it, and `c` focuses the message box so the commit can be retried.

Staged state always comes from `git status`, so a `git add` in another pane shows up on `r`. A clean working tree renders `✓ nothing to commit`.

## Colors

The palette is pi's own (`okhsl` values from the dark and light themes in
`@earendil-works/pi-coding-agent`), resolved through `@earendil-works/pi-tui` at startup:
truecolor when the terminal supports it, 256-color otherwise. The pane picks the dark or light
set from the terminal background (OSC 11) and follows live color-scheme reports, so there is
nothing to configure.

## Out of scope for v1

Hunk and line staging, branch switching, log and graph views, stash, push and pull, amend, multi-line commit messages, browsing unchanged files, filesystem watching, agent integration, a config file, themes, remote or server mode, and Windows.

## Development

```sh
npm run typecheck
npm test
npm run format        # Prettier at printWidth 120
npm run format:check
```
