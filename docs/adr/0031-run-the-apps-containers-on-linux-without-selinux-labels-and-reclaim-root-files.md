---
status: accepted
---

# 0031 · Run the app's containers on Linux without SELinux labels, and reclaim root-written files through a container

## Context

On native Linux, a bind mount is the host folder itself. Two things follow that do not happen under Docker Desktop on Windows:

1. **SELinux.** On a host enforcing SELinux (openSUSE Tumbleweed, Fedora), a container may not touch a bind labelled `user_home_t` or `user_tmp_t`, so every sandbox fails to read its task's files. Relabelling the folder (`:z`) would rewrite labels on the user's own files, including a project's source root.
2. **Root-owned files.** The sandboxes run as root (adr:0006-run-the-specialist-inside-a-container-per-task), so what they write into a task's folders belongs to root on the host, and the app, running as the user, cannot delete a task, a workspace or a project.

## Decision

- On Linux, every container the app starts carries `--security-opt label=disable` (`SECURITY_OPTS` in `src/main/sandbox/docker.ts`), beside `no-new-privileges`.
- When removing a folder fails with `EACCES` or `EPERM` on Linux, the app hands the folder back (`reclaimForHost` in `src/main/sandbox/paths.ts`) through a throwaway container of the app's own image: no pull, no network, all capabilities dropped except `CHOWN`, `DAC_OVERRIDE` and `FOWNER`, only that folder mounted, running `chown -R -h <uid>:<gid>` and `chmod -R u+rwX`. Then it removes the folder again.
- `reclaimForHost` mounts the folder's real path, refuses a folder that is itself a link, the file system root and the home folder, and is only called on a folder the app made, never on an entry a container named (n-0026).

## Consequences

- SELinux no longer confines the app's containers on Linux; their isolation is what is mounted (adr:0013-give-the-sandboxes-full-internet-access), as on Windows.
- The reclaim container is a new root container with a host bind, bounded to one app-made folder.
- Rootless Docker and Podman are unsupported: the uid maps elsewhere there (n-0025).
- Reclaiming blocks the main process while it runs (n-0024).
- Specified in specs/linux-build (R2, R3).
