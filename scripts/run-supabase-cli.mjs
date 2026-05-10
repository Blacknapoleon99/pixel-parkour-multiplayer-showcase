import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, '..');
const isWindows = process.platform === 'win32';

const candidateBinaries = isWindows
  ? [
      path.join(repoRoot, 'tools', 'supabase-cli', 'supabase.exe'),
      'supabase.exe',
      'supabase.cmd',
      'supabase',
    ]
  : [
      path.join(repoRoot, 'tools', 'supabase-cli', 'supabase'),
      'supabase',
    ];

const binary = candidateBinaries.find((candidate) => candidate.includes(path.sep) ? existsSync(candidate) : true);

if (!binary) {
  console.error('Supabase CLI was not found. Install it into tools/supabase-cli or put supabase on PATH.');
  process.exit(1);
}

const result = spawnSync(binary, process.argv.slice(2), {
  cwd: repoRoot,
  stdio: 'inherit',
  shell: false,
});

if (result.error) {
  console.error(result.error.message);
  process.exit(typeof result.status === 'number' ? result.status : 1);
}

process.exit(typeof result.status === 'number' ? result.status : 0);
