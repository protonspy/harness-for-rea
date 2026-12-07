# Linux build — requirements

## Purpose

Build and run the desktop app and the CLI/TUI on Linux x64, first locally, later from a fork's releases.

## R1 · Packages

- **R1.1** The desktop build shall produce an AppImage and a .deb for Linux x64 named `harness-for-rea-<version>-linux-x64.<ext>`.
- **R1.2** The CLI build shall produce a standalone binary for the `bun-linux-x64` target.
- **R1.3** When the CLI package is installed with `npm install -g` on Linux, the CLI package shall install.

## R2 · Files the sandbox wrote

- **R2.1** If a folder the app removes holds entries the host user may not delete, because a root container wrote them, then the app shall hand the folder back to the host user through Docker on Linux and remove it again.
- **R2.2** If handing the folder back fails, then the app shall throw the original removal error, keeping what it could not remove.

## R3 · SELinux

- **R3.1** Where the host is Linux, the app shall run its containers with SELinux labelling disabled, so a sandbox can read and write the folders it is given on a host that enforces SELinux, keeping every other isolation option.

## Out of scope

- CI and release jobs, the fork, README release notes.
- Cheat Engine on Linux, arm64, Flatpak, Snap, RPM.
- Rootless Docker and Podman: handing a folder back chowns to the host user's id, which a rootless engine maps elsewhere (n-0025).
