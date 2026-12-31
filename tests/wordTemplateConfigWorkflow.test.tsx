import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import { WorkspacesView } from '../src/views/WorkspacesView';

const tempDirs: string[] = [];

function createIsolatedEnv(): {
  configPath: string;
  store: ConfigStore;
  masterDocxPath: string;
  destinationFolder: string;
} {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase7-'));
  tempDirs.push(rootDir);

  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  const templatesDir = path.join(rootDir, 'Templates');
  const destinationFolder = path.join(rootDir, 'Outputs');
  const masterDocxPath = path.join(templatesDir, 'MasterPractical.docx');

  fs.mkdirSync(templatesDir, { recursive: true });
  fs.mkdirSync(destinationFolder, { recursive: true });
  fs.writeFileSync(masterDocxPath, 'master-docx-stub', 'utf-8');

  return {
    configPath,
    store: new ConfigStore(configPath),
    masterDocxPath,
    destinationFolder
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 7 Optional .docx Word Template Configuration Workflow', () => {
  it('supports 0-template workspaces and configuring/editing 1 optional .docx template with auto-.docx custom naming and restart persistence', async () => {
    const user = userEvent.setup();
    const { configPath, store, masterDocxPath, destinationFolder } = createIsolatedEnv();

    const ws = store.createWorkspace('Lab Work');
    if (!ws.ok) throw new Error(ws.error);

    const pickDocxFile = vi
      .fn<NonNullable<WorkspaceDialogPickers['pickDocxFile']>>()
      .mockResolvedValue(masterDocxPath);
    const pickFolder = vi
      .fn<WorkspaceDialogPickers['pickFolder']>()
      .mockResolvedValue(destinationFolder);

    const api = createWorkspaceHandlers(store, {
      pickFolder,
      pickFile: async () => null,
      pickDesktopApp: async () => null,
      pickDocxFile
    });

    const { unmount } = render(<WorkspacesView workspacesApi={api} />);

    // Starts with 0 Word template configured
    await user.click(await screen.findByRole('tab', { name: /Word Template/i }));
    expect(
      await screen.findByText(/No Word template configured for this workspace/i)
    ).toBeInTheDocument();
    expect(store.getWorkspace(ws.value.id)?.wordTemplate).toBeNull();

    // Configure 1 master .docx template using native pickers with "Use template filename"
    await user.click(screen.getByRole('button', { name: 'Add Word Template' }));
    await user.click(screen.getByRole('button', { name: 'Browse .docx...' }));
    await user.click(screen.getByRole('button', { name: 'Browse Folder...' }));
    await user.click(screen.getByRole('button', { name: 'Save Word Template' }));

    expect(
      await screen.findByText('Use template filename (MasterPractical.docx)')
    ).toBeInTheDocument();
    // Enforces at most 1 template per workspace: "Add Word Template" is no longer shown
    expect(screen.queryByRole('button', { name: 'Add Word Template' })).toBeNull();

    // Edit to Custom output name without .docx -> auto-appends .docx on save
    await user.click(screen.getByRole('button', { name: 'Edit Template' }));
    await user.click(screen.getByLabelText('Custom output name'));
    await user.type(screen.getByLabelText('Custom output name', { selector: 'input[type="text"]' }), 'LabReport');
    expect(screen.getByText('LabReport.docx')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Word Template' }));

    await user.click(await screen.findByRole('tab', { name: /Word Template/i }));
    expect(await screen.findByText('Custom name (LabReport.docx)')).toBeInTheDocument();

    // Phase 7 must NOT copy or generate any Word documents yet
    expect(fs.readdirSync(destinationFolder)).toEqual([]);

    // Simulate app restart with fresh ConfigStore
    unmount();
    const restartedStore = new ConfigStore(configPath);
    render(
      <WorkspacesView
        workspacesApi={createWorkspaceHandlers(restartedStore, {
          pickFolder,
          pickFile: async () => null,
          pickDesktopApp: async () => null,
          pickDocxFile
        })}
      />
    );

    await user.click(await screen.findByRole('tab', { name: /Word Template/i }));
    expect(await screen.findByText('Custom name (LabReport.docx)')).toBeInTheDocument();
    expect(screen.getByText(masterDocxPath)).toBeInTheDocument();
    expect(screen.getByText(destinationFolder)).toBeInTheDocument();
  });

  it('rejects invalid custom output names and non-.docx templates without silently altering user input', async () => {
    const user = userEvent.setup();
    const { store, masterDocxPath, destinationFolder } = createIsolatedEnv();

    const ws = store.createWorkspace('Validation Lab');
    if (!ws.ok) throw new Error(ws.error);

    const api = createWorkspaceHandlers(store, {
      pickFolder: async () => destinationFolder,
      pickFile: async () => null,
      pickDesktopApp: async () => null,
      pickDocxFile: async () => masterDocxPath
    });

    render(<WorkspacesView workspacesApi={api} />);

    await user.click(await screen.findByRole('tab', { name: /Word Template/i }));
    await user.click(await screen.findByRole('button', { name: 'Add Word Template' }));

    // Reject .dotx master file
    await user.type(
      screen.getByLabelText('Master .docx template file'),
      'C:\\Templates\\Wrong.dotx'
    );
    await user.click(screen.getByRole('button', { name: 'Browse Folder...' }));
    await user.click(screen.getByRole('button', { name: 'Save Word Template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/\.docx/i);

    // Fix master file via picker, then test invalid custom output name characters
    await user.click(screen.getByRole('button', { name: 'Browse .docx...' }));
    await user.click(screen.getByLabelText('Custom output name'));

    const customInput = screen.getByLabelText('Custom output name', {
      selector: 'input[type="text"]'
    }) as HTMLInputElement;

    // 1. Invalid Windows filename characters (e.g., Lab:Report?) -> error, input NOT silently altered
    await user.type(customInput, 'Lab:Report?');
    await user.click(screen.getByRole('button', { name: 'Save Word Template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid Windows filename/i);
    expect(customInput.value).toBe('Lab:Report?');
    expect(store.getWorkspace(ws.value.id)?.wordTemplate).toBeNull();

    // 2. .docx-only name -> rejected
    await user.clear(customInput);
    await user.type(customInput, '.docx');
    await user.click(screen.getByRole('button', { name: 'Save Word Template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/before \.docx/i);
    expect(store.getWorkspace(ws.value.id)?.wordTemplate).toBeNull();

    // 3. Whitespace-only name -> rejected
    await user.clear(customInput);
    await user.type(customInput, '   ');
    await user.click(screen.getByRole('button', { name: 'Save Word Template' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot be empty/i);
    expect(store.getWorkspace(ws.value.id)?.wordTemplate).toBeNull();
  });

  it('removes the Word template setting without deleting the master .docx file or destination folder on disk', async () => {
    const user = userEvent.setup();
    const { store, masterDocxPath, destinationFolder } = createIsolatedEnv();

    const ws = store.createWorkspace('Safe Removal');
    if (!ws.ok) throw new Error(ws.error);

    store.setWordTemplate(ws.value.id, {
      masterPath: masterDocxPath,
      destinationFolder,
      namingMode: 'template_filename'
    });

    const api = createWorkspaceHandlers(store, {
      pickFolder: async () => null,
      pickFile: async () => null,
      pickDesktopApp: async () => null,
      pickDocxFile: async () => null
    });

    render(<WorkspacesView workspacesApi={api} />);

    await user.click(await screen.findByRole('tab', { name: /Word Template/i }));
    await user.click(await screen.findByRole('button', { name: 'Remove Template' }));

    expect(
      await screen.findByText(/No Word template configured for this workspace/i)
    ).toBeInTheDocument();
    expect(store.getWorkspace(ws.value.id)?.wordTemplate).toBeNull();

    // Master file and destination folder on disk MUST still exist and be unchanged
    expect(fs.existsSync(masterDocxPath)).toBe(true);
    expect(fs.readFileSync(masterDocxPath, 'utf-8')).toBe('master-docx-stub');
    expect(fs.existsSync(destinationFolder)).toBe(true);
  });
});
