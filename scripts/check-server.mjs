import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(process.cwd(), 'server');
const targets = [path.join(root, 'src'), path.join(root, 'test')];

function collectJsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = targets.flatMap((dir) => collectJsFiles(dir));
let failed = false;

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) {
    failed = true;
    console.error(`[check] syntax error in ${path.relative(process.cwd(), file)}`);
  }
}

if (failed) process.exit(1);
console.log(`[check] passed syntax check for ${files.length} server JS files`);
