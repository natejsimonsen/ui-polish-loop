import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../skills/ui-polish-loop/scripts/', import.meta.url));

export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-polish-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export function write(dir, name, content) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
}

export const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(...parts), 'utf8'));

export function run(script, args, options = {}) {
  const r = spawnSync('bash', [path.join(scripts, script), ...args], { encoding: 'utf8', ...options });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

export function runAsync(script, args) {
  return new Promise(resolve => {
    const p = spawn('bash', [path.join(scripts, script), ...args]);
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => resolve({ code, out, err }));
  });
}
