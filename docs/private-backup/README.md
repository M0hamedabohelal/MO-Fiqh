# النسخ الاحتياطي المشفّر: الإعداد والتشغيل والاسترجاع

يعمل النسخ الاحتياطي من **مستودع خاص** يشغّل سكربتات هذا المستودع عند التزام (commit) محدد راجعته، ويشفّر كل نسخة قبل رفعها. المفتاحان الخاصان عندك وحدك.

| الشيء | مكانه |
|---|---|
| المفتاحان العامان `age1...` | متغير `AGE_RECIPIENTS` في المستودع الخاص |
| المفتاحان الخاصان | عندك خارج GitHub: الأساسي في مدير كلمات المرور، والاحتياطي على USB أو ورقة |
| `FIREBASE_SERVICE_ACCOUNT` | سر في المستودع **الخاص** فقط |
| `HEALTHCHECKS_PING_URL` | سر في المستودع **الخاص** فقط |

## الإعداد لأول مرة

اتبع الترتيب كما هو. لا تضف مفتاح Firebase قبل الخطوة 6.

1. **بعد دمج الـ PR:** تأكد أن Deploy نجح، وأن `Scheduled Backup` لم يعد يعمل في تبويب Actions بالمستودع العام.

2. **الحساب والمستودع:** فعّل المصادقة الثنائية على GitHub، وأنشئ مستودعًا **خاصًا** باسم مثل `yassir-backups` بلا متعاونين. فعّل بريد إشعارات Actions من:

   ```text
   https://github.com/settings/notifications
   ```

3. **المفتاحان:** على جهازك وخارج مجلد المشروع. لا ترسل محتوى الملفين لأحد.

   ```powershell
   winget install --id FiloSottile.age
   age-keygen -o primary.txt
   age-keygen -o recovery.txt
   ```

   لعرض المفتاح العام وحده في أي وقت:

   ```powershell
   age-keygen -y primary.txt
   age-keygen -y recovery.txt
   ```

4. **المراقب والمستودع الخاص:**
   - أنشئ في Healthchecks.io مراقبًا باسم `yassir-backup` بفترة يوم وسماح 6 ساعات، ومراقبًا ثانيًا `yassir-drill` بفترة 90 يومًا وسماح 7 أيام. المراقب الجديد لا ينبّه قبل أول إشارة تصله.
   - في المستودع الخاص: `Settings → Secrets and variables → Actions`
     - **Variables:** ‏`AGE_RECIPIENTS` وفيه المفتاحان العامان فقط، كل واحد في سطر.
     - **Secrets:** ‏`HEALTHCHECKS_PING_URL` وفيه رابط `yassir-backup`.
   - انسخ `docs/private-backup/backup.yml` إلى المستودع الخاص في `.github/workflows/backup.yml`، وضع في `PINNED_COMMIT` رقم التزام الدمج كاملًا (40 حرفًا):

   ```powershell
   git fetch origin
   git rev-parse origin/main
   ```

5. **اختبار الفشل بلا سر:** شغّل الـ workflow يدويًا (`Actions → Encrypted Firestore Backup → Run workflow`). المتوقع كله:
   - فشل في خطوة `Check settings` مع رسالة أن `FIREBASE_SERVICE_ACCOUNT` غير موجود، وبلا أي خطأ آخر.
   - لا يوجد Artifact.
   - فُتح Issue بعنوان `Firestore backup is failing`، ووصلك بريد.
   - لم تصل إشارة إلى Healthchecks.

6. **حساب الخدمة للقراءة فقط:** من Google Cloud Console للمشروع، `IAM & Admin → Service Accounts`:
   - أنشئ `firestore-backup-reader` وأعطه الدور **Cloud Datastore Viewer** (`roles/datastore.viewer`) وحده.
   - من صفحة IAM تأكد أنه الدور الوحيد. لا تستخدم حساب `firebase-adminsdk`.
   - أنشئ مفتاح JSON، وانسخ محتواه إلى السر `FIREBASE_SERVICE_ACCOUNT` في المستودع **الخاص**.
   - احذف ملف JSON من جهازك ومن سلة المحذوفات.

7. **أول نسخة:** شغّل الـ workflow يدويًا. المتوقع: نجاح كل الخطوات، وإغلاق الـ Issue تلقائيًا، ووصول إشارة إلى Healthchecks. من هذه اللحظة يبدأ المراقب العد، فسينبّهك بعد نحو يوم وربع إن لم تكمل الخطوة 10؛ هذا متوقع.

