import { useEffect, useState } from "react";
import Panel from "../ui/Panel";
import Button from "../ui/Button";
import Badge from "../ui/Badge";
import Toggle from "../ui/Toggle";
import { forgetEveryone } from "../../lib/people";

const FULL = { x: 0, y: 0, w: 1, h: 1 };
const pct = (v) => `${Math.round(v * 100)} %`;

/** How many people the camera server remembers (polled). */
function usePeopleCount(wsUrl) {
  const [count, setCount] = useState(null);
  useEffect(() => {
    const http = (wsUrl ?? "").replace(/^ws(s?):/, "http$1:").replace(/\/$/, "");
    let alive = true;
    const tick = async () => {
      try {
        const d = await (await fetch(`${http}/people.json`, { cache: "no-store" })).json();
        if (alive) setCount(d.enabled ? d.people.length : "off");
      } catch {
        if (alive) setCount(null);
      }
    };
    tick();
    const id = setInterval(tick, 2000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [wsUrl]);
  return count;
}

export default function ProjectionPanel({ controls, update, sendLayoutSetup, sendPeopleClear }) {
  const L = controls.layout;
  const count = usePeopleCount(controls.cameraUrl);
  return (
    <Panel
      id="projection"
      title="Projection — oeil + personnes rencontrées"
      code="//04"
      actions={<Badge color={L ? "success" : "legendary"}>{L ? "zone réglée" : "à régler"}</Badge>}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="flex flex-col gap-3">
          <p className="font-serif text-sm uppercase tracking-wider text-foreground/60">Zone de l'oeil</p>
          <p className="font-mono text-sm text-foreground/80">
            {L ? `x ${pct(L.x)} · y ${pct(L.y)} · ${pct(L.w)} × ${pct(L.h)} de l'écran` : "Pas encore réglée : l'affichage ouvre le réglage au lancement."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={sendLayoutSetup}>
              Régler sur l'affichage (L)
            </Button>
            <Button size="sm" variant="neutral" onClick={() => update({ layout: FULL }, "Projection : oeil plein écran")}>
              Oeil plein écran
            </Button>
          </div>
          <Toggle checked={controls.wall !== false} onChange={(v) => update({ wall: v })} label="Mur des personnes rencontrées" />
          <Toggle checked={controls.eyeFeather !== false} onChange={(v) => update({ eyeFeather: v })} label="Bords de l'oeil adoucis" />
          <Toggle checked={controls.noPhone !== false} onChange={(v) => update({ noPhone: v })} label="« NO PHONE » quand un téléphone apparaît" />
          <Toggle checked={controls.legend !== false} onChange={(v) => update({ legend: v })} label="Pictogrammes sous l'oeil" />
          <Toggle checked={controls.bigBrother !== false} onChange={(v) => update({ bigBrother: v })} label="« BIG BROTHER » en haut (sauf pendant NO PHONE)" />
          <Toggle checked={controls.rageTint !== false} onChange={(v) => update({ rageTint: v })} label="Écran rouge pendant un doigt d'honneur" />
        </div>

        <div className="flex flex-col gap-3">
          <p className="font-serif text-sm uppercase tracking-wider text-foreground/60">Mémoire des visages</p>
          <p className="font-mono text-3xl text-secondary tabular-nums">
            {count === null ? "—" : count === "off" ? "désactivée" : count}
            <span className="text-sm text-foreground/50"> {typeof count === "number" ? "personne(s)" : ""}</span>
          </p>
          <p className="font-serif text-xs text-foreground/55">
            En mémoire seulement : rien n'est écrit sur le disque, tout est oublié à l'arrêt du serveur caméra. Prévoir un avis près
            de l'installation (« cet oeil se souvient des visages pendant l'exposition »).
          </p>
          <div>
            <Button
              size="sm"
              variant="neokitsch"
              onClick={() => {
                if (!window.confirm("Oublier toutes les personnes rencontrées ?")) return;
                forgetEveryone(controls.cameraUrl);
                sendPeopleClear();
              }}
            >
              Oublier tout le monde
            </Button>
          </div>
        </div>
      </div>
    </Panel>
  );
}
