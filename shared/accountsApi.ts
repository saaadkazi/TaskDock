import type {
  AccountDeletionCheck,
  AccountProfile,
  AccountProfileInput,
  ValidationResult
} from './types';

export interface AccountSummary extends AccountProfile {
  linkedUrlCount: number;
}

export const ACCOUNT_IPC_CHANNELS = {
  list: 'taskdock:accounts:list',
  add: 'taskdock:accounts:add',
  update: 'taskdock:accounts:update',
  delete: 'taskdock:accounts:delete'
} as const;

export interface AccountsApi {
  list: () => Promise<ValidationResult<AccountSummary[]>>;
  add: (input: AccountProfileInput) => Promise<ValidationResult<AccountSummary>>;
  update: (
    accountId: string,
    input: AccountProfileInput
  ) => Promise<ValidationResult<AccountSummary>>;
  delete: (accountId: string) => Promise<AccountDeletionCheck>;
}
