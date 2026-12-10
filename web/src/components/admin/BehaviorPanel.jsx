import Panel from "../ui/Panel";
import Button from "../ui/Button";
import Badge from "../ui/Badge";
import Toggle from "../ui/Toggle";
import Slider from "../ui/Slider";
import Segmented from "../ui/Segmented";
import { tone } from "../ui/tones";
import { STATES, TUNING } from "../../lib/behavior";

// Defaults as shipped (this page never changes TUNING; the display does).
const DEFAULTS = { ...TUNING };

/** French names (same as the FigJam board), color group, how the state ends. */
export const BEHAVIOR_INFO = {
  Boot: { fr: "Démarrage", tone: "common", exit: "caméra OK → Sommeil · 6 s sans caméra → Hors ligne" },
  Offline: { fr: "Hors ligne", tone: "common", exit: "la caméra revient → retour au calme" },
  Sleep: { fr: "Sommeil", tone: "common", exit: "quelqu'un s'approche, ou fixe l'oeil 2 s de loin (sans téléphone) → Réveil" },
  Waking: { fr: "Réveil", tone: "secondary", exit: "1,2 s → Suivi (ou Endormissement si parti)" },
  Follow: {
    fr: "Suivi",
    tone: "secondary",
    exit: "fixe 10 s → Révélation · ne regarde pas (ou yeux fermés) 2,5 s → Inspection · parti → Endormissement",
  },
  FallAsleep: { fr: "Endormissement", tone: "secondary", exit: "revient → Suivi · 3 s → Sommeil" },
  Inspect: { fr: "Inspection", tone: "accent", exit: "regarde l'oeil → Retour éclair · 20 s → Suivi (lassé)" },
  SnapBack: { fr: "Retour éclair", tone: "accent", exit: "0,5 s → Suivi (pas d'inspection pendant 3 s)" },
  Reveal: { fr: "Révélation", tone: "success", exit: "ferme les yeux (perd le concours) ou détourne le regard > 1 s → Suivi" },
  Hide: { fr: "Cachette", tone: "legendary", exit: "téléphone parti / toutes les 6 s → Coup d'oeil" },
  Peek: { fr: "Coup d'oeil", tone: "legendary", exit: "1,2 s → retour au calme (encore un téléphone → Cachette)" },
  Flinch: { fr: "Sursaut", tone: "primary", exit: "1,4 s → retour au calme · 3 touchers en 15 s → Bouderie" },
  Enraged: { fr: "Furieux", tone: "primary", exit: "écran rouge tant que le doigt est levé (10 s max) → Offensé" },
  Offended: { fr: "Offensé", tone: "primary", exit: "4 s → Suivi (ignore le doigt pendant 3 s)" },
  Sulk: { fr: "Bouderie", tone: "primary", exit: "8 s (prolongée par les touchers, 33 s max) → retour au calme" },
};

const SIGNALS = [
  ["cameraOk", "Caméra"],
  ["present", "Présent"],
  ["near", "Proche"],
  ["looking", "Regarde"],
  ["eyesClosed", "Yeux fermés"],
  ["middleFinger", "Doigt"],
  ["phone", "Téléphone"],
];

const KNOBS = [
  ["stareMs", "Fixer avant révélation", 3000, 20000, 500, "s"],
  ["wakeLookMs", "Fixer de loin → réveil", 500, 6000, 250, "s"],
  ["inspectDelayMs", "Ne regarde pas → inspection", 1000, 6000, 250, "s"],
  ["inspectMaxMs", "Inspection max", 5000, 40000, 1000, "s"],
  ["flinchMs", "Durée du sursaut", 600, 3000, 100, "s"],
  ["sulkMs", "Durée de la bouderie", 3000, 20000, 500, "s"],
  ["phoneOnMs", "Téléphone vu avant de se cacher (70 % des images)", 500, 5000, 250, "s"],
  ["peekEveryMs", "Coup d'oeil toutes les", 2000, 15000, 500, "s"],
  ["fallAsleepMs", "Endormissement", 1000, 8000, 250, "s"],
  // Distance (portée, « s'approche ») is set in the Caméra panel, with the detection thresholds.
];

