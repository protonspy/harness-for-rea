import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"
import { PathRejected, reclaimForHost, removeTree, resolveRequested, resolveTarget } from "../src/main/sandbox/paths"
import { dockerExecBuffer } from "../src/main/sandbox/taskbox"
import { SECURITY_OPTS, SPECIALIST_IMAGE } from "../src/main/sandbox/docker"

/* specs/task-sandbox R1.3: a requested path never leaves the source root. */

const base = mkdtempSync(join(tmpdir(), "hfr-paths-"))
const root = join(base, "repo")
const outside = join(base, "outside")
let symlinks = true

beforeAll(() => {
  mkdirSync(join(root, "src", "deep"), { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(root, "src", "a.ts"), "a")
  writeFileSync(join(root, "src", "deep", "b.ts"), "b")
  writeFileSync(join(outside, "secret.txt"), "s")
  symlinkSync(outside, join(root, "junction"), "junction")
  try {
    symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"), "file")
  } catch {
    symlinks = false
  }
})

const rejected = (fn: () => unknown) => {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(PathRejected)
    return (e as PathRejected).path
  }
  throw new Error("expected the path to be rejected")
}

describe("resolveRequested", () => {
  it("resolves a file inside the root to its normalized relative path", () => {
    expect(resolveRequested(root, "src/a.ts")).toEqual({ rel: "src/a.ts", abs: realpathSync.native(join(root, "src", "a.ts")) })
    expect(resolveRequested(root, "src\\deep\\b.ts").rel).toBe("src/deep/b.ts")
    expect(resolveRequested(root, "./src/a.ts").rel).toBe("src/a.ts")
  })

  it("rejects `..` anywhere, even when it would land back inside", () => {
    expect(rejected(() => resolveRequested(root, "../outside/secret.txt"))).toBe("../outside/secret.txt")
    rejected(() => resolveRequested(root, "src/../src/a.ts"))
    rejected(() => resolveRequested(root, "src/..\\..\\outside"))
  })

  it("rejects absolute, drive-relative and UNC paths", () => {
    rejected(() => resolveRequested(root, join(root, "src", "a.ts")))
    rejected(() => resolveRequested(root, "/etc/passwd"))
    rejected(() => resolveRequested(root, "C:secret.txt"))
    rejected(() => resolveRequested(root, "\\\\server\\share\\x"))
  })

  it("rejects a path through a junction", () => {
    rejected(() => resolveRequested(root, "junction/secret.txt"))
  })

  it("rejects a symbolic link", () => {
    if (!symlinks) return
    rejected(() => resolveRequested(root, "link.txt"))
  })

  it("rejects what is not a regular file, and what does not exist", () => {
    rejected(() => resolveRequested(root, "src"))
    rejected(() => resolveRequested(root, "src/missing.ts"))
    rejected(() => resolveRequested(root, ""))
    rejected(() => resolveRequested(root, "a\0b"))
  })
})

describe("resolveTarget", () => {
  it("allows a new file under an existing directory inside the root", () => {
    expect(resolveTarget(root, "src/new/c.ts").rel).toBe("src/new/c.ts")
  })

  it("rejects a target through a junction or outside the root", () => {
    rejected(() => resolveTarget(root, "junction/new.txt"))
    rejected(() => resolveTarget(root, "../x"))
  })
})

describe("removing a folder a container wrote into (specs/task-persistence R4.1)", () => {
  it("removes every entry and never follows a link out of it", () => {
    const top = mkdtempSync(join(tmpdir(), "hfr-rm-"))
    const elsewhere = join(top, "elsewhere")
    mkdirSync(elsewhere)
    writeFileSync(join(elsewhere, "keep.txt"), "keep")
    const dir = join(top, "task")
    mkdirSync(join(dir, "scratch", "lib"), { recursive: true })
    writeFileSync(join(dir, "scratch", "lib", "a"), "x")
    // a junction needs no privilege on Windows; elsewhere a directory link
    symlinkSync(elsewhere, join(dir, "scratch", "escape"), process.platform === "win32" ? "junction" : "dir")
    removeTree(dir)
    expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(elsewhere, "keep.txt"), "utf8")).toBe("keep")
    // a folder already gone is nothing to do
    expect(() => removeTree(dir)).not.toThrow()
  })
})

