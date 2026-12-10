/**
 * "NO PHONE" in many languages, over the whole projection, while the eye
 * hides from a phone (Hide / Peek). Rows scroll in alternating directions
 * behind one large line at the top of the screen. Purely visual, no interaction.
 */
const WORDS = [
  "NO PHONE",
  "PAS DE TÉLÉPHONE",
  "KEIN HANDY",
  "SIN TELÉFONO",
  "NIENTE TELEFONO",
  "SEM CELULAR",
  "GEEN TELEFOON",
  "INGEN TELEFON",
  "BEZ TELEFONU",
  "TELEFON YOK",
  "БЕЗ ТЕЛЕФОНА",
  "ΧΩΡΙΣ ΚΙΝΗΤΟ",
  "携帯禁止",
  "禁止使用手机",
  "휴대폰 금지",
  "ممنوع الهاتف",
  "בלי טלפון",
  "फ़ोन नहीं",
  "KHÔNG ĐIỆN THOẠI",
  "TIDAK ADA PONSEL",
];

const ROWS = 9;

export default function NoPhone() {
  return (
    <div className="absolute inset-0 z-40 pointer-events-none overflow-hidden bg-black/55 font-serif font-bold text-primary" aria-live="assertive">
      <style>{`
        @keyframes np-left { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes np-right { from { transform: translateX(-50%); } to { transform: translateX(0); } }
        @keyframes np-flash { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
        @keyframes np-in { from { opacity: 0; } to { opacity: 1; } }
      `}</style>
      <div className="absolute inset-0 flex flex-col justify-around" style={{ animation: "np-in 0.15s ease-out" }}>
        {Array.from({ length: ROWS }, (_, r) => {
          // Each row starts at a different word, so the languages mix.
          const line = [...WORDS.slice(r * 3), ...WORDS.slice(0, r * 3)];
          return (
            <div key={r} className="whitespace-nowrap opacity-40" style={{ fontSize: "4.2vh", letterSpacing: "0.08em" }}>
              <div
                className="inline-block"
                style={{ animation: `${r % 2 ? "np-right" : "np-left"} ${38 + r * 4}s linear infinite` }}
              >
                {[...line, ...line].map((w, i) => (
                  <span key={i} className="mx-[1.2vw]">
                    {w} <span className="opacity-50">✕</span>
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="absolute inset-x-0 top-[4vh] flex justify-center">
        {/* Solid box; only the text flashes, so the rows never show through it. */}
        <p className="border-y-4 border-primary bg-black px-[4vw] py-[1vh] tracking-[0.25em]" style={{ fontSize: "11vh" }}>
          <span style={{ animation: "np-flash 0.9s steps(2, jump-none) infinite" }}>NO PHONE</span>
        </p>
      </div>
    </div>
  );
}
