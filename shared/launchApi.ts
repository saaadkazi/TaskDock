import type { ResourceLaunchResult } from './launchTypes';
import type { ValidationResult } from './types';

export const LAUNCH_IPC_CHANNELS = {
  launchWorkspace: 'taskdock:launch:workspace',
  consumePendingShortcutLaunch: 'taskdock:launch:consumePendingShortcut',
  shortcutLaunchEvent: 'taskdock:launch:shortcutEvent'
} as const;

export type WorkspaceLaunchRequest =
  | {
      workspaceId: string;
      mode: 'all';
    }
  | {
      workspaceId: string;
      mode: 'selected';
      selectedResourceIds: string[];
      includeWordTemplate: boolean;
    };

export interface CreatedWordDocumentInfo {
  fileName: string;
  filePath: string;
  openedInWord: boolean;
}

export interface WorkspaceLaunchSummary {
  workspaceId: string;
  workspaceName: string;
  mode: 'all' | 'selected';
  results: ResourceLaunchResult[];
  succeededCount: number;
  pendingCount?: number;
  failedCount: number;
  createdWordDocument?: CreatedWordDocumentInfo;
}

export interface ShortcutLaunchEvent {
  eventId: string;
  workspaceId: string;
  result: ValidationResult<WorkspaceLaunchSummary>;
}

export interface LaunchApi {
  launchWorkspace: (
    request: WorkspaceLaunchRequest
  ) => Promise<ValidationResult<WorkspaceLaunchSummary>>;
  consumePendingShortcutLaunch?: () => Promise<ShortcutLaunchEvent | null>;
  onShortcutLaunchEvent?: (listener: (event: ShortcutLaunchEvent) => void) => () => void;
}
