// حارس CSP: يتحقق أن كل سكربت داخلي تنفيذي في مخرجات البناء (dist) مغطى إما
// بهاش مطابق في ترويسة Content-Security-Policy داخل firebase.json، أو بملف خارجي
// من نفس الأصل. السبب: بعد إزالة 'unsafe-inline' من script-src، أي تعديل على
// السكربتات الداخلية (تهيئة الثيم / fallback الإقلاع) يجعل الهاش قديمًا ≈ يُمنع
// تنفيذ السكربت في المتصفح بصمت. يفشل الفحص بدل نشر CSP مكسورة.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const firebaseJson = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));

// استخراج قيمة ترويسة CSP من firebase.json (المصدر الوحيد للحقيقة)
let cspValue = '';
for (const h of firebaseJson?.hosting?.headers ?? []) {
  for (const hdr of h.headers ?? []) {
    if (hdr.key.toLowerCase() === 'content-security-policy') cspValue = hdr.value;
  }
}
if (!cspValue) {
  console.error('✗ CSP: لم تُوجد ترويسة Content-Security-Policy في firebase.json');
  process.exit(1);
}

const scriptSrc = (cspValue.match(/script-src ([^;]+)/) || [])[1] || '';
const allowedHashes = new Set((scriptSrc.match(/'sha(?:256|384|512)-[^']+'/g) || []).map((s) => s.replace(/'/g, '')));
const hasUnsafeInline = /'unsafe-inline'/.test(scriptSrc);

if (!fs.existsSync(distDir)) {
  console.error('✗ CSP: مجلد dist غير موجود — شغّل npm run build أولًا.');
  process.exit(1);
}

const INLINE_RE = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g;
const problems = [];
let scannedPages = 0;
let executableInline = 0;

const scan = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) scan(p);
    else if (entry.name === 'index.html') {
      scannedPages += 1;
      const html = fs.readFileSync(p, 'utf8');
      let m;
      while ((m = INLINE_RE.exec(html))) {
        const attr = m[1].trim();
        // كتل البيانات (JSON-LD ونحوها) لا تُنفَّذ كسكربت — لا يطبّق عليها CSP
        if (/application\/ld\+json/.test(attr)) continue;
        executableInline += 1;
        const hash = 'sha256-' + crypto.createHash('sha256').update(m[2], 'utf8').digest('base64');
        if (!allowedHashes.has(hash)) {
          problems.push(`${path.relative(root, p).split(path.sep).join('/')}: سكربت داخلي غير مغطى بالهاش (${hash})`);
        }
      }
    }
  }
};
scan(distDir);

console.log(`🔐 فحص CSP (script-src): ${scannedPages} صفحة | سكربتات داخلية تنفيذية: ${executableInline}`);
console.log(`   'unsafe-inline' في script-src: ${hasUnsafeInline ? 'موجود' : 'مُزال ✓'} | هاشات مسموحة: ${allowedHashes.size}`);

if (hasUnsafeInline) {
  problems.push("script-src لا يزال يحتوي 'unsafe-inline'");
}
if (problems.length > 0) {
  problems.forEach((p) => console.log('  ✗', p));
  process.exitCode = 1;
} else {
  console.log('✅ كل سكربت داخلي تنفيذي مغطى بالهاش، وscript-src خالٍ من unsafe-inline.');
}
