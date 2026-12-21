# tde

A terminal development environment. `tde` opens a single pane with four tabs: `Files`, a browser for the working tree that opens any file as a read-only view, `Git`, a review-first view of what changed that stages whole files, shows a file's diff, and commits a message with a subject and a body, `Worktrees`, which lists the repository's checkouts and creates a new one from a branch name, and `Scripts`, which runs the repository's shell scripts and make targets and streams their output. The pane opens on `Files`, `tab` cycles through the tabs, and each tab keeps its own place. It runs as an ordinary terminal program — inside a Rex split, `tmux`, or any PTY — and leaves the alternate screen exactly as it found it.

- **Browse without leaving the terminal**: a lazily expanded tree of the repository, with the same gutter, tab expansion and wrapping the diff view uses.
- **Review before committing**: see every change, stage whole files, read a diff, write a subject and a body, commit.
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

PNG, JPEG, GIF and WebP files are previewed as images instead of `binary file (skipped)`. The format comes from the file's magic bytes rather than its extension, so an SVG stays a text preview, and an image is read up to 10 MiB and scaled to fit the pane's width and height — it never scrolls, so `j`/`k` have nothing to move. A larger file renders `image too large (12.5 MiB — 10 MiB cap)`, and an animated GIF or WebP shows its first frame. Inline graphics need a terminal that speaks the Kitty graphics protocol (Kitty, Ghostty, WezTerm); anywhere else the image is one `[Image: …]` line naming the path, the mime type and the pixel dimensions. iTerm2 supports inline images only on the main screen, so it gets that line too: the pane runs on the alternate screen.

## The Git tab

A sub-tab row sits directly below the top tabs: ` Changes | Branches | Tags`. It is one row tall, starts at the same left edge as the top row and uses the same `|` separators, so the two share one gutter and the header moves beneath them. `Changes` is the status list with its diff and log views, `Branches` lists local and remote branches, and `Tags` lists tags. `h` and `l` move between the three and wrap, and clicking a sub-tab label selects it.

The file list shows what `git status` reports, with untracked files grouped under `untracked (N)`. `space` stages or unstages the selected file, `a` stages every change, `shift+a` unstages everything, and `enter` opens the file's diff. A click on a row's checkbox stages it; a click anywhere else on the row opens its diff, and the mouse wheel moves the cursor. Staged state always comes from `git status`, so a `git add` in another pane shows up on `r`. A clean working tree renders `✓ nothing to commit`.

The diff view numbers the lines from the correct side of the change and marks additions and deletions by color. `j`/`k` and the page keys scroll it, `esc` or `backspace` returns to the list, and `c` returns to the list with the commit box focused, so a message can be written mid-review.

A changed image opens as two columns instead of a `binary file (skipped)` line. The `before` and `after` labels name the same sides the text diff would compare: `HEAD` ↔ `index` for a staged change, `index` ↔ `worktree` for an unstaged one, and `none` ↔ `worktree` for an untracked file; a staged rename reads its original path for `before`. A side with no image renders `(no image)` — the `before` of an untracked file, or the `after` of a deleted one, which is why deleting an image still shows the image it had. Both columns share the pane's width, are scaled to the viewport height, and never scroll, and a pane narrower than 24 columns renders `image diff (pane too narrow)`. A terminal without inline graphics shows each label with its own `[Image: …]` line. Files without image content keep the unified text diff, `binary file (skipped)` included.

The commit box is a full composer: `enter` commits, `shift+enter` or `ctrl+j` starts a new line, and `esc` cancels while keeping the draft for the next `c`. It wraps long lines and keeps an undo history. The box appears only in the file list, the one view where `enter` commits; every other view renders just the status line and the hint row, and `c` from a diff or the log brings the list back with the box focused and the draft intact. Long messages are stored as git expects them: the first line is the subject, the rest is the body, and a body always follows the subject after exactly one blank line. The box keeps one content row while it is empty and grows with the message up to `max(5, 30% of the terminal rows)`, after which it scrolls and the rules carry an `↑ 3 more` / `↓ 2 more` label. The hint row under it reads `enter commit · shift+enter newline · esc cancel · ctrl+g suggest`. Submitting with nothing staged or an empty message does not run git; the footer says which it is. On success the message clears, the list reloads, and the footer shows `committed <sha>`. A failing hook or git error opens a scrollable log with the combined output: `j`/`k` and the page keys scroll it, `esc` or `q` dismisses it, and `c` returns to the list with the message box focused and the draft intact so the commit can be retried.

