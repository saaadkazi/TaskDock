import fs from 'node:fs';
import path from 'node:path';
import type { ResourceLaunchResult } from '../../shared/launchTypes';
import type { ValidationResult, WordTemplateConfig } from '../../shared/types';
import {
  validateCustomWordOutputName,
  validateWordTemplate
} from '../../shared/validation';
import {
  buildCleanChildEnv,
  createDefaultProcessRunner,
  type ProcessRunner
} from './processSpawn';
import { locateWordExecutable } from './wordLocator';

export const WORD_TEMPLATE_RESOURCE_ID = 'word_template' as const;
const MAX_COLLISION_ATTEMPTS = 10000;

export interface GeneratedWordDocument {
  createdFileName: string;
  createdFilePath: string;
}

export interface WordTemplateLauncherDeps {
  runner?: ProcessRunner;
  locateWord?: () => string | null;
  baseEnv?: NodeJS.ProcessEnv;
}

function formatErrorReason(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return String(err);
}

/**
 * Resolves and validates the base .docx filename for a configured Word template
 * according to the workspace's saved naming preference.
 */
export function resolveBaseWordOutputName(
  template: WordTemplateConfig
): ValidationResult<string> {
  if (template.namingMode === 'custom') {
    return validateCustomWordOutputName(template.customOutputName ?? '');
  }

  const basename = path.win32.basename(template.masterPath.trim());
  if (!basename || basename.trim().length === 0) {
    return { ok: false, error: 'Could not determine filename from master Word template path.' };
  }

  return validateCustomWordOutputName(basename);
}

function verifyMasterAndDestination(template: WordTemplateConfig): ValidationResult<{
  masterPath: string;
  destinationFolder: string;
  baseOutputName: string;
}> {
  const configCheck = validateWordTemplate(template);
  if (!configCheck.ok || !configCheck.value) {
    return {
      ok: false,
      error: configCheck.ok ? 'Word template configuration is empty.' : configCheck.error
    };
  }

  const validated = configCheck.value;
  const baseNameCheck = resolveBaseWordOutputName(validated);
  if (!baseNameCheck.ok) {
    return baseNameCheck;
  }

  let masterStat: fs.Stats;
  try {
    masterStat = fs.statSync(validated.masterPath);
  } catch {
    return {
      ok: false,
      error: `Master Word template not found: "${validated.masterPath}".`
    };
  }

  if (!masterStat.isFile()) {
    return {
      ok: false,
      error: `Master Word template path is not a file: "${validated.masterPath}".`
    };
  }

  try {
    fs.accessSync(validated.masterPath, fs.constants.R_OK);
  } catch {
    return {
      ok: false,
      error: `Master Word template is not readable: "${validated.masterPath}".`
    };
  }

  let destStat: fs.Stats;
  try {
    destStat = fs.statSync(validated.destinationFolder);
  } catch {
    return {
      ok: false,
      error: `Word template destination folder not found: "${validated.destinationFolder}".`
    };
  }

  if (!destStat.isDirectory()) {
    return {
      ok: false,
      error: `Word template destination path is not a folder: "${validated.destinationFolder}".`
    };
  }

  return {
    ok: true,
    value: {
      masterPath: validated.masterPath,
      destinationFolder: validated.destinationFolder,
      baseOutputName: baseNameCheck.value
    }
  };
}

/**
 * Copies the master .docx template into a fresh, non-overwriting file in destinationFolder.
 * - Uses exclusive atomic creation ('wx') with incrementing numeric suffixes: Name.docx, Name (2).docx, Name (3).docx, ...
 * - Clears any read-only bit ONLY on the generated copy so it is immediately editable.
 * - Never modifies the master template file or any pre-existing files.
 */
