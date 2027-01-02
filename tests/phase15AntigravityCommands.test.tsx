import fs from 'node:fs';
import Module from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import { createCompanionHandlers } from '../electron/ipc/companionIpc';
import { createLaunchHandlers } from '../electron/ipc/launchIpc';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import {
  DEFAULT_ACK_TIMEOUT_MS,
  launchAntigravityCommandGroup
} from '../electron/launchers/antigravityCommandLauncher';
import {
  COMPANION_EXTENSION_ID,
  installCompanionExtension,
  uninstallCompanionExtension,
  type AntigravityCompanionDeps
} from '../electron/launchers/antigravityCompanion';
import type { AntigravityInstallation } from '../electron/launchers/antigravityLocator';
import type { ProcessRunner, SpawnRequest } from '../electron/launchers/processSpawn';
import { launchWorkspace } from '../electron/launchers/workspaceOrchestrator';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { App } from '../src/App';

const tempDirs: string[] = [];

function createPhase15Fixture() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-p15-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const requestsDir = path.join(rootDir, 'LocalAppData', 'TaskDock', 'terminal-requests');
  const extensionsDir = path.join(rootDir, 'UserHome', '.antigravity-ide', 'extensions');
  const projectDir = path.join(rootDir, 'Projects', 'Full Stack (App)');
  const backendDir = path.join(projectDir, 'backend service');
  const frontendDir = path.join(projectDir, 'frontend client');
  const notesDir = path.join(rootDir, 'Notes Folder');
  const fakeVsix = path.join(rootDir, 'bundled', 'taskdock-antigravity-companion.vsix');

  for (const dir of [requestsDir, extensionsDir, backendDir, frontendDir, notesDir, path.dirname(fakeVsix)]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(fakeVsix, 'stub-vsix', 'utf-8');

  const fakeAgy: Extract<AntigravityInstallation, { mode: 'cli_js' }> = {
    mode: 'cli_js',
    installDir: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE',
    exePath: 'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\Antigravity IDE.exe',
    cliJsPath:
      'C:\\Users\\tester\\AppData\\Local\\Programs\\Antigravity IDE\\resources\\app\\out\\cli.js'
  };

  return {
    rootDir,
    configPath,
    requestsDir,
    extensionsDir,
    projectDir,
    backendDir,
    frontendDir,
    notesDir,
    fakeVsix,
    fakeAgy,
    store: new ConfigStore(configPath)
  };
}

