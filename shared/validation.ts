import {
  CONFIG_SCHEMA_VERSION,
  type AccountDeletionCheck,
  type AccountProfile,
  type AccountProfileInput,
  type AccountReference,
  type AntigravityCommandResource,
  type AntigravityFolderResource,
  type BrowserLinkResource,
  type DesktopAppResource,
  type TaskDockConfig,
  type UserVoiceSettings,
  type ValidationResult,
  type WordTemplateConfig,
  type Workspace,
  type WorkspaceResource,
  type WorkspaceResourceInput,
  type WorkspaceVoiceSettings
} from './types';
import {
  DEFAULT_VOICE_RATE,
  DEFAULT_VOICE_VOLUME,
  MAX_VOICE_LINE_LENGTH,
  MAX_VOICE_NAME_LENGTH
} from './voice';

// eslint-disable-next-line no-control-regex
const INVALID_WINDOWS_FILENAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/;
const RESERVED_WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const FORBIDDEN_CREDENTIAL_KEY_PATTERN =
  /^(password|passwd|pwd|secret|token|oauth|oauthToken|accessToken|refreshToken|credential|credentials|apiKey|privateKey)$/i;

function normalizeOptionalLabel(label: string | undefined): string | undefined {
  if (label === undefined) {
    return undefined;
  }
  const trimmed = label.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function assertNoCredentialFields(value: unknown, pathLabel = 'config'): ValidationResult {
  if (value === null || value === undefined || typeof value !== 'object') {
    return { ok: true, value: undefined };
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const check = assertNoCredentialFields(value[i], `${pathLabel}[${i}]`);
      if (!check.ok) {
        return check;
      }
    }
    return { ok: true, value: undefined };
  }

  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_CREDENTIAL_KEY_PATTERN.test(key)) {
      return {
        ok: false,
        error: `Credential or password field "${key}" is not permitted in TaskDock data (${pathLabel}).`
      };
    }
    const check = assertNoCredentialFields(nested, `${pathLabel}.${key}`);
    if (!check.ok) {
      return check;
    }
  }

  return { ok: true, value: undefined };
}

export function validateChromeProfileDirectory(
  profileDir: string
): ValidationResult<string> {
  if (typeof profileDir !== 'string') {
    return { ok: false, error: 'Chrome profile directory is required.' };
  }

  const trimmed = profileDir.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: 'Chrome profile directory is required.' };
  }

  if (trimmed === '.' || trimmed === '..' || trimmed.includes('..')) {
    return {
      ok: false,
      error: 'Chrome profile directory must be a valid existing Chrome profile folder name.'
    };
  }

  if (INVALID_WINDOWS_FILENAME_CHARS.test(trimmed)) {
    return {
      ok: false,
      error:
        'Chrome profile directory must be a profile folder name (for example, Default or Profile 1) without path separators or invalid Windows characters.'
    };
  }

  if (/[. ]$/.test(trimmed)) {
    return {
      ok: false,
      error: 'Chrome profile directory name cannot end with a period or space.'
    };
  }

  return { ok: true, value: trimmed };
}

export function validateAccountInput(
  input: AccountProfileInput
): ValidationResult<AccountProfileInput> {
  const credentialCheck = assertNoCredentialFields(input, 'account');
  if (!credentialCheck.ok) {
    return credentialCheck;
  }

  if (typeof input.label !== 'string' || input.label.trim().length === 0) {
    return {
      ok: false,
      error: 'Account label or Gmail address is required.'
    };
  }

  const profileCheck = validateChromeProfileDirectory(input.chromeProfileDirectory);
  if (!profileCheck.ok) {
    return profileCheck;
  }

  return {
    ok: true,
    value: {
      label: input.label.trim(),
      chromeProfileDirectory: profileCheck.value
    }
  };
}

export function validateWorkspaceName(name: string): ValidationResult<string> {
  if (typeof name !== 'string' || name.trim().length === 0) {
    return { ok: false, error: 'Workspace name is required.' };
  }
  return { ok: true, value: name.trim() };
}

export function validateBrowserUrl(url: string): ValidationResult<string> {
  if (typeof url !== 'string' || url.trim().length === 0) {
    return { ok: false, error: 'Browser link URL is required.' };
  }

  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: 'Enter a valid browser link URL starting with http:// or https://.'
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'Browser link URL must start with http:// or https://.'
    };
  }

  return { ok: true, value: trimmed };
}