`p` pulls and `P` pushes. Pulling is `git pull --ff-only`, so a diverged branch is reported instead of being merged: the log view shows git's hint, and the working tree is left untouched. Pushing a branch that has never been pushed sets its upstream to `origin/<branch>` automatically, and the footer reports `pushed N commits` or `already up to date`. Neither operation can prompt: `GIT_TERMINAL_PROMPT=0` and `ssh -o BatchMode=yes` make git fail fast instead of taking over the pane, so credentials have to be set up beforehand (agent, credential helper, or `git` in another pane). Failures show the first line in the footer and the full output in the log view.

### Suggesting a commit message

`ctrl+g` in the commit box, or `g` in the file list, asks `pi` for a message and drops it into the box as an editable draft. Only the **staged** diff is sent, never the worktree or untracked files, together with the branch name and the subjects the branch adds since it diverged from `origin/HEAD`, `main` or `master` — falling back to the last 20 subjects when it adds none — so the suggestion follows the repository's own style: this repository's log reads as capitalized imperative mood with the details after a colon, an all-lowercase history stays lowercase, and a conventional-commits history keeps its type prefix. The suggestion is one line — a body stays typeable — and nothing is committed, staged, or focused away from the box. `enter` commits it exactly like a typed message, and `ctrl+-` restores the draft it replaced.

While a suggestion runs the hint row reads `esc cancel · suggesting commit message…`; every other key is ignored, `esc` aborts the subprocess and leaves the box open with its draft, and quitting kills it too. With nothing staged the status line says `nothing staged — press a to stage all` and `pi` is not spawned. Failures stay in the footer — a missing `pi`, a nonzero exit, a 90 s timeout, or an empty reply — a multi-line error also opens the log view, and a failed or cancelled suggestion leaves the draft untouched.

The staged diff goes to whatever provider `pi` is configured with, and `pi` runs with `--print --no-session --no-tools`, so it cannot read or change the repository itself. The feature is configured through the environment:

| Variable            | Default | Meaning                                                                          |
| ------------------- | ------- | -------------------------------------------------------------------------------- |
| `TDE_AI`            | unset   | `0` removes the feature: no `ctrl+g` in the hint row, and the key does nothing   |
| `TDE_AI_CMD`        | `pi`    | The command to run for a suggestion                                              |
| `TDE_AI_ARGS`       | empty   | Extra arguments, whitespace-split, appended to `--print --no-session --no-tools` |
| `TDE_AI_TIMEOUT_MS` | `90000` | How long a suggestion may take before it is abandoned                            |

### Branches and tags

`Branches` lists branches in git's own `refname` order, local ones under `local branches (N)` and remote ones under `remote branches (N)`; a heading appears only for a kind that is present, and only when the list holds both, so a repository with local branches alone renders a plain list. `Tags` lists tags the same way, and since tags are the only kind there it never shows a heading. Every row carries the ref's 7-character short sha, `current` on the branch that is checked out, and the upstream when git reports one, as in `→ main  4a1c9f2 · current · origin/main`. A name that does not fit is truncated with `…`, and the sha and flags are dropped before the name is, so the row still names the ref. `origin/HEAD` is never listed, because it only points at another ref; `git for-each-ref` reports it as a symref and the list skips it.

