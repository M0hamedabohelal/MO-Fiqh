import { useState, useEffect, useRef } from 'react';
import { FiEdit3, FiSave, FiDownload } from 'react-icons/fi';
import { motion } from 'framer-motion';
import { clearNoteDraft, loadNoteDraft, saveNoteDraft } from '../../features/notes/noteDraft';
import { LocalNoteSaveError, type NoteSaveResult } from '../../features/notes/saveResult';

interface NotesCardProps {
  lessonId: number | string;
  lessonTitle?: string;
  bookName?: string;
  chapterName?: string;
  note?: string;
  /** صاحب المسودة: معرّف الحساب، أو null للزائر. بدونه لا تُحفظ مسودة */
  draftOwner?: string | null;
  onSave: (lessonId: number | string, text: string) => void | Promise<void | NoteSaveResult>;
}

const SAVED_LABELS: Record<NoteSaveResult, string> = {
  cloud: 'تم الحفظ بنجاح ✓',
  local: 'تم الحفظ على الجهاز ✓',
  queued: 'حُفظ على الجهاز، وسيُرفع عند عودة الاتصال ✓',
};

const NotesCard = ({ lessonId, lessonTitle, bookName, chapterName, note, draftOwner, onSave }: NotesCardProps) => {
  const [draft, setDraft] = useState(() => loadNoteDraft(draftOwner, lessonId));
  const [text, setText] = useState(draft ?? (note || ''));
  const [prevSnapshot, setPrevSnapshot] = useState<{ lessonId: number | string; note: string }>({ lessonId, note: note || '' });
  const [saved, setSaved] = useState(false);
  const [savedLabel, setSavedLabel] = useState(SAVED_LABELS.cloud);
  const [saving, setSaving] = useState(false);
  // تنبيه داخلي بدل alert() — يظهر داخل البطاقة ويختفي تلقائيًا
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  };

  // إعادة ضبط النص عند تغيير المسألة أو وصول القيمة المحدثة من السحابة
  // المطابقة كنصوص — اختلاف النوع (رقم/نص) بين التحديثات كان يمسح مسودة المستخدم خطأً
  // ضبط مشتق أثناء الريندر (النمط الموصى به من React لهذه الحالة) — مع key من الأب لكل مسألة
  if (String(prevSnapshot.lessonId) !== String(lessonId) || prevSnapshot.note !== (note || '')) {
    const changedLesson = String(prevSnapshot.lessonId) !== String(lessonId);
    if (changedLesson || text === prevSnapshot.note) setText(note || '');
    setPrevSnapshot({ lessonId, note: note || '' });
  }

  const handleChange = (value: string) => {
    setText(value);
    const isDraft = value !== (note || '');
    setDraft(isDraft ? value : null);
    if (isDraft) saveNoteDraft(draftOwner, lessonId, value);
    else clearNoteDraft(draftOwner, lessonId);
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaved(false);
    setNotice(null);
    try {
      const result = await onSave(lessonId, text);
      // ما كُتب أثناء انتظار الحفظ مسودة جديدة، فلا تُمسح
      if (clearNoteDraft(draftOwner, lessonId, text)) setDraft(null);
      setSavedLabel(SAVED_LABELS[result || 'cloud']);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (error) {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
      setNotice(error instanceof LocalNoteSaveError ? error.message : 'تعذّر حفظ الملاحظة سحابيًا. أبقِ على النص ثم أعد المحاولة أو صدّر الملاحظة.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportPDF = () => {
    if (!text.trim()) {
      flashNotice('الملاحظة فارغة! لا يوجد شيء لتصديره.');
      return;
    }
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      flashNotice('يرجى السماح بالنوافذ المنبثقة (Pop-ups) لتحميل الـ PDF.');
      return;
    }
    
    // تطهير كل المحتوى المحقون في HTML الطباعة — بما فيه العناوين لا النص وحده
    const esc = (s: string): string =>
      String(s ?? '')
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const formattedText = esc(text).replace(/\n/g, "<br>");

    const html = `
      <html dir="rtl" lang="ar">
        <head>
          <title>ملاحظاتي - ${esc(lessonTitle || 'الفقه')}</title>
          <style>
            body {
              font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
              padding: 40px;
              color: #333;
              line-height: 1.8;
              font-size: 18px;
            }
            .header {
              border-bottom: 2px solid #c8a97e;
              padding-bottom: 10px;
              margin-bottom: 20px;
              color: #5c4326;
            }
            .breadcrumb {
              color: #777;
              font-size: 14px;
              margin-bottom: 5px;
            }
            .content {
              white-space: pre-wrap;
              text-align: justify;
            }
            @media print {
              body { padding: 20px; }
              @page { margin: 20mm; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <h2>ملاحظاتي وفوائدي الخاصة</h2>
            ${(bookName || chapterName) ? `<div class="breadcrumb">${bookName ? esc(bookName) : ''}${bookName && chapterName ? ' / ' : ''}${chapterName ? esc(chapterName) : ''}</div>` : ''}
            ${lessonTitle ? `<h4>${esc(lessonTitle)}</h4>` : ''}
          </div>
          <div class="content">${formattedText}</div>
          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
                setTimeout(function() { window.close(); }, 500);
              }, 300);
            }
          </script>
        </body>
      </html>
    `;
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }} 
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.4 }}
      className="custom-card p-3 p-sm-4 p-md-4 mb-4 shadow-sm"
    >
      <div className="d-flex justify-content-between align-items-center mb-4">
        <h3 className="h5 mb-0 d-flex align-items-center fw-bold" style={{ color: 'var(--primary-color)' }}>
          ملاحظاتي وفوائدي الخاصة <FiEdit3 className="ms-2" />
        </h3>
        <button 
          onClick={handleExportPDF}
          className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
          title="تصدير كـ PDF"
        >
          <FiDownload /> تصدير PDF
        </button>
      </div>

      {notice && (
        <div className="alert alert-warning py-2 small mb-3" role="alert" style={{ borderRadius: '10px' }}>
          {notice}
        </div>
      )}
      
      <textarea 
        className="form-control mb-3 p-3 notes-textarea" 
        rows={4} 
        placeholder="اكتب فوائدك وملاحظاتك حول هذه المسألة هنا لتحتفظ بها..."
        aria-label="ملاحظاتك حول هذه المسألة"
        maxLength={3000}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        style={{ 
          backgroundColor: 'var(--badge-bg)', 
          color: 'var(--text-main)', 
          border: '1px solid var(--border-color)', 
          borderRadius: '12px',
          resize: 'vertical',
          fontSize: '1.05rem',
          lineHeight: '1.8'
        }}
      ></textarea>
      {draft !== null && <small className="d-block text-muted mb-2">مسودة لم تُحفظ بعد</small>}
      
      <button 
        onClick={handleSave} 
        disabled={saving}
        className="btn w-100 p-2 shadow-sm d-flex align-items-center justify-content-center" 
        style={{ 
          backgroundColor: saved ? '#27ae60' : 'var(--accent-color)', 
          color: saved ? '#fff' : 'var(--text-on-accent)', 
          fontWeight: 'bold',
          borderRadius: '10px',
          transition: 'all 0.3s ease'
        }}
      >
        {saving ? 'جارٍ الحفظ...' : saved ? savedLabel : <><FiSave className="ms-2" /> حفظ الملاحظات</>}
      </button>
    </motion.div>
  );
};

export default NotesCard;
