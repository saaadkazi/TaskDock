import { describe, expect, it } from 'vitest';
import {
  CONFIG_SCHEMA_VERSION,
  createEmptyConfig,
  type AccountProfile,
  type TaskDockConfig,
  type WorkspaceResourceInput
} from '../shared/types';
import {
  findAccountReferences,
  validateAccountDeletion,
  validateAccountInput,
  validateConfig,
  validateCustomWordOutputName,
  validateResourceInput,
  validateWordTemplate,
  validateWorkspaceName
} from '../shared/validation';

const sampleAccounts: AccountProfile[] = [
  { id: 'acc-1', label: 'Personal Account', chromeProfileDirectory: 'Default' },
  { id: 'acc-2', label: 'College Account', chromeProfileDirectory: 'Profile 1' }
];

describe('Phase 3 Domain Validation Rules', () => {
  describe('Account / Chrome Profile Mapping', () => {
    it('accepts valid user-configured account labels and Chrome profile directories', () => {
      const result = validateAccountInput({
        label: '  Work Label  ',
        chromeProfileDirectory: '  Profile 2  '
      });

      expect(result).toEqual({
        ok: true,
        value: {
          label: 'Work Label',
          chromeProfileDirectory: 'Profile 2'
        }
      });
    });

    it('rejects empty labels, empty profile directories, and unsafe profile directory paths', () => {
      expect(validateAccountInput({ label: '   ', chromeProfileDirectory: 'Default' }).ok).toBe(
        false
      );
      expect(validateAccountInput({ label: 'Primary', chromeProfileDirectory: '' }).ok).toBe(false);
      expect(
        validateAccountInput({ label: 'Primary', chromeProfileDirectory: '../Default' }).ok
      ).toBe(false);
      expect(
        validateAccountInput({ label: 'Primary', chromeProfileDirectory: 'User Data\\Profile 1' })
          .ok
      ).toBe(false);
    });

    it('rejects any password or credential fields', () => {
      const withPassword = {
        label: 'Personal',
        chromeProfileDirectory: 'Default',
        password: 'never-allowed'
      } as unknown as Parameters<typeof validateAccountInput>[0];

      const result = validateAccountInput(withPassword);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toMatch(/credential|password/i);
      }
    });
  });

  describe('Workspace & Resource Validation', () => {
    it('validates non-empty workspace names', () => {
      expect(validateWorkspaceName('  Project Alpha  ')).toEqual({
        ok: true,
        value: 'Project Alpha'
      });
      expect(validateWorkspaceName('   ').ok).toBe(false);
    });

    it('accepts all five non-template resource types when valid', () => {
      const validResources: WorkspaceResourceInput[] = [
        { type: 'plain_folder', path: 'C:\\Work\\Notes', label: 'Notes Folder' },
        { type: 'antigravity_folder', path: 'C:\\Work\\My Project' },
        { type: 'local_file', path: 'C:\\Work\\reference.pdf' },
        { type: 'browser_link', url: 'https://example.com/docs', accountId: 'acc-1' },
        { type: 'desktop_app', path: 'C:\\Apps\\Tool.exe' },
        { type: 'desktop_app', path: 'C:\\Shortcuts\\Tool.LNK' }
      ];

      for (const item of validResources) {
        expect(validateResourceInput(item, sampleAccounts).ok).toBe(true);
      }
    });

    it('rejects browser links without a configured accountId (no silent default-profile fallback)', () => {
      const missingAccount = validateResourceInput(
        { type: 'browser_link', url: 'https://example.com', accountId: '' },
        sampleAccounts
      );
      expect(missingAccount.ok).toBe(false);
      if (!missingAccount.ok) {
        expect(missingAccount.error).toMatch(/account|profile/i);
      }

      const unknownAccount = validateResourceInput(
        { type: 'browser_link', url: 'https://example.com', accountId: 'acc-missing' },
        sampleAccounts
      );
      expect(unknownAccount.ok).toBe(false);

      const noAccountsConfigured = validateResourceInput(
        { type: 'browser_link', url: 'https://example.com', accountId: 'acc-1' },
        []
      );
      expect(noAccountsConfigured.ok).toBe(false);
    });

    it('rejects invalid browser link URLs', () => {
      expect(
        validateResourceInput(
          { type: 'browser_link', url: 'not-a-url', accountId: 'acc-1' },
          sampleAccounts
        ).ok
      ).toBe(false);

      expect(
        validateResourceInput(
          { type: 'browser_link', url: 'file:///C:/secret.txt', accountId: 'acc-1' },
          sampleAccounts
        ).ok
      ).toBe(false);
    });

    it('restricts desktop apps strictly to .exe and .lnk with no custom launch arguments', () => {
      expect(
        validateResourceInput(
          { type: 'desktop_app', path: 'C:\\Apps\\script.bat' },
          sampleAccounts
        ).ok
      ).toBe(false);

      expect(
        validateResourceInput(
          { type: 'desktop_app', path: 'ms-settings:display' },
          sampleAccounts
        ).ok
      ).toBe(false);

      const withArgs = {
        type: 'desktop_app',
        path: 'C:\\Apps\\Tool.exe',
        args: '--flag'
      } as unknown as WorkspaceResourceInput;
      expect(validateResourceInput(withArgs, sampleAccounts).ok).toBe(false);
    });
  });

  describe('Optional .docx Word Template & Custom Output Name Rules', () => {
    it('allows null/undefined for workspaces without a Word template', () => {
      expect(validateWordTemplate(null)).toEqual({ ok: true, value: null });
      expect(validateWordTemplate(undefined)).toEqual({ ok: true, value: null });
    });

    it('auto-appends .docx when missing and preserves valid base names', () => {
      expect(validateCustomWordOutputName('LabReport')).toEqual({
        ok: true,
        value: 'LabReport.docx'
      });
      expect(validateCustomWordOutputName('Lab Report v2')).toEqual({
        ok: true,
        value: 'Lab Report v2.docx'
      });
      expect(validateCustomWordOutputName('LabReport.docx')).toEqual({
        ok: true,
        value: 'LabReport.docx'
      });
      expect(validateCustomWordOutputName('LabReport.DOCX')).toEqual({
        ok: true,
        value: 'LabReport.docx'
      });
    });

    it('rejects empty, whitespace-only, or .docx-only custom output names', () => {
      expect(validateCustomWordOutputName('').ok).toBe(false);
      expect(validateCustomWordOutputName('    ').ok).toBe(false);
      expect(validateCustomWordOutputName('.docx').ok).toBe(false);
      expect(validateCustomWordOutputName('   .DOCX').ok).toBe(false);
    });

    it('rejects invalid Windows filename characters without silently altering the name', () => {
      const invalidNames = [
        'Lab\\Report',
        'Lab/Report',
        'Lab:Report',
        'Lab*Report',
        'Lab?Report',
        'Lab"Report',
        'Lab<Report',
        'Lab>Report',
        'Lab|Report',
        'Lab\u0007Report',
        'LabReport ',
        'LabReport.',
        'LabReport .docx',
        'LabReport..docx'
      ];

      for (const badName of invalidNames) {
        const result = validateCustomWordOutputName(badName);
        expect(result.ok, `Expected "${badName}" to fail validation`).toBe(false);
      }
    });

    it('rejects reserved Windows device names', () => {
      for (const reserved of ['CON', 'prn', 'AUX', 'nul', 'COM1', 'LPT9', 'CON.docx']) {
        expect(validateCustomWordOutputName(reserved).ok).toBe(false);
      }
    });

    it('rejects non-.docx master templates such as .dotx', () => {
      const result = validateWordTemplate({
        masterPath: 'C:\\Templates\\Master.dotx',
        destinationFolder: 'C:\\Practicals',
        namingMode: 'template_filename'
      });
      expect(result.ok).toBe(false);
    });

    it('validates custom naming preference and saves normalized .docx output name', () => {
      const result = validateWordTemplate({
        masterPath: 'C:\\Templates\\Master.docx',
        destinationFolder: 'C:\\Practicals',
        namingMode: 'custom',
        customOutputName: 'Experiment 01'
      });

      expect(result).toEqual({
        ok: true,
        value: {
          masterPath: 'C:\\Templates\\Master.docx',
          destinationFolder: 'C:\\Practicals',
          namingMode: 'custom',
          customOutputName: 'Experiment 01.docx'
        }
      });
    });
  });

  describe('Account Deletion Protection & Full Config Integrity', () => {
    it('blocks deleting an account still referenced by saved browser links and returns references', () => {
      const config: TaskDockConfig = {
        schemaVersion: CONFIG_SCHEMA_VERSION,
        accounts: sampleAccounts,
        workspaces: [
          {
            id: 'ws-1',
            name: 'Workspace One',
            resources: [
              {
                id: 'res-1',
                type: 'browser_link',
                url: 'https://example.com/a',
                accountId: 'acc-1',
                label: 'Docs'
              }
            ],
            wordTemplate: null
          }
        ]
      };

      expect(findAccountReferences(config, 'acc-1')).toEqual([
        {
          workspaceId: 'ws-1',
          workspaceName: 'Workspace One',
          resourceId: 'res-1',
          url: 'https://example.com/a',
          label: 'Docs'
        }
      ]);

      const blocked = validateAccountDeletion(config, 'acc-1');
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.references).toHaveLength(1);
        expect(blocked.error).toMatch(/Workspace One/);
      }

      const allowed = validateAccountDeletion(config, 'acc-2');
      expect(allowed).toEqual({ ok: true });
    });

    it('validates an empty first-run config and rejects invalid schema or dangling account references', () => {
      expect(validateConfig(createEmptyConfig()).ok).toBe(true);

      expect(validateConfig({ schemaVersion: 99, accounts: [], workspaces: [] }).ok).toBe(false);

      const danglingLinkConfig = {
        schemaVersion: CONFIG_SCHEMA_VERSION,
        accounts: [],
        workspaces: [
          {
            id: 'ws-1',
            name: 'Broken',
            resources: [
              {
                id: 'res-1',
                type: 'browser_link',
                url: 'https://example.com',
                accountId: 'missing-account'
              }
            ],
            wordTemplate: null
          }
        ]
      };
      expect(validateConfig(danglingLinkConfig).ok).toBe(false);
    });
  });
});
