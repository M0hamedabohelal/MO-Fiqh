// نموذج «ظل الشاخص» — لا يُنشر قبل موافقة الشيخ على الرسم والعبارات.
// يسحب القارئ الشمس من الزوال إلى الغروب فيرى الظل يطول، ومتى يخرج الظهر ويدخل العصر.
import { memo, useRef, useState } from 'react';
import type { TouchEvent } from 'react';

// عبارات المراحل من متن مسألتي الظهر والعصر وشرحهما. الزاوية: ميل الشمس عن كبد السماء.
const STAGES = [
  { angle: 0, name: 'الزوال', text: 'يبدأ وقت الظهر بزوال الشمس، أي: ميلها عن كبد السماء إلى جهة المغرب.' },
  { angle: 45, name: 'ظله مثله', text: 'يصير ظل كل شيء مثله في الطول، فينتهي وقت الظهر ويبدأ وقت العصر.' },
  { angle: 80, name: 'الاصفرار', text: 'وقت الكراهة: يبدأ من اصفرار الشمس ويمتد إلى غروبها، لمن أخّر العصر متعمدًا بغير عذر.' },
  { angle: 96, name: 'الغروب', text: 'ينتهي وقت العصر بغروب الشمس، أي عند آخر الاصفرار.' },
];
const SUNSET = 96; // يغيب القرص كاملًا تحت الأفق
const TITLE = 'ظل الشاخص: متى يبدأ وقت العصر؟';
const NOTE = 'رسم تقريبي للفهم لا لحساب المواقيت. يبدأ الظل هنا من الصفر، وفي أكثر البلدان يبقى للشيء ظل عند الزوال.';

const WIDTH = 320;
const GROUND = 150;
const STICK_X = 148;
const STICK = 42;
const ORBIT = 124;
const SUN = 12;

const stageAt = (angle: number): number => STAGES.filter((s) => angle >= s.angle).length - 1;

// الأشعة متوازية لبعد الشمس، فطول الظل = طول الشاخص × ظل زاوية الميل. 45° ← الظل مثله تمامًا.
function geometry(angle: number) {
  const radians = (angle * Math.PI) / 180;
  const set = angle >= SUNSET;
  return {
    cx: STICK_X - ORBIT * Math.sin(radians),
    cy: GROUND - ORBIT * Math.cos(radians),
    shadow: set ? 0 : angle >= 76 ? WIDTH - STICK_X : STICK * Math.tan(radians),
    dusk: Math.max(0, angle - 45) / 51,
  };
}

const Scene = memo(({ angle, label, sceneRef }: { angle: number; label: string; sceneRef?: React.Ref<SVGSVGElement> }) => {
  const g = geometry(angle);
  return (
    <svg ref={sceneRef} viewBox={`0 0 ${WIDTH} 178`} role="img" aria-label={label} style={{ display: 'block', width: '100%', height: '100%' }}>
      <svg width={WIDTH} height={GROUND}>
        <rect width={WIDTH} height={GROUND} rx="10" fill="var(--badge-bg)" />
        <rect data-part="dusk" width={WIDTH} height={GROUND} rx="10" fill="var(--accent-color)" opacity={g.dusk * 0.3} />
        <circle cx={STICK_X} cy={GROUND} r={ORBIT} fill="none" stroke="var(--text-muted)" strokeDasharray="2 6" opacity="0.6" />
        <circle data-part="sun" cx={g.cx} cy={g.cy} r={SUN} fill="var(--accent-color)" stroke="var(--text-main)" strokeWidth="1.5" />
      </svg>
      <path d={`M0 ${GROUND}H${WIDTH}`} stroke="var(--text-muted)" strokeWidth="1.5" />
      <rect data-part="shadow" x={STICK_X} y={GROUND} width={g.shadow} height="7" fill="var(--text-main)" opacity="0.75" />
      <path d={`M${STICK_X + STICK} ${GROUND}v13`} stroke="var(--primary-color)" strokeWidth="2" />
      {/* المشاهد الثابتة مصغّرة فلا تُقرأ الكتابة داخلها؛ شرحها بجانبها */}
      {sceneRef && <text x={STICK_X + STICK} y={GROUND + 25} textAnchor="middle" fontSize="12" fill="var(--text-main)">طول الشاخص</text>}
      <line data-part="stick" x1={STICK_X} x2={STICK_X} y1={GROUND} y2={GROUND - STICK} stroke="var(--primary-color)" strokeWidth="5" />
    </svg>
  );
});

