import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const loadProtection = '[void][Reflection.Assembly]::Load("System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a"); $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser; $inputValue = [Console]::In.ReadToEnd();';
const scripts = {
  protect: '$data = [Text.Encoding]::UTF8.GetBytes($inputValue); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($data, $null, $scope))',
  unprotect: '$data = [Convert]::FromBase64String($inputValue); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($data, $null, $scope))',
};

function useWindowsKeyProtection(operation: keyof typeof scripts, value: string): Promise<string> {
  const powershell = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe',
  );

  // Pass the value over stdin so it never appears in command-line arguments.
  return new Promise((resolve, reject) => {
    const child = execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${loadProtection} ${scripts[operation]}`],
      { windowsHide: true, timeout: 5000 },
      (error, stdout) => {
        if (error || !stdout.trim()) {
          reject(new Error('Windows could not protect or read the Linear API key.'));
        } else {
          resolve(stdout.trim());
        }
      },
    );
    child.stdin?.on('error', () => {});
    child.stdin?.end(value);
  });
}

export function createKeyStore(
  file = path.join(
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
    'OpenAI', 'Linear Board', 'api-key.dpapi',
  ),
) {
  let cached: { encrypted: string; key: string } | undefined;

  return {
    async read(): Promise<string | null> {
      let encrypted: string;
      try {
        encrypted = await fs.readFile(file, 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      if (cached?.encrypted === encrypted) return cached.key;
      const key = await useWindowsKeyProtection('unprotect', encrypted);
      cached = { encrypted, key };
      return key;
    },

    async save(key: string): Promise<void> {
      const encrypted = await useWindowsKeyProtection('protect', key);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, encrypted, { flag: 'wx' });
        await fs.rename(temporary, file);
      } finally {
        await fs.rm(temporary, { force: true }).catch(() => {});
      }
      cached = { encrypted, key };
    },
  };
}
