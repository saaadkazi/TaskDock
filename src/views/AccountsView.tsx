import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { AccountSummary, AccountsApi } from '../../shared/accountsApi';
import type { AccountReference } from '../../shared/types';
import { validateAccountInput, validateChromeProfileDirectory } from '../../shared/validation';
import { IconEdit, IconExternalWindow, IconPlus, IconTrash, IconUser } from '../components/Icons';
import { ModalDialog } from '../components/ModalDialog';

interface AccountsViewProps {
  accountsApi?: AccountsApi;
  onAccountsChanged?: () => void;
}

interface DeletionBlockNotice {
  accountLabel: string;
  message: string;
  references: AccountReference[];
}

export function AccountsView({ accountsApi, onAccountsChanged }: AccountsViewProps) {
  const api = accountsApi ?? window.taskDock?.accounts;

  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(api));
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState<string>('');
  const [profileInput, setProfileInput] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [testingProfileTarget, setTestingProfileTarget] = useState<string | null>(null);
  const [formTestSuccess, setFormTestSuccess] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [deletionBlock, setDeletionBlock] = useState<DeletionBlockNotice | null>(null);

  const loadAccounts = useCallback(async () => {
    if (!api) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const result = await api.list();
    if (result.ok) {
      setAccounts(result.value);
    } else {
      setLoadError(result.error);
    }
    setLoading(false);
  }, [api]);

  useEffect(() => {
    void loadAccounts();
  }, [loadAccounts]);

  const openAddForm = () => {
    setEditingAccountId(null);
    setLabelInput('');
    setProfileInput('');
    setFormError(null);
    setFormTestSuccess(null);
    setActionError(null);
    setSuccessMessage(null);
    setDeletionBlock(null);
    setIsFormOpen(true);
  };

  const openEditForm = (account: AccountSummary) => {
    setEditingAccountId(account.id);
    setLabelInput(account.label);
    setProfileInput(account.chromeProfileDirectory);
    setFormError(null);
    setFormTestSuccess(null);
    setActionError(null);
    setSuccessMessage(null);
    setDeletionBlock(null);
    setIsFormOpen(true);
  };

  const closeForm = () => {
    setIsFormOpen(false);
    setEditingAccountId(null);
    setLabelInput('');
    setProfileInput('');
    setFormError(null);
    setFormTestSuccess(null);
  };

  const handleTestFormProfile = async () => {
    setFormError(null);
    setFormTestSuccess(null);

    const validated = validateChromeProfileDirectory(profileInput);
    if (!validated.ok) {
      setFormError(validated.error);
      return;
    }

    if (!api) {
      setFormError('Chrome profile testing is unavailable in this environment.');
      return;
    }

    setTestingProfileTarget('form');
    try {
      const result = await api.testProfile(validated.value);
      if (!result.ok) {
        setFormError(result.error);
        return;
      }
      setFormTestSuccess(result.value.message);
    } catch (err) {
      setFormError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'Failed to test Chrome profile.'
      );
    } finally {
      setTestingProfileTarget(null);
    }
  };

  const handleTestSavedAccountProfile = async (account: AccountSummary) => {
    setActionError(null);
    setSuccessMessage(null);
    setDeletionBlock(null);

    if (!api) {
      setActionError('Chrome profile testing is unavailable in this environment.');
      return;
    }

    setTestingProfileTarget(account.id);
    try {
      const result = await api.testProfile(account.chromeProfileDirectory);
      if (!result.ok) {
        setActionError(result.error);
        return;
      }
      setSuccessMessage(`${account.label}: ${result.value.message}`);
    } catch (err) {
      setActionError(
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : 'Failed to test Chrome profile.'
      );
    } finally {
      setTestingProfileTarget(null);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setSuccessMessage(null);
    setDeletionBlock(null);

    const validation = validateAccountInput({
      label: labelInput,
      chromeProfileDirectory: profileInput
    });
    if (!validation.ok) {
      setFormError(validation.error);
      return;
    }

    if (!api) {
      setFormError('Local desktop storage is unavailable in this environment.');
      return;
    }

    setSubmitting(true);
    const result = editingAccountId
      ? await api.update(editingAccountId, validation.value)
      : await api.add(validation.value);
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.error);
      return;
    }

    const actionWord = editingAccountId ? 'Updated' : 'Added';
    closeForm();
    setSuccessMessage(
      `${actionWord} "${result.value.label}" mapped to Chrome profile "${result.value.chromeProfileDirectory}".`
    );
    await loadAccounts();
    onAccountsChanged?.();
  };

  const handleDelete = async (account: AccountSummary) => {
    setFormError(null);
    setSuccessMessage(null);
    setDeletionBlock(null);

    if (!api) {
      setLoadError('Local desktop storage is unavailable in this environment.');
      return;
    }

    const result = await api.delete(account.id);
    if (!result.ok) {
      setDeletionBlock({
        accountLabel: account.label,
        message: result.error,
        references: result.references
      });
      return;
    }

    if (editingAccountId === account.id) {
      closeForm();
    }
    setSuccessMessage(`Removed account "${account.label}".`);
    await loadAccounts();
    onAccountsChanged?.();
  };

  return (
    <section aria-labelledby="accounts-heading" className="view-shell">
      <header className="view-header">
        <div className="view-header-inner">
          <div>
            <h1 id="accounts-heading" className="view-title">
              Account Setup
            </h1>
            <p className="view-description">
              Map Gmail addresses or account labels to existing Google Chrome profiles using their
              existing sessions (no passwords stored).
            </p>
          </div>

          <button type="button" className="btn btn-primary" onClick={openAddForm}>
            <IconPlus size={14} />
            Add Account
          </button>
        </div>
      </header>

      <div className="view-scroll-body">
        <div className="view-body-inner view-body-inner-narrow">
          <details className="help-disclosure">
            <summary>
              <span>Manual Chrome profile mapping</span>
              <span className="help-disclosure-hint">How to find a profile folder name</span>
            </summary>
            <p className="help-disclosure-body info-card-text">
              Enter your Gmail address or preferred account label, then enter the existing Chrome
              profile folder name (such as <code>Default</code> or <code>Profile 1</code>). To find
              a profile folder name in Chrome, open <code>chrome://version</code> in that profile
              window and copy the last folder name shown in <strong>Profile Path</strong>. TaskDock
              uses Chrome&apos;s existing login session and never asks for or stores passwords.
            </p>
          </details>

          {loadError && (
            <div className="notice-banner" role="alert">
              <div className="notice-banner-content">
                <strong className="notice-banner-title">Unable to load saved accounts</strong>
                <p className="notice-banner-text">{loadError}</p>
              </div>
            </div>
          )}

          {actionError && (
            <div className="notice-banner" role="alert">
              <div className="notice-banner-content">
                <strong className="notice-banner-title">Chrome profile test could not open</strong>
                <p className="notice-banner-text">{actionError}</p>
              </div>
              <button
                type="button"
                className="btn-link"
                onClick={() => setActionError(null)}
                aria-label="Dismiss profile test notice"
              >
                Dismiss
              </button>
            </div>
          )}

          {successMessage && (
            <div className="success-banner" role="status">
              <span>{successMessage}</span>
              <button
                type="button"
                className="btn-link"
                onClick={() => setSuccessMessage(null)}
                aria-label="Dismiss confirmation"
              >
                Dismiss
              </button>
            </div>
          )}

          {deletionBlock && (
            <div className="notice-banner" role="alert">
              <div className="notice-banner-content">
                <strong className="notice-banner-title">
                  Cannot delete &ldquo;{deletionBlock.accountLabel}&rdquo;
                </strong>
                <p className="notice-banner-text">{deletionBlock.message}</p>
                {deletionBlock.references.length > 0 && (
                  <ul className="reference-list">
                    {deletionBlock.references.map((ref) => (
                      <li key={`${ref.workspaceId}-${ref.resourceId}`}>
                        <strong>{ref.workspaceName}</strong> —{' '}
                        {ref.label ? `${ref.label} (${ref.url})` : ref.url}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <button
                type="button"
                className="btn-link"
                onClick={() => setDeletionBlock(null)}
                aria-label="Dismiss deletion notice"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading ? (
            <div className="empty-state-card" role="status">
              <p className="empty-state-text">Loading saved accounts...</p>
            </div>
          ) : accounts.length === 0 ? (
            <div className="empty-state-card" role="status">
              <div className="empty-state-icon">
                <IconUser size={22} />
              </div>
              <span className="empty-state-badge">0 accounts</span>
              <h2 className="empty-state-title">No accounts configured</h2>
              <p className="empty-state-text">
                TaskDock starts with no pre-populated accounts and never stores passwords. Add your
                first account mapping to associate browser links with an existing Chrome profile.
              </p>
            </div>
          ) : (
            <div className="panel-card">
              <div className="section-toolbar">
                <div className="list-section-header">
                  <h2 className="list-section-title">Saved Accounts</h2>
                  <span className="meta-pill">
                    {accounts.length} {accounts.length === 1 ? 'account' : 'accounts'}
                  </span>
                </div>
              </div>

              <ul className="account-list" aria-label="Saved accounts">
                {accounts.map((account) => (
                  <li key={account.id} className="resource-row">
                    <div className="resource-row-leading">
                      <div className="resource-type-icon resource-type-icon-accent">
                        <IconUser size={16} />
                      </div>
                      <div className="resource-row-content">
                        <span className="resource-primary-title">{account.label}</span>
                        <div className="resource-row-top">
                          <span className="meta-pill">
                            Chrome profile: <code>{account.chromeProfileDirectory}</code>
                          </span>
                          <span className="meta-pill">
                            {account.linkedUrlCount}{' '}
                            {account.linkedUrlCount === 1 ? 'linked URL' : 'linked URLs'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="row-actions">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleTestSavedAccountProfile(account)}
                        disabled={testingProfileTarget !== null}
                      >
                        <IconExternalWindow size={13} />
                        {testingProfileTarget === account.id ? 'Testing...' : 'Test Profile'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openEditForm(account)}
                      >
                        <IconEdit size={13} />
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-caution btn-sm"
                        onClick={() => void handleDelete(account)}
                      >
                        <IconTrash size={13} />
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {isFormOpen && (
        <ModalDialog
          title={editingAccountId ? 'Edit Account Mapping' : 'Add Account Mapping'}
          onClose={closeForm}
          disableClose={submitting}
        >
          <form className="form-card" onSubmit={handleSubmit} noValidate>
            {formError && (
              <div className="notice-banner notice-banner-compact" role="alert">
                <p className="notice-banner-text">{formError}</p>
              </div>
            )}

            {formTestSuccess && (
              <div className="success-banner" role="status">
                <span>{formTestSuccess}</span>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setFormTestSuccess(null)}
                  aria-label="Dismiss profile test confirmation"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="form-field">
              <label htmlFor="account-label" className="form-label">
                Gmail address or account label
              </label>
              <input
                id="account-label"
                name="label"
                type="text"
                className="form-input"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="Enter your Gmail address or account label"
                autoComplete="off"
                required
              />
            </div>

            <div className="form-field">
              <label htmlFor="chrome-profile-dir" className="form-label">
                Chrome profile directory
              </label>
              <div className="input-with-button">
                <input
                  id="chrome-profile-dir"
                  name="chromeProfileDirectory"
                  type="text"
                  className="form-input"
                  value={profileInput}
                  onChange={(e) => {
                    setProfileInput(e.target.value);
                    setFormTestSuccess(null);
                  }}
                  placeholder="e.g., Default or Profile 1"
                  autoComplete="off"
                  required
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleTestFormProfile()}
                  disabled={testingProfileTarget !== null}
                >
                  {testingProfileTarget === 'form' ? 'Testing...' : 'Test Profile'}
                </button>
              </div>
              <span className="form-hint">
                Enter the exact existing Chrome profile folder name manually. Use Test Profile to
                open a new blank Chrome window and visually confirm the profile avatar before
                saving.
              </span>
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
                  : editingAccountId
                    ? 'Save Changes'
                    : 'Save Account'}
              </button>
            </div>
          </form>
        </ModalDialog>
      )}
    </section>
  );
}
