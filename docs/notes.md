# Notes

Every small durable observation about this project, one per line. The gotcha, the
why-not, the "careful, this looks wrong and is not" — the things that used to be a
comment beside the code, where only the reader already looking at that line ever
found them.

**Notes do not live in the code.** A comment says what a thing is and how to use
it; anything else is a note, and it belongs here with the path it is about
attached to it.

One note is one line, index fields first:

```markdown
- n-0000 2026-02-09 #gotcha @internal/cli/launch.go — wrap writes MCP config to the agent's own file, so it outlives the session
```

`n-0000` is the id; real ones start at `n-0001` and are never reused, so a note can
be cited as `n-0042` from anywhere — including the one place code may still mention
one. Then the date. Then `#tags`, at least one, which is what the log is queried by.
Then `@paths`, repo-relative, which is what keeps a note attached to the code without
living inside it. Then an em dash, and the note itself.

The one line is the contract: a match is a whole note, never a fragment of one, so
`grep ' #gotcha ' docs/notes.md` and `scc notes find --tag gotcha` answer the same
question. Write with `scc notes add "…" --tag gotcha --path <path>`, which
allocates the id and gets the format right; read with `scc notes find`,
`scc notes tags`, `scc notes show n-0001`.

**If it needs a second line, it is not a note.** Something learned and worth
explaining is a `wiki/` page. A decision that is hard to reverse is an `adr/`
record. Something that has to be done is a task in a plan. A note is the thing
none of those three would take.

<!-- Delete this guidance once the log below reads for itself: until then a grep
over this file answers with the example above as well as with the notes. -->

## Log

