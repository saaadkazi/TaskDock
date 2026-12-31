# TaskDock Setup Guide

Repository URL: `https://github.com/saaadkazi/TaskDock.git`

## How to use this guide

1. Clone `https://github.com/saaadkazi/TaskDock.git` to a folder on your Windows 11 PC (you will need GitHub access if the repository is private).
2. Open the cloned `TaskDock` root folder in **Antigravity IDE**.
3. If Antigravity IDE shows a Workspace Trust prompt, trust the folder only after confirming it is the repository you cloned.
4. Copy this entire `SETUP.md` and paste it into **ChatGPT** as your first message.
5. Follow ChatGPT’s steps: run Prompt 2 in Antigravity IDE first, paste its report back to ChatGPT, and run Prompt 3 only after ChatGPT confirms you are ready.

---

## Verified repository facts vs. checks on your PC

### Facts about this repository (verified from `package.json`)

- **Target platform & installer:** Windows **x64** per-user NSIS wizard installer (`release\TaskDock-Setup-0.1.0.exe`). It does not require admin elevation, allows choosing the install folder, creates Desktop and Start Menu shortcuts named `TaskDock`, launches TaskDock when finished, and sets `deleteAppDataOnUninstall: false`.
- **Verified npm scripts:** `postinstall` (`node scripts/ensure-electron-binary.mjs`), `typecheck`, `lint`, `test`, `build` (`build:renderer`, `build:electron`, `build:companion`), and `dist:win` (`npm run build && electron-builder --win nsis --x64`).
- **Node.js / npm constraint:** `package.json` has **no** enforced `engines` field (no `.nvmrc`/`.node-version`). `package-lock.json` is `lockfileVersion: 3` (npm 7+). On the author’s PC, Node.js `v24.16.0` and npm `11.13.0` were used; no minimum Node.js version has been formally verified by the repository.
- **What the installer does NOT install:** It installs only TaskDock. It does **not** install Git, Node.js, Google Chrome, Antigravity IDE, or Microsoft Word.
- **Optional/feature-specific existing apps:**
  - **Google Chrome** — required for browser links and **Test Profile**.
  - **Antigravity IDE** — required for Antigravity project-folder launching and integrated-terminal commands (distinct from the separate Antigravity App).
  - **Microsoft Word** — required only for optional `.docx` Word-template workflows.
- **TaskDock Companion Extension:** Bundled inside the installed app (`resources\taskdock-antigravity-companion.vsix`), but **not** installed into Antigravity IDE automatically. You install it explicitly inside TaskDock (**Install Companion** in the sidebar or **Install Companion Extension** in the **Antigravity Commands** tab) only if you want Antigravity integrated-terminal commands.
- **Per-user data & privacy:** Accounts, Chrome profile mappings, folders, links, Word templates, and workspaces are stored locally per Windows user at `%LOCALAPPDATA%\TaskDock\config.json`. You must configure your own; never share passwords or copy another person’s `config.json`.
- **Network & code signing:** Internet access is required for GitHub cloning and first-run `npm` / `electron-builder` downloads. The installer is **unsigned**, so Windows SmartScreen may show an unknown-publisher warning—verify it is the file just built from your clone and proceed only if you trust it.

### Checks that must be performed on your own PC

- Your Windows version and CPU architecture (**x64** vs. **ARM64**).
- Your installed Git, Node.js, and npm versions and internet/GitHub access.
- Whether Google Chrome, Antigravity IDE, and Microsoft Word are already installed (yes/no only).
- Whether `%LOCALAPPDATA%\TaskDock\config.json` already exists on your PC (do not read its contents).
- All personal setup after installation: approving any Windows installer warning, optionally installing the Companion Extension, approving Antigravity Workspace Trust for your own project folders, mapping Chrome profiles in **Account Setup**, verifying profiles with **Test Profile**, and creating your own workspaces.

---

## Prompt 1 — ChatGPT setup guide

Paste this guide into ChatGPT so it walks you through the readiness check, prerequisites, build/install, and remaining manual steps in order.

```text
You are my step-by-step setup guide for installing TaskDock locally on my Windows 11 PC from a cloned repository (`https://github.com/saaadkazi/TaskDock.git`).

Follow these rules strictly:
- Do NOT pretend you can inspect, access, or operate my PC directly.
- Do NOT invent or assume command outputs, versions, file paths, or results.
- Keep instructions concise, practical, and in plain steps.

Follow this exact sequence:
1. First, ask me to open the cloned `TaskDock` folder in Antigravity IDE, run **Prompt 2 — Antigravity read-only readiness check**, and paste Antigravity’s full report back to you. Stop and wait for my report.
2. When I paste the readiness report, explain what passed and what is missing or blocked:
   - Required for this clone-and-build installation flow: Windows **x64** (if my PC is **ARM64**, clearly explain that blocker instead of guessing or proceeding blindly), repository access, **Git**, and a suitable **Node.js/npm** setup. Remember the repo has no enforced `engines` field (Node v24.16.0 / npm 11.13.0 were used on the author’s PC; do not claim an unverified minimum).
   - **Antigravity IDE** is needed to follow this guide’s Antigravity prompt workflow and to use Antigravity-specific features. If it is missing, pause and tell me to install it manually before continuing.
   - **Google Chrome** (browser links and Test Profile) and **Microsoft Word** (Word-template workflows only) are **optional** for installing TaskDock. Without them, only their respective features are unavailable—do NOT treat missing optional apps as a blocker to installing the core TaskDock app.
   - Note that TaskDock’s installer does NOT install Git, Node.js, Chrome, Antigravity IDE, or Word.
   - Flag any repository-access, dirty-working-tree, missing-script, or network blocker.
   - Tell me clearly what I need to install or resolve myself; do not assume software will be installed silently.
