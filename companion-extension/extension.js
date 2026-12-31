'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

function resolveRequestsDir() {
  const localAppData =
    process.env.LOCALAPPDATA && process.env.LOCALAPPDATA.trim().length > 0
      ? process.env.LOCALAPPDATA.trim()
      : path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'TaskDock', 'terminal-requests');
}

function normalizeWinPath(targetPath) {
  return path.resolve(String(targetPath)).replace(/[\\/]+$/, '').toLowerCase();
}

function getWorkspaceFolderPaths() {
  const folders = vscode.workspace.workspaceFolders || [];
  return folders.map((folder) => folder.uri.fsPath);
}

function writeAckAtomic(requestsDir, requestId, payload) {
  const ackPath = path.join(requestsDir, `ack-${requestId}.json`);
  const tmpPath = `${ackPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(requestsDir, { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, ackPath);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

function processPendingRequests(requestsDir) {
  const openFolders = getWorkspaceFolderPaths();
  if (openFolders.length === 0) {
    return;
  }

  if (!fs.existsSync(requestsDir)) {
    return;
  }

  let files;
  try {
    files = fs.readdirSync(requestsDir).filter((file) => /^request-.*\.json$/i.test(file));
  } catch {
    return;
  }

  const normalizedOpen = new Set(openFolders.map(normalizeWinPath));
  const now = Date.now();

  for (const file of files) {
    const reqPath = path.join(requestsDir, file);
    let req;
    try {
      req = JSON.parse(fs.readFileSync(reqPath, 'utf8'));
    } catch {
      continue;
    }

    if (!req || typeof req.requestId !== 'string' || typeof req.targetProjectFolder !== 'string') {
      continue;
    }

    // Drop expired requests safely without executing stale commands
    if (typeof req.expiresAt === 'number' && now > req.expiresAt) {
      try {
        fs.unlinkSync(reqPath);
      } catch {
        // Already removed
      }
      continue;
    }

    if (!normalizedOpen.has(normalizeWinPath(req.targetProjectFolder))) {
      // Belongs to a different Antigravity IDE window; leave untouched
      continue;
    }

    // Never bypass Workspace Trust: report pending trust cleanly and wait for onDidGrantWorkspaceTrust
    if (!vscode.workspace.isTrusted) {
      writeAckAtomic(requestsDir, req.requestId, {
        requestId: req.requestId,
        status: 'awaiting_workspace_trust',
        isTrusted: false,
        windowFolders: openFolders,
        message: `Antigravity Workspace Trust is pending for "${req.targetProjectFolder}".`,
        timestamp: new Date().toISOString()
      });
      continue;
    }

    // Atomically claim the request so only this matching window executes it once
    const claimedPath = path.join(requestsDir, `claimed-${process.pid}-${file}`);
    try {
      fs.renameSync(reqPath, claimedPath);
    } catch {
      // Another matching window already claimed it
      continue;
    }

    const commandResults = [];
    try {
      const commands = Array.isArray(req.commands) ? req.commands : [];
      for (const item of commands) {
        if (!item || typeof item.command !== 'string' || typeof item.cwd !== 'string') {
          continue;
        }
        const termName =
          typeof item.name === 'string' && item.name.trim().length > 0
            ? item.name.trim()
            : 'TaskDock Terminal';
        try {
          const terminal = vscode.window.createTerminal({
            name: termName,
            cwd: item.cwd
          });
          terminal.show(false);
          terminal.sendText(item.command, true);
          commandResults.push({
            id: item.id,
            name: termName,
            cwd: item.cwd,
            status: 'ok'
          });
        } catch (termErr) {
          commandResults.push({
            id: item.id,
            name: termName,
            cwd: item.cwd,
            status: 'error',
            error: termErr && termErr.message ? termErr.message : String(termErr)
          });
        }
      }

      const hasErrors = commandResults.some((entry) => entry.status === 'error');
      writeAckAtomic(requestsDir, req.requestId, {
        requestId: req.requestId,
        status: hasErrors ? 'partial_error' : 'ok',
        isTrusted: true,
        windowFolders: openFolders,
        commandResults,
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      writeAckAtomic(requestsDir, req.requestId, {
        requestId: req.requestId,
        status: 'error',
        isTrusted: true,
        windowFolders: openFolders,
        error: err && err.message ? err.message : String(err),
        timestamp: new Date().toISOString()
      });
    } finally {
      try {
        if (fs.existsSync(claimedPath)) {
          fs.unlinkSync(claimedPath);
        }
      } catch {
        // Best-effort cleanup
      }
    }
  }
}

function activate(context) {
  const requestsDir = resolveRequestsDir();
  try {
    fs.mkdirSync(requestsDir, { recursive: true });
  } catch {
    // Directory will be watched once available
  }

  const runScan = () => processPendingRequests(requestsDir);
  runScan();

  // React immediately when the user explicitly grants Workspace Trust
  context.subscriptions.push(
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      runScan();
    })
  );

  // React when workspace folders change in this window
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      runScan();
    })
  );

  // Watch local handoff folder for requests sent to already-open Antigravity windows
  let watcher = null;
  if (fs.existsSync(requestsDir)) {
    try {
      watcher = fs.watch(requestsDir, () => {
        runScan();
      });
      context.subscriptions.push({
        dispose: () => {
          if (watcher) {
            watcher.close();
            watcher = null;
          }
        }
      });
    } catch {
      // Fall back to lightweight timer below
    }
  }

  // Lightweight fallback poll in case fs.watch drops a burst event on Windows
  const pollTimer = setInterval(runScan, 1500);
  context.subscriptions.push({
    dispose: () => clearInterval(pollTimer)
  });
}

function deactivate() {}

module.exports = { activate, deactivate };