export function validateDesktopAppPath(appPath: string): ValidationResult<string> {
  if (typeof appPath !== 'string' || appPath.trim().length === 0) {
    return { ok: false, error: 'Desktop app path is required.' };
  }

  const trimmed = appPath.trim();
  if (!/\.(exe|lnk)$/i.test(trimmed)) {
    return {
      ok: false,
      error: 'Desktop app path must point to an existing .exe or .lnk file.'
    };
  }

  return { ok: true, value: trimmed };
}

export function validateCustomWordOutputName(
  rawName: string
): ValidationResult<string> {
  if (typeof rawName !== 'string') {
    return { ok: false, error: 'Custom Word output filename is required.' };
  }

  if (rawName.trim().length === 0) {
    return {
      ok: false,
      error: 'Custom Word output filename cannot be empty.'
    };
  }

  // Never silently strip or sanitize invalid characters; validate raw input directly.
  if (INVALID_WINDOWS_FILENAME_CHARS.test(rawName)) {
    return {
      ok: false,
      error:
        'Custom Word output filename contains invalid Windows filename characters (\\ / : * ? " < > |).'
    };
  }

  const trimmedLeading = rawName.trimStart();
  if (/[. ]$/.test(trimmedLeading)) {
    return {
      ok: false,
      error: 'Custom Word output filename cannot end with a space or period.'
    };
  }

  const hasDocxExtension = /\.docx$/i.test(trimmedLeading);
  const baseName = hasDocxExtension
    ? trimmedLeading.slice(0, -'.docx'.length)
    : trimmedLeading;

  if (baseName.trim().length === 0) {
    return {
      ok: false,
      error: 'Custom Word output filename must include a name before .docx.'
    };
  }

  if (/[. ]$/.test(baseName)) {
    return {
      ok: false,
      error: 'Custom Word output filename cannot end with a space or period before .docx.'
    };
  }

  // Windows reserves device names even when followed by an extension (e.g., CON.docx, NUL.txt).
  const firstSegment = baseName.split('.')[0];
  if (RESERVED_WINDOWS_DEVICE_NAMES.test(baseName) || RESERVED_WINDOWS_DEVICE_NAMES.test(firstSegment)) {
    return {
      ok: false,
      error: `"${baseName}" is a reserved Windows filename and cannot be used.`
    };
  }

  const normalized = hasDocxExtension ? `${baseName}.docx` : `${trimmedLeading}.docx`;
  return { ok: true, value: normalized };
}

export function validateWordTemplate(
  template: WordTemplateConfig | null | undefined
): ValidationResult<WordTemplateConfig | null> {
  if (template === null || template === undefined) {
    return { ok: true, value: null };
  }

  const credentialCheck = assertNoCredentialFields(template, 'wordTemplate');
  if (!credentialCheck.ok) {
    return credentialCheck;
  }

  if (typeof template.masterPath !== 'string' || template.masterPath.trim().length === 0) {
    return { ok: false, error: 'Master Word template file path is required.' };
  }

  const masterPath = template.masterPath.trim();
  if (!/\.docx$/i.test(masterPath)) {
    return {
      ok: false,
      error: 'Master Word template must be a .docx file.'
    };
  }

  if (
    typeof template.destinationFolder !== 'string' ||
    template.destinationFolder.trim().length === 0
  ) {
    return { ok: false, error: 'Destination folder for generated Word documents is required.' };
  }

  const destinationFolder = template.destinationFolder.trim();

  if (template.namingMode !== 'template_filename' && template.namingMode !== 'custom') {
    return {
      ok: false,
      error: 'Word template naming preference must be either template filename or custom output name.'
    };
  }

  if (template.namingMode === 'custom') {
    const customCheck = validateCustomWordOutputName(template.customOutputName ?? '');
    if (!customCheck.ok) {
      return customCheck;
    }
    return {
      ok: true,
      value: {
        masterPath,
        destinationFolder,
        namingMode: 'custom',
        customOutputName: customCheck.value
      }
    };
  }

  return {
    ok: true,
    value: {
      masterPath,
      destinationFolder,
      namingMode: 'template_filename'
    }
  };
}

