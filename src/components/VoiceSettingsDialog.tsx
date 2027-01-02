import { useEffect, useState, type FormEvent } from 'react';
import type { UserVoiceSettings } from '../../shared/types';
import {
  DAVID_ONECORE_DISPLAY_LABEL,
  DAVID_ONECORE_PROVIDER,
  DAVID_ONECORE_UNAVAILABLE_MESSAGE,
  DAVID_ONECORE_VOICE_ID,
  DEFAULT_VOICE_OPENING_LINE,
  DEFAULT_VOICE_RATE,
  DEFAULT_VOICE_VOLUME,
  isAllowedTaskDockVoice,
  isDavidOneCoreVoiceId,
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
  const [rate, setRate] = useState<number>(DEFAULT_VOICE_RATE);
  const [volume, setVolume] = useState<number>(DEFAULT_VOICE_VOLUME);
  const [saving, setSaving] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [previewing, setPreviewing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const davidVoice = availableVoices.find(isAllowedTaskDockVoice);
  const davidAvailable = Boolean(davidVoice);
  const davidUnavailable = voicesLoaded && !davidAvailable;
  const savedVoiceId = initialSettings?.voiceId?.trim() ?? '';
  const hasOtherSavedVoice = savedVoiceId.length > 0 && !isDavidOneCoreVoiceId(savedVoiceId);

  useEffect(() => {
    if (!open) return;
    setPreferredName(initialSettings?.preferredName ?? '');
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
    if (davidUnavailable) {
      setError(DAVID_ONECORE_UNAVAILABLE_MESSAGE);
      return;
    }

    const sampleText = substituteVoiceTokens(DEFAULT_VOICE_OPENING_LINE, {
      name: preferredName.trim(),
      workspaceName: 'Sample'
    });

    setPreviewing(true);
    try {
      const res = await voiceApi.preview(sampleText, {
        voiceId: DAVID_ONECORE_VOICE_ID,
        rate,
        volume
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (res.value.cancelled) {
        return;
      }
      if (res.value.playbackCompleted !== true) {
        setError(
          res.value.error ||
            'Audio playback could not be confirmed on your Windows output device.'
        );
        return;
      }
      if (res.value.fallbackUsed || (res.value.provider && res.value.provider !== DAVID_ONECORE_PROVIDER)) {
        setError(DAVID_ONECORE_UNAVAILABLE_MESSAGE);
        return;
      }
      setStatusMessage(`Played preview using ${DAVID_ONECORE_DISPLAY_LABEL}.`);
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

    // Use Microsoft David (OneCore) when available; never silently overwrite an existing
    // saved voice ID when David OneCore is unavailable.
    const nextVoiceId = davidAvailable
      ? DAVID_ONECORE_VOICE_ID
      : savedVoiceId.length > 0
        ? savedVoiceId
        : undefined;

    const payload: UserVoiceSettings = {
      ...(preferredName.trim() ? { preferredName: preferredName.trim() } : {}),
      ...(nextVoiceId ? { voiceId: nextVoiceId } : {}),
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

  return (
    <ModalDialog
      title="Voice Settings"
      badge="Local Windows Speech"
      onClose={handleClose}
      disableClose={saving}
      panelClassName="voice-modal-panel"
    >
      <form className="voice-modal-form" onSubmit={handleSave} noValidate>
        <p className="voice-privacy-note">
          Uses built-in Windows OneCore/WinRT speech locally ({DAVID_ONECORE_DISPLAY_LABEL} only).
          No microphone, cloud voice service, background listening, voice downloads, or third-party
          TTS installs.
        </p>

        {davidUnavailable && (
          <div className="notice-banner notice-banner-compact" role="status">
            <div className="notice-banner-content">
              <strong className="notice-banner-title">
                {DAVID_ONECORE_DISPLAY_LABEL} is unavailable
              </strong>
              <p className="notice-banner-text">
                {DAVID_ONECORE_UNAVAILABLE_MESSAGE}
                {hasOtherSavedVoice
                  ? ' Your existing saved voice selection is preserved and will not be overwritten until Microsoft David (en-US, Male — OneCore) is available.'
                  : ''}
              </p>
            </div>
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

        <section className="voice-group-card" aria-labelledby="voice-group-speaker">
          <div className="voice-group-header">
            <h3 id="voice-group-speaker" className="voice-group-title">
              Speaker &amp; Voice
            </h3>
          </div>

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
              Used for <code className="voice-inline-code">{'{name}'}</code> in announcements. Newly
              created workspaces enable Voice Announcements by default once this name is set.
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
              className="form-input voice-select-input"
              value={davidAvailable ? DAVID_ONECORE_VOICE_ID : savedVoiceId || DAVID_ONECORE_VOICE_ID}
              disabled={!davidAvailable}
              onChange={() => undefined}
            >
              {davidAvailable ? (
                <option value={DAVID_ONECORE_VOICE_ID}>{DAVID_ONECORE_DISPLAY_LABEL}</option>
              ) : voicesLoaded ? (
                <option value={savedVoiceId || DAVID_ONECORE_VOICE_ID}>
                  {DAVID_ONECORE_DISPLAY_LABEL} (unavailable on this PC)
                </option>
              ) : (
                <option value={savedVoiceId || DAVID_ONECORE_VOICE_ID}>
                  Checking {DAVID_ONECORE_DISPLAY_LABEL}...
                </option>
              )}
            </select>
          </div>
        </section>

        <section className="voice-group-card" aria-labelledby="voice-group-tuning">
          <div className="voice-group-header">
            <h3 id="voice-group-tuning" className="voice-group-title">
              Playback Tuning
            </h3>
          </div>

          <div className="voice-sliders-grid">
            <div className="voice-slider-card">
              <div className="voice-label-row">
                <label htmlFor="voice-rate-range" className="form-label">
                  Speech rate
                </label>
                <span className="voice-value-pill">{rate > 0 ? `+${rate}` : rate}</span>
              </div>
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
              <div className="voice-range-scale" aria-hidden="true">
                <span>Slower</span>
                <span>Normal</span>
                <span>Faster</span>
              </div>
            </div>

            <div className="voice-slider-card">
              <div className="voice-label-row">
                <label htmlFor="voice-volume-range" className="form-label">
                  Volume
                </label>
                <span className="voice-value-pill">{volume}%</span>
              </div>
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
              <div className="voice-range-scale" aria-hidden="true">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
            </div>
          </div>
        </section>

        <div className="voice-preview-bar">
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
          <span className="voice-preview-hint">
            Previews using the default opening sentence with your current settings.
          </span>
        </div>

        <div className="form-actions voice-modal-footer">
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