/* specs/linux-build R2: a root container's files, which the host user may not delete, handed back first. */
describe.skipIf(process.platform !== "linux" || process.getuid?.() === 0)("a folder the host user may not delete (specs/linux-build R2)", () => {
  // A read-only parent stands in for a root-owned one: unlinking inside it fails with EACCES.
  function locked(link?: string) {
    const dir = join(mkdtempSync(join(tmpdir(), "hfr-rm-")), "task")
    mkdirSync(join(dir, "lib"), { recursive: true })
    writeFileSync(join(dir, "lib", "f"), "x")
    if (link) symlinkSync(link, join(dir, "lib", "out"))
    chmodSync(join(dir, "lib"), 0o555)
    return dir
  }

  it("hands the folder back and removes it", () => {
    const dir = locked()
    const calls: string[] = []
    removeTree(dir, (d) => (calls.push(d), chmodSync(join(d, "lib"), 0o755), true))
    expect(existsSync(dir)).toBe(false)
    expect(calls).toEqual([dir])
  })

  it("throws the removal error and keeps the folder when handing it back fails", () => {
    const dir = locked()
    expect(() => removeTree(dir, () => false)).toThrow(/EACCES/)
    expect(existsSync(join(dir, "lib", "f"))).toBe(true)
    chmodSync(join(dir, "lib"), 0o755)
  })

  it("never hands back a folder it can remove", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "hfr-rm-")), "task")
    mkdirSync(dir)
    let called = false
    removeTree(dir, () => (called = true))
    expect(called).toBe(false)
    expect(existsSync(dir)).toBe(false)
  })

  it("leaves what a link inside points at untouched", () => {
    const top = mkdtempSync(join(tmpdir(), "hfr-rm-"))
    writeFileSync(join(top, "keep.txt"), "keep")
    const dir = locked(join(top, "keep.txt"))
    removeTree(dir, (d) => (chmodSync(join(d, "lib"), 0o755), true))
    expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(top, "keep.txt"), "utf8")).toBe("keep")
  })

  it("refuses a link, or a path through one, without starting Docker: Docker would mount what it points at", () => {
    const top = realpathSync(mkdtempSync(join(tmpdir(), "hfr-rm-")))
    mkdirSync(join(top, "real"))
    symlinkSync("/", join(top, "root"))
    symlinkSync(join(top, "real"), join(top, "via"))
    writeFileSync(join(top, "file"), "x")
    // a docker on PATH that records being started and succeeds
    const bin = join(top, "bin")
    mkdirSync(bin)
    writeFileSync(join(bin, "docker"), `#!/bin/sh\necho "$@" > "${join(top, "started")}"\n`, { mode: 0o755 })
    const path = process.env.PATH
    process.env.PATH = `${bin}:${path}`
    try {
      for (const p of ["root", "via", "missing", "file"]) expect(reclaimForHost(join(top, p)), p).toBe(false)
      expect(existsSync(join(top, "started"))).toBe(false)
      // the fake works: a real folder does start it
      expect(reclaimForHost(join(top, "real"))).toBe(true)
      expect(existsSync(join(top, "started"))).toBe(true)
      // a link above the folder, such as a linked ~/.config, is the user's: Docker is given the folder's real path
      symlinkSync(top, join(top, "up"))
      expect(reclaimForHost(join(top, "up", "real"))).toBe(true)
      expect(readFileSync(join(top, "started"), "utf8")).toContain(`source=${join(top, "real")},`)
    } finally {
      process.env.PATH = path
    }
  })

  it("refuses the root, the home folder and a relative path without starting Docker", () => {
    expect(reclaimForHost("/")).toBe(false)
    expect(reclaimForHost(homedir())).toBe(false)
    expect(reclaimForHost("relative/dir")).toBe(false)
  })
})

/* Against the real Docker: HFR_DOCKER=1 npx vitest run tests/sandbox-paths.test.ts */
describe.skipIf(!process.env.HFR_DOCKER)("removing what a container made on a bind", () => {
  it("removes links and FIFOs a root container left, which a recursive rmSync cannot", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "hfr-rm-")), "scratch")
    mkdirSync(dir)
    const r = await dockerExecBuffer([
      "run",
      "--rm",
      // as the app's sandboxes run: root, under the same security options
      "--user",
      "0:0",
      ...SECURITY_OPTS,
      "--mount",
      `type=bind,source=${dir},target=/t`,
      "--entrypoint",
      "sh",
      SPECIALIST_IMAGE,
      "-c",
      "mkdir /t/lib && echo x > /t/lib/f && ln -s lib /t/lib64 && ln -s /etc/passwd /t/abs && ln -s ../../ /t/up && mkfifo /t/pipe",
    ])
    expect(r.code).toBe(0)
    removeTree(dir)
    expect(existsSync(dir)).toBe(false)
  }, 60_000)

  it("never hands back what a link a root container planted points at (specs/linux-build R2.1)", async () => {
    const top = realpathSync(mkdtempSync(join(tmpdir(), "hfr-rm-")))
    const ask = join(top, "ask")
    mkdirSync(ask)
    // the container makes a root folder, links to it from the channel by its host path, and takes the channel
    const r = await dockerExecBuffer([
      "run",
      "--rm",
      "--user",
      "0:0",
      ...SECURITY_OPTS,
      "--mount",
      `type=bind,source=${top},target=${top}`,
      "--entrypoint",
      "sh",
      SPECIALIST_IMAGE,
      "-c",
      `mkdir ${top}/victim && ln -s ${top}/victim ${ask}/x && chown root:root ${ask} && chmod 755 ${ask}`,
    ])
    expect(r.code).toBe(0)
    removeTree(join(ask, "x"), () => reclaimForHost(ask))
    expect(existsSync(join(ask, "x"))).toBe(false)
    expect(statSync(join(top, "victim")).uid).toBe(0)
    removeTree(top)
  }, 60_000)

  it("removes a read-only folder a root container left, and never changes what a link in it points at (specs/linux-build R2.1)", async () => {
    const top = realpathSync(mkdtempSync(join(tmpdir(), "hfr-rm-")))
    const dir = join(top, "scratch")
    mkdirSync(dir)
    const victim = join(top, "victim")
    writeFileSync(victim, "v")
    chmodSync(victim, 0o400)
    // as Go's module cache and read-only archive extracts leave it: no write bit, even for the owner
    const r = await dockerExecBuffer([
      "run",
      "--rm",
      "--user",
      "0:0",
      ...SECURITY_OPTS,
      "--mount",
      `type=bind,source=${dir},target=/t`,
      "--entrypoint",
      "sh",
      SPECIALIST_IMAGE,
      "-c",
      `mkdir -p /t/ro/sub && echo x > /t/ro/sub/f && ln -s ${victim} /t/ro/l && chmod -R a-w /t/ro && chmod 555 /t`,
    ])
    expect(r.code).toBe(0)
    removeTree(dir)
    expect(existsSync(dir)).toBe(false)
    expect(statSync(victim).mode & 0o777).toBe(0o400)
    removeTree(top)
  }, 60_000)
})