8. **إثبات أنها غير مقروءة لغيرك:** نزّل الـ Artifact وفك ضغط ملف zip، ثم:
   - افتح رابط المستودع الخاص من نافذة متخفية ومن حساب GitHub آخر: يجب أن يظهر `404`.
   - عدد الـ Artifacts في المستودع العام يساوي `0`:

   ```text
   https://api.github.com/repos/M0hamedabohelal/MO-Fiqh/actions/artifacts
   ```

   - السطر الأول `age-encryption.org/v1`:

   ```powershell
   Get-Content .\FILE.age -TotalCount 1
   ```

   - مفتاح غريب يفشل، وكل من مفتاحيك ينجح:

   ```powershell
   age-keygen -o stranger.txt
   age -d -i stranger.txt -o NUL FILE.age
   age -d -i primary.txt -o NUL FILE.age
   age -d -i recovery.txt -o NUL FILE.age
   ```

   الأول يجب أن يطبع `no identity matched any of the recipients`، والآخران بلا أي خطأ. احذف `stranger.txt` بعدها.

9. **تجربة الاسترجاع إلى المحاكي:** من مجلد المشروع العام بعد تحديثه إلى آخر `main` (تحتاج Java 21 أو أحدث):

   ```powershell
   npm ci
   node scripts/backup-drill.mjs "C:\path\FILE.age" --identity="C:\path\primary.txt"
   ```

   المتوقع في النهاية `every count and checksum matches the backup` ثم `Drill complete`.

10. **تفعيل الجدولة:** احذف علامة `#` من سطري `schedule` و`cron` في المستودع الخاص. في اليوم التالي تأكد أن التشغيل التلقائي نجح وأن الإشارة وصلت.

## التجربة الفصلية (كل 3 أشهر)

1. نزّل أحدث نسخة، وكرّر الخطوة 9.
2. استبدل بها نسختك المحلية المشفّرة القديمة واحذف القديمة، فلا تبقى بيانات محذوفة أكثر من نحو 90 يومًا.
3. لتذكيرك تلقائيًا، ضع رابط `yassir-drill` في متغير بيئة للجلسة قبل الأمر. تُرسل الإشارة بعد نجاح المقارنة فقط:

   ```powershell
   $env:DRILL_PING_URL = Read-Host "Drill ping URL"
   ```

## الاسترجاع إلى الإنتاج

**اقرأ أولًا:**

- **لا يحذف الزائد:** يكتب مستندات النسخة، ويترك أي مستند أُضيف بعدها كما هو. لو كانت المشكلة مستندات ضارة أُضيفت، فاحذفها يدويًا.
- **قد يعيد بيانات محذوفة:** ما حذفه المستخدمون بعد تاريخ النسخة يعود معها. اختر أحدث نسخة سليمة، وأبلغ المستخدمين إذا لزم.

الخطوات:

1. شغّل نسخة جديدة من الوضع الحالي أولًا، حتى لو كان تالفًا.
2. نفّذ تجربة المحاكي على النسخة المطلوبة (الخطوة 9).
3. أنشئ حساب خدمة **مؤقتًا** بالدور `roles/datastore.user`، واحفظ مفتاحه خارج المشروع.
4. افحص بلا كتابة، وسيطبع الأمر رمز تأكيد خاصًا بهذه النسخة:

   ```powershell
   node scripts/restore-firestore.mjs "C:\path\FILE.age" --identity="C:\path\primary.txt" --dry-run
   ```

5. نفّذ بالرمز المطبوع:

   ```powershell
   $env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\temporary-key.json"
   node scripts/restore-firestore.mjs "C:\path\FILE.age" --identity="C:\path\primary.txt" --confirm=CODE
   ```

6. احذف الحساب المؤقت ومفتاحه.

## المفاتيح

| الحالة | ماذا تفعل |
|---|---|
| فقدت مفتاحًا واحدًا | ولّد بديلًا وحدّث `AGE_RECIPIENTS`. النسخ القديمة تُفك بالآخر |
| فقدت الاثنين | النسخ القديمة ضاعت. ولّد زوجين جديدين وشغّل نسخة فورًا |
| تسرّب مفتاح خاص | استبدله، وشغّل نسخة جديدة، ثم احذف كل الـ Artifacts القديمة ونسختك المحلية |
| تدوير سنوي | حدّث `AGE_RECIPIENTS`، واحتفظ بالقديم حتى تنتهي نسخه (90 يومًا) |
| مفتاح Firebase | كل 6 أشهر: مفتاح جديد للحساب نفسه، حدّث السر، ثم احذف القديم |

## تحديث السكربتات

عند تغيير سكربتات النسخ في المستودع العام، راجع الفرق ثم حدّث `PINNED_COMMIT` في المستودع الخاص وشغّل نسخة يدوية.

## حدود معروفة

- حسابات Firebase Auth وملفات Cloudinary ليست في النسخة. لو ضاع المشروع كله فستحتاج تصدير الحسابات أيضًا لربط الملاحظات بأصحابها.
- السقف 20,000 قراءة لكل تشغيل، والتكلفة نحو 3 قراءات لكل مستند. عند الوصول إليه يفشل التشغيل وينبهك بدل أن يستهلك حصة المستخدمين.
- من يسيطر على حساب GitHub نفسه لا يفك النسخ القديمة، لكنه يستطيع استعمال مفتاح Firebase لقراءة البيانات الحية. لذلك المصادقة الثنائية شرط.
