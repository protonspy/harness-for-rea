# Linux build — design (short)

## Intent
Run Harness for REA (desktop app + CLI/TUI) on Linux, first as a local build on the author's machine
(openSUSE Tumbleweed, x64), later shipped from the author's own fork for other Linux users.

## Goals
- `npm run build && npx electron-builder --linux` produces an AppImage and a .deb that start and work.
- `bun scripts/build-cli.ts binary bun-linux-x64 cli` produces a working CLI binary; `npm install -g` is allowed on Linux.
- Fix Linux-only bugs found while running it, starting with the known one below.

## Non-goals (for now)
- CI and release jobs, fork setup, README release notes: they come with the fork.
- Cheat Engine on Linux (Windows-only by design; it already reports itself unavailable).
- arm64 builds, Flatpak/Snap/RPM.

## Anti-goals
- Breaking or changing behaviour on Windows/macOS.
- Weakening the sandbox (for example running the specialist without root to dodge the ownership bug).

## Known Linux issue
The specialist's sandbox runs as root (`src/main/sandbox/docker.ts` `identity()`), and bind-mounts host folders
(`/work`, the ask channel, `/root/out`). On native Linux Docker the files it writes are owned by root on the host, so
the app cannot clean up or delete a task's files. Docker Desktop on Windows/macOS hides this.

## Approaches
- **A. PR upstream** — best reach, but waits on a maintainer who listed Linux out of scope.
- **B. Own fork with releases** — same work, published by the author.
- **C. Local build first (chosen)** — make it work and fix issues locally; becomes B later.

## Changes, per task

**1.1 — machine.** The user runs (needs sudo): `sudo zypper install docker docker-buildx`,
`sudo systemctl enable --now docker`, `sudo usermod -aG docker $USER`, then logs out and in. Bun is not installed
globally: `npx -y bun@1.4.4` everywhere `bun` appears (project.md allows it). Then `npm install`,
`node node_modules/electron/install.js`, `npm test` — the baseline must be green before any change, so later failures
are ours.

**2.1 — desktop.** `electron-builder.yml` gains:

```yaml
linux:
  target:
    - target: AppImage
      arch: [x64]
    - target: deb
      arch: [x64]
  icon: resources/icon.png
  category: Development
  maintainer: Harness for REA contributors   # package.json has no author email, which deb otherwise requires
  artifactName: harness-for-rea-${version}-linux-x64.${ext}
```

and `package.json` a script `"dist:linux": "electron-vite build && electron-builder --linux"`.
Done when `npm run dist:linux` leaves both files in `dist/` and the AppImage opens its window.

**2.2 — CLI.** `tui/package.json` `os` becomes `["win32", "darwin", "linux"]`; the doc comment of
`scripts/build-cli.ts` lists `bun-linux-x64`. Done when `npx -y bun@1.4.4 scripts/build-cli.ts binary bun-linux-x64 cli`
then `./cli/harness-for-rea --version` prints `0.5.0`. Bun keeps OpenTUI's `OPENTUI_LIBC=musl` branch, so first
install its musl library at core's exact version, as the macOS release job does for x64:
`npm install --no-save --force --ignore-scripts "@opentui/core-linux-x64-musl@$(node -p "JSON.parse(require('fs').readFileSync('node_modules/@opentui/core/package.json')).version")"`
— `require('@opentui/core/package.json')` fails on Node 26 (not exported) and silently installs the latest instead.

**3.1 — ownership.** In `src/main/sandbox/paths.ts`:

- `removeTree(dir: string, reclaim: (dir: string) => boolean = reclaimForHost): void` — the current body becomes the
  inner walk. When the walk throws `EACCES` or `EPERM` and `process.platform === "linux"`, call `reclaim(dir)` once;
  if it returns true, walk again; otherwise rethrow the first error (R2.2).
- `reclaimForHost(dir: string): boolean` — `spawnSync("docker", ["run", "--rm", "--user", "0:0", "--cap-drop", "ALL",
  "--cap-add", "CHOWN", "--cap-add", "DAC_OVERRIDE", "--cap-add", "FOWNER", "--network", "none", "--mount",
  `type=bind,source=${mountSource(dir)},target=/x`, "--entrypoint", "chown", SPECIALIST_IMAGE, "-R", "-h",
  `${uid}:${gid}`, "/x"])` with `process.getuid()`/`getgid()`; true when it exits 0, false when it throws (a comma in the path makes `mountSource` throw). Sync on purpose: `removeTree`
  is sync and only runs on delete. `SPECIALIST_IMAGE` and `mountSource` come from `docker.ts`; if the import makes a
  cycle that breaks at load, move `mountSource` into `paths.ts` and have `docker.ts` import it.