export function validateResourceInput(
  input: WorkspaceResourceInput,
  accounts: readonly AccountProfile[],
  workspaceResources?: readonly WorkspaceResource[]
): ValidationResult<WorkspaceResourceInput> {
  const credentialCheck = assertNoCredentialFields(input, 'resource');
  if (!credentialCheck.ok) {
    return credentialCheck;
  }

  const label = normalizeOptionalLabel(input.label);

  switch (input.type) {
    case 'plain_folder': {
      if (typeof input.path !== 'string' || input.path.trim().length === 0) {
        return { ok: false, error: 'Folder path is required.' };
      }
      return {
        ok: true,
        value: {
          type: 'plain_folder',
          path: input.path.trim(),
          ...(label ? { label } : {})
        }
      };
    }

    case 'antigravity_folder': {
      if (typeof input.path !== 'string' || input.path.trim().length === 0) {
        return { ok: false, error: 'Antigravity project folder path is required.' };
      }
      return {
        ok: true,
        value: {
          type: 'antigravity_folder',
          path: input.path.trim(),
          ...(label ? { label } : {})
        }
      };
    }

    case 'antigravity_command': {
      if (typeof input.label !== 'string' || input.label.trim().length === 0) {
        return { ok: false, error: 'Command label is required.' };
      }
      if (
        typeof input.antigravityFolderId !== 'string' ||
        input.antigravityFolderId.trim().length === 0
      ) {
        return {
          ok: false,
          error: 'Select an associated Antigravity project folder for this command.'
        };
      }
      const folderId = input.antigravityFolderId.trim();
      if (workspaceResources) {
        const folderExists = workspaceResources.some(
          (res) => res.type === 'antigravity_folder' && res.id === folderId
        );
        if (!folderExists) {
          return {
            ok: false,
            error: `Associated Antigravity project folder "${folderId}" was not found in this workspace.`
          };
        }
      }
      if (typeof input.workingFolder !== 'string' || input.workingFolder.trim().length === 0) {
        return {
          ok: false,
          error: 'Working folder is required. Select a folder using the folder picker.'
        };
      }
      if (typeof input.command !== 'string' || input.command.trim().length === 0) {
        return { ok: false, error: 'Command string is required.' };
      }
      return {
        ok: true,
        value: {
          type: 'antigravity_command',
          label: input.label.trim(),
          antigravityFolderId: folderId,
          workingFolder: input.workingFolder.trim(),
          command: input.command.trim()
        }
      };
    }

    case 'local_file': {
      if (typeof input.path !== 'string' || input.path.trim().length === 0) {
        return { ok: false, error: 'Local file path is required.' };
      }
      return {
        ok: true,
        value: {
          type: 'local_file',
          path: input.path.trim(),
          ...(label ? { label } : {})
        }
      };
    }

    case 'browser_link': {
      const urlCheck = validateBrowserUrl(input.url);
      if (!urlCheck.ok) {
        return urlCheck;
      }
      if (typeof input.accountId !== 'string' || input.accountId.trim().length === 0) {
        return {
          ok: false,
          error:
            'Every browser link must have an assigned TaskDock account/Chrome profile before saving.'
        };
      }
      const accountExists = accounts.some((acc) => acc.id === input.accountId);
      if (!accountExists) {
        return {
          ok: false,
          error: `Assigned account/profile "${input.accountId}" does not exist. Select a configured TaskDock account.`
        };
      }
      return {
        ok: true,
        value: {
          type: 'browser_link',
          url: urlCheck.value,
          accountId: input.accountId,
          ...(label ? { label } : {})
        }
      };
    }

    case 'desktop_app': {
      const appInput = input as Omit<DesktopAppResource, 'id'> & Record<string, unknown>;
      if ('args' in appInput || 'arguments' in appInput || 'launchArgs' in appInput) {
        return {
          ok: false,
          error: 'Custom launch arguments are not supported for desktop apps in the initial version.'
        };
      }
      const pathCheck = validateDesktopAppPath(input.path);
      if (!pathCheck.ok) {
        return pathCheck;
      }
      return {
        ok: true,
        value: {
          type: 'desktop_app',
          path: pathCheck.value,
          ...(label ? { label } : {})
        }
      };
    }

    default: {
      return {
        ok: false,
        error: `Unsupported resource type: ${String((input as { type?: unknown }).type)}.`
      };
    }
  }
}

