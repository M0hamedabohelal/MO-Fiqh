// حارس CI: المستودع عام، فمفتاح قاعدة البيانات لا يجوز أن يُذكر في أي ملف تحت .github.
// النسخ الاحتياطي يعمل من مستودع خاص؛ راجع docs/private-backup/README.md.
//   npm run check:workflows
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const FORBIDDEN = /FIREBASE_SERVICE_ACCOUNT/i;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** يعيد أسماء الملفات المخالفة بمسار نسبي. */
export function findForbiddenWorkflows(repositoryRoot) {
  const directory = join(repositoryRoot, '.github');
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => FORBIDDEN.test(readFileSync(path, 'utf8')))
    .map((path) => relative(repositoryRoot, path).replaceAll('\\', '/'))
    .sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const offenders = findForbiddenWorkflows(root);
  if (offenders.length) {
    console.error(`❌ ملفات عامة تذكر مفتاح حساب الخدمة: ${offenders.join(', ')}`);
    console.error('   هذا السر يوضع في المستودع الخاص للنسخ الاحتياطي فقط.');
    process.exitCode = 1;
  } else {
    console.log('✅ لا يوجد أي ملف تحت .github يذكر مفتاح حساب الخدمة.');
  }
}