const Title = () => <strong style={{ color: 'var(--primary-color)' }}>{TITLE}</strong>;
const Note = () => <p className="small text-muted mb-0">{NOTE}</p>;

// النسخة الثابتة: المراحل الأربع كلها مرسومة ومشروحة، بلا سحب ولا تغيّر
const StillScenes = () => (
  <section aria-label={TITLE} className="custom-card p-3 mb-3 d-grid gap-2" style={{ alignContent: 'space-between' }}>
    <Title />
    <ol className="list-unstyled d-grid gap-3 mb-0">
      {STAGES.map((s) => (
        <li key={s.angle} className="d-flex gap-3 align-items-center">
          <span className="flex-shrink-0" style={{ width: '42%', maxWidth: '220px', aspectRatio: `${WIDTH} / 178` }}><Scene angle={s.angle} label={s.name} /></span>
          <span><strong className="d-block">{s.name}</strong>{s.text}</span>
        </li>
      ))}
    </ol>
    <Note />
  </section>
);

const DraggableSun = () => {
  const [stage, setStage] = useState(0);
  const sceneRef = useRef<SVGSVGElement | null>(null);
  const sliderRef = useRef<HTMLInputElement | null>(null);

  // أثناء السحب تُحدَّث خصائص الرسم مباشرة؛ React يعيد الرسم عند تغيّر المرحلة فقط
  const show = (angle: number): void => {
    const g = geometry(angle);
    const set = (part: string, attributes: Record<string, number>): void => {
      const el = sceneRef.current?.querySelector(`[data-part="${part}"]`);
      for (const name in attributes) el?.setAttribute(name, String(attributes[name]));
    };
    set('sun', { cx: g.cx, cy: g.cy });
    set('shadow', { width: g.shadow });
    set('dusk', { opacity: g.dusk * 0.3 });
    setStage(stageAt(angle));
  };

  const { name, text } = STAGES[stage];
  const keepTouch = (e: TouchEvent): void => e.stopPropagation(); // شاشة القراءة تقلّب المسائل بالسحب الأفقي

  return (
    <section aria-label={TITLE} className="custom-card p-3 mb-3 d-grid gap-2" style={{ alignContent: 'space-between' }} onTouchStart={keepTouch}>
      <Title />
      <div style={{ height: '190px' }}><Scene angle={0} label={`${name}. ${text}`} sceneRef={sceneRef} /></div>
      <label className="small text-muted">
        اسحب الشمس من الزوال إلى الغروب
        <input
          ref={sliderRef}
          type="range"
          dir="rtl"
          min="0"
          max={SUNSET}
          defaultValue="0"
          aria-label="موضع الشمس"
          aria-valuetext={`${name}. ${text}`}
          onInput={(e) => show(Number(e.currentTarget.value))}
          style={{ display: 'block', width: '100%', height: '44px', accentColor: 'var(--primary-color)', touchAction: 'pan-y' }}
        />
      </label>
      <p role="status" className="mb-0" style={{ height: '5.6em', lineHeight: 1.8 }}><strong>{name}.</strong> {text}</p>
      <div className="d-grid gap-2" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        {STAGES.map((s, i) => (
          <button
            key={s.angle}
            type="button"
            aria-pressed={i === stage}
            onClick={() => {
              if (sliderRef.current) sliderRef.current.value = String(s.angle);
              show(s.angle);
            }}
            className="border rounded-3 p-0 small"
            style={{
              height: '44px',
              background: i === stage ? 'var(--primary-color)' : 'var(--badge-bg)',
              color: i === stage ? 'var(--text-on-primary)' : 'var(--text-main)',
            }}
          >
            {s.name}
          </button>
        ))}
      </div>
      <Note />
    </section>
  );
};

/** still: تفضيل تقليل الحركة، يقرؤه المستدعي لأنه يحجز الارتفاع بحسبه قبل وصول هذا الملف */
const AsrShadow = ({ still }: { still: boolean }) => (still ? <StillScenes /> : <DraggableSun />);

export default AsrShadow;
