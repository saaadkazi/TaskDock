import { useEffect, useState, type FormEvent } from 'react';
import type { UserVoiceSettings, WorkspaceVoiceSettings } from '../../shared/types';
import {
  DAVID_ONECORE_PROVIDER,
  DAVID_ONECORE_UNAVAILABLE_MESSAGE,
  DAVID_ONECORE_VOICE_ID,
  DEFAULT_VOICE_FAILURE_LINE,
  DEFAULT_VOICE_OPENING_LINE,
  DEFAULT_VOICE_READY_LINE,
  isAllowedTaskDockVoice,
  substituteVoiceTokens,
  type LocalVoiceInfo
} from '../../shared/voice';
import type { VoiceApi } from '../../shared/voiceApi';
import { IconVolume } from './Icons';

interface WorkspaceVoiceSectionProps {
  workspaceId: string;
  workspaceName: string;
  workspaceVoice?: WorkspaceVoiceSettings;
  userVoiceSettings?: UserVoiceSettings;
  availableVoices: LocalVoiceInfo[];
  voicesLoaded: boolean;
  voiceApi?: VoiceApi;
  onSaved: (voice: WorkspaceVoiceSettings | undefined) => void;
  onOpenVoiceSettings?: () => void;
}

type LineKey = 'openingLine' | 'readyLine' | 'failureLine';

