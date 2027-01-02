import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccountHandlers } from '../electron/ipc/accountsIpc';
import { createVoiceHandlers } from '../electron/ipc/voiceIpc';
import {
  createWorkspaceHandlers,
  type WorkspaceDialogPickers
} from '../electron/ipc/workspacesIpc';
import { CONFIG_FILE_NAME } from '../electron/storage/configPath';
import { ConfigStore } from '../electron/storage/configStore';
import type { LocalVoiceService } from '../electron/voice/localVoiceService';
import type { LocalVoiceInfo } from '../shared/voice';
import { App } from '../src/App';

const tempDirs: string[] = [];

const noopPickers: WorkspaceDialogPickers = {
  pickFolder: async () => null,
  pickFile: async () => null,
  pickDesktopApp: async () => null,
  pickDocxFile: async () => null
};

function createFixture() {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-voice-c-'));
  tempDirs.push(rootDir);
  const configPath = path.join(rootDir, 'LocalAppData', 'TaskDock', CONFIG_FILE_NAME);
  return {
    configPath,
    store: new ConfigStore(configPath)
  };
}

function createMockVoiceService(
  voices: LocalVoiceInfo[],
  speakImpl?: LocalVoiceService['speak']
): LocalVoiceService {
  const defaultSpeak: LocalVoiceService['speak'] = async () => ({
    ok: true,
    provider: 'onecore'
  });
  return {
    listVoices: vi.fn(async () => voices),
    speak: vi.fn(speakImpl ?? defaultSpeak),
    cancel: vi.fn(),
    isSpeaking: vi.fn(() => false)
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

describe('Voice Announcements Subphase C — Global & Per-Workspace UI, Discovery, Preview & Persistence', () => {
  it('saves global spoken name/voice/rate/volume, defaults new workspaces ON after name is set, supports custom sentences/reset/preview, and persists across restarts', async () => {
    const user = userEvent.setup();
    const { configPath, store } = createFixture();
    const mockVoices: LocalVoiceInfo[] = [
      {
        id: 'onecore:test-alpha',
        name: 'Voice Alpha',
        displayName: 'Voice Alpha',
        language: 'en-US',
        gender: 'Female',
        provider: 'onecore',
        isDefault: true
      },
      {
        id: 'sapi5:Voice Beta',
        name: 'Voice Beta',
        displayName: 'Voice Beta',
        language: 'en-GB',
        gender: 'Male',
        provider: 'sapi5'
      }
    ];
    const voiceService = createMockVoiceService(mockVoices);

    const { unmount } = render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, voiceService)}
      />
    );

    // 1. Open Global Voice Settings -> starts empty with zero hard-coded names or PC voice lists
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog = await screen.findByRole('dialog', { name: /Voice Settings/i });
    const nameInput = within(dialog).getByLabelText('Preferred spoken name') as HTMLInputElement;
    expect(nameInput.value).toBe('');
    expect(within(dialog).getByRole('option', { name: /Voice Alpha/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('option', { name: /Voice Beta/ })).toBeInTheDocument();

    // Enter name, select discovered voice, preview via Test Voice (mocked — zero audio played), and save
    await user.type(nameInput, 'Alex');
    await user.selectOptions(within(dialog).getByLabelText('Local Windows voice'), 'onecore:test-alpha');
    await user.click(within(dialog).getByRole('button', { name: 'Test Voice' }));
    expect(voiceService.speak).toHaveBeenCalledWith(
      'Hey, Alex. Your Sample workspace is opening. Getting your tools ready.',
      expect.objectContaining({ voiceId: 'onecore:test-alpha', rate: 0, volume: 100 })
    );
    expect(
      await within(dialog).findByText(/Played preview using local Windows OneCore voice/i)
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Save Settings' }));

    // 2. Create a new workspace AFTER preferred name is set -> defaults Voice ON!
    await user.click(screen.getByRole('button', { name: 'New Workspace' }));
    await user.type(screen.getByLabelText('Workspace name'), 'Focus Lab');
    await user.click(screen.getByRole('button', { name: 'Create Workspace' }));

    const voiceTab = await screen.findByRole('tab', { name: /Voice/i });
    expect(voiceTab).toHaveTextContent('On');
    await user.click(voiceTab);

    const enableCheckbox = await screen.findByRole('checkbox', {
      name: /Enable voice announcements for this workspace/i
    });
    expect(enableCheckbox).toBeChecked();

    // Live resolved default previews substitute {name} and {workspaceName}
    expect(
      screen.getByText('Hey, Alex. Your Focus Lab workspace is opening. Getting your tools ready.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Your Focus Lab workspace is open. Your tools have launched—you can get to work.'
      )
    ).toBeInTheDocument();

    // Customize opening line, verify live preview & Preview button, then reset and save disabled
    const openingInput = screen.getByLabelText('Opening sentence');
    fireEvent.change(openingInput, { target: { value: 'Let us start {workspaceName}, {name}.' } });
    expect(screen.getByText('Let us start Focus Lab, Alex.')).toBeInTheDocument();

    const previewButtons = screen.getAllByRole('button', { name: 'Preview' });
    await user.click(previewButtons[0]);
    expect(voiceService.speak).toHaveBeenLastCalledWith(
      'Let us start Focus Lab, Alex.',
      expect.objectContaining({ voiceId: 'onecore:test-alpha' })
    );

    // Reset opening line back to default
    await user.click(screen.getByRole('button', { name: 'Reset to default' }));
    expect((openingInput as HTMLInputElement).value).toBe('');

    // Save custom ready sentence with workspace turned off
    await user.click(enableCheckbox);
    fireEvent.change(screen.getByLabelText('Ready sentence'), {
      target: { value: '{workspaceName} is ready for {name}.' }
    });
    await user.click(screen.getByRole('button', { name: 'Save Voice Settings' }));
    expect(
      await screen.findByText(/Saved voice announcement settings for "Focus Lab"/i)
    ).toBeInTheDocument();

    // 3. Simulate restart with fresh ConfigStore
    unmount();
    const restartedStore = new ConfigStore(configPath);
    render(
      <App
        accountsApi={createAccountHandlers(restartedStore)}
        workspacesApi={createWorkspaceHandlers(restartedStore, noopPickers)}
        voiceApi={createVoiceHandlers(restartedStore, createMockVoiceService(mockVoices))}
      />
    );

    const reloadedVoiceTab = await screen.findByRole('tab', { name: /Voice/i });
    expect(reloadedVoiceTab).toHaveTextContent('Off');
    await user.click(reloadedVoiceTab);
    expect(
      await screen.findByRole('checkbox', { name: /Enable voice announcements for this workspace/i })
    ).not.toBeChecked();
    expect((screen.getByLabelText('Ready sentence') as HTMLInputElement).value).toBe(
      '{workspaceName} is ready for {name}.'
    );
  });

  it('shows clear feedback when no local Windows voices are available or preview fails without crashing', async () => {
    const user = userEvent.setup();
    const { store } = createFixture();
    const ws = store.createWorkspace('Silent Check');
    if (!ws.ok) throw new Error(ws.error);

    const noVoiceService = createMockVoiceService([]);
    const { unmount } = render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, noVoiceService)}
      />
    );

    // Global Voice Settings warns clearly when 0 voices exist
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog = await screen.findByRole('dialog', { name: /Voice Settings/i });
    expect(
      await within(dialog).findByText(/No local Windows voices found/i)
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Test Voice' }));
    expect(
      await within(dialog).findByText(/No local Windows voices were detected on this PC/i)
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    // Workspace Voice tab also warns clearly
    await user.click(await screen.findByRole('tab', { name: /Voice/i }));
    expect(
      await screen.findByText(/No local Windows voices were detected on this PC/i)
    ).toBeInTheDocument();
    unmount();

    // Preview error is displayed cleanly and does not crash
    const failingService = createMockVoiceService(
      [
        {
          id: 'sapi5:Broken',
          name: 'Broken',
          displayName: 'Broken',
          language: 'en-US',
          gender: 'Male',
          provider: 'sapi5'
        }
      ],
      async () => ({ ok: false, error: 'Audio endpoint unavailable' })
    );
    render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, failingService)}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog2 = await screen.findByRole('dialog', { name: /Voice Settings/i });
    await user.click(within(dialog2).getByRole('button', { name: 'Test Voice' }));
    expect(await within(dialog2).findByText(/Audio endpoint unavailable/i)).toBeInTheDocument();
  });
});