export function findAccountReferences(
  config: TaskDockConfig,
  accountId: string
): AccountReference[] {
  const references: AccountReference[] = [];

  for (const workspace of config.workspaces) {
    for (const resource of workspace.resources) {
      if (resource.type === 'browser_link' && resource.accountId === accountId) {
        references.push({
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          resourceId: resource.id,
          url: resource.url,
          ...(resource.label ? { label: resource.label } : {})
        });
      }
    }
  }

  return references;
}

export function validateAccountDeletion(
  config: TaskDockConfig,
  accountId: string
): AccountDeletionCheck {
  const exists = config.accounts.some((acc) => acc.id === accountId);
  if (!exists) {
    return {
      ok: false,
      error: `Account "${accountId}" was not found.`,
      references: []
    };
  }

  const references = findAccountReferences(config, accountId);
  if (references.length > 0) {
    const workspaceNames = Array.from(new Set(references.map((r) => r.workspaceName)));
    return {
      ok: false,
      error: `Cannot delete account because it is still assigned to ${references.length} saved browser link(s) in: ${workspaceNames.join(', ')}. Reassign those links before deleting this account.`,
      references
    };
  }

  return { ok: true };
}

export function validateUserVoiceSettings(
  raw: UserVoiceSettings | null | undefined
): ValidationResult<UserVoiceSettings | undefined> {
  if (raw === null || raw === undefined) {
    return { ok: true, value: undefined };
  }

  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Voice settings must be an object.' };
  }

  const credentialCheck = assertNoCredentialFields(raw, 'voiceSettings');
  if (!credentialCheck.ok) {
    return credentialCheck;
  }

  const candidate = raw as Record<string, unknown>;
  const result: UserVoiceSettings = {};

  if (candidate.preferredName !== undefined && candidate.preferredName !== null) {
    if (typeof candidate.preferredName !== 'string') {
      return { ok: false, error: 'Preferred spoken name must be a string.' };
    }
    const trimmed = candidate.preferredName.trim();
    if (trimmed.length > MAX_VOICE_NAME_LENGTH) {
      return {
        ok: false,
        error: `Preferred spoken name must be ${MAX_VOICE_NAME_LENGTH} characters or fewer.`
      };
    }
    if (trimmed.length > 0) {
      result.preferredName = trimmed;
    }
  }

  if (candidate.voiceId !== undefined && candidate.voiceId !== null) {
    if (typeof candidate.voiceId !== 'string') {
      return { ok: false, error: 'Selected voice ID must be a string.' };
    }
    const trimmed = candidate.voiceId.trim();
    if (trimmed.length > MAX_VOICE_NAME_LENGTH * 3) {
      return { ok: false, error: 'Selected voice ID is unexpectedly long.' };
    }
    if (trimmed.length > 0) {
      result.voiceId = trimmed;
    }
  }

  if (candidate.rate !== undefined && candidate.rate !== null) {
    if (
      typeof candidate.rate !== 'number' ||
      !Number.isFinite(candidate.rate) ||
      candidate.rate < -10 ||
      candidate.rate > 10
    ) {
      return { ok: false, error: 'Voice rate must be a number between -10 and 10.' };
    }
    result.rate = Math.round(candidate.rate);
  } else if (candidate.rate === undefined) {
    // Keep rate optional on disk when omitted
  } else {
    result.rate = DEFAULT_VOICE_RATE;
  }

  if (candidate.volume !== undefined && candidate.volume !== null) {
    if (
      typeof candidate.volume !== 'number' ||
      !Number.isFinite(candidate.volume) ||
      candidate.volume < 0 ||
      candidate.volume > 100
    ) {
      return { ok: false, error: 'Voice volume must be a number between 0 and 100.' };
    }
    result.volume = Math.round(candidate.volume);
  } else if (candidate.volume === undefined) {
    // Keep volume optional on disk when omitted
  } else {
    result.volume = DEFAULT_VOICE_VOLUME;
  }

  return { ok: true, value: result };
}

