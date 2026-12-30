import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProcessRunner } from '../electron/launchers/processSpawn';
import { locateWordExecutable } from '../electron/launchers/wordLocator';
import {
  generateFreshWordDocument,
  launchWordTemplate,
  resolveBaseWordOutputName
} from '../electron/launchers/wordTemplateLauncher';
import type { WordTemplateConfig } from '../shared/types';

const tempDirs: string[] = [];

function sha256(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function createTempWordEnv(masterName = 'Master_Practical.docx'): {
  rootDir: string;
  masterPath: string;
  destinationFolder: string;
} {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdock-phase10-'));
  tempDirs.push(rootDir);

  const templatesDir = path.join(rootDir, 'Master Templates');
  const destinationFolder = path.join(rootDir, 'Practical Outputs');
  const masterPath = path.join(templatesDir, masterName);

  fs.mkdirSync(templatesDir, { recursive: true });
  fs.mkdirSync(destinationFolder, { recursive: true });
  fs.writeFileSync(masterPath, Buffer.from('PK\x03\x04mock-docx-master-payload-v1'));

  return { rootDir, masterPath, destinationFolder };
}

function createMockRunner(): {
  runner: ProcessRunner;
  spawnDetached: ReturnType<typeof vi.fn<ProcessRunner['spawnDetached']>>;
} {
  const spawnDetached = vi.fn<ProcessRunner['spawnDetached']>().mockResolvedValue(undefined);
  const openWithShell = vi.fn<ProcessRunner['openWithShell']>().mockResolvedValue(undefined);
  return {
    runner: { spawnDetached, openWithShell },
    spawnDetached
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      // Clear read-only flags on test fixtures before recursive cleanup
      const walk = (target: string) => {
        for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
          const full = path.join(target, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else {
            try {
              fs.chmodSync(full, 0o666);
            } catch {
              // ignore
            }
          }
        }
      };
      walk(dir);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Phase 10 Optional .docx Word Template Generator & Word Launcher', () => {
  describe('Dynamic Microsoft Word Locator', () => {
    it('locates WINWORD.EXE from Program Files or Registry App Paths without hard-coded paths', () => {
      const pf = path.join('C:', 'Program Files');
      const expected = path.join(pf, 'Microsoft Office', 'root', 'Office16', 'WINWORD.EXE');

      expect(
        locateWordExecutable({
          env: { ProgramFiles: pf },
          fileExists: (p) => p === expected,
          queryRegistryWordPath: () => null
        })
      ).toBe(expected);

      const customWord = path.join('D:', 'Office', 'WINWORD.EXE');
      expect(
        locateWordExecutable({
          env: { ProgramFiles: pf },
          fileExists: (p) => p === customWord,
          queryRegistryWordPath: () => customWord
        })
      ).toBe(customWord);

      expect(
        locateWordExecutable({
          env: { ProgramFiles: pf },
          fileExists: () => false,
          queryRegistryWordPath: () => null
        })
      ).toBeNull();
    });
  });

  describe('No-Op & Output Naming Resolution', () => {
    it('returns null and creates zero files when workspace has no configured Word template', async () => {
      const { runner, spawnDetached } = createMockRunner();
      expect(await launchWordTemplate(null, { runner })).toBeNull();
      expect(await launchWordTemplate(undefined, { runner })).toBeNull();
      expect(spawnDetached).not.toHaveBeenCalled();
    });

    it('resolves template_filename and custom naming modes cleanly and auto-appends .docx', () => {
      expect(
        resolveBaseWordOutputName({
          masterPath: 'C:\\Templates\\Lab_Master.docx',
          destinationFolder: 'C:\\Out',
          namingMode: 'template_filename'
        })
      ).toEqual({ ok: true, value: 'Lab_Master.docx' });

      expect(
        resolveBaseWordOutputName({
          masterPath: 'C:\\Templates\\Lab_Master.docx',
          destinationFolder: 'C:\\Out',
          namingMode: 'custom',
          customOutputName: 'Week 04 Practical'
        })
      ).toEqual({ ok: true, value: 'Week 04 Practical.docx' });

      expect(
        resolveBaseWordOutputName({
          masterPath: 'C:\\Templates\\Lab_Master.docx',
          destinationFolder: 'C:\\Out',
          namingMode: 'custom',
          customOutputName: 'Bad:Name?'
        }).ok
      ).toBe(false);
    });
  });

  describe('Collision-Safe Generation, Untouched Read-Only Master & Detached Word Launch', () => {
    it('creates Name.docx, Name (2).docx, Name (3).docx without overwriting prior files and launches Word detached', async () => {
      const { masterPath, destinationFolder } = createTempWordEnv('Master.docx');
      const { runner, spawnDetached } = createMockRunner();
      const fakeWordExe = 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE';

      const template: WordTemplateConfig = {
        masterPath,
        destinationFolder,
        namingMode: 'custom',
        customOutputName: 'Practical'
      };

      const first = await launchWordTemplate(template, {
        runner,
        locateWord: () => fakeWordExe,
        baseEnv: { PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1' }
      });
      expect(first?.status).toBe('success');
      expect(first?.createdFileName).toBe('Practical.docx');
      expect(first?.createdFilePath).toBe(path.join(destinationFolder, 'Practical.docx'));

      // Modify first generated file to prove subsequent launches never overwrite it
      fs.writeFileSync(first!.createdFilePath!, 'user-edited-doc-1', 'utf-8');

      const second = await launchWordTemplate(template, {
        runner,
        locateWord: () => fakeWordExe
      });
      expect(second?.status).toBe('success');
      expect(second?.createdFileName).toBe('Practical (2).docx');

      const third = await launchWordTemplate(template, {
        runner,
        locateWord: () => fakeWordExe
      });
      expect(third?.status).toBe('success');
      expect(third?.createdFileName).toBe('Practical (3).docx');

      // Verify first file still has user edits (never overwritten!)
      expect(fs.readFileSync(first!.createdFilePath!, 'utf-8')).toBe('user-edited-doc-1');

      // Verify Word was launched detached with '/n' and exact created paths, stripping ELECTRON_RUN_AS_NODE
      expect(spawnDetached).toHaveBeenCalledTimes(3);
      expect(spawnDetached).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          command: fakeWordExe,
          args: ['/n', path.join(destinationFolder, 'Practical.docx')]
        })
      );
      expect(spawnDetached.mock.calls[0][0].env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    });

    it('keeps a read-only master .docx byte-for-byte unchanged and read-only while making the generated copy editable', () => {
      const { masterPath, destinationFolder } = createTempWordEnv('ReadOnly_Master.docx');
      const originalHash = sha256(masterPath);

      // Mark master read-only
      fs.chmodSync(masterPath, 0o444);
      const originalStat = fs.statSync(masterPath);

      const generated = generateFreshWordDocument({
        masterPath,
        destinationFolder,
        namingMode: 'template_filename'
      });

      expect(generated.ok).toBe(true);
      if (!generated.ok) throw new Error(generated.error);

      expect(generated.value.createdFileName).toBe('ReadOnly_Master.docx');
      expect(sha256(generated.value.createdFilePath)).toBe(originalHash);

      // Generated copy must be writable/editable
      expect(() => fs.accessSync(generated.value.createdFilePath, fs.constants.W_OK)).not.toThrow();
      fs.appendFileSync(generated.value.createdFilePath, Buffer.from('-edited'));

      // Master must remain byte-for-byte unchanged, same mtime, and still read-only
      expect(sha256(masterPath)).toBe(originalHash);
      const afterStat = fs.statSync(masterPath);
      expect(afterStat.mtimeMs).toBe(originalStat.mtimeMs);
      expect(() => fs.accessSync(masterPath, fs.constants.W_OK)).toThrow();
    });
  });

  describe('Error Handling for Missing Master, Missing Destination & Unavailable Word', () => {
    it('returns clear specific errors without creating or modifying any files', async () => {
      const { masterPath, destinationFolder } = createTempWordEnv();
      const { runner, spawnDetached } = createMockRunner();
      const fakeWordExe = 'C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE';

      // 1. Missing master .docx
      const missingMaster = await launchWordTemplate(
        {
          masterPath: path.join(destinationFolder, 'DoesNotExist.docx'),
          destinationFolder,
          namingMode: 'template_filename'
        },
        { runner, locateWord: () => fakeWordExe }
      );
      expect(missingMaster?.status).toBe('error');
      expect(missingMaster?.message).toMatch(/Master Word template not found/i);

      // 2. Missing destination folder
      const missingDest = await launchWordTemplate(
        {
          masterPath,
          destinationFolder: path.join(destinationFolder, 'MissingSubdir'),
          namingMode: 'template_filename'
        },
        { runner, locateWord: () => fakeWordExe }
      );
      expect(missingDest?.status).toBe('error');
      expect(missingDest?.message).toMatch(/destination folder not found/i);

      // 3. Unavailable Microsoft Word installation -> error & zero orphan files created
      const missingWord = await launchWordTemplate(
        {
          masterPath,
          destinationFolder,
          namingMode: 'custom',
          customOutputName: 'ShouldNotBeCreated'
        },
        { runner, locateWord: () => null }
      );
      expect(missingWord?.status).toBe('error');
      expect(missingWord?.message).toMatch(/Microsoft Word installation was not found/i);

      // Zero files created in destinationFolder and zero Word launches attempted
      expect(fs.readdirSync(destinationFolder)).toEqual([]);
      expect(spawnDetached).not.toHaveBeenCalled();
    });
  });
});
