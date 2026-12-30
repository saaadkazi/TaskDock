export function AccountsView() {
  return (
    <section aria-labelledby="accounts-heading" className="main-content">
      <header className="view-header">
        <h1 id="accounts-heading" className="view-title">
          Account Setup
        </h1>
        <p className="view-description">
          Map your account labels to existing Google Chrome profiles so saved browser links open in
          the right profile&apos;s existing session.
        </p>
      </header>

      <div className="view-body">
        <div className="empty-state-card" role="status">
          <span className="empty-state-badge">0 accounts</span>
          <h2 className="empty-state-title">No accounts configured</h2>
          <p className="empty-state-text">
            TaskDock starts with no pre-populated accounts and never stores passwords. Your
            configured account-to-Chrome-profile mappings will appear here.
          </p>
        </div>
      </div>
    </section>
  );
}
