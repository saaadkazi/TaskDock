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
import {
  DAVID_ONECORE_DISPLAY_LABEL,
  DAVID_ONECORE_UNAVAILABLE_MESSAGE,
  DAVID_ONECORE_VOICE_ID,
  type LocalVoiceInfo
} from '../shared/voice';
import { App } from '../src/App';

const tempDirs: string[] = [];

const noopPickers: WorkspaceDialogPickers = {
  pickFolder: async () => null,
  pickFile: async () => null,
  pickDesktopApp: async () => null,
  pickDocxFile: async () => null
};

const DAVID_ONECORE_VOICE: LocalVoiceInfo = {
  id: DAVID_ONECORE_VOICE_ID,
  name: 'Microsoft David',
  displayName: 'Microsoft David',
  language: 'en-US',
  gender: 'Male',
  provider: 'onecore',
  isDefault: true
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
    provider: 'onecore',
    playbackCompleted: true
  });
  return {
    warmup: vi.fn(async () => undefined),
    listVoices: vi.fn(async () => voices),
    speak: vi.fn(speakImpl ?? defaultSpeak),
    cancel: vi.fn(),
    dispose: vi.fn(),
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

describe('Voice Announcements Subphase C — David OneCore Only, Migration, Unavailable Handling & UI', () => {
  it('shows only Microsoft David (en-US, Male — OneCore) in the dropdown, filters out all other voices by exact provider+ID, and persists settings across restarts', async () => {
    const user = userEvent.setup();
    const { configPath, store } = createFixture();
    const mixedVoices: LocalVoiceInfo[] = [
      // Wrong provider with same display name -> must NOT appear
      {
        id: 'sapi5:Microsoft David',
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'sapi5'
      },
      // Wrong token ID with same provider and display name -> must NOT appear
      {
        id: 'onecore:other-david-token',
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'onecore'
      },
      // Exact approved voice -> ONLY selectable option
      DAVID_ONECORE_VOICE,
      // Other OneCore voice -> must NOT appear
      {
        id: 'onecore:HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Speech_OneCore\\Voices\\Tokens\\MSTTS_V110_enUS_ZiraM',
        name: 'Microsoft Zira',
        displayName: 'Microsoft Zira',
        language: 'en-US',
        gender: 'Female',
        provider: 'onecore'
      }
    ];
    const voiceService = createMockVoiceService(mixedVoices);

    const { unmount } = render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, voiceService)}
      />
    );

    // 1. Open Global Voice Settings -> ONLY Microsoft David (en-US, Male — OneCore) option exists
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog = await screen.findByRole('dialog', { name: /Voice Settings/i });
    const nameInput = within(dialog).getByLabelText('Preferred spoken name') as HTMLInputElement;
    expect(nameInput.value).toBe('');

    const select = within(dialog).getByLabelText('Local Windows voice') as HTMLSelectElement;
    const options = within(select).getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent(DAVID_ONECORE_DISPLAY_LABEL);
    expect(options[0]).toHaveValue(DAVID_ONECORE_VOICE_ID);
    expect(within(dialog).queryByRole('option', { name: /System default/i })).toBeNull();
    expect(within(dialog).queryByRole('option', { name: /Zira/i })).toBeNull();

    // Enter name, preview via Test Voice (mocked — zero audio played), and save
    await user.type(nameInput, 'Alex');
    await user.click(within(dialog).getByRole('button', { name: 'Test Voice' }));
    expect(voiceService.speak).toHaveBeenCalledWith(
      'Hey, Alex. Your Sample workspace is opening. Getting your tools ready.',
      expect.objectContaining({ voiceId: DAVID_ONECORE_VOICE_ID, rate: 0, volume: 100 })
    );
    expect(
      await within(dialog).findByText(
        /Played preview using Microsoft David \(en-US, Male — OneCore\)/i
      )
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
      expect.objectContaining({ voiceId: DAVID_ONECORE_VOICE_ID })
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
    expect(restartedStore.load().voiceSettings?.voiceId).toBe(DAVID_ONECORE_VOICE_ID);
    render(
      <App
        accountsApi={createAccountHandlers(restartedStore)}
        workspacesApi={createWorkspaceHandlers(restartedStore, noopPickers)}
        voiceApi={createVoiceHandlers(restartedStore, createMockVoiceService([DAVID_ONECORE_VOICE]))}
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

  it('migrates an existing non-David saved voice to David OneCore when available while preserving name, rate, and volume', async () => {
    const { store } = createFixture();
    store.setVoiceSettings({
      preferredName: 'Jordan',
      voiceId: 'sapi5:Microsoft Zira Desktop',
      rate: 2,
      volume: 80
    });

    const handlers = createVoiceHandlers(store, createMockVoiceService([DAVID_ONECORE_VOICE]));
    const res = await handlers.listVoices();
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toHaveLength(1);
      expect(res.value[0].id).toBe(DAVID_ONECORE_VOICE_ID);
    }
    expect(store.load().voiceSettings).toEqual({
      preferredName: 'Jordan',
      voiceId: DAVID_ONECORE_VOICE_ID,
      rate: 2,
      volume: 80
    });
  });

  it('shows a clear unavailable message without fallback or silently overwriting saved voiceId when David OneCore is unavailable', async () => {
    const user = userEvent.setup();
    const { store } = createFixture();
    store.setVoiceSettings({
      preferredName: 'Jordan',
      voiceId: 'sapi5:Microsoft Zira Desktop',
      rate: 1,
      volume: 90
    });
    const ws = store.createWorkspace('Silent Check');
    if (!ws.ok) throw new Error(ws.error);

    // Other voices exist on the PC, but NOT exact David OneCore -> must treat as unavailable!
    const noDavidService = createMockVoiceService([
      {
        id: 'sapi5:Microsoft David',
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'sapi5'
      },
      {
        id: 'onecore:other-id',
        name: 'Microsoft David',
        displayName: 'Microsoft David',
        language: 'en-US',
        gender: 'Male',
        provider: 'onecore'
      }
    ]);
    render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, noDavidService)}
      />
    );

    // Startup discovery MUST NOT overwrite the existing saved voiceId
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog = await screen.findByRole('dialog', { name: /Voice Settings/i });
    expect(
      await within(dialog).findByText(/Microsoft David \(en-US, Male — OneCore\) is unavailable/i)
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Your existing saved voice selection is preserved/i)
    ).toBeInTheDocument();

    const select = within(dialog).getByLabelText('Local Windows voice') as HTMLSelectElement;
    expect(select).toBeDisabled();
    expect(within(select).getAllByRole('option')).toHaveLength(1);
    expect(within(select).getAllByRole('option')[0]).toHaveTextContent(
      `${DAVID_ONECORE_DISPLAY_LABEL} (unavailable on this PC)`
    );

    // Clicking Test Voice shows unavailable message and never calls speak (zero fallback)
    await user.click(within(dialog).getByRole('button', { name: 'Test Voice' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      DAVID_ONECORE_UNAVAILABLE_MESSAGE
    );
    expect(noDavidService.speak).not.toHaveBeenCalled();

    // Saving preferred name while David is unavailable preserves the existing saved voiceId!
    const nameInput = within(dialog).getByLabelText('Preferred spoken name');
    fireEvent.change(nameInput, { target: { value: 'Morgan' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save Settings' }));
    expect(store.load().voiceSettings).toEqual({
      preferredName: 'Morgan',
      voiceId: 'sapi5:Microsoft Zira Desktop',
      rate: 1,
      volume: 90
    });

    // Workspace Voice tab also shows unavailable message and does not call speak
    await user.click(await screen.findByRole('tab', { name: /Voice/i }));
    expect(await screen.findByText(DAVID_ONECORE_UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    const previewButtons = screen.getAllByRole('button', { name: 'Preview' });
    await user.click(previewButtons[0]);
    expect(noDavidService.speak).not.toHaveBeenCalled();
  });

  it('never shows "Played preview" when playback is unconfirmed, failed, or reports unexpected fallback', async () => {
    const user = userEvent.setup();
    const { store } = createFixture();

    // 1. Preview error is displayed cleanly and does not crash
    const failingService = createMockVoiceService([DAVID_ONECORE_VOICE], async () => ({
      ok: false,
      error: 'Audio endpoint unavailable'
    }));
    const first = render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, failingService)}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog0 = await screen.findByRole('dialog', { name: /Voice Settings/i });
    await user.click(within(dialog0).getByRole('button', { name: 'Test Voice' }));
    expect(await within(dialog0).findByText(/Audio endpoint unavailable/i)).toBeInTheDocument();
    first.unmount();

    // 2. Synthesis returned ok=true WITHOUT playbackCompleted=true -> must show error, NOT "Played preview"
    const unconfirmedService = createMockVoiceService([DAVID_ONECORE_VOICE], async () => ({
      ok: true,
      provider: 'onecore',
      playbackCompleted: false,
      error: 'Audio playback to the Windows output device was not confirmed.'
    }));
    const second = render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, unconfirmedService)}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog1 = await screen.findByRole('dialog', { name: /Voice Settings/i });
    await user.click(within(dialog1).getByRole('button', { name: 'Test Voice' }));
    expect(await within(dialog1).findByText(/not confirmed/i)).toBeInTheDocument();
    expect(within(dialog1).queryByText(/Played preview/i)).toBeNull();
    second.unmount();

    // 3. Unexpected fallback / non-OneCore provider -> must show unavailable error, NOT "Played preview"
    const fallbackService = createMockVoiceService([DAVID_ONECORE_VOICE], async () => ({
      ok: true,
      provider: 'sapi5',
      playbackCompleted: true,
      fallbackUsed: true,
      primaryError: 'onecore: device busy'
    }));
    render(
      <App
        accountsApi={createAccountHandlers(store)}
        workspacesApi={createWorkspaceHandlers(store, noopPickers)}
        voiceApi={createVoiceHandlers(store, fallbackService)}
      />
    );
    await user.click(screen.getByRole('button', { name: 'Voice Settings' }));
    const dialog2 = await screen.findByRole('dialog', { name: /Voice Settings/i });
    await user.click(within(dialog2).getByRole('button', { name: 'Test Voice' }));
    expect(await within(dialog2).findByRole('alert')).toHaveTextContent(
      DAVID_ONECORE_UNAVAILABLE_MESSAGE
    );
    expect(within(dialog2).queryByText(/Played preview/i)).toBeNull();
  });
});