const fmtTime = (ms) => new Date(ms).toTimeString().slice(0, 8);
const fmtSec = (ms) => `${(ms / 1000).toFixed(1)} s`;

function Led({ on, label, warn = false }) {
  const t = tone(on ? (warn ? "primary" : "success") : "common");
  return (
    <span className={`inline-flex items-center gap-2 border ${t.border} ${on ? t.soft : ""} px-2 py-1 font-sans text-[10px] tracking-widest uppercase ${t.text}`}>
      <span aria-hidden className={`w-2 h-2 ${on ? t.bg : "border border-current"}`} />
      {label}
    </span>
  );
}

export default function BehaviorPanel({ controls, update, behavior, transitions, sendForce, sendSim, sendTouch }) {
  const on = controls.behavior;
  const state = behavior?.state;
  const info = BEHAVIOR_INFO[state];
  const sig = behavior?.signals ?? {};
  const sim = behavior?.sim ?? { present: false, looking: false, phone: false, eyesClosed: false, middleFinger: false };
  const camera = behavior?.source === "camera";
  const tuning = controls.tuning ?? {};
  const knob = (k) => tuning[k] ?? DEFAULTS[k];
  const setKnob = (k, v) => update({ tuning: { ...tuning, [k]: v } });

  return (
    <Panel
      id="comportement"
      title="Comportement — machine à états"
      code="//03"
      className="2xl:col-span-2"
      actions={
        on && info ? (
          <Badge color={info.tone} pulse>
            {info.fr} · {fmtSec(behavior.age)}
          </Badge>
        ) : (
          <Badge color="common">{on ? "aucun affichage" : "désactivé"}</Badge>
        )
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <Toggle
          checked={on}
          onChange={(v) => update({ behavior: v }, `[COMPORTEMENT] ${v ? "activé" : "désactivé (scènes Wiimote)"}`)}
          label="L'oeil réagit seul (caméra + toucher)"
        />
        <div className="flex items-end gap-4">
          <Segmented
            label="Perception"
            color="secondary"
            value={controls.perception ?? "camera"}
            onChange={(v) => update({ perception: v }, `[COMPORTEMENT] perception: ${v === "sim" ? "simulation" : "caméra"}`)}
            options={[
              { value: "camera", label: "Caméra" },
              { value: "sim", label: "Simulation" },
            ]}
          />
          <p className="font-mono text-xs text-foreground/50 pb-2">touchers: {sig.touchSeq ?? 0}</p>
        </div>
      </div>

      {on && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
          {/* States: the current one lit; click to force. */}
          <div className="xl:col-span-2 flex flex-col gap-3">
            <ol className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-1.5" aria-label="États">
              {STATES.map((s) => {
                const t = tone(BEHAVIOR_INFO[s].tone);
                const cur = s === state;
                return (
                  <li key={s}>
                    <button
                      type="button"
                      aria-current={cur ? "step" : undefined}
                      title={`Forcer ${BEHAVIOR_INFO[s].fr} — ${BEHAVIOR_INFO[s].exit}`}
                      onClick={() => sendForce(s)}
                      className={`w-full border px-2 py-2 text-left transition-colors hover:brightness-125 ${cur ? "text-background" : ""}`}
                      style={{
                        borderColor: cur ? t.var : `color-mix(in srgb, ${t.var} 45%, transparent)`,
                        background: cur ? t.var : `color-mix(in srgb, ${t.var} 6%, transparent)`,
                        color: cur ? undefined : t.var,
                      }}
                    >
                      <span className="block font-sans text-[10px] tracking-widest uppercase truncate">{BEHAVIOR_INFO[s].fr}</span>
                      <span className={`block font-mono text-[10px] ${cur ? "text-background/70" : "text-foreground/40"}`}>{s}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="font-serif text-sm text-foreground/70 min-h-10">
              {info ? (
                <>
                  <span className={`${tone(info.tone).text} font-bold uppercase`}>{info.fr}</span> — sort quand : {info.exit}
                </>
              ) : (
                "Ouvre l'affichage « / » pour voir l'état en direct."
              )}
            </p>
            <p className="font-serif text-xs uppercase tracking-wider text-foreground/50">
              Cliquer un état le force ; ses règles s'appliquent ensuite (ex. Inspection sans personne → Endormissement).
            </p>

            <div className="flex flex-wrap gap-1.5" aria-label="Signaux">
              {SIGNALS.map(([k, label]) => (
                <Led key={k} on={!!sig[k]} label={label} />
              ))}
              <Led on={!!sig.touchStuck} label="Capteur bloqué" warn />
            </div>
          </div>

          {/* Rehearsal */}
          <div className="flex flex-col gap-3 border border-primary/30 p-3">
            <p className="font-serif text-sm uppercase tracking-wider text-foreground/60">Simulation (répétition sans caméra)</p>
            <Toggle checked={sim.present} disabled={camera} onChange={(v) => sendSim({ present: v })} label="Quelqu'un est là (1)" />
            <Toggle checked={sim.looking} disabled={camera} onChange={(v) => sendSim({ looking: v })} label="Regarde l'oeil (2)" />
            <Toggle checked={!!sim.eyesClosed} disabled={camera} onChange={(v) => sendSim({ eyesClosed: v })} label="Ferme les yeux (E)" />
            <Toggle checked={sim.phone} disabled={camera} onChange={(v) => sendSim({ phone: v })} label="Sort son téléphone (P)" />
            <Toggle checked={!!sim.middleFinger} disabled={camera} onChange={(v) => sendSim({ middleFinger: v })} label="Doigt d'honneur (M)" />
            {camera && (
              <p className="font-serif text-xs text-foreground/50">
                Perception caméra : la caméra décide (passe à « Simulation » pour répéter sans elle). Le toucher reste simulable.
                {!sig.cameraOk && " Serveur caméra injoignable → Hors ligne."}
              </p>
            )}
            <Button
              variant="neokitsch"
              onPointerDown={() => sendTouch(true)}
              onPointerUp={() => sendTouch(false)}
              onPointerLeave={() => sendTouch(false)}
            >
              Toucher l'oeil (maintenir)
            </Button>
          </div>

          {/* Timings */}
          <div className="xl:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
            {KNOBS.map(([k, label, min, max, stepV, unit]) => (
              <Slider
                key={k}
                label={label}
                value={knob(k)}
                min={min}
                max={max}
                step={stepV}
                color={tuning[k] !== undefined && tuning[k] !== DEFAULTS[k] ? "legendary" : "secondary"}
                format={(v) => (unit === "%" ? `${Math.round(v * 100)} %` : `${(v / 1000).toFixed(unit === "s" && v < 10000 ? 2 : 1).replace(/\.?0+$/, "")} s`)}
                onChange={(v) => setKnob(k, v)}
              />
            ))}
            <div className="md:col-span-2">
              <Button size="sm" variant="neutral" onClick={() => update({ tuning: {} }, "[COMPORTEMENT] délais par défaut")}>
                Délais par défaut
              </Button>
            </div>
          </div>

          {/* History */}
          <div className="border border-primary/30 p-3 max-h-72 overflow-auto">
            <p className="font-serif text-sm uppercase tracking-wider text-foreground/60 mb-2">Transitions</p>
            {transitions.length === 0 && <p className="font-serif text-xs text-foreground/40">Aucune pour l'instant.</p>}
            <ol className="flex flex-col gap-1 font-mono text-xs">
              {transitions.map((t, i) => {
                const lasted = i > 0 ? transitions[i - 1].at - t.at : null;
                const ti = BEHAVIOR_INFO[t.state];
                return (
                  <li key={`${t.at}-${i}`} className="flex items-baseline justify-between gap-2">
                    <span className="text-foreground/40 tabular-nums">{fmtTime(t.at)}</span>
                    <span className={`${tone(ti?.tone).text} truncate`}>{ti?.fr ?? t.state}</span>
                    <span className="text-foreground/40 tabular-nums">{lasted !== null ? fmtSec(lasted) : "…"}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}
    </Panel>
  );
}