`enter` checks the selection out: a local branch with `git switch <branch>`, a remote through the local branch named after its first slash — `git switch <name>` when that branch already exists, `git switch --create <name> --track <remote>` when it does not — and a tag detached with `git switch --detach <tag>`. The branch that is already current is left alone and reads `already on <name>`. A checkout runs only when a fresh `git status` reports nothing at all, so a modified, staged, untracked or conflicted path refuses it with `working tree has changes — commit or discard first`; the read is made when `enter` is pressed rather than taken from the last refresh, so an edit made in another pane cannot slip through. A second checkout while one is running is refused with `a checkout is already in progress`. A failure, such as a branch that another worktree has checked out, changes nothing and puts git's first line on the status line in the error tone. On success the whole pane reloads, `Changes` reports the new branch — `detached at <sha>` after a tag — and the status line reads `checked out <name>`, `checked out <name> tracking <remote>`, or `checked out tag <name> (detached HEAD)`.

Entering the tab, entering a sub-tab, `r`, and a watcher event while `Branches` or `Tags` is active all re-run `git for-each-ref`, and a checkout reloads it too. A reload keeps the cursor on the same ref when it still exists, and an empty list renders `no branches found · press r to refresh` or `no tags found · press r to refresh`. A click on a row selects it and the mouse wheel moves the cursor, but only `enter` checks a ref out, so a stray click cannot move the branch. The staging, committing, suggesting, pulling, pushing and Zed keys belong to `Changes`, so `space`, `a`, `c`, `g`, `p`, `P` and `o` do nothing in either ref list, and the commit box never appears there.

## The Worktrees tab

The list shows every checkout `git worktree list --porcelain` reports: the main checkout first, labeled `main`, then each linked worktree with its branch, its 7-character short `HEAD`, and its path. A detached `HEAD` shows `detached` where a branch would be, and a row also carries `locked`, `prunable` or `bare` when git reports them, so a checkout whose directory was deleted is visible before `git worktree prune` runs. The branch column is padded to the widest entry and capped at 24 columns, a long path is truncated at the end, and every row fits the pane. A repository with nothing to list renders `no worktrees found · press r to refresh`, and the header counts the checkouts as `N worktrees` — `1 worktree` when there is one.

`n` opens a one-row `branch: ` bar, `enter` creates the checkout, and `esc` closes the bar and leaves the list focused with nothing created. A branch that does not exist yet is created off `HEAD` with `git worktree add -b <branch> <path>`, while an existing branch is checked out as it is. A branch that is already checked out elsewhere is refused by git, so the list is left alone and git's first line lands on the status line in the error tone. An empty or whitespace-only submission creates nothing, keeps the bar open with what was typed, and reads `branch name required`.

The path follows the `wt` zsh function's convention: `feat/x` created from `/src/tde` lands in `/src/tde-worktrees/feat/x`, and the intermediate directory is created first. Nothing else runs in the new checkout — no editor opens and no command starts — but every `.env*` file from the source tree is copied there with its relative path kept, so `sub/.env.local` lands at the same path under the new root. The walk skips `.git`, `node_modules/`, and any `*-worktrees` directory, so a nested checkout is never copied into itself. On success the list reloads, the new row is selected, and the status line reads `created <path>`, followed by `· N .env files copied` when files were copied.

Entering the tab, `r`, and an auto-refresh while the tab is active all re-run `git worktree list`, and a create reloads it as well; a reload keeps the selected checkout when it still exists. The tab is not shown when `tde` runs inside a linked worktree: the tab row reads ` Files | Git | Scripts`, `tab` and `shift+tab` step straight between `Git` and `Scripts`, and there is no label to click.

## The Scripts tab

The list holds the repository's runnable entries. A file is a shell script when its first two bytes are `#!` and its shebang names `bash`, `sh`, `zsh`, `dash` or `ksh`, directly or through `/usr/bin/env`; a target comes from `Makefile`, `makefile`, `GNUmakefile` or any `*.mk` file. Discovery goes through `git ls-files -z --cached --others --exclude-standard`, so `.gitignore` is honored for untracked files and a script under `node_modules/` or `dist/` normally never appears. Shell scripts are listed under `shell scripts (N)` sorted by path, then make targets under `make targets (N)`, sorted by file and target and labeled with the make file each one comes from. The header counts both kinds and appends `truncated` when a cap cut the list. Entering the tab scans the repository; `r` rescans, and so does a watcher event while the tab is active, and a rescan keeps the selected entry when it still exists. A repository with no entry renders `no scripts found · press r to rescan`.

