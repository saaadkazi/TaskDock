import { useState, type FormEvent } from 'react';
import type { AccountSummary } from '../../shared/accountsApi';
import type { BrowserLinkResource, WorkspaceResourceInput } from '../../shared/types';
import { validateResourceInput } from '../../shared/validation';
import { IconEdit, IconGlobe, IconPlus, IconTrash } from './Icons';
import { ModalDialog } from './ModalDialog';

interface BrowserLinksSectionProps {
  workspaceName: string;
  links: BrowserLinkResource[];
  accounts: AccountSummary[];
  accountsLoaded: boolean;
  onAddLink: (input: WorkspaceResourceInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  onUpdateLink: (
    resourceId: string,
    input: WorkspaceResourceInput
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onRemoveLink: (resource: BrowserLinkResource) => Promise<void>;
  onNavigateToAccounts?: () => void;
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (resourceId: string) => void;
}

function getLinkPrimaryTitle(link: BrowserLinkResource): string {
  if (link.label && link.label.trim().length > 0) {
    return link.label.trim();
  }
  try {
    const parsed = new URL(link.url);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return link.url;
  }
}

export function BrowserLinksSection({
  workspaceName,
  links,
  accounts,
  accountsLoaded,
  onAddLink,
  onUpdateLink,
  onRemoveLink,
  onNavigateToAccounts,
  selectedIds,
  onToggleSelect
}: BrowserLinksSectionProps) {
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState<string>('');
  const [labelInput, setLabelInput] = useState<string>('');
  const [accountIdInput, setAccountIdInput] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const accountById = new Map(accounts.map((acc) => [acc.id, acc]));
  const hasAccounts = accounts.length > 0;

  const openAddForm = () => {
    setEditingLinkId(null);
    setUrlInput('');
    setLabelInput('');
    setAccountIdInput('');
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (link: BrowserLinkResource) => {
    setEditingLinkId(link.id);
    setUrlInput(link.url);
    setLabelInput(link.label ?? '');
    setAccountIdInput(link.accountId);
    setFormError(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setEditingLinkId(null);
    setUrlInput('');
    setLabelInput('');
    setAccountIdInput('');
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const candidate: WorkspaceResourceInput = {
      type: 'browser_link',
      url: urlInput,
      accountId: accountIdInput,
      label: labelInput.trim() ? labelInput : undefined
    };

    const validated = validateResourceInput(candidate, accounts);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    setSubmitting(true);
    const result = editingLinkId
      ? await onUpdateLink(editingLinkId, validated.value)
      : await onAddLink(validated.value);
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
          <h3 className="list-section-title">Browser Links (Chrome)</h3>
          <p className="section-subtitle">
            Every saved link opens in its assigned Google Chrome profile session.
          </p>
        </div>

        {hasAccounts && (
          <button type="button" className="btn btn-secondary" onClick={openAddForm}>
            <IconPlus size={14} />
            Add Browser Link
          </button>
        )}
      </div>

      {accountsLoaded && !hasAccounts && (
        <div className="notice-banner" role="status">
          <div className="notice-banner-content">
            <strong className="notice-banner-title">Account setup required first</strong>
            <p className="notice-banner-text">
              Add at least one Gmail/account-to-Chrome-profile mapping in Account Setup before
              adding browser links to &ldquo;{workspaceName}&rdquo;. TaskDock requires an assigned
              account/profile for every browser link and never silently falls back to Chrome&apos;s
              default profile.
            </p>
            {onNavigateToAccounts && (
              <div className="form-actions form-actions-start">
                <button type="button" className="btn btn-primary" onClick={onNavigateToAccounts}>
                  Go to Account Setup
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {links.length === 0 ? (
        hasAccounts ? (
          <div className="inline-empty-box" role="status">
            No browser links added to this workspace yet.
          </div>
        ) : null
      ) : (
        <ul className="resource-list" aria-label="Workspace browser links">
          {links.map((link) => {
            const assignedAccount = accountById.get(link.accountId);
            const isChecked = selectedIds ? selectedIds.has(link.id) : false;
            return (
              <li
                key={link.id}
                className={isChecked ? 'resource-row resource-row-selected' : 'resource-row'}
              >
                <div className="resource-row-leading">
                  {onToggleSelect && (
                    <input
                      type="checkbox"
                      className="resource-select-checkbox"
                      checked={isChecked}
                      onChange={() => onToggleSelect(link.id)}
                      aria-label={`Select ${link.label ?? link.url} for Open Selected`}
                    />
                  )}
                  <div className="resource-type-icon">
                    <IconGlobe size={16} />
                  </div>
                  <div className="resource-row-content">
                    <div className="resource-row-top">
                      <span className="resource-primary-title">{getLinkPrimaryTitle(link)}</span>
                      <span className="meta-pill">Browser Link</span>
                      <span className="meta-pill meta-pill-accent">
                        {assignedAccount
                          ? `${assignedAccount.label} (${assignedAccount.chromeProfileDirectory})`
                          : `Unresolved account (${link.accountId})`}
                      </span>
                    </div>
                    <div className="resource-path-line" title={link.url}>
                      {link.url}
                    </div>
                  </div>
                </div>

                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => openEditForm(link)}
                    disabled={!hasAccounts}
                  >
                    <IconEdit size={13} />
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-caution btn-sm"
                    onClick={() => {
                      if (editingLinkId === link.id) {
                        closeForm();
                      }
                      void onRemoveLink(link);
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
      )}

      {isFormOpen && hasAccounts && (
        <ModalDialog
          title={editingLinkId ? 'Edit Browser Link' : 'Add Browser Link'}
          badge="Assigned Chrome Profile Required"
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
              <label htmlFor="browser-link-url" className="form-label">
                Browser URL
              </label>
              <input
                id="browser-link-url"
                name="browserUrl"
                type="text"
                className="form-input"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste full web link URL"
                autoComplete="off"
                required
              />
            </div>

            <div className="form-field">
              <label htmlFor="browser-link-account" className="form-label">
                Assigned account / Chrome profile
              </label>
              <select
                id="browser-link-account"
                name="accountId"
                className="form-input"
                value={accountIdInput}
                onChange={(e) => setAccountIdInput(e.target.value)}
                required
              >
                <option value="">-- Select a configured account / Chrome profile --</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.label} ({acc.chromeProfileDirectory})
                  </option>
                ))}
              </select>
              <span className="form-hint">
                Required for every link, including links that do not require sign-in.
              </span>
            </div>

            <div className="form-field">
              <label htmlFor="browser-link-label" className="form-label">
                Display label (optional)
              </label>
              <input
                id="browser-link-label"
                name="browserLinkLabel"
                type="text"
                className="form-input"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Optional friendly label for this link"
                autoComplete="off"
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
                {submitting ? 'Saving...' : editingLinkId ? 'Save Link Changes' : 'Save Link'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </div>
  );
}
