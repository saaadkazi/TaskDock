import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyConfig,
  type AccountDeletionCheck,
  type AccountProfile,
  type AccountProfileInput,
  type TaskDockConfig,
  type UserVoiceSettings,
  type ValidationResult,
  type WordTemplateConfig,
  type Workspace,
  type WorkspaceResource,
  type WorkspaceResourceInput,
  type WorkspaceVoiceSettings
} from '../../shared/types';
import {
  validateAccountDeletion,
  validateAccountInput,
  validateConfig,
  validateResourceInput,
  validateUserVoiceSettings,
  validateWordTemplate,
  validateWorkspaceName,
  validateWorkspaceVoiceSettings
} from '../../shared/validation';
import { resolveDefaultConfigPath } from './configPath';

export class ConfigPersistenceError extends Error {
  constructor(message: string, public readonly causeError?: unknown) {
    super(message);
    this.name = 'ConfigPersistenceError';
  }
}

export class ConfigStore {
  public readonly filePath: string;

  constructor(filePath: string = resolveDefaultConfigPath()) {
    this.filePath = filePath;
  }

  /**
   * Loads the persisted TaskDock configuration from disk.
   * On first run (file does not exist), returns a clean empty config with zero hard-coded entries.
   */
  public load(): TaskDockConfig {
    if (!fs.existsSync(this.filePath)) {
      return createEmptyConfig();
    }

    let rawText: string;
    try {
      rawText = fs.readFileSync(this.filePath, 'utf-8');
    } catch (err) {
      throw new ConfigPersistenceError(
        `Unable to read TaskDock configuration file at "${this.filePath}".`,
        err
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new ConfigPersistenceError(
        `TaskDock configuration file at "${this.filePath}" contains invalid JSON.`,
        err
      );
    }

    const validated = validateConfig(parsed);
    if (!validated.ok) {
      throw new ConfigPersistenceError(
        `TaskDock configuration file at "${this.filePath}" is invalid: ${validated.error}`
      );
    }

    return validated.value;
  }

  /**
   * Validates and persists configuration atomically via write-to-temp + fsync + rename.
   */
  public save(config: TaskDockConfig): TaskDockConfig {
    const validated = validateConfig(config);
    if (!validated.ok) {
      throw new ConfigPersistenceError(`Cannot save invalid configuration: ${validated.error}`);
    }

    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });

    const serialized = `${JSON.stringify(validated.value, null, 2)}\n`;
    const tempPath = `${this.filePath}.tmp.${process.pid}.${crypto.randomUUID()}`;