export function generateFreshWordDocument(
  template: WordTemplateConfig
): ValidationResult<GeneratedWordDocument> {
  const precheck = verifyMasterAndDestination(template);
  if (!precheck.ok) {
    return precheck;
  }

  const { masterPath, destinationFolder, baseOutputName } = precheck.value;

  let masterBytes: Buffer;
  try {
    masterBytes = fs.readFileSync(masterPath);
  } catch (err) {
    return {
      ok: false,
      error: `Failed to read master Word template "${masterPath}": ${formatErrorReason(err)}`
    };
  }

  const stem = baseOutputName.slice(0, -'.docx'.length);

  for (let suffix = 1; suffix <= MAX_COLLISION_ATTEMPTS; suffix += 1) {
    const candidateFileName = suffix === 1 ? `${stem}.docx` : `${stem} (${suffix}).docx`;
    const candidatePath = path.join(destinationFolder, candidateFileName);

    let fd: number | null = null;
    try {
      // 'wx' enforces O_CREAT | O_EXCL at the OS level so existing files are never overwritten.
      fd = fs.openSync(candidatePath, 'wx');
      fs.writeFileSync(fd, masterBytes);
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;

      // Ensure the newly generated copy is writable even if the master template is read-only.
      fs.chmodSync(candidatePath, 0o666);

      return {
        ok: true,
        value: {
          createdFileName: candidateFileName,
          createdFilePath: candidatePath
        }
      };
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // Best-effort cleanup
        }
      }

      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EEXIST') {
        continue;
      }

      // Remove partial newly created file if writing/chmod failed after creation
      if (code !== 'EACCES' && code !== 'EPERM' && fs.existsSync(candidatePath)) {
        try {
          fs.unlinkSync(candidatePath);
        } catch {
          // Best-effort cleanup
        }
      }

      return {
        ok: false,
        error: `Failed to create Word document in "${destinationFolder}": ${formatErrorReason(err)}`
      };
    }
  }

  return {
    ok: false,
    error: `Could not find an unused output filename for "${baseOutputName}" in "${destinationFolder}".`
  };
}

/**
 * Generates a fresh .docx copy from the workspace's optional Word template and opens it
 * detached in Microsoft Word.
 * - Returns null when template is null/undefined (creates zero files).
 * - Validates master template, destination folder, naming, and Word availability before
 *   creating any file so unavailable Word does not leave orphan files behind.
 */
export async function launchWordTemplate(
  template: WordTemplateConfig | null | undefined,
  deps: WordTemplateLauncherDeps = {}
): Promise<ResourceLaunchResult | null> {
  if (template === null || template === undefined) {
    return null;
  }

  const displayName =
    template.namingMode === 'custom' && template.customOutputName?.trim()
      ? template.customOutputName.trim()
      : path.win32.basename(template.masterPath.trim()) || 'Word Template';

  const precheck = verifyMasterAndDestination(template);
  if (!precheck.ok) {
    return {
      resourceId: WORD_TEMPLATE_RESOURCE_ID,
      resourceType: 'word_template',
      displayName,
      target: template.masterPath.trim(),
      status: 'error',
      message: precheck.error
    };
  }

  const locateWord = deps.locateWord ?? (() => locateWordExecutable({ env: deps.baseEnv }));
  const wordExe = locateWord();
  if (!wordExe) {
    return {
      resourceId: WORD_TEMPLATE_RESOURCE_ID,
      resourceType: 'word_template',
      displayName,
      target: precheck.value.masterPath,
      status: 'error',
      message:
        'Microsoft Word installation was not found on this PC. Verify Microsoft Word is installed before launching the Word template.'
    };
  }

  const generated = generateFreshWordDocument(template);
  if (!generated.ok) {
    return {
      resourceId: WORD_TEMPLATE_RESOURCE_ID,
      resourceType: 'word_template',
      displayName,
      target: precheck.value.masterPath,
      status: 'error',
      message: generated.error
    };
  }

  const { createdFileName, createdFilePath } = generated.value;
  const runner = deps.runner ?? createDefaultProcessRunner();

  try {
    // '/n' opens a clean new Word window cleanly whether Word is closed or already running
    // with other open documents, without disturbing existing documents.
    await runner.spawnDetached({
      command: wordExe,
      args: ['/n', createdFilePath],
      env: buildCleanChildEnv(deps.baseEnv)
    });

    return {
      resourceId: WORD_TEMPLATE_RESOURCE_ID,
      resourceType: 'word_template',
      displayName: createdFileName,
      target: createdFilePath,
      status: 'success',
      message: `Created "${createdFileName}" and opened it in Microsoft Word.`,
      createdFileName,
      createdFilePath
    };
  } catch (err) {
    return {
      resourceId: WORD_TEMPLATE_RESOURCE_ID,
      resourceType: 'word_template',
      displayName: createdFileName,
      target: createdFilePath,
      status: 'error',
      message: `Created "${createdFileName}" in "${precheck.value.destinationFolder}", but failed to open Microsoft Word: ${formatErrorReason(err)}`,
      createdFileName,
      createdFilePath
    };
  }
}
