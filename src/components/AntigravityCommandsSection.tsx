import { useState, type FormEvent } from 'react';
import type { CompanionExtensionStatus } from '../../shared/companionApi';
import type {
  AntigravityCommandResource,
  AntigravityFolderResource,
  WorkspaceResourceInput
} from '../../shared/types';
import { validateResourceInput } from '../../shared/validation';
import { IconEdit, IconPlus, IconPuzzle, IconTerminal, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface AntigravityCommandsSectionProps {
  workspaceName: string;
  antigravityFolders: AntigravityFolderResource[];
  commands: AntigravityCommandResource[];
  companionStatus: CompanionExtensionStatus | null;
  companionBusy: boolean;
  companionNotice: string | null;
  companionError: string | null;
  onInstallCompanion?: () => Promise<void>;
  onUninstallCompanion?: () => Promise<void>;
  onDismissCompanionFeedback?: () => void;
  onAddCommand: (
    input: WorkspaceResourceInput
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdateCommand: (
    resourceId: string,
    input: WorkspaceResourceInput
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRemoveCommand: (command: AntigravityCommandResource) => Promise<void>;
  onPickFolder: () => Promise<string | null>;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (resourceId: string) => void;
}

export function AntigravityCommandsSection({
  workspaceName,
  antigravityFolders,
  commands,
  companionStatus,
  companionBusy,
  companionNotice,
  companionError,
  onInstallCompanion,
  onUninstallCompanion,
  onDismissCompanionFeedback,
  onAddCommand,
  onUpdateCommand,
  onRemoveCommand,
  onPickFolder,
  selectedIds,
  onToggleSelect
}: AntigravityCommandsSectionProps) {
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingCommandId, setEditingCommandId] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState<string>('');
  const [folderIdInput, setFolderIdInput] = useState<string>('');
  const [workingFolderInput, setWorkingFolderInput] = useState<string>('');
  const [commandInput, setCommandInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const folderById = new Map(antigravityFolders.map((folder) => [folder.id, folder]));
  const hasAntigravityFolders = antigravityFolders.length > 0;

  const openAddForm = () => {
    setEditingCommandId(null);
    setLabelInput('');
    setFolderIdInput(antigravityFolders.length === 1 ? antigravityFolders[0].id : '');
    setWorkingFolderInput('');
    setCommandInput('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (cmd: AntigravityCommandResource) => {
    setEditingCommandId(cmd.id);
    setLabelInput(cmd.label);
    setFolderIdInput(cmd.antigravityFolderId);
    setWorkingFolderInput(cmd.workingFolder);
    setCommandInput(cmd.command);
    setFormError(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setEditingCommandId(null);
    setLabelInput('');
    setFolderIdInput('');
    setWorkingFolderInput('');
    setCommandInput('');
    setFormError(null);
  };

  const handleBrowseWorkingFolder = async () => {
    setFormError(null);
    const selected = await onPickFolder();
    if (selected) {
      setWorkingFolderInput(selected);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const candidate: WorkspaceResourceInput = {
      type: 'antigravity_command',
      label: labelInput,
      antigravityFolderId: folderIdInput,
      workingFolder: workingFolderInput,
      command: commandInput
    };

    const validated = validateResourceInput(candidate, [], antigravityFolders);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    setSubmitting(true);
    const result = editingCommandId
      ? await onUpdateCommand(editingCommandId, validated.value)
      : await onAddCommand(validated.value);
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error);
      return;
    }

    closeForm();
  };

  return (
    <div className="panel-card">
      <div className="section-toolbar">
        <div>
          <h3 className="list-section-title">Antigravity Integrated-Terminal Commands</h3>
          <p className="section-subtitle">
            Runs each command in its own visible Antigravity IDE terminal tab without modifying
            project folders.
          </p>
        </div>

        {hasAntigravityFolders && (
          <button type="button" className="btn btn-secondary" onClick={openAddForm}>
            <IconPlus size={14} />
            Add Terminal Command
          </button>
        )}
      </div>

      {companionStatus && (
        <div className="companion-status-card" aria-label="Antigravity Companion Extension">
          <div className="companion-status-main">
            <div className="resource-row-top">
              <IconPuzzle size={15} />
              <span
                className={
                  companionStatus.installed
                    ? 'status-pill status-pill-success'
                    : 'status-pill status-pill-notice'
                }
              >
                {companionStatus.installed
                  ? 'Companion Extension Installed'
                  : 'Companion Extension Not Installed'}
              </span>
              <span className="form-hint">{companionStatus.extensionId}</span>
            </div>
            <p className="form-hint">
              {companionStatus.installed
                ? 'Active in your existing Antigravity IDE. Respects Workspace Trust and never modifies project folders.'
                : companionStatus.antigravityInstalled
                  ? 'Install the first-party companion extension to run commands inside Antigravity IDE terminals (no external shell fallback).'
                  : 'Antigravity IDE installation was not detected on this PC.'}
            </p>
          </div>

          <div className="row-actions">
            {companionStatus.installed ? (
              onUninstallCompanion && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void onUninstallCompanion()}
                  disabled={companionBusy}
                >
                  {companionBusy ? 'Uninstalling...' : 'Uninstall Extension'}
                </button>
              )
            ) : (
              onInstallCompanion &&
              companionStatus.antigravityInstalled && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void onInstallCompanion()}
                  disabled={companionBusy || !companionStatus.bundledVsixAvailable}
                >
                  {companionBusy ? 'Installing...' : 'Install Companion Extension'}
                </button>
              )
            )}
          </div>
        </div>
      )}

      {companionError && (
        <div className="notice-banner notice-banner-compact companion-feedback" role="alert">
          <p className="notice-banner-text">{companionError}</p>
          {onDismissCompanionFeedback && (
            <button
              type="button"
              className="btn-link"
              onClick={onDismissCompanionFeedback}
              aria-label="Dismiss companion notice"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {companionNotice && (
        <div className="success-banner companion-feedback" role="status">
          <span>{companionNotice}</span>
          {onDismissCompanionFeedback && (
            <button
              type="button"
              className="btn-link"
              onClick={onDismissCompanionFeedback}
              aria-label="Dismiss companion confirmation"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {!hasAntigravityFolders && (
        <div className="inline-empty-box" role="status">
          Add an Antigravity Project Folder in the Local Items tab for &ldquo;{workspaceName}
          &rdquo; first before adding integrated-terminal commands.
        </div>
      )}

      {hasAntigravityFolders &&
        (commands.length === 0 ? (
          <div className="inline-empty-box" role="status">
            No Antigravity integrated-terminal commands added to this workspace yet.
          </div>
        ) : (
          <ul
            className="resource-list"
            aria-label="Workspace Antigravity terminal commands"
          >
            {commands.map((cmd) => {
              const linkedFolder = folderById.get(cmd.antigravityFolderId);
              const isChecked = selectedIds ? selectedIds.has(cmd.id) : false;
              return (
                <li
                  key={cmd.id}
                  className={isChecked ? 'resource-row resource-row-selected' : 'resource-row'}
                >
                  <div className="resource-row-leading">
                    {onToggleSelect && (
                      <input
                        type="checkbox"
                        className="resource-select-checkbox"
                        checked={isChecked}
                        onChange={() => onToggleSelect(cmd.id)}
                        aria-label={`Select ${cmd.label} for Open Selected`}
                      />
                    )}
                    <div className="resource-type-icon resource-type-icon-accent">
                      <IconTerminal size={16} />
                    </div>
                    <div className="resource-row-content">
                      <div className="resource-row-top">
                        <span className="resource-primary-title">{cmd.label}</span>
                        <span className="meta-pill meta-pill-accent">Antigravity Terminal</span>
                        <span className="meta-pill">
                          Project:{' '}
                          {linkedFolder
                            ? (linkedFolder.label ?? linkedFolder.path)
                            : cmd.antigravityFolderId}
                        </span>
                      </div>
                      <div className="command-code-line">
                        <code title={cmd.command}>{cmd.command}</code>
                      </div>
                      <div
                        className="resource-path-line"
                        title={cmd.workingFolder}
                      >
                        Working folder: {cmd.workingFolder}
                      </div>
                    </div>
                  </div>

                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => openEditForm(cmd)}
                    >
                      <IconEdit size={13} />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn btn-caution btn-sm"
                      onClick={() => {
                        if (editingCommandId === cmd.id) {
                          closeForm();
                        }
                        void onRemoveCommand(cmd);
                      }}
                    >
                      <IconTrash size={13} />
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ))}

      {isFormOpen && hasAntigravityFolders && (
        <ModalDialog
          title={editingCommandId ? 'Edit Terminal Command' : 'Add Antigravity Terminal Command'}
          badge="Antigravity Integrated Terminal"
          onClose={closeForm}
          disableClose={submitting}
        >
          <form className="form-card" onSubmit={handleSubmit} noValidate>
            {formError && (
              <div className="notice-banner notice-banner-compact" role="alert">
                <p className="notice-banner-text">{formError}</p>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="agy-cmd-label" className="form-label">
                Command label
              </label>
              <input
                id="agy-cmd-label"
                name="commandLabel"
                type="text"
                className="form-input"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Name for this integrated terminal tab"
                autoComplete="off"
                required
              />
            </div>

            <div className="form-field">
              <label htmlFor="agy-cmd-project" className="form-label">
                Associated Antigravity project folder
              </label>
              <select
                id="agy-cmd-project"
                name="antigravityFolderId"
                className="form-input"
                value={folderIdInput}
                onChange={(e) => setFolderIdInput(e.target.value)}
                required
              >
                <option value="">-- Select an Antigravity project folder --</option>
                {antigravityFolders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.label ? `${folder.label} (${folder.path})` : folder.path}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="agy-cmd-cwd" className="form-label">
                Working folder
              </label>
              <div className="input-with-button">
                <input
                  id="agy-cmd-cwd"
                  name="workingFolder"
                  type="text"
                  className="form-input"
                  value={workingFolderInput}
                  onChange={(e) => setWorkingFolderInput(e.target.value)}
                  placeholder="Select the working folder for this command"
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleBrowseWorkingFolder()}
                >
                  Browse Folder...
                </button>
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="agy-cmd-text" className="form-label">
                Command
              </label>
              <input
                id="agy-cmd-text"
                name="commandString"
                type="text"
                className="form-input"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                placeholder="Enter the command to execute in this integrated terminal"
                autoComplete="off"
                required
              />
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={closeForm}
                disabled={submitting}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting
                  ? 'Saving...'
                  : editingCommandId
                    ? 'Save Command Changes'
                    : 'Save Command'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
