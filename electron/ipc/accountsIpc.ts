import { ipcMain } from 'electron';
import {
  ACCOUNT_IPC_CHANNELS,
  type AccountSummary,
  type AccountsApi,
  type ChromeProfileTestResult
} from '../../shared/accountsApi';
import type {
  AccountDeletionCheck,
  AccountProfileInput,
  ValidationResult
} from '../../shared/types';
import { findAccountReferences } from '../../shared/validation';
import { testChromeProfile, type ChromeLauncherDeps } from '../launchers/chromeLauncher';
import { ConfigPersistenceError, type ConfigStore } from '../storage/configStore';

function formatPersistenceError(err: unknown): string {
  if (err instanceof ConfigPersistenceError) {
    return err.message;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'An unexpected local storage error occurred.';
}

export function createAccountHandlers(
  store: ConfigStore,
  chromeDeps: ChromeLauncherDeps = {}
): AccountsApi {
  return {
    list: async (): Promise<ValidationResult<AccountSummary[]>> => {
      try {
        const config = store.load();
        const summaries: AccountSummary[] = config.accounts.map((account) => ({
          ...account,
          linkedUrlCount: findAccountReferences(config, account.id).length
        }));
        return { ok: true, value: summaries };
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    add: async (input: AccountProfileInput): Promise<ValidationResult<AccountSummary>> => {
      try {
        const result = store.addAccount(input);
        if (!result.ok) {
          return result;
        }
        return {
          ok: true,
          value: {
            ...result.value,
            linkedUrlCount: 0
          }
        };
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    update: async (
      accountId: string,
      input: AccountProfileInput
    ): Promise<ValidationResult<AccountSummary>> => {
      try {
        const result = store.updateAccount(accountId, input);
        if (!result.ok) {
          return result;
        }
        const config = store.load();
        return {
          ok: true,
          value: {
            ...result.value,
            linkedUrlCount: findAccountReferences(config, result.value.id).length
          }
        };
      } catch (err) {
        return { ok: false, error: formatPersistenceError(err) };
      }
    },

    delete: async (accountId: string): Promise<AccountDeletionCheck> => {
      try {
        return store.deleteAccount(accountId);
      } catch (err) {
        return {
          ok: false,
          error: formatPersistenceError(err),
          references: []
        };
      }
    },

    testProfile: async (
      chromeProfileDirectory: string
    ): Promise<ValidationResult<ChromeProfileTestResult>> => {
      try {
        return await testChromeProfile(chromeProfileDirectory, chromeDeps);
      } catch (err) {
        return {
          ok: false,
          error: formatPersistenceError(err)
        };
      }
    }
  };
}

export function registerAccountIpcHandlers(store: ConfigStore): void {
  const handlers = createAccountHandlers(store);

  ipcMain.handle(ACCOUNT_IPC_CHANNELS.list, () => handlers.list());
  ipcMain.handle(ACCOUNT_IPC_CHANNELS.add, (_event, input: AccountProfileInput) =>
    handlers.add(input)
  );
  ipcMain.handle(
    ACCOUNT_IPC_CHANNELS.update,
    (_event, accountId: string, input: AccountProfileInput) => handlers.update(accountId, input)
  );
  ipcMain.handle(ACCOUNT_IPC_CHANNELS.delete, (_event, accountId: string) =>
    handlers.delete(accountId)
  );
  ipcMain.handle(ACCOUNT_IPC_CHANNELS.testProfile, (_event, chromeProfileDirectory: string) =>
    handlers.testProfile(chromeProfileDirectory)
  );
}
