export type LaunchableResourceType =
  | 'plain_folder'
  | 'antigravity_folder'
  | 'antigravity_command'
  | 'local_file'
  | 'browser_link'
  | 'desktop_app'
  | 'word_template';

export interface ResourceLaunchResult {
  resourceId: string;
  resourceType: LaunchableResourceType;
  displayName: string;
  target: string;
  status: 'success' | 'pending' | 'error';
  message: string;
  /** Set when a fresh Word document is generated (Phase 10). */
  createdFileName?: string;
  createdFilePath?: string;
  /** Set when an unselected Antigravity project folder is auto-opened as a dependency for selected commands (Phase 15). */
  dependencyNote?: string;
}
