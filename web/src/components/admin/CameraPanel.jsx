import { useEffect, useRef, useState } from "react";
import { TUNING } from "../../lib/behavior";
import Panel from "../ui/Panel";
import Input from "../ui/Input";
import Selector from "../ui/Selector";
import Toggle from "../ui/Toggle";
import Badge from "../ui/Badge";
import Slider from "../ui/Slider";
import Stat from "../ui/Stat";
import Button from "../ui/Button";
import { STATES } from "../../lib/fsm";

const httpOf = (wsUrl) => wsUrl.replace(/^ws(s?):/, "http$1:").replace(/\/$/, "");

/** Polls the camera server's /status.json. */
function useCameraStatus(url, enabled) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!enabled) return setStatus(null);
    let alive = true;
    const tick = async () => {
      try {
        const r = await fetch(`${httpOf(url)}/status.json`, { cache: "no-store" });
        if (alive) setStatus(await r.json());
      } catch {
        if (alive) setStatus({ offline: true });
      }
    };
    tick();
    const id = setInterval(tick, 700);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [url, enabled]);
  return status;
}

const DEFAULT_TUNING = { ...TUNING };

// Detection settings: [key, label, min, max, step, format, where]. "display":
// the eye's own thresholds (controls.tuning); "server": tools/camera/server.py
// (POST /settings, kept in controls.detection and re-sent after a restart).
const DETECTION = [
  ["max_distance", "Portée : ignorer les gens au-delà de", 0.5, 8, 0.25, (v) => `${v.toFixed(2).replace(/\.?0+$/, "")} m`, "server"],
  ["nearSize", "« S'approche » : taille du visage pour réveiller l'oeil", 0.05, 0.4, 0.01, (v) => `${Math.round(v * 100)} %`, "display"],
  ["memory_min_face", "Mur : taille min. d'un visage pour le retenir", 30, 160, 5, (v) => `${Math.round(v)} px`, "server"],
  ["person_score", "Seuil personnes (bas = plus loin, plus de fausses alertes)", 0.2, 0.9, 0.05, (v) => v.toFixed(2), "server"],
  ["face_score", "Seuil visages", 0.3, 0.95, 0.05, (v) => v.toFixed(2), "server"],
  ["phone_score", "Seuil téléphone, image entière", 0.15, 0.9, 0.05, (v) => v.toFixed(2), "server"],
  ["phone_crop_score", "Seuil téléphone, près des personnes", 0.15, 0.9, 0.05, (v) => v.toFixed(2), "server"],
  ["look_yaw", "« Regarde l'oeil » : tête tournée de moins de", 0.1, 0.6, 0.05, (v) => `~${Math.round(v * 100)}°`, "server"],
];

const FEATURES = [
  ["objects", "Personnes + téléphones"],
  ["eyes", "Yeux fermés"],
  ["hands", "Doigt d'honneur"],
  ["people", "Mémoire des visages"],
  ["touch", "Capteur de toucher"],
];

function postSettings(url, settings) {
  return fetch(`${httpOf(url)}/settings`, { method: "POST", body: JSON.stringify(settings) }).catch(() => {});
}

