# Linux build — tasks

## 1 · This machine

- [x] 1.1 (Unit) Install Docker on openSUSE and check Bun runs through npx, then install deps and run the suite green before any change — R1.2, R2.1
- [x] 1.2 (Unit) Make the three tests that assume a Windows host pass on Linux — R1.2
  _Reason the Linux baseline failed on a UNC path, a case-insensitive file system and the host's /tmp_

## 2 · Packages

- [x] 2.1 (Unit) Add the Linux targets to electron-builder and a `dist:linux` script, and build the AppImage and .deb — R1.1
  _Depends 1.1_
- [x] 2.2 (Unit) Allow Linux in the CLI package, list `bun-linux-x64` in the build script, and build the binary — R1.2, R1.3
  _Depends 1.1_

- [x] 2.3 (TDD) Build the packaged page's URL with `pathToFileURL`, so the app's own calls are not rejected on a POSIX path — R1.1
  _Reason the AppImage rejected every renderer call: `file:///` + `/tmp/…` made `file:////tmp/…`_

## 3 · Files the sandbox wrote

- [x] 3.1 (TDD) Hand a folder back to the host user through Docker when its removal is refused on Linux, and route the sandbox's recursive removals through it — R2.1, R2.2
  _Depends 1.1_

- [x] 3.2 (TDD) Run the app's containers with SELinux labelling disabled on Linux, the reclaim container too — R3.1
  _Reason on openSUSE every bind mount was denied: the sandbox could neither read its target nor write its output_

## 4 · Running it

- [ ] 4.1 (Unit) Smoke-test the AppImage and the CLI with a real task, fix what breaks, and record the release spec's delta — R1.1, R1.2, R2.1
  _Depends 2.1, 2.2, 3.1_
