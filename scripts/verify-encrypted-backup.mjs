// الحارس الأخير قبل الرفع، في عملية مستقلة لا تملك أي سر:
// المجلد يحوي ملفًا واحدًا فقط، وهو مشفّر فعلًا بصيغة age. أي شيء آخر يُحذف ويفشل التشغيل.
//   npm run backup:verify -- <directory>
import { appendFileSync, lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { assertAgeFile, sha256Hex } from './backup-crypto.mjs';
import { describeError } from './backup-runtime.mjs';
import { BackupError } from './firestore-backup-core.mjs';

const directory = process.argv[2];

try {
  if (!directory) throw new BackupError('Usage: npm run backup:verify -- <directory>');
  const rejected = [];
  const accepted = [];
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    try {
      if (!lstatSync(path).isFile() || !name.endsWith('.age')) throw new BackupError('Only .age files are allowed here.');
      const bytes = readFileSync(path);
      assertAgeFile(bytes);
      accepted.push({ name, path, size: bytes.length, sha256: sha256Hex(bytes) });
    } catch {
      rmSync(path, { recursive: true, force: true });
      rejected.push(name);
    }
  }
  if (rejected.length) throw new BackupError(`Deleted ${rejected.length} file(s) that are not encrypted backups; nothing may be uploaded.`);
  if (accepted.length !== 1) throw new BackupError(`Expected exactly one encrypted backup, found ${accepted.length}.`);

  const [file] = accepted;
  console.log(`✅ ${file.name}: valid age file, 2 recipients, ${file.size} bytes`);
  console.log(`   SHA-256 (encrypted file): ${file.sha256}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `file=${file.path}\nname=${file.name}\nsha256=${file.sha256}\n`);
  }
} catch (error) {
  console.error(`❌ Upload refused: ${describeError(error)}`);
  process.exitCode = 1;
}
