import { useEffect, useState, type FormEvent } from 'react';
import type { UserVoiceSettings } from '../../shared/types';
import {
  DEFAULT_VOICE_OPENING_LINE,
  DEFAULT_VOICE_RATE,
  DEFAULT_VOICE_VOLUME,
  substituteVoiceTokens,
  type LocalVoiceInfo
} from '../../shared/voice';
import type { VoiceApi } from '../../shared/voiceApi';
import { IconVolume } from './Icons';
import { ModalDialog } from './ModalDialog';

interface VoiceSettingsDialogProps {
  open: boolean;
  voiceApi?: VoiceApi;
  initialSettings?: UserVoiceSettings;
  availableVoices: LocalVoiceInfo[];
  voicesLoaded: boolean;
  onRefreshVoices: () => Promise<void>;
  onSaved: (settings: UserVoiceSettings | undefined) => void;
  onClose: () => void;
}

export function VoiceSettingsDialog({
  open,
  voiceApi,
  initialSettings,
  availableVoices,
  voicesLoaded,
  onRefreshVoices,
  onSaved,
  onClose
}: VoiceSettingsDialogProps) {
  const [preferredName, setPreferredName] = useState<string>('');
  const [voiceId, setVoiceId] = useState<string>('');
  const [rate, setRate] = useState<number>(DEFAULT_VOICE_RATE);
  const [volume, setVolume] = useState<number>(DEFAULT_VOICE_VOLUME);
  const [saving, setSaving] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [previewing, setPreviewing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPreferredName(initialSettings?.preferredName ?? '');
    setVoiceId(initialSettings?.voiceId ?? '');
    setRate(initialSettings?.rate ?? DEFAULT_VOICE_RATE);
    setVolume(initialSettings?.volume ?? DEFAULT_VOICE_VOLUME);
    setError(null);
    setStatusMessage(null);
    setPreviewing(false);
  }, [open, initialSettings]);

  if (!open) {
    return null;
  }

  const handleClose = () => {
    if (previewing && voiceApi) {
      void voiceApi.cancel();
    }
    setPreviewing(false);
    onClose();
  };

  const handleRefresh = async () => {
    setError(null);
    setStatusMessage(null);
    setRefreshing(true);
    try {
      await onRefreshVoices();
    } finally {
      setRefreshing(false);
    }
  };

  const handleTestVoice = async () => {
    setError(null);
    setStatusMessage(null);
    if (!voiceApi) {
      setError('Local voice playback is unavailable in this environment.');
      return;
    }
    if (voicesLoaded && availableVoices.length === 0) {
      setError(
        'No local Windows voices were detected on this PC. Workspace launches will continue to work normally without speech.'
      );
      return;
    }

    const sampleText = substituteVoiceTokens(DEFAULT_VOICE_OPENING_LINE, {
      name: preferredName.trim(),
      workspaceName: 'Sample'
    });

    setPreviewing(true);
    try {
      const res = await voiceApi.preview(sampleText, {
        ...(voiceId.trim() ? { voiceId: voiceId.trim() } : {}),
        rate,
        volume
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (!res.value.cancelled) {
        setStatusMessage(
          res.value.provider
            ? `Played preview using local Windows ${res.value.provider === 'onecore' ? 'OneCore' : 'SAPI 5'} voice.`
            : 'Played voice preview.'
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview voice.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleStopPreview = () => {
    if (!voiceApi) return;
    void voiceApi.cancel();
    setPreviewing(false);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setStatusMessage(null);

    if (!voiceApi) {
      setError('Local voice settings storage is unavailable in this environment.');
      return;
    }

    const payload: UserVoiceSettings = {
      ...(preferredName.trim() ? { preferredName: preferredName.trim() } : {}),
      ...(voiceId.trim() ? { voiceId: voiceId.trim() } : {}),
      rate,
      volume
    };

    setSaving(true);
    try {
      const res = await voiceApi.saveSettings(payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved(res.value);
      handleClose();
    } finally {
      setSaving(false);
    }
  };

  const hasNoVoices = voicesLoaded && availableVoices.length === 0;
  const savedVoiceMissing =
    voicesLoaded &&
    voiceId.trim().length > 0 &&
    !availableVoices.some((v) => v.id === voiceId.trim());

  return (
    <ModalDialog
      title="Voice Settings"
      badge="Local Windows Speech"
      onClose={handleClose}
      disableClose={saving}
    >
      <form className="form-card" onSubmit={handleSave} noValidate>
        <p className="voice-privacy-note">
          Uses built-in Windows OneCore/WinRT and SAPI 5 speech locally. No microphone, cloud voice
          service, background listening, voice downloads, or third-party TTS installs.
        </p>

        {hasNoVoices && (
          <div className="notice-banner notice-banner-compact" role="status">
            <div className="notice-banner-content">
              <strong className="notice-banner-title">No local Windows voices found</strong>
              <p className="notice-banner-text">
                TaskDock did not find any usable OneCore or SAPI 5 voices on this PC. Workspace
                launches will continue normally without voice announcements.
              </p>
            </div>
          </div>
        )}

        {savedVoiceMissing && (
          <div className="notice-banner notice-banner-compact" role="status">
            <p className="notice-banner-text">
              Your previously selected voice is not installed on this PC. Choose a discovered local
              voice or switch to System default.
            </p>
          </div>
        )}

        {error && (
          <div className="notice-banner notice-banner-compact" role="alert">
            <p className="notice-banner-text">{error}</p>
          </div>
        )}

        {statusMessage && (
          <div className="success-banner" role="status">
            <span>{statusMessage}</span>
          </div>
        )}

        <div className="form-field">
          <label htmlFor="voice-preferred-name" className="form-label">
            Preferred spoken name
          </label>
          <input
            id="voice-preferred-name"
            type="text"
            className="form-input"
            value={preferredName}
            onChange={(e) => setPreferredName(e.target.value)}
            placeholder="Enter the name you want TaskDock to speak"
            autoComplete="off"
          />
          <span className="form-hint">
            Used for <code>{'{name}'}</code> in announcements. Newly created workspaces enable
            Voice Announcements by default once this name is set.
          </span>
        </div>

        <div className="form-field">
          <div className="voice-label-row">
            <label htmlFor="voice-select" className="form-label">
              Local Windows voice
            </label>
            <button
              type="button"
              className="btn-link"
              onClick={() => void handleRefresh()}
              disabled={refreshing || !voiceApi}
            >
              {refreshing ? 'Refreshing...' : 'Refresh voices'}
            </button>
          </div>
          <select
            id="voice-select"
            className="form-input"
            value={voiceId}
            onChange={(e) => setVoiceId(e.target.value)}
          >
            <option value="">System default (automatic OneCore / SAPI 5)</option>
            {savedVoiceMissing && (
              <option value={voiceId}>{voiceId} (unavailable on this PC)</option>
            )}
            {availableVoices.map((voice) => (
              <option key={voice.id} value={voice.id}>
                {voice.displayName} ({voice.language || 'local'}, {voice.gender || 'voice'} —{' '}
                {voice.provider === 'onecore' ? 'OneCore' : 'SAPI 5'})
              </option>
            ))}
          </select>
        </div>

        <div className="voice-sliders-grid">
          <div className="form-field">
            <label htmlFor="voice-rate-range" className="form-label">
              Speech rate: <span className="voice-value-pill">{rate > 0 ? `+${rate}` : rate}</span>
            </label>
            <input
              id="voice-rate-range"
              type="range"
              min={-10}
              max={10}
              step={1}
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
              className="voice-range-input"
            />
          </div>

          <div className="form-field">
            <label htmlFor="voice-volume-range" className="form-label">
              Volume: <span className="voice-value-pill">{volume}%</span>
            </label>
            <input
              id="voice-volume-range"
              type="range"
              min={0}
              max={100}
              step={5}
              value={volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              className="voice-range-input"
            />
          </div>
        </div>

        <div className="voice-test-row">
          {previewing ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleStopPreview}>
              Stop Preview
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void handleTestVoice()}
              disabled={!voiceApi}
            >
              <IconVolume size={14} />
              <span>Test Voice</span>
            </button>
          )}
          <span className="form-hint">
            Previews using the default opening sentence with your current settings.
          </span>
        </div>

        <div className="form-actions">
          <button type="button" className="btn btn-secondary" onClick={handleClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !voiceApi}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
