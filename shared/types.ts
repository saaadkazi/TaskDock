export const CONFIG_SCHEMA_VERSION = 1 as const;

export interface AccountProfile {
  id: string;
  /** User-provided Gmail address or human-readable account label. */
  label: string;
  /** Existing Google Chrome profile directory name (e.g., "Default", "Profile 1"). */
  chromeProfileDirectory: string;
}

export type AccountProfileInput = Omit<AccountProfile, 'id'>;

export interface PlainFolderResource {
  id: string;
  type: 'plain_folder';
  path: string;
  label?: string;
}

export interface AntigravityFolderResource {
  id: string;
  type: 'antigravity_folder';
  path: string;
  label?: string;
}

export interface AntigravityCommandResource {
  id: string;
  type: 'antigravity_command';
  /** Display label for the terminal tab and workspace list. */
  label: string;
  /** ID of the associated AntigravityFolderResource in the same workspace. */
  antigravityFolderId: string;
  /** Working folder path selected via native folder picker. */
  workingFolder: string;
  /** Command string to execute inside the Antigravity integrated terminal. */
  command: string;
}

export interface LocalFileResource {
  id: string;
  type: 'local_file';
  path: string;
  label?: string;
}

export interface BrowserLinkResource {
  id: string;
  type: 'browser_link';
  url: string;
  /** Required reference to a configured AccountProfile.id (no silent fallback). */
  accountId: string;
  label?: string;
}

export interface DesktopAppResource {
  id: string;
  type: 'desktop_app';
  /** Path to an existing .exe or .lnk file only. */
  path: string;
  label?: string;
}

export type WorkspaceResource =
  | PlainFolderResource
  | AntigravityFolderResource
  | AntigravityCommandResource
  | LocalFileResource
  | BrowserLinkResource
  | DesktopAppResource;

export type WorkspaceResourceInput =
  | Omit<PlainFolderResource, 'id'>
  | Omit<AntigravityFolderResource, 'id'>
  | Omit<AntigravityCommandResource, 'id'>
  | Omit<LocalFileResource, 'id'>
  | Omit<BrowserLinkResource, 'id'>
  | Omit<DesktopAppResource, 'id'>;

export type WordTemplateNamingMode = 'template_filename' | 'custom';

export interface WordTemplateConfig {
  /** Path to an existing master .docx file. */
  masterPath: string;
  /** Destination folder where fresh .docx copies are saved. */
  destinationFolder: string;
  namingMode: WordTemplateNamingMode;
  /** Required when namingMode is 'custom'; stored with .docx extension. */
  customOutputName?: string;
}

export interface UserVoiceSettings {
  /** Per-Windows-user preferred spoken name (blank by default; never hard-coded). */
  preferredName?: string;
  /** Provider-qualified local voice ID discovered on this PC (never hard-coded). */
  voiceId?: string;
  /** Optional speech rate (-10..10, default 0). */
  rate?: number;
  /** Optional speech volume (0..100, default 100). */
  volume?: number;
}

export interface WorkspaceVoiceSettings {
  /** Whether local voice announcements are enabled for this workspace. */
  enabled: boolean;
  /** Optional custom opening line (supports {name} and {workspaceName}). */
  openingLine?: string;
  /** Optional custom ready line spoken after non-terminal launch dispatch + pause. */
  readyLine?: string;
  /** Optional custom failure line spoken when a non-terminal launch action fails. */
  failureLine?: string;
}

export interface Workspace {
  id: string;
  name: string;
  resources: WorkspaceResource[];
  /** Optional Word template configuration: null means none; at most one per workspace. */
  wordTemplate: WordTemplateConfig | null;
  /** Optional path to the Desktop .lnk shortcut explicitly created by TaskDock for this workspace. */
  desktopShortcutPath?: string;
  /** Optional per-workspace local voice announcement configuration. */
  voice?: WorkspaceVoiceSettings;
}

export interface TaskDockConfig {
  schemaVersion: typeof CONFIG_SCHEMA_VERSION;
  accounts: AccountProfile[];
  workspaces: Workspace[];
  /** Optional per-Windows-user local voice announcement settings. */
  voiceSettings?: UserVoiceSettings;
}

export interface AccountReference {
  workspaceId: string;
  workspaceName: string;
  resourceId: string;
  url: string;
  label?: string;
}

export type ValidationResult<T = void> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export type AccountDeletionCheck =
  | { ok: true }
  | { ok: false; error: string; references: AccountReference[] };

export function createEmptyConfig(): TaskDockConfig {
  return {
    schemaVersion: CONFIG_SCHEMA_VERSION,
    accounts: [],
    workspaces: []
  };
}
