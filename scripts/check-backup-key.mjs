// فحص شكل مفتاح حساب الخدمة دون الاتصال بأي خدمة. لا يطبع البريد ولا أي جزء من المفتاح.
//   npm run check:backup-key
import { describeError, readServiceAccount } from './backup-runtime.mjs';

try {
  const account = readServiceAccount();
  console.log(`✅ مفتاح حساب الخدمة مقروء وصالح الشكل لمشروع: ${account.project_id}`);
} catch (error) {
  console.error(`❌ ${describeError(error)}`);
  process.exitCode = 1;
}