`enter` on the selected entry opens the args bar, one row prompted `args: `, prefilled with the arguments this entry was given so far; `enter` there runs the entry with the repository root as the working directory, an empty box runs it with no arguments at all and drops any earlier ones, and `esc` closes the bar, keeps the text for the next time, and leaves the list focused. A click on a row does the same as `enter`: it selects the row and opens the args bar, never starting a run. A shell script runs as `<interpreter> <file> <args>` from the repository root and a make target as `make -C <dir> -f <file> --no-print-directory <target> <args>`, with `<dir>` and `<file>` taken from the make file the target was found in, so a target in a `*.mk` fragment runs that fragment rather than a neighbouring `Makefile` and no `Entering directory` banner reaches the run view. The args line is split into argv tokens with `'…'`, `"…"` and `\` quoting a space, so a pipe, a glob or `$VAR` reaches the program as literal text and no shell ever runs; an unterminated quote is reported and nothing is spawned. The arguments live in the session only: they survive tab switches and rescans, and nothing is written to disk.

A make entry whose own make file defines assignment names also shows a dimmed `vars: A, B, C` row under the args box, listing them. `tab` completes the last token to the first `NAME=` that matches what has been typed, repeated `tab` cycles forward through the other matches and wraps, `shift+tab` cycles backwards, and the tokens before it are left alone. A token that already holds `=`, an empty token, or one that matches no name is left untouched, and any other key starts the cycle over.

Output streams into a scrollable run view that follows the end, merging what the program writes to stdout and stderr in arrival order, while the header names the entry with `running…` and the status line reads `running <label>`. When the program exits, the last line of the view reads `— exit 0` or `— exit 1`, and `esc` returns to the list with the entry still selected. `esc` while it runs cancels instead: the status line shows `cancelling…`, the child gets `SIGTERM` and then `SIGKILL` two seconds later, and the view ends with `— cancelled`. One run at a time: starting another while one is active is refused with `a run is already active — esc cancels it` instead of being queued, and `q` or `ctrl+c` stops the child and quits.

A program has no PTY here: stdin reads nothing, so a script that prompts fails fast or has its prompt land in the run view, and a script that wants terminal control has nowhere to get it.

## Opening in Zed

`o` opens what you are looking at in Zed, so a review in the pane leads straight into the editor without a second `cd`. It needs Zed's CLI on `PATH` (`Zed → Install CLI`); when the command is missing the status line reads `zed not found — set TDE_OPEN` and nothing else happens. The key is bound in `Files`, `Git` and `Worktrees`, is unbound in `Scripts`, and does nothing while the commit box, the args bar or the branch bar is focused.

In the `Files` tab `o` opens the selected row: a file at its path, a directory as a project window, and the preview at the line at the top of the viewport, as in `zed src/main.ts:120`, so the editor lands where the pane already is. A wrapped line maps back to the source line it belongs to rather than to the rendered row, and no line is appended when the top row has none — a diff row that exists only on the old side cannot become a target. In the `Git` tab `o` opens the selected change from the list, and the change the diff view is showing, as `zed --diff <before> <after>`; in the `Worktrees` tab it opens the selected checkout as a project.

Zed's `--diff` compares two files rather than a repository pair, so both sides are written to a throwaway `tde-diff-*` directory under the system temp directory and Zed is handed those paths. The sides are the pair the pane's own diff compares: `HEAD` ↔ `index` for a staged change, `index` ↔ `worktree` for an unstaged one, `none` ↔ `worktree` for an untracked file, an unborn `HEAD` or a side that does not exist written as an empty file, and a staged rename read from its original path. The snapshots are read-only copies under `before/` and `after/`: nothing is ever written back to the repository, and the directory is removed when the pane quits, or right away when the launch fails.

Images are not Zed's business — the pane already previews them — so `o` on an image goes to the OS instead: `open` on macOS, `xdg-open` on Linux. A changed image in the `Git` tab opens its worktree copy, a deleted one reports `file is deleted — nothing to open`, and a platform with neither opener reports `no image opener on this platform — set TDE_OPEN_APP` rather than guessing.

The command runs in the repository root with its stderr captured, is never awaited for the window's lifetime, and never prompts. On success the status line reads `opened src/main.ts:120`, `opened src/ui` or `opened src/ui/tree.ts as a diff`, reported when the command exits or, while it is still running, after half a second — so `-w` in `TDE_OPEN_ARGS` does not hold the status line until the tab closes. A nonzero exit puts its first stderr line on the status line, as in `zed exited 1: …`, and `TDE_OPEN=0` removes the feature: `o` does nothing and `o open` leaves the hint rows.

| Variable        | Default               | Meaning                                                     |
| --------------- | --------------------- | ----------------------------------------------------------- |
| `TDE_OPEN`      | `zed`                 | The command to open with; `0` removes the feature           |
| `TDE_OPEN_ARGS` | empty                 | Extra arguments, whitespace-split, placed before the target |
| `TDE_OPEN_APP`  | `open`, or `xdg-open` | The image opener; `0` disables the image path               |

## Debug mode

`tde git --once` prints the `Git` tab's status as plain text and never touches terminal modes:

```
branch main (ahead 0, behind 0)
.M README.md
?? src/git.ts
```

It exits 0 after printing. Outside a repository it writes one error line to stderr and exits 1; a bad argument exits 2 with the usage line.

## Keys

The pane opens on the `Files` tab. `tab` moves `Files` → `Git` → `Worktrees` → `Scripts` and wraps, `shift+tab` reverses, and both work from any tab's panes; inside a linked worktree the `Worktrees` tab does not exist, so the two step straight between `Git` and `Scripts` in both directions. Inside `Git`, `h` and `l` move between `Changes`, `Branches` and `Tags` and wrap, from any of the tab's views, so `tab` keeps its single meaning. Switching back restores the view that tab was left in: the `Git` tab keeps its sub-tab, its file list, diff, and log, and the `Scripts` tab keeps its list, its selection, and the arguments typed so far. Clicking a tab label works too, and a label that is not shown cannot be clicked. `ctrl+shift+f` searches what the pane is showing (`enter` next match, `esc` closes), and `q` or `ctrl+c` quits from any tab.

The last row of the pane is a hint row, and each view names its own keys there: `space stage · a all · A unstage · c commit · enter diff · o open · tab files · p pull · P push · q quit` in the list, `esc back · j/k scroll · pageup/pagedown page · o open · tab files · p pull · P push · q quit` in a diff, `esc/q back · j/k scroll · pageup/pagedown page` in the log, `enter checkout · j/k move · h/l section · r refresh · q quit` in the branch and tag lists, `enter open · o open · ←/→ fold · tab git · r refresh · q quit` in the tree, `esc back · j/k scroll · pageup/pagedown page · o open · tab git · q quit` in a preview, `enter args · j/k move · tab files · r rescan · q quit` in the script list, `enter run · esc close` in the args bar — `enter run · tab complete · esc close` while the open entry has make variables — `esc back/cancel · j/k scroll · pageup/pagedown page` in the run view, and `n new worktree · o open · j/k move · tab files · r refresh · q quit` in the worktree list — `enter create · esc close` in its branch bar. The hint row follows the view rather than the focus, so `enter commit · shift+enter newline · esc cancel · ctrl+g suggest` appears only while the commit box is focused in the list, `esc cancel · suggesting commit message…` while a suggestion runs, and a printable key in a diff, the log, a ref list, or the `Files` tab never opens the box. `o open` is the one hint that can leave: with the feature off it is dropped from all five rows, and the rest of the row keeps its order.

The status line sits directly above the hint row with no blank row between them, in the list the commit box sits directly above the status line, in the script list the args bar does, and in the worktree list the branch bar does. A document longer than the pane scrolls inside it: the tab bar, the header, the status line and the hint row keep their rows, so a 300-line preview or diff never clips the hint row or the pane's own last row.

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
| `o`                      | Open the selection in Zed                  |
| `space`                  | Fold or unfold a directory                 |
| `tab`, `shift+tab`       | Next or previous tab                       |
| `r`                      | Refresh the tree and the open preview      |
| `q`, `ctrl+c`            | Quit                                       |

A click on a directory toggles it, a click on a file opens it, and the mouse wheel moves the cursor.

The Files preview:

| Key                      | Action                        |
| ------------------------ | ----------------------------- |
| `j` / `k`, `↓` / `↑`     | Scroll one line               |
| `pageup` / `pagedown`    | Scroll one page               |
| `ctrl+home` / `ctrl+end` | Jump to the top or bottom     |
| `esc`, `backspace`       | Back to the tree, cursor kept |
| `o`                      | Open in Zed at the top line   |
| `tab`, `shift+tab`       | Next or previous tab          |
| `q`, `ctrl+c`            | Quit                          |

The mouse wheel scrolls the preview one line per notch.

The Git tab — file list:

| Key                      | Action                               |
| ------------------------ | ------------------------------------ |
| `j` / `k`, `↓` / `↑`     | Move the cursor                      |
| `home` / `end`           | Jump to the first or last file       |
| `pageup` / `pagedown`    | Move one window                      |
| `ctrl+home` / `ctrl+end` | Jump to the first or last file       |
| `enter`                  | Open the selected file's diff        |
| `o`                      | Open the change in Zed's diff view   |
| `space`                  | Stage or unstage the selected file   |
| `a`                      | Stage every change                   |
| `A`                      | Unstage every change                 |
| `c`                      | Focus the commit message box         |
| `g`                      | Suggest a message for what is staged |
| `p`                      | Pull (fast-forward only)             |
| `P`                      | Push                                 |
| `r`                      | Refresh from `git status`            |
| `tab`, `shift+tab`       | Next or previous tab                 |
| `esc`                    | Clear the status line                |
| `q`, `ctrl+c`            | Quit                                 |

The diff view:

| Key                      | Action                               |
| ------------------------ | ------------------------------------ |
| `j` / `k`, `↓` / `↑`     | Scroll one line                      |
| `pageup` / `pagedown`    | Scroll one page                      |
| `ctrl+home` / `ctrl+end` | Jump to the top or bottom            |
| `esc`, `backspace`       | Back to the list                     |
| `c`                      | Back to the list with the commit box |
| `o`                      | Open this diff in Zed                |
| `p` / `P`                | Pull / push                          |
| `tab`, `shift+tab`       | Next or previous tab                 |
| `q`, `ctrl+c`            | Quit                                 |

The commit message box (file list only):

| Key                     | Action                                                              |
| ----------------------- | ------------------------------------------------------------------- |
| `enter`                 | Commit what is staged                                               |
| `shift+enter`, `ctrl+j` | Start a new line                                                    |
| `alt+enter`             | Start a new line, unless the terminal sends `esc` and `enter` apart |
| `ctrl+g`                | Suggest a message for what is staged, replacing the draft           |
| `esc`                   | Cancel, keeping the draft for the next `c`                          |

The Git tab — branch and tag lists:

| Key                      | Action                        |
| ------------------------ | ----------------------------- |
| `j` / `k`, `↓` / `↑`     | Move the cursor               |
| `home` / `end`           | Jump to the first or last ref |
| `pageup` / `pagedown`    | Move one window               |
| `ctrl+home` / `ctrl+end` | Jump to the first or last ref |
| `enter`                  | Check out the selected ref    |
| `h` / `l`                | Previous or next Git sub-tab  |
| `r`                      | Re-run `git for-each-ref`     |
| `tab`, `shift+tab`       | Next or previous tab          |
| `esc`                    | Clear the status line         |
| `q`, `ctrl+c`            | Quit                          |

A click on a row selects it and never checks it out, and the mouse wheel moves the cursor.

The Worktrees tab — worktree list:

| Key                      | Action                               |
| ------------------------ | ------------------------------------ |
| `j` / `k`, `↓` / `↑`     | Move the cursor                      |
| `home` / `end`           | Jump to the first or last checkout   |
| `pageup` / `pagedown`    | Move one window                      |
| `ctrl+home` / `ctrl+end` | Jump to the first or last checkout   |
| `n`                      | Create a worktree from a branch name |
| `o`                      | Open the selected checkout in Zed    |
| `r`                      | Re-run `git worktree list`           |
| `tab`, `shift+tab`       | Next or previous tab                 |
| `q`, `ctrl+c`            | Quit                                 |

A click on a row selects it, and the mouse wheel moves the cursor.

The branch bar:

| Key     | Action                                                    |
| ------- | --------------------------------------------------------- |
| `enter` | Create the worktree for the typed branch name             |
| `esc`   | Close the bar, keeping nothing; the next `n` starts empty |

The Scripts tab — script list:

| Key                      | Action                                   |
| ------------------------ | ---------------------------------------- |
| `j` / `k`, `↓` / `↑`     | Move the cursor                          |
| `home` / `end`           | Jump to the first or last entry          |
| `pageup` / `pagedown`    | Move one window                          |
| `ctrl+home` / `ctrl+end` | Jump to the first or last entry          |
| `enter`                  | Open the args bar for the selected entry |
| `r`                      | Rescan the scripts and make targets      |
| `tab`, `shift+tab`       | Next or previous tab                     |
| `q`, `ctrl+c`            | Quit                                     |

A click on a row selects it and opens its args bar, like `enter`; a click never starts a run, and the mouse wheel moves the cursor.

The args bar:

| Key         | Action                                                                   |
| ----------- | ------------------------------------------------------------------------ |
| `enter`     | Run with the arguments as typed; an empty box runs with none             |
| `tab`       | Complete the last token to the first `NAME=` that matches it, then cycle |
| `shift+tab` | Cycle backwards through the matching `NAME=` completions                 |
| `esc`       | Close the bar, keeping what was typed                                    |

The run view:

| Key                      | Action                                              |
| ------------------------ | --------------------------------------------------- |
| `j` / `k`, `↓` / `↑`     | Scroll one line                                     |
| `pageup` / `pagedown`    | Scroll one page                                     |
| `ctrl+home` / `ctrl+end` | Jump to the top or bottom                           |
| `esc`                    | Cancel the run, or go back to the list once it ends |
| `q`, `ctrl+c`            | Stop the run and quit                               |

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
- An image is read up to 10 MiB, in the Files tab and in a diff alike. Inline rendering needs the Kitty graphics protocol; every other terminal gets the one-line `[Image: …]` placeholder.
- Symlinks are shown as leaves and never expanded, so the tree cannot loop; a symlink that resolves outside the repository is refused on open.
- The Worktrees tab reloads on entry, on `r`, and after a create, but the watcher does not track `.git/worktrees`, so a checkout added or removed outside the pane lands on the next `r`.
- The Scripts tab reads 128 bytes of each candidate file to find a shebang and up to 256 KiB of each make file, and lists at most 500 shell scripts and 200 make targets; the header says `truncated` once either cap is reached.
- The `vars:` row and `tab` completion come from the assignment lines of the make file each target was found in, up to 100 names per file: they are not per target, and a file pulled in with `include` is not read, so a variable defined only there is neither shown nor completed.
- A run keeps its last 5000 lines and cuts a line at 8192 characters, and only one run is active at a time.
- One pane, one repository at a time.

## Out of scope

Hunk and line staging, side-by-side text diff, log and graph views, stash, merge and rebase strategies, force push, amend, editing files in the pane, agent integration, a config file, themes, remote or server mode, and Windows. The Scripts tab runs with no PTY, so interactive or prompting scripts have no terminal and stdin reads nothing, and arguments are remembered for the session rather than across sessions. Editing a script in the pane, filtering the script list, and `package.json` scripts are out of scope too. So are removing a worktree, switching the pane to another checkout, and running `pub get` in a new one: `pub get` is Flutter-only and a streamed command belongs to the `Scripts` tab.

## Development

```sh
npm run typecheck
npm test
npm run format        # Prettier at printWidth 120
npm run format:check
```

There is no build step: Node strips the types from `src/*.ts` directly, and the tests run on `node --test`.
