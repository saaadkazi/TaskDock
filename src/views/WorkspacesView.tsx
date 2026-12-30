export function WorkspacesView() {
  return (
    <section aria-labelledby="workspaces-heading" className="main-content">
      <header className="view-header">
        <h1 id="workspaces-heading" className="view-title">
          Workspaces
        </h1>
        <p className="view-description">
          Save and launch the local folders, files, browser links, desktop apps, and optional Word
          template needed for each task.
        </p>
      </header>

      <div className="view-body">
        <div className="empty-state-card" role="status">
          <span className="empty-state-badge">0 workspaces</span>
          <h2 className="empty-state-title">No workspaces yet</h2>
          <p className="empty-state-text">
            TaskDock starts completely clean with no built-in workspaces. Your custom workspaces
            will appear here once workspace management is enabled.
          </p>
        </div>
      </div>
    </section>
  );
}
