import type { ResourceLaunchResult } from '../../shared/launchTypes';
import type { AccountProfile, BrowserLinkResource, ValidationResult } from '../../shared/types';
import {
  validateBrowserUrl,
  validateChromeProfileDirectory
} from '../../shared/validation';
import {
  chromeProfileDirectoryExists,
  locateChromeExecutable
} from './chromeLocator';
import {
  buildCleanChildEnv,
  createDefaultProcessRunner,
  type ProcessRunner
} from './processSpawn';

export interface ChromeLauncherDeps {
  runner?: ProcessRunner;
  locateChrome?: () => string | null;
  profileDirectoryExists?: (profileDir: string) => boolean;
  baseEnv?: NodeJS.ProcessEnv;
  /** Short stagger (ms) between launching distinct Chrome profiles so IPC handoff stays reliable. */
  interProfileDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface ResolvedBrowserLink {
  index: number;
  link: BrowserLinkResource;
  displayName: string;
  normalizedUrl: string;
  account: AccountProfile;
  profileDirectory: string;
}

export interface ProfileLaunchGroup {
  profileDirectory: string;
  entries: ResolvedBrowserLink[];
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getLinkDisplayName(link: BrowserLinkResource): string {
  if (link.label && link.label.trim().length > 0) {
    return link.label.trim();
  }
  return link.url.trim();
}

function formatErrorReason(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return String(err);
}

/**
 * Constructs safe argv entries for chrome.exe without shell interpolation.
 * Node's spawn(..., { shell: false }) passes each element verbatim to Win32 CreateProcessW,
 * preserving spaces in profile names (e.g., "Profile 1") and special characters in URLs.
 */
export function buildChromeLaunchArgs(profileDirectory: string, urls: readonly string[]): string[] {
  return [`--profile-directory=${profileDirectory}`, ...urls];
}

/**
 * Groups validated browser links by their assigned Chrome profile directory while
 * preserving first-seen profile order and per-profile URL order.
 */
export function groupLinksByProfile(entries: readonly ResolvedBrowserLink[]): ProfileLaunchGroup[] {
  const byProfile = new Map<string, ProfileLaunchGroup>();

  for (const entry of entries) {
    const existing = byProfile.get(entry.profileDirectory);
    if (existing) {
      existing.entries.push(entry);
    } else {
      byProfile.set(entry.profileDirectory, {
        profileDirectory: entry.profileDirectory,
        entries: [entry]
      });
    }
  }

  return Array.from(byProfile.values());
}

/**
 * Launches one or more browser links in Google Chrome under their assigned existing Chrome profiles.
 * - Never discovers profiles automatically and never stores or uses passwords.
 * - Verifies each configured Chrome profile directory exists before invoking Chrome,
 *   preventing Chrome from silently creating a blank profile or falling back to Default.
 * - Groups links assigned to the same profile into a single Chrome invocation and
 *   launches distinct profiles independently, isolating errors per link/profile.
 */
export async function launchBrowserLinks(
  links: readonly BrowserLinkResource[],
  accounts: readonly AccountProfile[],
  deps: ChromeLauncherDeps = {}
): Promise<ResourceLaunchResult[]> {
  if (links.length === 0) {
    return [];
  }

  const runner = deps.runner ?? createDefaultProcessRunner();
  const locateChrome = deps.locateChrome ?? (() => locateChromeExecutable({ env: deps.baseEnv }));
  const profileExists =
    deps.profileDirectoryExists ??
    ((profileDir: string) => chromeProfileDirectoryExists(profileDir, { env: deps.baseEnv }));
  const interProfileDelayMs = deps.interProfileDelayMs ?? 150;
  const sleep = deps.sleep ?? defaultSleep;

  const accountById = new Map(accounts.map((acc) => [acc.id, acc]));
  const results: Array<ResourceLaunchResult | undefined> = new Array(links.length);
  const validEntries: ResolvedBrowserLink[] = [];

  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    const displayName = getLinkDisplayName(link);
    const rawUrl = link.url.trim();

    const urlCheck = validateBrowserUrl(rawUrl);
    if (!urlCheck.ok) {
      results[i] = {
        resourceId: link.id,
        resourceType: 'browser_link',
        displayName,
        target: rawUrl,
        status: 'error',
        message: `Invalid browser link "${displayName}": ${urlCheck.error}`
      };
      continue;
    }

    if (!link.accountId || link.accountId.trim().length === 0) {
      results[i] = {
        resourceId: link.id,
        resourceType: 'browser_link',
        displayName,
        target: urlCheck.value,
        status: 'error',
        message: `Browser link "${displayName}" has no assigned TaskDock account/Chrome profile. Assign an account in Workspace Editor before launching.`
      };
      continue;
    }

    const account = accountById.get(link.accountId);
    if (!account) {
      results[i] = {
        resourceId: link.id,
        resourceType: 'browser_link',
        displayName,
        target: urlCheck.value,
        status: 'error',
        message: `Assigned account "${link.accountId}" for browser link "${displayName}" was not found. Reassign this link to a configured account.`
      };
      continue;
    }

    const profileSyntax = validateChromeProfileDirectory(account.chromeProfileDirectory);
    if (!profileSyntax.ok) {
      results[i] = {
        resourceId: link.id,
        resourceType: 'browser_link',
        displayName,
        target: urlCheck.value,
        status: 'error',
        message: `Invalid Chrome profile directory "${account.chromeProfileDirectory}" for account "${account.label}": ${profileSyntax.error}`
      };
      continue;
    }

    // Critical guard: verify the existing profile directory on disk before invoking Chrome
    // so Chrome can never create a blank profile or fall back to Default.
    if (!profileExists(profileSyntax.value)) {
      results[i] = {
        resourceId: link.id,
        resourceType: 'browser_link',
        displayName,
        target: urlCheck.value,
        status: 'error',
        message: `Chrome profile directory "${profileSyntax.value}" assigned to "${account.label}" was not found on this PC. Verify the profile folder name in Account Setup; TaskDock will not fall back to Default.`
      };
      continue;
    }

    validEntries.push({
      index: i,
      link,
      displayName,
      normalizedUrl: urlCheck.value,
      account,
      profileDirectory: profileSyntax.value
    });
  }

