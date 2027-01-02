import type { WorkspaceLaunchSummary } from '../../shared/launchApi';
import type { LaunchableResourceType } from '../../shared/launchTypes';

interface LaunchResultsPanelProps {
  summary: WorkspaceLaunchSummary;
  onDismiss: () => void;
}

const RESOURCE_TYPE_LABELS: Record<LaunchableResourceType, string> = {
  plain_folder: 'File Explorer Folder',
  antigravity_folder: 'Antigravity IDE Project',
  antigravity_command: 'Antigravity Terminal Command',
  local_file: 'Local File',
  browser_link: 'Browser Link',
  desktop_app: 'Desktop App',
  word_template: 'Word Template'
};

export function LaunchResultsPanel({ summary, onDismiss }: LaunchResultsPanelProps) {
  const modeLabel = summary.mode === 'all' ? 'Open All' : 'Open Selected';
  const pendingCount =
    summary.pendingCount ?? summary.results.filter((item) => item.status === 'pending').length;
  const hasFailures = summary.failedCount > 0;

  return (
    <section
      className="panel-card launch-results-panel"
      aria-label="Launch Results"
      role={hasFailures ? 'alert' : 'status'}
    >
      <div className="launch-results-header">
        <div className="launch-results-heading-group">
          <h3 className="list-section-title">Launch Results — {summary.workspaceName}</h3>
          <div className="launch-results-badges">
            <span className="meta-pill meta-pill-accent">{modeLabel}</span>
            <span className="status-pill status-pill-success">
              {summary.succeededCount} opened
            </span>
            {pendingCount > 0 && (
              <span className="status-pill status-pill-pending">
                {pendingCount} pending
              </span>
            )}
            {summary.failedCount > 0 && (
              <span className="status-pill status-pill-notice">
                {summary.failedCount} failed
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          className="btn-link"
          onClick={onDismiss}
          aria-label="Dismiss launch results"
        >
          Dismiss
        </button>
      </div>

      {summary.createdWordDocument &&
        (summary.createdWordDocument.openedInWord ? (
          <div className="success-banner launch-word-banner">
            <div className="notice-banner-content">
              <strong className="notice-banner-title">
                Created Word document: {summary.createdWordDocument.fileName}
              </strong>
              <p className="notice-banner-text">
                Saved at:{' '}
                <span className="resource-path-text">{summary.createdWordDocument.filePath}</span>
              </p>
            </div>
          </div>
        ) : (
          <div className="notice-banner launch-word-banner">
            <div className="notice-banner-content">
              <strong className="notice-banner-title">
                Word document was saved as &ldquo;{summary.createdWordDocument.fileName}&rdquo;, but
                Microsoft Word failed to open it
              </strong>
              <p className="notice-banner-text">
                The fresh document is still saved at:{' '}
                <span className="resource-path-text">{summary.createdWordDocument.filePath}</span>
              </p>
            </div>
          </div>
        ))}

      <ul className="launch-result-list" aria-label="Launch result items">
        {summary.results.map((item) => {
          const isSuccess = item.status === 'success';
          const isPending = item.status === 'pending';
          const rowClass = isSuccess
            ? 'launch-result-row launch-result-row-success'
            : isPending
              ? 'launch-result-row launch-result-row-pending'
              : 'launch-result-row launch-result-row-notice';
          const pillClass = isSuccess
            ? 'status-pill status-pill-success'
            : isPending
              ? 'status-pill status-pill-pending'
              : 'status-pill status-pill-notice';
          const pillLabel = isSuccess
            ? item.resourceType === 'antigravity_command'
              ? 'Sent'
              : 'Opened'
            : isPending
              ? 'Pending'
              : 'Failed';

          return (
            <li
              key={`${item.resourceType}-${item.resourceId}`}
              className={rowClass}
            >
              <div className="launch-result-main">
                <div className="resource-row-top">
                  <span className={pillClass}>{pillLabel}</span>
                  <span className="meta-pill">{RESOURCE_TYPE_LABELS[item.resourceType]}</span>
                  <span className="launch-result-name">{item.displayName}</span>
                </div>

                <p className="launch-result-message">{item.message}</p>

                {item.dependencyNote && (
                  <p className="launch-result-dependency">{item.dependencyNote}</p>
                )}

                {item.createdFileName && item.createdFilePath ? (
                  <div className="launch-result-saved-file">
                    <span>
                      Saved file: <strong>{item.createdFileName}</strong>
                    </span>
                    <span className="resource-path-text">{item.createdFilePath}</span>
                  </div>
                ) : (
                  <div className="resource-path-text">{item.target}</div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