    let fd: number | null = null;
    try {
      fd = fs.openSync(tempPath, 'wx');
      fs.writeFileSync(fd, serialized, 'utf-8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;

      fs.renameSync(tempPath, this.filePath);
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Best-effort cleanup
        }
      }
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // Best-effort cleanup
        }
      }
      throw new ConfigPersistenceError(
        `Failed to save TaskDock configuration atomically to "${this.filePath}".`,
        err
      );
    }

    return validated.value;
  }

  public listAccounts(): AccountProfile[] {
    return this.load().accounts;
  }

  public addAccount(input: AccountProfileInput): ValidationResult<AccountProfile> {
    const validated = validateAccountInput(input);
    if (!validated.ok) {
      return validated;
    }

    const config = this.load();
    const account: AccountProfile = {
      id: crypto.randomUUID(),
      ...validated.value
    };

    this.save({
      ...config,
      accounts: [...config.accounts, account]
    });

    return { ok: true, value: account };
  }

  public updateAccount(
    accountId: string,
    input: AccountProfileInput
  ): ValidationResult<AccountProfile> {
    const validated = validateAccountInput(input);
    if (!validated.ok) {
      return validated;
    }

    const config = this.load();
    const index = config.accounts.findIndex((acc) => acc.id === accountId);
    if (index === -1) {
      return { ok: false, error: `Account "${accountId}" was not found.` };
    }

    const updated: AccountProfile = {
      id: accountId,
      ...validated.value
    };

    const nextAccounts = [...config.accounts];
    nextAccounts[index] = updated;

    this.save({
      ...config,
      accounts: nextAccounts
    });

    return { ok: true, value: updated };
  }

  public deleteAccount(accountId: string): AccountDeletionCheck {
    const config = this.load();
    const check = validateAccountDeletion(config, accountId);
    if (!check.ok) {
      return check;
    }

    this.save({
      ...config,
      accounts: config.accounts.filter((acc) => acc.id !== accountId)
    });

    return { ok: true };
  }

  public listWorkspaces(): Workspace[] {
    return this.load().workspaces;
  }

  public getWorkspace(workspaceId: string): Workspace | null {
    return this.load().workspaces.find((ws) => ws.id === workspaceId) ?? null;
  }

  public createWorkspace(name: string): ValidationResult<Workspace> {
    const nameCheck = validateWorkspaceName(name);
    if (!nameCheck.ok) {
      return nameCheck;
    }

    const config = this.load();
    const hasPreferredName = Boolean(config.voiceSettings?.preferredName?.trim());
    const workspace: Workspace = {
      id: crypto.randomUUID(),
      name: nameCheck.value,
      resources: [],
      wordTemplate: null,
      // Confirmed product rule: newly created workspaces enable Voice Announcements
      // by default once the user's preferred spoken name is set.
      ...(hasPreferredName ? { voice: { enabled: true } } : {})
    };

    this.save({
      ...config,
      workspaces: [...config.workspaces, workspace]
    });

    return { ok: true, value: workspace };
  }

  public renameWorkspace(workspaceId: string, name: string): ValidationResult<Workspace> {
    const nameCheck = validateWorkspaceName(name);
    if (!nameCheck.ok) {
      return nameCheck;
    }

    const config = this.load();
    const index = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (index === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const updated: Workspace = {
      ...config.workspaces[index],
      name: nameCheck.value
    };

    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[index] = updated;

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: updated };
  }

  public deleteWorkspace(workspaceId: string): ValidationResult<void> {
    const config = this.load();
    const exists = config.workspaces.some((ws) => ws.id === workspaceId);
    if (!exists) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    this.save({
      ...config,
      workspaces: config.workspaces.filter((ws) => ws.id !== workspaceId)
    });

    return { ok: true, value: undefined };
  }

  public addResource(
    workspaceId: string,
    input: WorkspaceResourceInput
  ): ValidationResult<WorkspaceResource> {
    const config = this.load();
    const wsIndex = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (wsIndex === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const target = config.workspaces[wsIndex];
    const validated = validateResourceInput(input, config.accounts, target.resources);
    if (!validated.ok) {
      return validated;
    }

    const resource: WorkspaceResource = {
      id: crypto.randomUUID(),
      ...validated.value
    } as WorkspaceResource;

    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[wsIndex] = {
      ...target,
      resources: [...target.resources, resource]
    };

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: resource };
  }

  public updateResource(
    workspaceId: string,
    resourceId: string,
    input: WorkspaceResourceInput
  ): ValidationResult<WorkspaceResource> {
    const config = this.load();
    const wsIndex = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (wsIndex === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const target = config.workspaces[wsIndex];
    const resIndex = target.resources.findIndex((r) => r.id === resourceId);
    if (resIndex === -1) {
      return { ok: false, error: `Resource "${resourceId}" was not found.` };
    }

    const validated = validateResourceInput(input, config.accounts, target.resources);
    if (!validated.ok) {
      return validated;
    }

    const updated: WorkspaceResource = {
      id: resourceId,
      ...validated.value
    } as WorkspaceResource;

    const nextResources = [...target.resources];
    nextResources[resIndex] = updated;

    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[wsIndex] = {
      ...target,
      resources: nextResources
    };

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: updated };
  }

  public removeResource(workspaceId: string, resourceId: string): ValidationResult<void> {
    const config = this.load();
    const wsIndex = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (wsIndex === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const target = config.workspaces[wsIndex];
    const resourceToRemove = target.resources.find((r) => r.id === resourceId);
    if (!resourceToRemove) {
      return { ok: false, error: `Resource "${resourceId}" was not found.` };
    }

    if (resourceToRemove.type === 'antigravity_folder') {
      const dependentCommands = target.resources.filter(
        (r) => r.type === 'antigravity_command' && r.antigravityFolderId === resourceId
      );
      if (dependentCommands.length > 0) {
        const names = dependentCommands.map((cmd) => cmd.label).join(', ');
        return {
          ok: false,
          error: `Cannot remove this Antigravity project folder because it is used by ${dependentCommands.length} Antigravity terminal command(s): ${names}. Reassign or remove those commands first.`
        };
      }
    }

    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[wsIndex] = {
      ...target,
      resources: target.resources.filter((r) => r.id !== resourceId)
    };

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: undefined };
  }

  public setWordTemplate(
    workspaceId: string,
    template: WordTemplateConfig | null
  ): ValidationResult<WordTemplateConfig | null> {
    const config = this.load();
    const wsIndex = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (wsIndex === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const validated = validateWordTemplate(template);
    if (!validated.ok) {
      return validated;
    }

    const target = config.workspaces[wsIndex];
    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[wsIndex] = {
      ...target,
      wordTemplate: validated.value
    };

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: validated.value };
  }

  public setWorkspaceDesktopShortcutPath(
    workspaceId: string,
    shortcutPath: string | null
  ): ValidationResult<Workspace> {
    const config = this.load();
    const wsIndex = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (wsIndex === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const trimmed = shortcutPath?.trim();
    if (trimmed && !/\.lnk$/i.test(trimmed)) {
      return { ok: false, error: 'Desktop shortcut path must end with .lnk.' };
    }

    const target = config.workspaces[wsIndex];
    const updated: Workspace = {
      id: target.id,
      name: target.name,
      resources: target.resources,
      wordTemplate: target.wordTemplate,
      ...(trimmed ? { desktopShortcutPath: trimmed } : {}),
      ...(target.voice ? { voice: target.voice } : {})
    };

    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[wsIndex] = updated;

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: updated };
  }

  public setVoiceSettings(
    settings: UserVoiceSettings | null
  ): ValidationResult<UserVoiceSettings | undefined> {
    const validated = validateUserVoiceSettings(settings);
    if (!validated.ok) {
      return validated;
    }

    const config = this.load();
    const nextConfig: TaskDockConfig = {
      schemaVersion: config.schemaVersion,
      accounts: config.accounts,
      workspaces: config.workspaces,
      ...(validated.value ? { voiceSettings: validated.value } : {})
    };

    this.save(nextConfig);
    return { ok: true, value: validated.value };
  }

  public setWorkspaceVoice(
    workspaceId: string,
    voice: WorkspaceVoiceSettings | null
  ): ValidationResult<WorkspaceVoiceSettings | undefined> {
    const config = this.load();
    const wsIndex = config.workspaces.findIndex((ws) => ws.id === workspaceId);
    if (wsIndex === -1) {
      return { ok: false, error: `Workspace "${workspaceId}" was not found.` };
    }

    const target = config.workspaces[wsIndex];
    const validated = validateWorkspaceVoiceSettings(voice, target.name);
    if (!validated.ok) {
      return validated;
    }

    const updated: Workspace = {
      id: target.id,
      name: target.name,
      resources: target.resources,
      wordTemplate: target.wordTemplate,
      ...(target.desktopShortcutPath ? { desktopShortcutPath: target.desktopShortcutPath } : {}),
      ...(validated.value ? { voice: validated.value } : {})
    };

    const nextWorkspaces = [...config.workspaces];
    nextWorkspaces[wsIndex] = updated;

    this.save({
      ...config,
      workspaces: nextWorkspaces
    });

    return { ok: true, value: validated.value };
  }
}
