// تجربة الاسترجاع الفصلية: فك نسخة حقيقية على هذا الجهاز واسترجاعها إلى محاكٍ محلي فارغ ومقارنتها.
// لا يتصل بالإنتاج ولا يحتاج مفتاح حساب خدمة، ولا يطبع إلا الأعداد والنتيجة.
//
//   npm run backup:drill -- <file.age> --identity=<primary.txt>
//
// اختياري: متغير البيئة DRILL_PING_URL (سرّي) يبلّغ المراقب الخارجي بعد نجاح التجربة فقط.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { EMULATOR_PROJECT_ID, describeError, requireLocalEmulator } from './backup-runtime.mjs';
import { BackupError } from './firestore-backup-core.mjs';

const self = fileURLToPath(import.meta.url);
const restoreScript = fileURLToPath(new URL('./restore-firestore.mjs', import.meta.url));

function runRestore(...extra) {
  const { status, stdout } = spawnSync(
    process.execPath,
    [restoreScript, process.env.DRILL_FILE, `--identity=${process.env.DRILL_IDENTITY}`, ...extra],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  process.stdout.write(stdout ?? '');
  if (status !== 0) throw new BackupError('The drill failed; see the message above.');
  return stdout;
}

/** يعمل داخل المحاكي: dry-run ثم استرجاع ومقارنة، كما يحدث في الاسترجاع الحقيقي. */
async function insideEmulator() {
  requireLocalEmulator();
  const code = /--confirm=([0-9a-f]+)/.exec(runRestore('--dry-run'))?.[1];
  runRestore(`--confirm=${code}`, '--emulator');
  console.log('✅ Drill complete.');
  if (!process.env.DRILL_PING_URL) return;
  const delivered = await fetch(process.env.DRILL_PING_URL, { signal: AbortSignal.timeout(10_000) }).then((response) => response.ok, () => false);
  console.log(delivered ? '✅ The drill monitor was notified.' : '⚠️ The drill passed, but the monitor could not be notified.');
}

function launchEmulator() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { identity: { type: 'string' } } });
  if (positionals.length !== 1 || !values.identity) {
    throw new BackupError('Usage: npm run backup:drill -- <file.age> --identity=<your age private key file>');
  }
  // المسارات تمر عبر البيئة لا عبر سطر الأوامر، فتعمل مع المسافات على Windows أيضًا.
  const command = `npm exec --yes --package=firebase-tools@15 -- firebase emulators:exec --project=${EMULATOR_PROJECT_ID} --only firestore "node scripts/backup-drill.mjs"`;
  const { status } = spawnSync(command, {
    shell: true,
    stdio: 'inherit',
    cwd: resolve(self, '..', '..'),
    env: { ...process.env, DRILL_INSIDE: '1', DRILL_FILE: resolve(positionals[0]), DRILL_IDENTITY: resolve(values.identity) },
  });
  process.exitCode = status ?? 1;
}

try {
  if (process.env.DRILL_INSIDE) await insideEmulator();
  else launchEmulator();
} catch (error) {
  console.error(`❌ ${describeError(error)}`);
  process.exitCode = 1;
}