export default function CameraPanel({ controls, update }) {
  const [preview, setPreview] = useState(true);
  const status = useCameraStatus(controls.cameraUrl, true);
  const online = status && !status.offline;
  const detection = controls.detection ?? {};
  const tuning = controls.tuning ?? {};
  // After a server (re)start its settings are the defaults: send ours once.
  const synced = useRef(false);
  useEffect(() => {
    if (!online) {
      synced.current = false;
      return;
    }
    if (synced.current || !Object.keys(detection).length) return;
    synced.current = true;
    postSettings(controls.cameraUrl, detection);
  }, [online, controls.cameraUrl, detection]);
  const value = (key, where) =>
    where === "display" ? tuning[key] ?? DEFAULT_TUNING[key] : detection[key] ?? status?.settings?.[key] ?? null;
  const setValue = (key, where, v) => {
    if (where === "display") return update({ tuning: { ...tuning, [key]: v } });
    const next = { ...detection, [key]: v };
    update({ detection: next });
    postSettings(controls.cameraUrl, { [key]: v });
  };
  const f = status?.features;
  const live =
    (controls.behavior && controls.perception !== "sim") ||
    controls.input === "camera" ||
    (controls.cameraState && controls.fsm === controls.cameraState);

  return (
    <Panel
      id="camera"
      title="Caméra — suivi des gens"
      code="//10"
      actions={
        <>
          {live && <Badge color="accent" pulse>Active</Badge>}
          <Badge color={online ? "success" : "primary"} pulse={!online}>{online ? "Serveur OK" : "Hors ligne"}</Badge>
        </>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="flex flex-col gap-4">
          <Input
            label="Serveur caméra (WebSocket)"
            value={controls.cameraUrl}
            onChange={(e) => update({ cameraUrl: e.target.value })}
            hint="tools/camera/server.py — voir tools/camera/README.md"
          />
          <Selector
            label="Suivre pendant l'état"
            value={controls.cameraState}
            onChange={(v) => update({ cameraState: v }, v ? `Caméra pendant ${v}` : "Caméra: aucun état")}
            items={[{ value: "", label: "Jamais" }, ...STATES.map((s) => ({ value: s, label: s }))]}
          />
          <p className="font-serif text-xs text-foreground/50">
            Dans cet état, l'oeil suit la personne la plus proche; s'il n'y a personne, il revient au centre.
            Ou choisis « Caméra » comme source du regard pour l'utiliser tout le temps.
          </p>
          <Slider
            label="Dilatation quand la personne suivie salue (0 = off)"
            value={controls.waveDilate}
            min={0}
            max={1}
            step={0.05}
            color="success"
            format={(v) => v.toFixed(2)}
            onChange={(v) => update({ waveDilate: v })}
          />
          <div className="grid grid-cols-2 gap-2">
            <Stat
              label="Personnes"
              value={online ? status.count : "—"}
              sub={
                online
                  ? `${status.faces ?? "?"} visage(s) · taille ${(status.size * 100).toFixed(0)} %${status.distance != null ? ` · ~${status.distance.toFixed(1)} m` : ""}`
                  : ""
              }
              color="success"
            />
            <Stat
              label="Regarde l'oeil"
              value={online ? (status.looking ? "OUI" : "non") : "—"}
              sub={
                online && status.looking === undefined
                  ? "redémarrer le serveur"
                  : online && status.blink != null
                    ? `yeux ${status.eyesClosed ? "FERMÉS" : "ouverts"} (${status.blink.toFixed(2)})`
                    : "orientation de la tête"
              }
              color={online && status.looking ? "success" : "common"}
            />
            <Stat
              label="Téléphone"
              value={online ? (status.phone ? "OUI" : "non") : "—"}
              sub={online && status.phone === undefined ? "redémarrer le serveur" : "NanoDet"}
              color={online && status.phone ? "primary" : "common"}
            />
            <Stat
              label="Salut"
              value={online ? (status.wave ? "OUI" : "non") : "—"}
              sub={online && status.wave === undefined ? "redémarrer le serveur" : "personne suivie"}
              color={online && status.wave ? "success" : "common"}
            />
            <Stat
              label="Doigt d'honneur"
              value={online ? (status.middleFinger ? "OUI" : "non") : "—"}
              sub={online && f ? (f.hands ? `${f.handsSeen} main(s) vue(s)` : "détection absente") : ""}
              color={online && status.middleFinger ? "primary" : "common"}
            />
            <Stat label="FPS" value={online ? status.fps : "—"} sub={online ? status.detector : ""} color="secondary" />
            <Stat label="Regard X" value={online ? status.x.toFixed(2) : "—"} color="primary" />
            <Stat label="Regard Y" value={online ? status.y.toFixed(2) : "—"} color="legendary" />
          </div>
        </div>
        <div className="flex flex-col gap-3">
          {online && f && (
            <div className="flex flex-col gap-1.5" aria-label="Détecteurs">
              <p className="font-serif text-sm uppercase tracking-wider text-foreground/60">Détecteurs</p>
              <div className="flex flex-wrap gap-1.5">
                <Badge color="success">Visages · {f.faces}</Badge>
                {FEATURES.map(([k, label]) => (
                  <Badge key={k} color={f[k] ? "success" : "primary"}>
                    {label} {f[k] ? "✓" : "✕"}
                  </Badge>
                ))}
              </div>
              {Object.entries(f.missing ?? {}).map(([k, why]) => (
                <p key={k} className="font-mono text-[11px] text-primary/80">
                  {k}: {why}
                  {k === "hands" || k === "eyes" ? " → installer requirements-eyes.txt (voir README caméra)" : ""}
                </p>
              ))}
            </div>
          )}
          <Toggle label="Aperçu en direct" checked={preview} onChange={setPreview} />
          <div className="relative aspect-[4/3] border border-secondary/50 bg-black grid place-items-center">
            {online && preview ? (
              <img src={`${httpOf(controls.cameraUrl)}/stream.mjpg`} alt="Aperçu de la caméra" className="absolute inset-0 w-full h-full object-contain" />
            ) : (
              <p className="font-mono text-xs text-foreground/40 p-4 text-center">
                {online ? "aperçu désactivé" : "tools/camera/.venv/bin/python tools/camera/server.py"}
              </p>
            )}
          </div>
        </div>
            </div>

      <div className="mt-6 border-t border-primary/30 pt-4">
        <div className="flex items-baseline justify-between gap-3 mb-3">
          <p className="font-serif text-sm uppercase tracking-wider text-foreground/60">Distance et sensibilité de détection</p>
          <Button
            size="sm"
            variant="neutral"
            onClick={() => {
              const t = { ...tuning };
              delete t.minSize;
              delete t.nearSize;
              // The distance calibration belongs to the camera: kept.
              const keep = detection.range_k != null ? { range_k: detection.range_k } : {};
              update({ tuning: t, detection: keep }, "Détection : réglages par défaut");
              postSettings(controls.cameraUrl, {
                max_distance: 3,
                person_score: 0.45,
                face_score: 0.75,
                phone_score: 0.4,
                phone_crop_score: 0.35,
                look_yaw: 0.25,
                memory_min_face: 60,
                phone_hand: 0,
              });
            }}
          >
            Par défaut
          </Button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3">
          {DETECTION.map(([key, label, min, max, step, format, where]) => {
            const v = value(key, where);
            return (
              <Slider
                key={key}
                label={label}
                value={v ?? min}
                min={min}
                max={max}
                step={step}
                disabled={v == null}
                color={where === "display" ? "secondary" : "accent"}
                format={(x) => (v == null ? "serveur hors ligne" : format(x))}
                onChange={(x) => setValue(key, where, x)}
              />
            );
          })}
        </div>
        <div className="mt-4 flex flex-col gap-1">
          <Toggle
            label="Téléphone : seulement s'il est tenu dans une main"
            checked={(detection.phone_hand ?? status?.settings?.phone_hand ?? 0) >= 0.5}
            disabled={!online}
            onChange={(v) => setValue("phone_hand", "server", v ? 1 : 0)}
          />
          <p className="font-serif text-xs text-foreground/50">
            Toujours actif : un téléphone ne compte que sur une personne, tenu entre la poitrine et le visage (cadres, écrans
            et objets sur une table ignorés). Avec ce choix, il faut aussi une main dessus : moins de fausses alertes, mais un
            téléphone tenu par une main cachée peut être manqué.
            {f && !f.hands ? " Sans MediaPipe (pas de mains), ce choix n'a aucun effet." : ""} Dans l'aperçu, les téléphones
            écartés sont en gris avec la raison.
          </p>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="neutral"
            disabled={!online || !status?.faces}
            onClick={async () => {
              const r = await fetch(`${httpOf(controls.cameraUrl)}/settings`, {
                method: "POST",
                body: JSON.stringify({ calibrate_at: 3 }),
              }).catch(() => null);
              const s = await r?.json().catch(() => null);
              if (s?.range_k && s.range_k !== status?.settings?.range_k)
                update({ detection: { ...detection, range_k: s.range_k } }, `Distance calibrée (k = ${s.range_k})`);
              else update({}, "Calibration impossible : il faut un visage bien vu pendant 1 s");
            }}
          >
            Calibrer : la personne suivie est à 3 m
          </Button>
          <p className="font-serif text-xs text-foreground/50 flex-1 min-w-[16em]">
            La distance est estimée d'après la taille du visage; elle dépend de l'objectif de la caméra. Une fois sur place :
            quelqu'un se place à 3 m (mesuré), seul devant la caméra, face à elle, 1 s, puis ce bouton. Gardé pour cette caméra
            (« Par défaut » ne l'efface pas).
            {online && status?.settings?.range_k ? ` k = ${status.settings.range_k}` : ""}
          </p>
        </div>
        <p className="mt-2 font-serif text-xs text-foreground/50">
          Repère : la taille du visage de quelqu'un placé à la bonne distance s'affiche plus haut (« taille XX % »). Les seuils
          s'appliquent tout de suite au serveur caméra et sont renvoyés s'il redémarre.
        </p>
      </div>
    </Panel>
  );
}
