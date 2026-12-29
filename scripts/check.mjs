import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
for (const dir of ['src', 'server', 'api', '.']) {
  for (const item of readdirSync(dir, { recursive: dir !== '.', withFileTypes: true })) {
    if (!item.isFile() || !/\.(?:[mc]?[tj]sx?|html|json)$/.test(item.name)) continue;
    const path = join(item.parentPath, item.name);
    const content = readFileSync(path, 'utf8');
    if (/sb_secret_[\w-]{12,}|AIza[\w-]{35}|sk_live_\w{16,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/.test(content)) {
      throw Error('Credential detected in ' + path);
    }
  }
}