export function WorkspaceVoiceSection({
  workspaceId,
  workspaceName,
  workspaceVoice,
  userVoiceSettings,
  availableVoices,
  voicesLoaded,
  voiceApi,
  onSaved,
  onOpenVoiceSettings
}: WorkspaceVoiceSectionProps) {
  const [enabled, setEnabled] = useState<boolean>(workspaceVoice?.enabled === true);
  const [openingLine, setOpeningLine] = useState<string>(workspaceVoice?.openingLine ?? '');
  const [readyLine, setReadyLine] = useState<string>(workspaceVoice?.readyLine ?? '');
  const [failureLine, setFailureLine] = useState<string>(workspaceVoice?.failureLine ?? '');
  const [saving, setSaving] = useState<boolean>(false);
  const [previewingLine, setPreviewingLine] = useState<LineKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const voiceEnabled = workspaceVoice?.enabled === true;
  const voiceOpening = workspaceVoice?.openingLine ?? '';
  const voiceReady = workspaceVoice?.readyLine ?? '';
  const voiceFailure = workspaceVoice?.failureLine ?? '';

  useEffect(() => {
    setEnabled(voiceEnabled);
    setOpeningLine(voiceOpening);
    setReadyLine(voiceReady);
    setFailureLine(voiceFailure);
  }, [workspaceId, voiceEnabled, voiceOpening, voiceReady, voiceFailure]);

  useEffect(() => {
    setError(null);
    setStatusMessage(null);
    setPreviewingLine(null);
  }, [workspaceId]);

  const tokenValues = {
    name: userVoiceSettings?.preferredName ?? '',
    workspaceName
  };

  const resolvedPreviewText = (key: LineKey): string => {
    const raw =
      key === 'openingLine'
        ? openingLine.trim() || DEFAULT_VOICE_OPENING_LINE
        : key === 'readyLine'
          ? readyLine.trim() || DEFAULT_VOICE_READY_LINE
          : failureLine.trim() || DEFAULT_VOICE_FAILURE_LINE;
    return substituteVoiceTokens(raw, tokenValues);
  };

  const davidUnavailable = voicesLoaded && !availableVoices.some(isAllowedTaskDockVoice);

  const handlePreview = async (key: LineKey) => {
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

    setPreviewingLine(key);
    try {
      const res = await voiceApi.preview(resolvedPreviewText(key), {
        voiceId: DAVID_ONECORE_VOICE_ID,
        ...(userVoiceSettings?.rate !== undefined ? { rate: userVoiceSettings.rate } : {}),
        ...(userVoiceSettings?.volume !== undefined ? { volume: userVoiceSettings.volume } : {})
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      if (
        !res.value.cancelled &&
        (res.value.playbackCompleted !== true ||
          res.value.fallbackUsed ||
          (res.value.provider && res.value.provider !== DAVID_ONECORE_PROVIDER))
      ) {
        setError(
          res.value.error ||
            (res.value.fallbackUsed
              ? DAVID_ONECORE_UNAVAILABLE_MESSAGE
              : 'Audio playback could not be confirmed on your Windows output device.')
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview announcement.');
    } finally {
      setPreviewingLine(null);
    }
  };

  const handleStopPreview = () => {
    if (!voiceApi) return;
    void voiceApi.cancel();
    setPreviewingLine(null);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setStatusMessage(null);
    if (!voiceApi) {
      setError('Local voice settings storage is unavailable in this environment.');
      return;
    }

    const payload: WorkspaceVoiceSettings = {
      enabled,
      ...(openingLine.trim() ? { openingLine: openingLine.trim() } : {}),
      ...(readyLine.trim() ? { readyLine: readyLine.trim() } : {}),
      ...(failureLine.trim() ? { failureLine: failureLine.trim() } : {})
    };

    setSaving(true);
    try {
      const res = await voiceApi.setWorkspaceVoice(workspaceId, payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onSaved(res.value);
      setStatusMessage(`Saved voice announcement settings for "${workspaceName}".`);
    } finally {
      setSaving(false);
    }
  };

  const handleResetAll = () => {
    setOpeningLine('');
    setReadyLine('');
    setFailureLine('');
    setStatusMessage('Reset announcement fields to defaults. Save to apply.');
  };

  const missingPreferredName = !userVoiceSettings?.preferredName?.trim();

  const lines: Array<{
    key: LineKey;
    stepLabel: string;
    toneClass: string;
    label: string;
    value: string;
    setValue: (v: string) => void;
    defaultText: string;
    hint: string;
  }> = [
    {
      key: 'openingLine',
      stepLabel: 'Opening',
      toneClass: 'voice-line-card-opening',
      label: 'Opening sentence',
      value: openingLine,
      setValue: setOpeningLine,
      defaultText: DEFAULT_VOICE_OPENING_LINE,
      hint: 'Spoken immediately and non-blockingly when this workspace starts.'
    },
    {
      key: 'readyLine',
      stepLabel: 'Ready',
      toneClass: 'voice-line-card-ready',
      label: 'Ready sentence',
      value: readyLine,
      setValue: setReadyLine,
      defaultText: DEFAULT_VOICE_READY_LINE,
      hint: 'Spoken after opening finishes, non-terminal tools dispatch, and a 1,500 ms pause (independent of Antigravity terminal acknowledgement).'
    },
    {
      key: 'failureLine',
      stepLabel: 'Fallback',
      toneClass: 'voice-line-card-failure',
      label: 'Non-terminal failure sentence',
      value: failureLine,
      setValue: setFailureLine,
      defaultText: DEFAULT_VOICE_FAILURE_LINE,
      hint: 'Spoken instead of the ready sentence only if a non-terminal launch action fails.'
    }
  ];

  return (
    <div className="panel-card voice-section-panel">
      <div className="section-toolbar voice-section-header">
        <div className="voice-section-heading">
          <h3 className="list-section-title">Voice Announcements (Local)</h3>
          <p className="section-subtitle">
            Optional local Windows speech announcements for &ldquo;{workspaceName}&rdquo;. Speech
            errors never block or fail workspace launches.
          </p>
        </div>

        {onOpenVoiceSettings && (
          <button
            type="button"
            className="btn btn-secondary btn-sm voice-global-settings-btn"
            onClick={onOpenVoiceSettings}
          >
            <IconVolume size={14} />
            <span>Global Voice Settings</span>
          </button>
        )}
      </div>

      {davidUnavailable && (
        <div className="notice-banner notice-banner-compact voice-section-banner" role="status">
          <p className="notice-banner-text">{DAVID_ONECORE_UNAVAILABLE_MESSAGE}</p>
        </div>
      )}

      {missingPreferredName && (
        <div className="voice-info-strip" role="status">
          <span>
            No preferred spoken name is set yet. New workspaces default Voice Announcements ON once
            you set your preferred name in Global Voice Settings.
          </span>
          {onOpenVoiceSettings && (
            <button type="button" className="btn-link" onClick={onOpenVoiceSettings}>
              Set name
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="notice-banner notice-banner-compact voice-section-banner" role="alert">
          <p className="notice-banner-text">{error}</p>
        </div>
      )}

      {statusMessage && (
        <div className="success-banner voice-section-banner" role="status">
          <span>{statusMessage}</span>
        </div>
      )}

      <form className="voice-section-form" onSubmit={handleSave} noValidate>
        <label
          className={
            enabled
              ? 'voice-toggle-row voice-master-toggle voice-master-toggle-on'
              : 'voice-toggle-row voice-master-toggle'
          }
        >
          <input
            type="checkbox"
            className="resource-select-checkbox voice-toggle-checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span className="voice-toggle-body">
            <span className="voice-toggle-title-row">
              <strong>Enable voice announcements for this workspace</strong>
              <span className="voice-toggle-desc">
                Keep &ldquo;{workspaceName}&rdquo; silent when turned off.
              </span>
            </span>
          </span>
          <span
            className={
              enabled
                ? 'voice-state-pill voice-state-pill-on'
                : 'voice-state-pill voice-state-pill-off'
            }
            aria-hidden="true"
          >
            {enabled ? 'On' : 'Off'}
          </span>
        </label>

        <p className="voice-token-hint">
          Tokens: <code>{'{name}'}</code> and <code>{'{workspaceName}'}</code>. Leave a field blank
          to use its default sentence.
        </p>

        <div className="voice-lines-stack">
          {lines.map((item) => {
            const previewText = resolvedPreviewText(item.key);
            return (
              <article key={item.key} className={`voice-line-card ${item.toneClass}`}>
                <div className="voice-line-card-header">
                  <div className="voice-line-heading">
                    <span className="voice-step-tag" aria-hidden="true">
                      {item.stepLabel}
                    </span>
                    <label
                      htmlFor={`ws-voice-${item.key}`}
                      className="form-label voice-line-label"
                    >
                      {item.label}
                    </label>
                  </div>
                  {item.value.trim().length > 0 && (
                    <button
                      type="button"
                      className="btn-link"
                      onClick={() => item.setValue('')}
                    >
                      Reset to default
                    </button>
                  )}
                </div>

                <div className="voice-line-input-row">
                  <input
                    id={`ws-voice-${item.key}`}
                    type="text"
                    className="form-input"
                    value={item.value}
                    onChange={(e) => item.setValue(e.target.value)}
                    placeholder={item.defaultText}
                    autoComplete="off"
                  />
                  {previewingLine === item.key ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm voice-line-preview-btn"
                      onClick={handleStopPreview}
                    >
                      Stop
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm voice-line-preview-btn"
                      onClick={() => void handlePreview(item.key)}
                      disabled={!voiceApi}
                    >
                      <IconVolume size={13} />
                      <span>Preview</span>
                    </button>
                  )}
                </div>

                <div className="voice-resolved-preview" title={previewText}>
                  <span className="voice-resolved-label">Will speak:</span>{' '}
                  <span className="voice-resolved-text">{previewText}</span>
                </div>
                <span className="voice-line-helper">{item.hint}</span>
              </article>
            );
          })}
        </div>

        <div className="voice-section-footer">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={handleResetAll}
            disabled={saving || (!openingLine && !readyLine && !failureLine)}
          >
            Reset All to Defaults
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving || !voiceApi}>
            {saving ? 'Saving...' : 'Save Voice Settings'}
          </button>
        </div>
      </form>
    </div>
  );
}