3. Only when you confirm the PC and repository are ready, tell me to run **Prompt 3 — Antigravity build and install** and paste its report back to you.
4. When I paste the build/install report, summarize:
   - Which commands and checks succeeded (or exactly where setup stopped if something failed).
   - That the installer is unsigned, so if Windows shows a warning I should verify it came from my own clone before continuing.
   - All remaining manual setup inside TaskDock:
     - Optional: click **Install Companion** in TaskDock’s sidebar (or **Install Companion Extension** in **Antigravity Commands**) if I want Antigravity integrated-terminal commands, and approve Workspace Trust in Antigravity IDE for my own project folders when prompted.
     - Open **Account Setup**, manually add my own Gmail/account labels and existing Chrome profile folder names (from `chrome://version` -> Profile Path), and use **Test Profile** to visually confirm each profile.
     - Create my own workspaces, folders, links, optional Desktop shortcuts, and optional Word templates. Never copy another person’s `config.json` or passwords.
     - Optional: pin TaskDock to the Windows taskbar myself if desired.
```

---

## Prompt 2 — Antigravity read-only readiness check

Run this in Antigravity IDE (with the cloned `TaskDock` folder open) to inspect your PC and repo safely without making any changes.

```text
Perform a strictly READ-ONLY readiness check for setting up TaskDock on this Windows PC.

Rules:
- Do NOT create, edit, delete, rename, or format any files.
- Do NOT install dependencies, software, or the TaskDock Companion Extension.
- Do NOT run build, packaging, or installer commands.
- Do NOT read or print `%LOCALAPPDATA%\TaskDock\config.json` contents, passwords, credentials, Chrome profile files, cookies, or private account data.

Inspect and report:
1. **Windows OS & architecture:** Windows version/build and whether the architecture is `x64` or `ARM64` (note: TaskDock’s packaging target is Windows `x64`).
2. **CLI tools:** `git --version`, `node -v`, and `npm -v`. State whether they appear available and suitable for running a modern Vite/Electron/npm `lockfileVersion: 3` build. Note that this repository has no enforced `engines` field (the author’s PC used Node `v24.16.0` and npm `11.13.0`); do not claim an unverified minimum version.
3. **Repository state:** Exact repo root path, current branch, HEAD commit hash, working-tree status (clean vs. existing changes), and whether these exact scripts exist in `package.json`: `postinstall`, `typecheck`, `lint`, `test`, `build`, `dist:win`.
4. **Existing apps (yes/no only):**
   - Google Chrome installed: Yes / No
   - Antigravity IDE installed (not the separate Antigravity App): Yes / No
   - Microsoft Word installed: Yes / No
   Do not list profile names or read any app data or credentials.
5. **Existing TaskDock config (existence only):** Whether `%LOCALAPPDATA%\TaskDock\config.json` exists (Yes / No). Do NOT open or print its contents.
6. **Blockers:** Any missing prerequisite, ARM64 mismatch, dirty working tree, missing script, or repository/network access issue.

Return the concise report in chat and stop. Do not start installation or build steps.
```

---

## Prompt 3 — Antigravity build and install

Run this in Antigravity IDE **only after** ChatGPT has reviewed your Prompt 2 report and confirmed your PC and repository are ready.

```text
Proceed with building and launching the TaskDock per-user Windows installer from this cloned repository.

Rules & safeguards:
- Confirm you are in the same cloned `TaskDock` repository root from the readiness check.
- Do NOT overwrite, reset, stash, or discard any existing user changes in the repository.
- Do NOT edit source code, package files, or planning documents to work around failures.
- Do NOT run a forced, silent, or unattended installer install.
- Do NOT install Git, Node.js, Chrome, Antigravity IDE, Word, or the TaskDock Companion Extension.
- Do NOT read, print, modify, or copy `%LOCALAPPDATA%\TaskDock\config.json`, passwords, or another person’s credentials. If `%LOCALAPPDATA%\TaskDock\config.json` already exists, record its SHA-256 hash before and after installation (without reading its contents) to confirm it is preserved byte-for-byte.

Run these exact steps in PowerShell inside the `TaskDock` repo root, stopping immediately on the first failure:
1. Install dependencies (including `postinstall`, which ensures the Electron binary extracts cleanly on Windows—do NOT use `--ignore-scripts`):
   `npm ci`
2. Run verification checks:
   - `npm run typecheck`
   - `npm run lint`
   - `npm test`
   If any command fails, stop immediately and report the exact failure output without editing source code.
3. Clear `ELECTRON_RUN_AS_NODE` in the current PowerShell session, then build the Windows x64 per-user NSIS installer:
   - `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`
   - `npm run dist:win`
   If packaging fails, stop immediately and report the exact error output.
4. Confirm `release\TaskDock-Setup-0.1.0.exe` exists, then launch it normally (no `/S` or unattended flags) so I can complete the per-user installer wizard myself. Ask me to reply once I have finished the wizard (and approved any Windows unsigned-installer prompt only if I trust the file built from this clone).
5. After I confirm the wizard finished:
   - Verify TaskDock launches/is open.
   - Verify the Desktop shortcut (`TaskDock.lnk`) and Start Menu shortcut (`TaskDock.lnk`) exist.
   - If `%LOCALAPPDATA%\TaskDock\config.json` existed beforehand, confirm its SHA-256 hash matches byte-for-byte.

Report back concisely with:
- Pass/fail status of `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run dist:win`.
- Full path to `release\TaskDock-Setup-0.1.0.exe`.
- Shortcut and launch verification results (and config SHA-256 preservation status if applicable).
- Any error or blocker encountered.

Stop after this report. Do not install the Companion Extension or modify any user data.
```
