import { useState, type FormEvent } from 'react';
import type { WordTemplateConfig, WordTemplateNamingMode } from '../../shared/types';
import { validateCustomWordOutputName, validateWordTemplate } from '../../shared/validation';
import { IconEdit, IconPlus, IconTrash, IconWordDoc } from './Icons';
import { ModalDialog } from './ModalDialog';

interface WordTemplateSectionProps {
  wordTemplate: WordTemplateConfig | null;
  onSaveTemplate: (
    template: WordTemplateConfig
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRemoveTemplate: () => Promise<void>;
  onPickDocxFile: () => Promise<string | null>;
  onPickFolder: () => Promise<string | null>;
  isSelected?: boolean;
  onToggleSelect?: () => void;
}

function getFileBasename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  return lastSlash >= 0 ? normalized.slice(lastSlash + 1) : normalized;
}

export function WordTemplateSection({
  wordTemplate,
  onSaveTemplate,
  onRemoveTemplate,
  onPickDocxFile,
  onPickFolder,
  isSelected = false,
  onToggleSelect
}: WordTemplateSectionProps) {
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [masterPathInput, setMasterPathInput] = useState<string>('');
  const [destinationFolderInput, setDestinationFolderInput] = useState<string>('');
  const [namingMode, setNamingMode] = useState<WordTemplateNamingMode>('template_filename');
  const [customOutputNameInput, setCustomOutputNameInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const openAddForm = () => {
    setMasterPathInput('');
    setDestinationFolderInput('');
    setNamingMode('template_filename');
    setCustomOutputNameInput('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (existing: WordTemplateConfig) => {
    setMasterPathInput(existing.masterPath);
    setDestinationFolderInput(existing.destinationFolder);
    setNamingMode(existing.namingMode);
    setCustomOutputNameInput(existing.customOutputName ?? '');
    setFormError(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setFormError(null);
  };

  const handleBrowseMaster = async () => {
    setFormError(null);
    const selected = await onPickDocxFile();
    if (selected) {
      setMasterPathInput(selected);
    }
  };

  const handleBrowseDestination = async () => {
    setFormError(null);
    const selected = await onPickFolder();
    if (selected) {
      setDestinationFolderInput(selected);
    }
  };

  // Live validation feedback for custom output name without mutating what the user typed
  const liveCustomValidation =
    namingMode === 'custom' && customOutputNameInput.length > 0
      ? validateCustomWordOutputName(customOutputNameInput)
      : null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const candidate: WordTemplateConfig = {
      masterPath: masterPathInput,
      destinationFolder: destinationFolderInput,
      namingMode,
      ...(namingMode === 'custom' ? { customOutputName: customOutputNameInput } : {})
    };

    const validated = validateWordTemplate(candidate);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    if (!validated.value) {
      return;
    }

    setSubmitting(true);
    const result = await onSaveTemplate(validated.value);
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
          <h3 className="list-section-title">Optional Word Template (.docx)</h3>
          <p className="section-subtitle">
            At most one master .docx per workspace. Master stays unchanged; existing outputs are
            never overwritten.
          </p>
        </div>

        {!wordTemplate && (
          <button type="button" className="btn btn-secondary" onClick={openAddForm}>
            <IconPlus size={14} />
            Add Word Template
          </button>
        )}
      </div>

      {!wordTemplate && (
        <div className="inline-empty-box" role="status">
          No Word template configured for this workspace. Workspaces without a template will not
          create a Word document.
        </div>
      )}

      {wordTemplate && (
        <div
          className={
            isSelected
              ? 'resource-row word-template-summary resource-row-selected'
              : 'resource-row word-template-summary'
          }
        >
          <div className="resource-row-leading resource-row-leading-top">
            {onToggleSelect && (
              <input
                type="checkbox"
                className="resource-select-checkbox"
                checked={isSelected}
                onChange={onToggleSelect}
                aria-label="Select Word template for Open Selected"
              />
            )}
            <div className="resource-type-icon resource-type-icon-accent">
              <IconWordDoc size={16} />
            </div>
            <div className="resource-row-content">
              <div className="resource-row-top">
                <span className="resource-primary-title">
                  {wordTemplate.namingMode === 'custom'
                    ? wordTemplate.customOutputName
                    : getFileBasename(wordTemplate.masterPath)}
                </span>
                <span className="meta-pill meta-pill-accent">Optional Word Template (.docx)</span>
              </div>

              <dl className="template-details">
                <div className="template-detail-row">
                  <dt>Master template:</dt>
                  <dd className="resource-path-text">{wordTemplate.masterPath}</dd>
                </div>
                <div className="template-detail-row">
                  <dt>Destination folder:</dt>
                  <dd className="resource-path-text">{wordTemplate.destinationFolder}</dd>
                </div>
                <div className="template-detail-row">
                  <dt>Output filename:</dt>
                  <dd className="template-detail-value">
                    {wordTemplate.namingMode === 'custom'
                      ? `Custom name (${wordTemplate.customOutputName})`
                      : `Use template filename (${getFileBasename(wordTemplate.masterPath)})`}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="row-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => openEditForm(wordTemplate)}
            >
              <IconEdit size={13} />
              Edit Template
            </button>
            <button
              type="button"
              className="btn btn-caution btn-sm"
              onClick={() => void onRemoveTemplate()}
            >
              <IconTrash size={13} />
              Remove Template
            </button>
          </div>
        </div>
      )}

      {isFormOpen && (
        <ModalDialog
          title={wordTemplate ? 'Edit Word Template' : 'Configure Optional Word Template'}
          badge="Master .docx stays unchanged"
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
              <label htmlFor="word-master-path" className="form-label">
                Master .docx template file
              </label>
              <div className="input-with-button">
                <input
                  id="word-master-path"
                  name="masterPath"
                  type="text"
                  className="form-input"
                  value={masterPathInput}
                  onChange={(e) => setMasterPathInput(e.target.value)}
                  placeholder="Select or enter a master .docx file path"
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleBrowseMaster()}
                >
                  Browse .docx...
                </button>
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="word-destination-folder" className="form-label">
                Destination folder
              </label>
              <div className="input-with-button">
                <input
                  id="word-destination-folder"
                  name="destinationFolder"
                  type="text"
                  className="form-input"
                  value={destinationFolderInput}
                  onChange={(e) => setDestinationFolderInput(e.target.value)}
                  placeholder="Select or enter the destination folder for generated .docx files"
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleBrowseDestination()}
                >
                  Browse Folder...
                </button>
              </div>
            </div>

            <fieldset className="radio-fieldset">
              <legend className="form-label">Generated document naming preference</legend>
              <div className="radio-group">
                <label className="radio-option">
                  <input
                    type="radio"
                    name="wordNamingMode"
                    value="template_filename"
                    checked={namingMode === 'template_filename'}
                    onChange={() => {
                      setNamingMode('template_filename');
                      setFormError(null);
                    }}
                  />
                  <span>Use template filename</span>
                </label>

                <label className="radio-option">
                  <input
                    type="radio"
                    name="wordNamingMode"
                    value="custom"
                    checked={namingMode === 'custom'}
                    onChange={() => {
                      setNamingMode('custom');
                      setFormError(null);
                    }}
                  />
                  <span>Custom output name</span>
                </label>
              </div>
            </fieldset>

            {namingMode === 'custom' && (
              <div className="form-field">
                <label htmlFor="word-custom-name" className="form-label">
                  Custom output name
                </label>
                <input
                  id="word-custom-name"
                  name="customOutputName"
                  type="text"
                  className="form-input"
                  value={customOutputNameInput}
                  onChange={(e) => {
                    setCustomOutputNameInput(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="Enter desired output filename (.docx added automatically if omitted)"
                  autoComplete="off"
                  required
                />
                {liveCustomValidation && liveCustomValidation.ok && (
                  <span className="form-hint" role="status">
                    Output filename will be saved as: <strong>{liveCustomValidation.value}</strong>
                  </span>
                )}
                {liveCustomValidation && !liveCustomValidation.ok && !formError && (
                  <div className="notice-banner notice-banner-compact" role="alert">
                    <p className="notice-banner-text">{liveCustomValidation.error}</p>
                  </div>
                )}
              </div>
            )}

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
                {submitting ? 'Saving...' : 'Save Word Template'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