export function validateWorkspaceVoiceSettings(
  raw: WorkspaceVoiceSettings | null | undefined,
  workspaceLabel = 'workspace'
): ValidationResult<WorkspaceVoiceSettings | undefined> {
  if (raw === null || raw === undefined) {
    return { ok: true, value: undefined };
  }

  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `Voice settings for "${workspaceLabel}" must be an object.` };
  }

  const credentialCheck = assertNoCredentialFields(raw, 'workspace.voice');
  if (!credentialCheck.ok) {
    return credentialCheck;
  }

  const candidate = raw as unknown as Record<string, unknown>;
  if (typeof candidate.enabled !== 'boolean') {
    return {
      ok: false,
      error: `Voice "enabled" setting for "${workspaceLabel}" must be a boolean.`
    };
  }

  const normalized: WorkspaceVoiceSettings = {
    enabled: candidate.enabled
  };

  for (const field of ['openingLine', 'readyLine', 'failureLine'] as const) {
    const rawVal = candidate[field];
    if (rawVal === undefined || rawVal === null) {
      continue;
    }
    if (typeof rawVal !== 'string') {
      return {
        ok: false,
        error: `Voice "${field}" for "${workspaceLabel}" must be a string.`
      };
    }
    const trimmed = rawVal.trim();
    if (trimmed.length > MAX_VOICE_LINE_LENGTH) {
      return {
        ok: false,
        error: `Voice "${field}" for "${workspaceLabel}" must be ${MAX_VOICE_LINE_LENGTH} characters or fewer.`
      };
    }
    if (trimmed.length > 0) {
      normalized[field] = trimmed;
    }
  }

  return { ok: true, value: normalized };
}