function writeSimulatedExtensionAck(
  requestsDir: string,
  mode: 'ok' | 'awaiting_workspace_trust'
): void {
  const reqFile = fs
    .readdirSync(requestsDir)
    .find((f) => /^request-.*\.json$/i.test(f));
  if (!reqFile) return;

  const reqPath = path.join(requestsDir, reqFile);
  const req = JSON.parse(fs.readFileSync(reqPath, 'utf-8')) as {
    requestId: string;
    targetProjectFolder: string;
    commands: Array<{ id: string; name: string; cwd: string; command: string }>;
  };

  const ackPath = path.join(requestsDir, `ack-${req.requestId}.json`);
  if (mode === 'awaiting_workspace_trust') {
    fs.writeFileSync(
      ackPath,
      JSON.stringify({
        requestId: req.requestId,
        status: 'awaiting_workspace_trust',
        isTrusted: false,
        message: `Workspace Trust pending for ${req.targetProjectFolder}`
      }),
      'utf-8'
    );
    return;
  }

  fs.unlinkSync(reqPath);
  fs.writeFileSync(
    ackPath,
    JSON.stringify({
      requestId: req.requestId,
      status: 'ok',
      isTrusted: true,
      commandResults: req.commands.map((c) => ({
        id: c.id,
        name: c.name,
        cwd: c.cwd,
        status: 'ok'
      }))
    }),
    'utf-8'
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 15 — Antigravity Integrated-Terminal Commands & Companion Extension', () => {
  it('supports explicit, reversible companion extension install and uninstall without touching project folders', async () => {
    const fixture = createPhase15Fixture();
    let isInstalled = false;
    const cliCalls: string[][] = [];

    const deps: AntigravityCompanionDeps = {
      locateAntigravity: () => fixture.fakeAgy,
      resolveVsixPath: () => fixture.fakeVsix,
      getExtensionsRootDir: () => fixture.extensionsDir,
      execAntigravityCli: vi.fn(async (_inst, args) => {
        cliCalls.push(args);
        if (args.includes('--install-extension')) {
          isInstalled = true;
          fs.mkdirSync(path.join(fixture.extensionsDir, `${COMPANION_EXTENSION_ID}-1.0.0`), {
            recursive: true
          });
          return { exitCode: 0, stdout: 'successfully installed', stderr: '' };
        }
        if (args.includes('--uninstall-extension')) {
          isInstalled = false;
          return { exitCode: 0, stdout: 'successfully uninstalled', stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: isInstalled ? `${COMPANION_EXTENSION_ID}\n` : '',
          stderr: ''
        };
      })
    };

    const instRes = await installCompanionExtension(deps);
    expect(instRes.ok).toBe(true);
    if (instRes.ok) {
      expect(instRes.value.installed).toBe(true);
    }
    expect(cliCalls[0]).toEqual(['--install-extension', fixture.fakeVsix, '--force']);

    const uninstRes = await uninstallCompanionExtension(deps);
    expect(uninstRes.ok).toBe(true);
    if (uninstRes.ok) {
      expect(uninstRes.value.installed).toBe(false);
    }
    expect(fs.existsSync(path.join(fixture.extensionsDir, `${COMPANION_EXTENSION_ID}-1.0.0`))).toBe(
      false
    );

    // Bundled first-party VSIX artifact exists and declares limited untrustedWorkspace support
    const vsixPath = path.resolve(__dirname, '..', 'build', 'taskdock-antigravity-companion.vsix');
    expect(fs.existsSync(vsixPath)).toBe(true);
    const companionPkg = JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, '..', 'companion-extension', 'package.json'),
        'utf-8'
      )
    ) as { capabilities?: { untrustedWorkspaces?: { supported?: string } } };
    expect(companionPkg.capabilities?.untrustedWorkspaces?.supported).toBe('limited');
  });

  it('runs multiple commands simultaneously via Open All, auto-opens unselected project folder as a required dependency on Open Selected, and never modifies project folders or falls back to external shells', async () => {
    const fixture = createPhase15Fixture();
    const ws = fixture.store.createWorkspace('Full Stack App');
    if (!ws.ok) throw new Error(ws.error);

    const agyRes = fixture.store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: fixture.projectDir,
      label: 'Main Project'
    });
    const plainRes = fixture.store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: fixture.notesDir,
      label: 'Notes'
    });
    if (!agyRes.ok || !plainRes.ok) throw new Error('Setup failed');

    const beCmd = fixture.store.addResource(ws.value.id, {
      type: 'antigravity_command',
      label: 'Backend',
      antigravityFolderId: agyRes.value.id,
      workingFolder: fixture.backendDir,
      command: 'npm run dev'
    });
    const feCmd = fixture.store.addResource(ws.value.id, {
      type: 'antigravity_command',
      label: 'Frontend',
      antigravityFolderId: agyRes.value.id,
      workingFolder: fixture.frontendDir,
      command: 'npm run dev'
    });
    if (!beCmd.ok || !feCmd.ok) throw new Error('Command setup failed');

    // Protect against removing Antigravity folder while referenced by commands
    const blockedRemove = fixture.store.removeResource(ws.value.id, agyRes.value.id);
    expect(blockedRemove.ok).toBe(false);

    const spawned: SpawnRequest[] = [];
    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
        if (req.command === fixture.fakeAgy.exePath) {
          writeSimulatedExtensionAck(fixture.requestsDir, 'ok');
        }
      }),
      openWithShell: vi.fn(async () => undefined)
    };

    const companionDeps: AntigravityCompanionDeps = {
      locateAntigravity: () => fixture.fakeAgy,
      resolveVsixPath: () => fixture.fakeVsix,
      execAntigravityCli: async () => ({
        exitCode: 0,
        stdout: `${COMPANION_EXTENSION_ID}\n`,
        stderr: ''
      })
    };

    // 1. Open All launches project folder in --new-window + runs Backend and Frontend in separate terminals
    const openAllRes = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      fixture.store,
      {
        localDeps: { runner, locateAntigravity: () => fixture.fakeAgy },
        antigravityCommandDeps: {
          companionDeps,
          getRequestsDir: () => fixture.requestsDir,
          ackTimeoutMs: 1000,
          pollIntervalMs: 10
        }
      }
    );

    expect(openAllRes.ok).toBe(true);
    if (!openAllRes.ok) return;
    expect(openAllRes.value.succeededCount).toBe(4);
    expect(openAllRes.value.failedCount).toBe(0);

    // Zero external PowerShell / CMD / Windows Terminal fallback calls
    expect(
      spawned.some((s) => /powershell|pwsh|cmd\.exe|wt\.exe/i.test(s.command))
    ).toBe(false);

    // User project folder has ZERO files added (no .vscode/tasks.json, no scripts)
    expect(fs.readdirSync(fixture.projectDir).sort()).toEqual([
      'backend service',
      'frontend client'
    ]);
    expect(fs.readdirSync(fixture.backendDir)).toHaveLength(0);
    expect(fs.readdirSync(fixture.frontendDir)).toHaveLength(0);

    // 2. Open Selected with ONLY Frontend command selected (associated Antigravity folder NOT checked)
    spawned.length = 0;
    const openSelectedRes = await launchWorkspace(
      {
        workspaceId: ws.value.id,
        mode: 'selected',
        selectedResourceIds: [feCmd.value.id],
        includeWordTemplate: false
      },
      fixture.store,
      {
        localDeps: { runner, locateAntigravity: () => fixture.fakeAgy },
        antigravityCommandDeps: {
          companionDeps,
          getRequestsDir: () => fixture.requestsDir,
          ackTimeoutMs: 1000,
          pollIntervalMs: 10
        }
      }
    );

    expect(openSelectedRes.ok).toBe(true);
    if (!openSelectedRes.ok) return;
    // Both the auto-opened Antigravity folder dependency AND the selected Frontend command appear in results
    expect(openSelectedRes.value.succeededCount).toBe(2);
    expect(openSelectedRes.value.failedCount).toBe(0);
    const folderItem = openSelectedRes.value.results.find(
      (r) => r.resourceType === 'antigravity_folder'
    );
    expect(folderItem?.dependencyNote).toMatch(/required dependency.*Frontend/i);
    expect(
      openSelectedRes.value.results.some((r) => r.resourceId === beCmd.value.id)
    ).toBe(false);
    expect(
      spawned.some(
        (s) =>
          s.command === fixture.fakeAgy.exePath &&
          s.args.includes('--new-window') &&
          s.args.includes(fixture.projectDir)
      )
    ).toBe(true);
  });

  it('respects Workspace Trust without bypassing it and refuses external-terminal fallback when companion extension is missing', async () => {
    const fixture = createPhase15Fixture();
    const ws = fixture.store.createWorkspace('Trust & Guard Check');
    if (!ws.ok) throw new Error(ws.error);

    const agyRes = fixture.store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: fixture.projectDir
    });
    const plainRes = fixture.store.addResource(ws.value.id, {
      type: 'plain_folder',
      path: fixture.notesDir
    });
    if (!agyRes.ok || !plainRes.ok) throw new Error('Setup failed');

    fixture.store.addResource(ws.value.id, {
      type: 'antigravity_command',
      label: 'API Server',
      antigravityFolderId: agyRes.value.id,
      workingFolder: fixture.backendDir,
      command: 'npm run dev'
    });

    const spawned: SpawnRequest[] = [];
    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        spawned.push(req);
        if (req.command === fixture.fakeAgy.exePath) {
          writeSimulatedExtensionAck(fixture.requestsDir, 'awaiting_workspace_trust');
        }
      }),
      openWithShell: vi.fn(async () => undefined)
    };

    // 1. Companion NOT installed -> clear error, no external shell fallback, valid plain folder still opens!
    const notInstalledRes = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      fixture.store,
      {
        localDeps: { runner, locateAntigravity: () => fixture.fakeAgy },
        antigravityCommandDeps: {
          companionDeps: {
            locateAntigravity: () => fixture.fakeAgy,
            resolveVsixPath: () => fixture.fakeVsix,
            execAntigravityCli: async () => ({ exitCode: 0, stdout: '', stderr: '' })
          },
          getRequestsDir: () => fixture.requestsDir
        }
      }
    );

    expect(notInstalledRes.ok).toBe(true);
    if (!notInstalledRes.ok) return;
    expect(notInstalledRes.value.succeededCount).toBe(2); // folder + plain folder
    expect(notInstalledRes.value.failedCount).toBe(1); // command blocked cleanly
    const cmdErr = notInstalledRes.value.results.find(
      (r) => r.resourceType === 'antigravity_command'
    );
    expect(cmdErr?.message).toMatch(/Install Companion Extension/i);
    expect(cmdErr?.message).toMatch(/not fall back to external terminals/i);
    expect(
      spawned.some((s) => /powershell|pwsh|cmd\.exe|wt\.exe/i.test(s.command))
    ).toBe(false);

    // 2. Companion installed, but folder is untrusted -> reports pending Workspace Trust (not hard failure) and preserves request file
    const trustPendingRes = await launchWorkspace(
      { workspaceId: ws.value.id, mode: 'all' },
      fixture.store,
      {
        localDeps: { runner, locateAntigravity: () => fixture.fakeAgy },
        antigravityCommandDeps: {
          companionDeps: {
            locateAntigravity: () => fixture.fakeAgy,
            resolveVsixPath: () => fixture.fakeVsix,
            execAntigravityCli: async () => ({
              exitCode: 0,
              stdout: `${COMPANION_EXTENSION_ID}\n`,
              stderr: ''
            })
          },
          getRequestsDir: () => fixture.requestsDir,
          ackTimeoutMs: 1000,
          pollIntervalMs: 10
        }
      }
    );

    expect(trustPendingRes.ok).toBe(true);
    if (!trustPendingRes.ok) return;
    expect(trustPendingRes.value.failedCount).toBe(0);
    expect(trustPendingRes.value.pendingCount).toBe(1);
    const trustItem = trustPendingRes.value.results.find(
      (r) => r.resourceType === 'antigravity_command'
    );
    expect(trustItem?.status).toBe('pending');
    expect(trustItem?.message).toMatch(/Waiting for Antigravity Workspace Trust/i);
    expect(trustItem?.message).toMatch(/Trust that folder in Antigravity IDE/i);
    expect(trustItem?.message).toMatch(/never bypasses Workspace Trust/i);
    // Request remains queued until the user grants Workspace Trust (or TTL expires)
    expect(
      fs.readdirSync(fixture.requestsDir).some((f) => /^request-.*\.json$/i.test(f))
    ).toBe(true);
  });

  it('handles 45s default timeout, delayed cold-start ack, late claim/ack truthfulness, deduplication, expired/cancelled requests, missing per-command ack, and precise wording', async () => {
    expect(DEFAULT_ACK_TIMEOUT_MS).toBe(45_000);

    const fixture = createPhase15Fixture();
    const folder = {
      id: 'folder-1',
      type: 'antigravity_folder' as const,
      path: fixture.projectDir,
      label: 'Project'
    };
    const cmdA = {
      id: 'cmd-a',
      type: 'antigravity_command' as const,
      label: 'Backend',
      antigravityFolderId: folder.id,
      workingFolder: fixture.backendDir,
      command: 'npm run dev'
    };
    const cmdB = {
      id: 'cmd-b',
      type: 'antigravity_command' as const,
      label: 'Frontend',
      antigravityFolderId: folder.id,
      workingFolder: fixture.frontendDir,
      command: 'npm run dev'
    };
    const companionDeps: AntigravityCompanionDeps = {
      locateAntigravity: () => fixture.fakeAgy,
      resolveVsixPath: () => fixture.fakeVsix,
      execAntigravityCli: async () => ({
        exitCode: 0,
        stdout: `${COMPANION_EXTENSION_ID}\n`,
        stderr: ''
      })
    };
    const openOk = async () => ({
      resourceId: folder.id,
      resourceType: 'antigravity_folder' as const,
      displayName: 'Project',
      target: fixture.projectDir,
      status: 'success' as const,
      message: 'Opened in Antigravity IDE.'
    });

    // 1. Delayed cold-start acknowledgement (arrives after multiple poll ticks) + precise "sent" wording
    const delayedRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA],
      async () => {
        setTimeout(() => writeSimulatedExtensionAck(fixture.requestsDir, 'ok'), 120);
        return openOk();
      },
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 1000,
        pollIntervalMs: 15
      }
    );
    expect(delayedRes.commandResults[0].status).toBe('success');
    expect(delayedRes.commandResults[0].message).toMatch(/^Sent "npm run dev"/);
    expect(delayedRes.commandResults[0].message).toMatch(/not its output, completion, or exit code/i);

    // 2. Late claim before timeout -> returns truthful 'pending' (NOT definite failure)
    const claimedTimeoutRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA],
      async () => {
        const reqFile = fs.readdirSync(fixture.requestsDir).find((f) => /^request-.*\.json$/i.test(f))!;
        fs.renameSync(
          path.join(fixture.requestsDir, reqFile),
          path.join(fixture.requestsDir, `claimed-9999-${reqFile}`)
        );
        return openOk();
      },
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 40,
        pollIntervalMs: 10
      }
    );
    expect(claimedTimeoutRes.commandResults[0].status).toBe('pending');
    expect(claimedTimeoutRes.commandResults[0].message).toMatch(/Outcome unconfirmed/i);
    expect(claimedTimeoutRes.commandResults[0].message).toMatch(/check the Antigravity integrated terminal before retrying/i);

    // 3. Retry while active non-expired claimed file exists -> blocked with 'pending' (no duplicate request written)
    const beforeFiles = fs.readdirSync(fixture.requestsDir);
    const blockedRetryRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA],
      openOk,
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 50,
        pollIntervalMs: 10
      }
    );
    expect(blockedRetryRes.folderResult.status).toBe('pending');
    expect(blockedRetryRes.commandResults[0].status).toBe('pending');
    expect(fs.readdirSync(fixture.requestsDir)).toEqual(beforeFiles);
    // Clean up claimed file from test 2
    for (const f of fs.readdirSync(fixture.requestsDir)) {
      if (f.startsWith('claimed-')) fs.unlinkSync(path.join(fixture.requestsDir, f));
    }

    // 4. Ack arriving right after the wait deadline -> processed truthfully instead of false timeout
    let sleepCalls = 0;
    const lateAckRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA],
      openOk,
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 20,
        pollIntervalMs: 10,
        sleep: async () => {
          sleepCalls += 1;
          if (sleepCalls === 1) {
            // Simulate ack landing right after the polling window expires
            writeSimulatedExtensionAck(fixture.requestsDir, 'ok');
            await new Promise((r) => setTimeout(r, 30));
          }
        }
      }
    );
    expect(lateAckRes.commandResults[0].status).toBe('success');
    expect(lateAckRes.commandResults[0].message).toMatch(/^Sent "npm run dev"/);

    // 5. Retry while earlier unclaimed pending request exists -> cancels & removes old request so only new request runs
    const oldReqPath = path.join(fixture.requestsDir, 'request-old-dup.json');
    fs.writeFileSync(
      oldReqPath,
      JSON.stringify({
        requestId: 'old-dup',
        targetProjectFolder: fixture.projectDir,
        commands: [{ id: cmdA.id, name: cmdA.label, cwd: cmdA.workingFolder, command: cmdA.command }],
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000
      }),
      'utf-8'
    );
    const dedupRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA],
      async () => {
        expect(fs.existsSync(oldReqPath)).toBe(false);
        expect(fs.existsSync(path.join(fixture.requestsDir, 'cancel-old-dup.json'))).toBe(true);
        writeSimulatedExtensionAck(fixture.requestsDir, 'ok');
        return openOk();
      },
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 500,
        pollIntervalMs: 10
      }
    );
    expect(dedupRes.commandResults[0].status).toBe('success');

    // 6. Ack omits one command result -> omitted command MUST be error, never default to success
    const missingEntryRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA, cmdB],
      async () => {
        const reqFile = fs.readdirSync(fixture.requestsDir).find((f) => /^request-.*\.json$/i.test(f))!;
        const req = JSON.parse(
          fs.readFileSync(path.join(fixture.requestsDir, reqFile), 'utf-8')
        ) as { requestId: string };
        fs.unlinkSync(path.join(fixture.requestsDir, reqFile));
        fs.writeFileSync(
          path.join(fixture.requestsDir, `ack-${req.requestId}.json`),
          JSON.stringify({
            requestId: req.requestId,
            status: 'ok',
            isTrusted: true,
            commandResults: [{ id: cmdA.id, name: cmdA.label, cwd: cmdA.workingFolder, status: 'ok' }]
          }),
          'utf-8'
        );
        return openOk();
      },
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 500,
        pollIntervalMs: 10
      }
    );
    expect(missingEntryRes.commandResults.find((r) => r.resourceId === cmdA.id)?.status).toBe('success');
    const omittedB = missingEntryRes.commandResults.find((r) => r.resourceId === cmdB.id);
    expect(omittedB?.status).toBe('error');
    expect(omittedB?.message).toMatch(/omitted a result/i);

    // 7. Unclaimed request timeout cancels cleanly and writes cancel-<id>.json
    const unclaimedTimeoutRes = await launchAntigravityCommandGroup(
      folder,
      [cmdA],
      openOk,
      {
        companionDeps,
        getRequestsDir: () => fixture.requestsDir,
        ackTimeoutMs: 25,
        pollIntervalMs: 10
      }
    );
    expect(unclaimedTimeoutRes.commandResults[0].status).toBe('error');
    expect(unclaimedTimeoutRes.commandResults[0].message).toMatch(/cancelled before execution/i);
    expect(fs.readdirSync(fixture.requestsDir).some((f) => /^request-.*\.json$/i.test(f))).toBe(false);
    expect(fs.readdirSync(fixture.requestsDir).some((f) => /^cancel-.*\.json$/i.test(f))).toBe(true);

    // 8. Real companion extension processPendingRequests: Workspace Trust pending -> grant -> runs once; expired & cancelled never execute
    const createdTerminals: Array<{ name: string; cwd: string; sent: string[] }> = [];
    const mockVscode = {
      workspace: {
        isTrusted: false,
        workspaceFolders: [{ uri: { fsPath: fixture.projectDir } }]
      },
      window: {
        createTerminal: ({ name, cwd }: { name: string; cwd: string }) => {
          const entry = { name, cwd, sent: [] as string[] };
          createdTerminals.push(entry);
          return {
            show: () => undefined,
            sendText: (text: string) => {
              entry.sent.push(text);
            }
          };
        }
      }
    };

    const originalLoad = (
      Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown }
    )._load;
    (
      Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown }
    )._load = function (request: string, ...rest: unknown[]) {
      if (request === 'vscode') {
        return mockVscode;
      }
      return originalLoad.call(this, request, ...rest);
    };

    try {
      const extPath = path.resolve(__dirname, '..', 'companion-extension', 'extension.js');
      const requireFn = Module.createRequire(__filename);
      delete requireFn.cache[extPath];
      const ext = requireFn(extPath) as { processPendingRequests: (dir: string) => void };

      // Expired request -> dropped, 0 terminals
      fs.writeFileSync(
        path.join(fixture.requestsDir, 'request-expired-1.json'),
        JSON.stringify({
          requestId: 'expired-1',
          targetProjectFolder: fixture.projectDir,
          commands: [{ id: 'c1', name: 'Expired', cwd: fixture.backendDir, command: 'echo bad' }],
          createdAt: Date.now() - 10_000,
          expiresAt: Date.now() - 1
        }),
        'utf-8'
      );

      // Cancelled request -> dropped, 0 terminals
      fs.writeFileSync(
        path.join(fixture.requestsDir, 'request-cancelled-1.json'),
        JSON.stringify({
          requestId: 'cancelled-1',
          targetProjectFolder: fixture.projectDir,
          commands: [{ id: 'c2', name: 'Cancelled', cwd: fixture.backendDir, command: 'echo bad' }],
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000
        }),
        'utf-8'
      );
      fs.writeFileSync(
        path.join(fixture.requestsDir, 'cancel-cancelled-1.json'),
        JSON.stringify({ requestId: 'cancelled-1' }),
        'utf-8'
      );

      // Valid request while untrusted -> awaiting_workspace_trust ack, 0 terminals, request kept
      fs.writeFileSync(
        path.join(fixture.requestsDir, 'request-trust-flow.json'),
        JSON.stringify({
          requestId: 'trust-flow',
          targetProjectFolder: fixture.projectDir,
          commands: [{ id: 'c3', name: 'Trusted Run', cwd: fixture.backendDir, command: 'echo ok' }],
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000
        }),
        'utf-8'
      );

      ext.processPendingRequests(fixture.requestsDir);
      expect(createdTerminals).toHaveLength(0);
      expect(fs.existsSync(path.join(fixture.requestsDir, 'request-expired-1.json'))).toBe(false);
      expect(fs.existsSync(path.join(fixture.requestsDir, 'request-cancelled-1.json'))).toBe(false);
      expect(fs.existsSync(path.join(fixture.requestsDir, 'request-trust-flow.json'))).toBe(true);
      const trustAck = JSON.parse(
        fs.readFileSync(path.join(fixture.requestsDir, 'ack-trust-flow.json'), 'utf-8')
      ) as { status: string };
      expect(trustAck.status).toBe('awaiting_workspace_trust');

      // Now simulate user granting Workspace Trust -> executes once!
      mockVscode.workspace.isTrusted = true;
      ext.processPendingRequests(fixture.requestsDir);
      expect(createdTerminals).toHaveLength(1);
      expect(createdTerminals[0].name).toBe('Trusted Run');
      expect(createdTerminals[0].cwd).toBe(fixture.backendDir);
      expect(createdTerminals[0].sent).toEqual(['echo ok']);
      const finalAck = JSON.parse(
        fs.readFileSync(path.join(fixture.requestsDir, 'ack-trust-flow.json'), 'utf-8')
      ) as { status: string };
      expect(finalAck.status).toBe('ok');
    } finally {
      (
        Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown }
      )._load = originalLoad;
    }
  });

  it('supports adding commands via folder picker, explicit Install/Uninstall companion UI, Open Selected dependency feedback, and omits Stop Services / Check Workspace', async () => {
    const user = userEvent.setup();
    const fixture = createPhase15Fixture();
    let companionInstalled = false;

    const ws = fixture.store.createWorkspace('Web Workspace');
    if (!ws.ok) throw new Error(ws.error);
    const agyRes = fixture.store.addResource(ws.value.id, {
      type: 'antigravity_folder',
      path: fixture.projectDir,
      label: 'Web Repo'
    });
    if (!agyRes.ok) throw new Error(agyRes.error);

    const pickers: WorkspaceDialogPickers = {
      pickFolder: vi.fn().mockResolvedValueOnce(fixture.backendDir),
      pickFile: async () => null,
      pickDesktopApp: async () => null,
      pickDocxFile: async () => null
    };

    const companionDeps: AntigravityCompanionDeps = {
      locateAntigravity: () => fixture.fakeAgy,
      resolveVsixPath: () => fixture.fakeVsix,
      getExtensionsRootDir: () => fixture.extensionsDir,
      execAntigravityCli: async (_inst, args) => {
        if (args.includes('--install-extension')) {
          companionInstalled = true;
          return { exitCode: 0, stdout: 'successfully installed', stderr: '' };
        }
        if (args.includes('--uninstall-extension')) {
          companionInstalled = false;
          return { exitCode: 0, stdout: 'successfully uninstalled', stderr: '' };
        }
        return {
          exitCode: 0,
          stdout: companionInstalled ? `${COMPANION_EXTENSION_ID}\n` : '',
          stderr: ''
        };
      }
    };

    const runner: ProcessRunner = {
      spawnDetached: vi.fn(async (req) => {
        if (req.command === fixture.fakeAgy.exePath) {
          setTimeout(() => writeSimulatedExtensionAck(fixture.requestsDir, 'ok'), 120);
        }
      }),
      openWithShell: vi.fn(async () => undefined)
    };

    render(
      <App
        accountsApi={createAccountHandlers(fixture.store)}
        workspacesApi={createWorkspaceHandlers(fixture.store, pickers)}
        companionApi={createCompanionHandlers(companionDeps)}
        launchApi={createLaunchHandlers(fixture.store, {
          localDeps: { runner, locateAntigravity: () => fixture.fakeAgy },
          antigravityCommandDeps: {
            companionDeps,
            getRequestsDir: () => fixture.requestsDir,
            ackTimeoutMs: 1000,
            pollIntervalMs: 10
          }
        })}
      />
    );

    await user.click(await screen.findByRole('tab', { name: /Antigravity Commands/i }));
    expect(await screen.findByText('Companion Extension Not Installed')).toBeInTheDocument();

    // Explicitly install companion extension
    await user.click(screen.getByRole('button', { name: 'Install Companion Extension' }));
    expect(await screen.findByText('Companion Extension Installed')).toBeInTheDocument();

    // Add Backend command using the folder picker
    await user.click(screen.getByRole('button', { name: 'Add Terminal Command' }));
    await user.type(screen.getByLabelText('Command label'), 'Backend');
    await user.click(screen.getByRole('button', { name: 'Browse Folder...' }));
    await user.type(screen.getByLabelText('Command'), 'npm run dev');
    await user.click(screen.getByRole('button', { name: 'Save Command' }));

    const cmdList = await screen.findByRole('list', {
      name: 'Workspace Antigravity terminal commands'
    });
    expect(within(cmdList).getByText('Backend')).toBeInTheDocument();
    expect(within(cmdList).getByText('npm run dev')).toBeInTheDocument();

    // Open Selected on ONLY Backend (not checking Web Repo) -> shows waiting banner, then required dependency note + precise Sent wording!
    await user.click(screen.getByLabelText('Select Backend for Open Selected'));
    await user.click(screen.getByRole('button', { name: 'Open Selected (1)' }));

    expect(
      await screen.findByText(/Waiting for Antigravity to start/i)
    ).toBeInTheDocument();

    const resultsPanel = await screen.findByRole('status', { name: 'Launch Results' });
    expect(within(resultsPanel).getByText('2 opened')).toBeInTheDocument();
    expect(within(resultsPanel).getByText('Sent')).toBeInTheDocument();
    expect(
      within(resultsPanel).getByText(/not its output, completion, or exit code/i)
    ).toBeInTheDocument();
    expect(
      within(resultsPanel).getByText(
        /Opened automatically in a new Antigravity IDE window as a required dependency for selected terminal command\(s\): Backend/i
      )
    ).toBeInTheDocument();

    // Reversible uninstall
    await user.click(screen.getByRole('button', { name: 'Uninstall Extension' }));
    expect(await screen.findByText('Companion Extension Not Installed')).toBeInTheDocument();

    // Explicitly confirm NO Stop Services or Check Workspace / preflight controls exist
    expect(screen.queryByRole('button', { name: /stop services|check workspace|preflight/i })).toBeNull();
  });
});
