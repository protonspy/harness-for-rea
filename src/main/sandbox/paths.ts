import { spawnSync } from "node:child_process"
import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path"
import { mountSource, SECURITY_OPTS, SPECIALIST_IMAGE } from "./docker"

/*
  A requested path is relative to the source root and stays under it: no `..`, no absolute,
  drive-relative or UNC form, and no symbolic link or junction anywhere along it (specs/task-sandbox R1.3).
*/

/** Names Windows treats specially: a stream (`a:b`), a backslash, wildcards, a reserved device, a trailing dot or space. */
export const UNSAFE_NAME = /[:\\<>|?*\u0000-\u001f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$|[. ]$/i

export class PathRejected extends Error {
  readonly path: string

  constructor(path: string, reason: string) {
    super(`${path}: ${reason}`)
    this.name = "PathRejected"
    this.path = path
  }
}

export interface Resolved {
  /** relative to the root, with forward slashes */
  rel: string
  abs: string
}

function segments(requested: string): string[] {
  if (!requested || requested.includes("\0")) throw new PathRejected(requested, "empty or contains a NUL character")
  if (isAbsolute(requested) || /^[A-Za-z]:/.test(requested) || /^[\\/]/.test(requested)) throw new PathRejected(requested, "absolute paths are not allowed")
  const parts = requested.split(/[\\/]+/).filter((p) => p && p !== ".")
  if (parts.includes("..")) throw new PathRejected(requested, "`..` is not allowed")
  if (!parts.length) throw new PathRejected(requested, "names no file")
  return parts
}

function inside(root: string, abs: string): boolean {
  const r = relative(root, abs)
  return r !== "" && !r.startsWith(`..${sep}`) && r !== ".." && !isAbsolute(r)
}

/** Walk each existing component under the root: none may be a link. Returns how many exist. */
function walk(root: string, parts: string[], requested: string): number {
  let cur = root
  let n = 0
  for (const p of parts) {
    cur = join(cur, p)
    let st
    try {
      st = lstatSync(cur)
    } catch {
      return n
    }
    if (st.isSymbolicLink()) throw new PathRejected(requested, "goes through a symbolic link or junction")
    n++
  }
  return n
}

function realRoot(root: string): string {
  return realpathSync.native(resolve(root))
}

/** An existing regular file under the root, to be copied in. */
export function resolveRequested(root: string, requested: string): Resolved {
  const parts = segments(requested)
  const base = realRoot(root)
  const abs = join(base, ...parts)
  if (!inside(base, abs)) throw new PathRejected(requested, "resolves outside the source root")
  if (walk(base, parts, requested) !== parts.length) throw new PathRejected(requested, "does not exist")
  if (!lstatSync(abs).isFile()) throw new PathRejected(requested, "is not a regular file")
  if (!inside(base, realpathSync.native(abs))) throw new PathRejected(requested, "resolves outside the source root")
  return { rel: parts.join("/"), abs }
}

/** A file under the root that may not exist yet, to be written by an approved patch. */
export function resolveTarget(root: string, requested: string): Resolved {
  const parts = segments(requested)
  const base = realRoot(root)
  const abs = join(base, ...parts)
  if (!inside(base, abs)) throw new PathRejected(requested, "resolves outside the source root")
  const existing = walk(base, parts, requested)
  if (existing === parts.length && !lstatSync(abs).isFile()) throw new PathRejected(requested, "is not a regular file")
  return { rel: parts.join("/"), abs }
}

/**
  Remove a folder a container wrote into, entry by entry, never through a link: a container's symlinks and FIFOs on
  a Windows bind defeat a recursive `rmSync`, while `unlink` removes each one (specs/task-persistence R4.1). On Linux,
  what a root container wrote is root's: when that refuses the removal, the folder is handed back to the user through
  `reclaim` and removed again (specs/linux-build R2.1). Throws when an entry stays.
*/
export function removeTree(dir: string, reclaim: (dir: string) => boolean = reclaimForHost) {
  try {
    walkRemove(dir)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (process.platform !== "linux" || (code !== "EACCES" && code !== "EPERM") || !reclaim(dir)) throw e
    walkRemove(dir)
  }
}

function walkRemove(dir: string) {
  let st
  try {
    st = lstatSync(dir)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return
    // A FIFO or device node the container made: not even lstat may read it, but unlink removes it.
    unlinkSync(dir)
    return
  }
  if (!st.isDirectory() || st.isSymbolicLink()) {
    unlinkSync(dir)
    return
  }
  for (const name of readdirSync(dir)) walkRemove(`${dir}/${name}`)
  rmdirSync(dir)
}

/**
  Give a folder a root container wrote back to the user running the app, through a throwaway container that sees only
  that folder: a link inside it resolves in the container, never on the host, and `chown -h` changes a link, not what
  it points at. It only changes owners; the removal stays in `walkRemove`. False, without Docker, as root or for a
  path that is not absolute, not a real folder, reached through a link, a file system root, or the home folder. Only
  for a folder the app made and a container cannot replace: never an entry a container named.
*/
export function reclaimForHost(dir: string): boolean {
  const uid = process.getuid?.()
  const gid = process.getgid?.()
  if (uid === undefined || gid === undefined || uid === 0) return false
  if (!isAbsolute(dir)) return false
  const abs = resolve(dir)
  if (abs === parse(abs).root || abs === resolve(homedir())) return false
  // Docker resolves a bind source on the host: a link, or a path through one, would hand it what the link points at.
  try {
    if (!lstatSync(abs).isDirectory() || realpathSync.native(abs) !== abs) return false
  } catch {
    return false
  }
  try {
    const r = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        // the image is the app's: a missing one is an error now, never a pull from a registry
        "--pull",
        "never",
        "--user",
        "0:0",
        "--cap-drop",
        "ALL",
        "--cap-add",
        "CHOWN",
        "--cap-add",
        "DAC_OVERRIDE",
        "--cap-add",
        "FOWNER",
        ...SECURITY_OPTS,
        "--network",
        "none",
        "--mount",
        `type=bind,source=${mountSource(abs)},target=/x`,
        "--entrypoint",
        "chown",
        SPECIALIST_IMAGE,
        "-R",
        "-h",
        `${uid}:${gid}`,
        "/x",
      ],
      // shortcut: blocks the main process while it runs (seconds for a typical task), make the delete path async if a
      // huge root-written tree makes it noticeable
      { stdio: "ignore", timeout: 600_000 },
    )
    return r.status === 0
  } catch {
    return false
  }
}
