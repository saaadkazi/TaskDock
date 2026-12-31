import type { ValidationResult } from './types';

export interface CompanionExtensionStatus {
  extensionId: string;
  version: string;
  antigravityInstalled: boolean;
  installed: boolean;
  bundledVsixAvailable: boolean;
}

export const COMPANION_IPC_CHANNELS = {
  getStatus: 'taskdock:companion:getStatus',
  install: 'taskdock:companion:install',
  uninstall: 'taskdock:companion:uninstall'
} as const;

export interface CompanionApi {
  getStatus: () => Promise<ValidationResult<CompanionExtensionStatus>>;
  install: () => Promise<ValidationResult<CompanionExtensionStatus>>;
  uninstall: () => Promise<ValidationResult<CompanionExtensionStatus>>;
}