- Safety, all required:
  - It only changes the owner to the user running the app; it never deletes, never grants root, never widens
    permissions. Deleting stays in the existing walk, which never follows links.
  - It only touches a folder the app was already deleting: the app's own task, patch and sandbox folders, or a
    project folder the app created itself (`<name>-<uuid>`). The user's target folder is never passed to `removeTree`.
  - The container sees only that folder. A symlink inside it, even `/etc` or `../..`, resolves inside the container,
    never on the host. `chown -h` changes a link itself and does not follow it.
  - The container gets `--network none` and only the `CHOWN`, `DAC_OVERRIDE` and `FOWNER` capabilities.
  - `spawnSync` is called with an argument array and no shell.
  - Docker resolves a bind source on the host, so a link would hand the container what it points at: `reclaimForHost`
    refuses anything that is not a real folder or whose real path differs, and a caller never passes a path a
    container named — `clearAskChannel` reclaims the channel itself, not its entries (found in the final review: a
    planted `ask/x -> /` would have made the host's `/` the user's). `--pull never`: a missing image fails at once.
  - `reclaimForHost` returns false without starting Docker when the app runs as root, when the path is not
    absolute, or when the path is `/` or the user's home folder.
- Route the recursive removals of container-written folders through `removeTree`:
  `src/main/sandbox/workspace.ts:219`, `src/main/delegation.ts:314`, `src/main/delegation.ts:330` (keep their
  "missing is fine" behaviour — `removeTree` already ignores ENOENT).

Tests in `tests/sandbox-paths.test.ts`, no Docker needed (a `chmod 0o555` parent makes `unlink` fail with EACCES for a
non-root user; skip on Windows and as root):

- `removeTree` with a `reclaim` that chmods the folder back to `0o755` and returns true → the folder is gone and
  `reclaim` was called once with the folder.
- `reclaim` returning false → throws the `EACCES` error, the folder still exists.
- a removable folder → `reclaim` is never called.
- `reclaimForHost("/")`, `reclaimForHost(homedir())` and `reclaimForHost("relative/dir")` → false, with no Docker
  needed.
- A symlink inside the folder pointing at a file outside it: after `removeTree` (reclaim stubbed), the link is gone
  and the outside file still exists, unchanged.

**4.1 — run it.** With Docker up: start the AppImage, let it prepare the specialist image, run one task that
delegates to the specialist, then delete the task and its project; they must go without an error. Also run the CLI
on a folder. Each further Linux defect found gets a task added here with `--reason`. Then add to
`specs/release/requirements.md` a delta: `- **Out of scope: Linux builds** (MODIFIED) Linux builds in CI and the
release; local Linux builds are in specs/linux-build.`

**3.2 — SELinux.** Found running the real-Docker test on openSUSE: SELinux denies a container every bind mount
labelled `user_home_t`/`user_tmp_t`, read-only ones included. Chosen with the user over relabelling (`:Z`), which
would permanently change the labels of the user's own target folder: `--security-opt label=disable` in `identity()`
(every app container goes through it) and in the reclaim container, Linux only. Cost, accepted by the user: a
container that escapes namespaces runs as root on the host without SELinux confining it — the same exposure as
Docker Desktop, where SELinux does not exist.

## Constraints
- Saving API keys needs a Secret Service (GNOME Keyring or KWallet) running.
- Windows and macOS behaviour must not change: the reclaim path only runs on Linux.
- SELinux labelling off and the reclaim container are recorded in adr:0031-run-the-apps-containers-on-linux-without-selinux-labels-and-reclaim-root-files.

## Review focus
- A folder holding a root-owned FIFO or socket the container left: `chown -R` covers it; the walk already unlinks it.
- Docker not running when a task is deleted: reclaim fails, the original error surfaces, the task stays deletable (R2.2).
- The image not built yet on a fresh install: same as above.
- A data folder path with a comma: `mountSource` throws; treat as reclaim failure, not a crash.
- Host user is root (CI containers): EACCES never happens, nothing changes.

## Left to the builder
Any further Linux defect found while running it (task 4.1).