  if (validEntries.length === 0) {
    return results as ResourceLaunchResult[];
  }

  const chromeExe = locateChrome();
  if (!chromeExe) {
    for (const entry of validEntries) {
      results[entry.index] = {
        resourceId: entry.link.id,
        resourceType: 'browser_link',
        displayName: entry.displayName,
        target: entry.normalizedUrl,
        status: 'error',
        message: `Google Chrome installation was not found on this PC. Cannot open "${entry.displayName}".`
      };
    }
    return results as ResourceLaunchResult[];
  }

  const groups = groupLinksByProfile(validEntries);

  for (let groupIdx = 0; groupIdx < groups.length; groupIdx += 1) {
    const group = groups[groupIdx];
    const urls = group.entries.map((entry) => entry.normalizedUrl);
    const args = buildChromeLaunchArgs(group.profileDirectory, urls);

    try {
      await runner.spawnDetached({
        command: chromeExe,
        args,
        env: buildCleanChildEnv(deps.baseEnv)
      });

      for (const entry of group.entries) {
        results[entry.index] = {
          resourceId: entry.link.id,
          resourceType: 'browser_link',
          displayName: entry.displayName,
          target: entry.normalizedUrl,
          status: 'success',
          message: `Opened "${entry.displayName}" in Google Chrome profile "${entry.profileDirectory}" (${entry.account.label}).`
        };
      }
    } catch (err) {
      const reason = formatErrorReason(err);
      for (const entry of group.entries) {
        results[entry.index] = {
          resourceId: entry.link.id,
          resourceType: 'browser_link',
          displayName: entry.displayName,
          target: entry.normalizedUrl,
          status: 'error',
          message: `Failed to open "${entry.displayName}" in Chrome profile "${entry.profileDirectory}": ${reason}`
        };
      }
    }

    if (groupIdx < groups.length - 1 && interProfileDelayMs > 0) {
      await sleep(interProfileDelayMs);
    }
  }

  return results as ResourceLaunchResult[];
}

export async function launchBrowserLink(
  link: BrowserLinkResource,
  accounts: readonly AccountProfile[],
  deps: ChromeLauncherDeps = {}
): Promise<ResourceLaunchResult> {
  const [result] = await launchBrowserLinks([link], accounts, deps);
  return result;
}

export interface ChromeProfileTestSuccess {
  profileDirectory: string;
  message: string;
}

/**
 * Safely tests a manually configured Chrome profile directory by opening a new blank
 * (`about:blank`) Chrome window using that profile so the user can visually confirm
 * the profile avatar.
 * - Verifies profile directory existence first (never creates a blank profile or falls back to Default).
 * - Never opens private URLs, restores prior tabs, inspects cookies/credentials/account contents,
 *   or discovers profiles automatically.
 */
export async function testChromeProfile(
  profileDirectory: string,
  deps: ChromeLauncherDeps = {}
): Promise<ValidationResult<ChromeProfileTestSuccess>> {
  const profileSyntax = validateChromeProfileDirectory(profileDirectory);
  if (!profileSyntax.ok) {
    return profileSyntax;
  }

  const profileExists =
    deps.profileDirectoryExists ??
    ((profileDir: string) => chromeProfileDirectoryExists(profileDir, { env: deps.baseEnv }));

  if (!profileExists(profileSyntax.value)) {
    return {
      ok: false,
      error: `Chrome profile directory "${profileSyntax.value}" was not found on this PC. Check chrome://version in Chrome to verify the folder name; TaskDock will not create a blank profile or fall back to Default.`
    };
  }

  const locateChrome = deps.locateChrome ?? (() => locateChromeExecutable({ env: deps.baseEnv }));
  const chromeExe = locateChrome();
  if (!chromeExe) {
    return {
      ok: false,
      error: 'Google Chrome installation was not found on this PC.'
    };
  }

  const runner = deps.runner ?? createDefaultProcessRunner();
  try {
    await runner.spawnDetached({
      command: chromeExe,
      args: [`--profile-directory=${profileSyntax.value}`, '--new-window', 'about:blank'],
      env: buildCleanChildEnv(deps.baseEnv)
    });

    return {
      ok: true,
      value: {
        profileDirectory: profileSyntax.value,
        message: `Opened a new blank Chrome window for profile "${profileSyntax.value}". Check the profile avatar in the top-right corner of Chrome to confirm this is the intended account.`
      }
    };
  } catch (err) {
    return {
      ok: false,
      error: `Failed to open Chrome profile "${profileSyntax.value}": ${formatErrorReason(err)}`
    };
  }
}