export function validateConfig(raw: unknown): ValidationResult<TaskDockConfig> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Configuration must be a JSON object.' };
  }

  const credentialCheck = assertNoCredentialFields(raw, 'config');
  if (!credentialCheck.ok) {
    return credentialCheck;
  }

  const candidate = raw as Record<string, unknown>;
  if (candidate.schemaVersion !== CONFIG_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported config schemaVersion "${String(candidate.schemaVersion)}". Expected ${CONFIG_SCHEMA_VERSION}.`
    };
  }

  if (!Array.isArray(candidate.accounts)) {
    return { ok: false, error: 'Configuration "accounts" must be an array.' };
  }

  if (!Array.isArray(candidate.workspaces)) {
    return { ok: false, error: 'Configuration "workspaces" must be an array.' };
  }

  const validatedAccounts: AccountProfile[] = [];
  const accountIds = new Set<string>();

  for (const rawAccount of candidate.accounts) {
    if (rawAccount === null || typeof rawAccount !== 'object' || Array.isArray(rawAccount)) {
      return { ok: false, error: 'Each account entry must be an object.' };
    }
    const acc = rawAccount as Record<string, unknown>;
    if (typeof acc.id !== 'string' || acc.id.trim().length === 0) {
      return { ok: false, error: 'Each account entry must have a non-empty string id.' };
    }
    if (accountIds.has(acc.id)) {
      return { ok: false, error: `Duplicate account id "${acc.id}".` };
    }
    const check = validateAccountInput({
      label: acc.label as string,
      chromeProfileDirectory: acc.chromeProfileDirectory as string
    });
    if (!check.ok) {
      return check;
    }
    accountIds.add(acc.id);
    validatedAccounts.push({
      id: acc.id,
      ...check.value
    });
  }

  const validatedWorkspaces: Workspace[] = [];
  const workspaceIds = new Set<string>();

  for (const rawWorkspace of candidate.workspaces) {
    if (
      rawWorkspace === null ||
      typeof rawWorkspace !== 'object' ||
      Array.isArray(rawWorkspace)
    ) {
      return { ok: false, error: 'Each workspace entry must be an object.' };
    }

    const ws = rawWorkspace as Record<string, unknown>;
    if (typeof ws.id !== 'string' || ws.id.trim().length === 0) {
      return { ok: false, error: 'Each workspace entry must have a non-empty string id.' };
    }
    if (workspaceIds.has(ws.id)) {
      return { ok: false, error: `Duplicate workspace id "${ws.id}".` };
    }

    const nameCheck = validateWorkspaceName(ws.name as string);
    if (!nameCheck.ok) {
      return nameCheck;
    }

    if (!Array.isArray(ws.resources)) {
      return {
        ok: false,
        error: `Workspace "${nameCheck.value}" resources must be an array.`
      };
    }

    const validatedResources: WorkspaceResource[] = [];
    const resourceIds = new Set<string>();
    const antigravityFolderIds = new Set<string>();

    for (const rawRes of ws.resources) {
      if (
        rawRes !== null &&
        typeof rawRes === 'object' &&
        !Array.isArray(rawRes) &&
        (rawRes as Record<string, unknown>).type === 'antigravity_folder' &&
        typeof (rawRes as Record<string, unknown>).id === 'string'
      ) {
        antigravityFolderIds.add((rawRes as Record<string, unknown>).id as string);
      }
    }

    for (const rawRes of ws.resources) {
      if (rawRes === null || typeof rawRes !== 'object' || Array.isArray(rawRes)) {
        return {
          ok: false,
          error: `Each resource in workspace "${nameCheck.value}" must be an object.`
        };
      }
      const res = rawRes as Record<string, unknown>;
      if (typeof res.id !== 'string' || res.id.trim().length === 0) {
        return {
          ok: false,
          error: `Each resource in workspace "${nameCheck.value}" must have a non-empty string id.`
        };
      }
      if (resourceIds.has(res.id)) {
        return {
          ok: false,
          error: `Duplicate resource id "${res.id}" in workspace "${nameCheck.value}".`
        };
      }

      const { id, ...rest } = res;
      const resCheck = validateResourceInput(
        rest as unknown as WorkspaceResourceInput,
        validatedAccounts
      );
      if (!resCheck.ok) {
        return resCheck;
      }

      if (
        resCheck.value.type === 'antigravity_command' &&
        !antigravityFolderIds.has(resCheck.value.antigravityFolderId)
      ) {
        return {
          ok: false,
          error: `Antigravity command "${resCheck.value.label}" in workspace "${nameCheck.value}" references a missing Antigravity project folder ("${resCheck.value.antigravityFolderId}").`
        };
      }

      resourceIds.add(id as string);
      validatedResources.push({
        id: id as string,
        ...resCheck.value
      } as WorkspaceResource);
    }

    const wordTemplateCheck = validateWordTemplate(
      ws.wordTemplate as WordTemplateConfig | null | undefined
    );
    if (!wordTemplateCheck.ok) {
      return wordTemplateCheck;
    }

    let desktopShortcutPath: string | undefined;
    if (ws.desktopShortcutPath !== undefined && ws.desktopShortcutPath !== null) {
      if (
        typeof ws.desktopShortcutPath !== 'string' ||
        ws.desktopShortcutPath.trim().length === 0 ||
        !/\.lnk$/i.test(ws.desktopShortcutPath.trim())
      ) {
        return {
          ok: false,
          error: `Workspace "${nameCheck.value}" desktopShortcutPath must be a valid .lnk path.`
        };
      }
      desktopShortcutPath = ws.desktopShortcutPath.trim();
    }

    const voiceCheck = validateWorkspaceVoiceSettings(
      ws.voice as WorkspaceVoiceSettings | null | undefined,
      nameCheck.value
    );
    if (!voiceCheck.ok) {
      return voiceCheck;
    }

    workspaceIds.add(ws.id);
    validatedWorkspaces.push({
      id: ws.id,
      name: nameCheck.value,
      resources: validatedResources,
      wordTemplate: wordTemplateCheck.value,
      ...(desktopShortcutPath ? { desktopShortcutPath } : {}),
      ...(voiceCheck.value ? { voice: voiceCheck.value } : {})
    });
  }

  const userVoiceCheck = validateUserVoiceSettings(
    candidate.voiceSettings as UserVoiceSettings | null | undefined
  );
  if (!userVoiceCheck.ok) {
    return userVoiceCheck;
  }

  return {
    ok: true,
    value: {
      schemaVersion: CONFIG_SCHEMA_VERSION,
      accounts: validatedAccounts,
      workspaces: validatedWorkspaces,
      ...(userVoiceCheck.value ? { voiceSettings: userVoiceCheck.value } : {})
    }
  };
}

export function isBrowserLink(resource: WorkspaceResource): resource is BrowserLinkResource {
  return resource.type === 'browser_link';
}

export function isAntigravityFolder(
  resource: WorkspaceResource
): resource is AntigravityFolderResource {
  return resource.type === 'antigravity_folder';
}

export function isAntigravityCommand(
  resource: WorkspaceResource
): resource is AntigravityCommandResource {
  return resource.type === 'antigravity_command';
}