<!-- Notes go below, oldest first. `scc notes add` appends here. -->
- n-0001 2026-10-28 #ceiling @src/main/sandbox/diff.ts — unified diff aligns by an O(n*m) LCS; above ALIGN_CAP line pairs it shows the whole file replaced — swap in Myers if large patches need real hunks
- n-0002 2026-10-28 #gotcha @src/main/orchestrator/agent.ts — deepagents 1.15 has no write_todos by default; todoListMiddleware from langchain adds it, and write_todos fires no tool callback, so todos are read from streamed state updates
- n-0003 2026-10-28 #gotcha @src/main/orchestrator/agent.ts — deepagents exposes an execute tool on every backend; on FilesystemBackend it only returns an error, tests/orchestrator.test.ts keeps it that way — never switch to LocalShellBackend
- n-0004 2026-10-28 #ceiling @src/main/orchestrator/runner.ts — MemorySaver keeps paused runs in memory only; a restart marks them interrupted and retry starts over — a SQLite checkpointer lifts it
- n-0005 2026-10-28 #gotcha @package.json — npm 11 skips electron's install script; run node node_modules/electron/install.js after npm install, CI sets ELECTRON_SKIP_BINARY_DOWNLOAD
- n-0006 2026-10-28 #gotcha @src/main/sandbox/taskbox.ts — the orchestrator's execute runs in hfr-orch-<task> with --network none and the source read-only; build or test commands that write fail there by design
- n-0007 2026-10-28 #gotcha @src/main/orchestrator/agent.ts — langchain HITL resumes a rejection with jumpTo model, past every beforeModel hook: queued user messages ride on the rejection message
- n-0008 2026-10-30 #ceiling @src/main/index.ts — the runner still gates tools when started with gated and auto false; the app always starts auto, so decideTool and the approval card are unreachable from the UI until gating returns or is removed
- n-0009 2026-10-30 #ceiling @src/main/sandbox/taskbox.ts — the task container's writable layer has no size cap, so a runaway install fills Docker's disk until the task ends; --storage-opt size= or tmpfs on the apt paths would bound it
- n-0010 2026-11-01 #gotcha @src/main/sandbox/docker.ts — a background job in non-interactive sh gets /dev/null as stdin before its own redirections, so the specialist wrapper passes stdin through fd 3, not <&0
- n-0011 2026-11-01 #gotcha @src/main/sandbox/specialistbox.ts — Docker Desktop's containerd snapshotter accepts --storage-opt size= and ignores it; disk is enforced by watching SizeRw plus the workspace
- n-0012 2026-11-01 #ceiling @src/main/sandbox/specialistbox.ts — the disk watch walks /work synchronously on the main thread every 15 s, capped at 200k entries (unknown past it); an async walk in a worker lifts it
- n-0013 2026-11-02 #ceiling @src/main/cheatengine/integration.ts — a session sees an exit only between calls by pid: a pid Windows reuses before the session's next call passes as the approved process; compare the process start time to lift it
- n-0014 2026-11-02 #ceiling @src/main/cheatengine/pipe.ts — the bridge's pipe takes any local client and the app trusts whoever answers as hfr-1: the gate binds the agents, not other local processes; a per-install secret checked by the bridge, or CE never elevated, lifts it
- n-0015 2026-11-03 #ceiling @sandbox/ida-pro/hfr_ida/pipe.py — the plugin's pipe takes any local client of the user and the app trusts whoever answers as hfr-ida-1: the gate binds the agents, not other local processes; a per-install secret checked by the plugin lifts it
<!-- n-0016 removed -->
- n-0017 2026-11-03 #gotcha @sandbox/ida-pro/hfr_ida_plugin.py — the plugin entry is hfr_ida_plugin.py, not hfr_ida.py: a module named like the hfr_ida package in the same plugins folder would shadow or be shadowed by it on import
- n-0018 2026-11-03 #ceiling @sandbox/ida-pro/hfr_ida/utils.py — an agent's regex runs in C on IDA's main thread: compile_user_regex refuses repeated groups and backreferences and allows two unbounded repeats over 512 characters per text, so the worst search is tens of ms and the tool timeout fires between texts; a linear-time engine (RE2) lifts the limits
- n-0019 2026-11-03 #ceiling @src/main/specialist/executor.ts — a delegation has no wall-clock limit by the user's choice: a model that keeps working (a loop steered by text in the sample included) runs until cancelled or the plan's usage limit; a per-turn cap on tool calls, or --max-turns, lifts it
- n-0020 2026-11-03 #gotcha @sandbox/cheat-engine/hfr-bridge.lua — Cheat Engine's 'Query memory region routines' (Settings > Extra) must be off: upstream reports CLOCK_WATCHDOG_TIMEOUT BSODs when a scan meets protected pages with it on, and the bridge's user-mode scan cap does not prevent that; no check reads the setting yet
- n-0021 2026-11-04 #gotcha @src/shared/providers.ts — Hopper's deepseek-v4.1-flash-1017-abliterated is named on withhopper.com/cyber but not in its docs' model list; readiness falls back to a one-token probe if /v1/models omits it
- n-0022 2026-11-04 #ceiling @src/main/specialist/agent.ts — the DeepAgents specialist skips an MCP server that fails to start and names it only in the init event; fail the delegation if REA proves essential
- n-0023 2026-11-05 #gotcha @src/main/river.ts — River AI has no public external OAuth or device authorization flow; auth requires a Console API key (adr:0029)
- n-0024 2026-12-07 #ceiling @src/main/sandbox/paths.ts — reclaimForHost runs docker with spawnSync, blocking the main process while chown runs; make the delete path async if a large root-written tree makes it noticeable
- n-0025 2026-12-07 #ceiling @src/main/sandbox/paths.ts — reclaimForHost chowns to the host uid, which is wrong under rootless Docker or Podman (uid maps to a subuid); rootless is unsupported, chown to 0:0 there if it is ever needed
- n-0026 2026-12-07 #gotcha @src/main/sandbox/paths.ts — Docker resolves a bind mount's source on the host: reclaimForHost mounts the realpath and refuses a folder that is itself a link, or chown -R would follow it
