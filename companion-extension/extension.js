'use strict';

const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const CANCEL_MARKER_RETENTION_MS = 5 * 60 * 1000;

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

function isRequestCancelled(requestsDir, requestId) {
  return fs.existsSync(path.join(requestsDir, `cancel-${requestId}.json`));
}

function isRequestExpired(req, now) {
  return typeof req.expiresAt === 'number' && now > req.expiresAt;
}

function cleanupFileBestEffort(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Already removed
  }
}

function pruneStaleCancelMarkers(requestsDir, now) {
  let files;
  try {
    files = fs.readdirSync(requestsDir).filter((file) => /^cancel-.*\.json$/i.test(file));
  } catch {
    return;
  }

  for (const file of files) {
    const filePath = path.join(requestsDir, file);
    try {
      const stat = fs.statSync(filePath);
      if (now - stat.mtimeMs > CANCEL_MARKER_RETENTION_MS) {
        cleanupFileBestEffort(filePath);
      }
    } catch {
      // Best-effort cleanup
    }
  }
}

function writeAckAtomic(requestsDir, requestId, payload) {
  const ackPath = path.join(requestsDir, `ack-${requestId}.json`);
  const tmpPath = `${ackPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.mkdirSync(requestsDir, { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, ackPath);
  } catch {
    cleanupFileBestEffort(tmpPath);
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

  const now = Date.now();
  pruneStaleCancelMarkers(requestsDir, now);

  let files;
  try {
    files = fs.readdirSync(requestsDir).filter((file) => /^request-.*\.json$/i.test(file));
  } catch {
    return;
  }

  const normalizedOpen = new Set(openFolders.map(normalizeWinPath));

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

    // Drop expired or cancelled requests safely without executing stale commands
    if (isRequestExpired(req, Date.now()) || isRequestCancelled(requestsDir, req.requestId)) {
      cleanupFileBestEffort(reqPath);
      cleanupFileBestEffort(path.join(requestsDir, `ack-${req.requestId}.json`));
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
      // Re-check cancellation and expiry right after claim to close the TOCTOU window
      if (isRequestExpired(req, Date.now()) || isRequestCancelled(requestsDir, req.requestId)) {
        cleanupFileBestEffort(claimedPath);
        cleanupFileBestEffort(path.join(requestsDir, `ack-${req.requestId}.json`));
        continue;
      }

      const commands = Array.isArray(req.commands) ? req.commands : [];
      for (const item of commands) {
        if (!item || typeof item.command !== 'string' || typeof item.cwd !== 'string') {
          if (item && typeof item.id === 'string') {
            commandResults.push({
              id: item.id,
              name: typeof item.name === 'string' ? item.name : 'TaskDock Terminal',
              cwd: typeof item.cwd === 'string' ? item.cwd : '',
              status: 'error',
              error: 'Command payload was missing required command text or working folder.'
            });
          }
          continue;
        }

        if (isRequestExpired(req, Date.now()) || isRequestCancelled(requestsDir, req.requestId)) {
          commandResults.push({
            id: item.id,
            name:
              typeof item.name === 'string' && item.name.trim().length > 0
                ? item.name.trim()
                : 'TaskDock Terminal',
            cwd: item.cwd,
            status: 'error',
            error: 'Request expired or was cancelled before this command was sent.'
          });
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
      cleanupFileBestEffort(claimedPath);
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

module.exports = { activate, deactivate, processPendingRequests };
