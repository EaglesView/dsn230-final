import Panel from "../ui/Panel";
import Segmented from "../ui/Segmented";
import Selector from "../ui/Selector";
import Slider from "../ui/Slider";
import Checkbox from "../ui/Checkbox";
import Badge from "../ui/Badge";
import { webgpuAvailable } from "../../three/createRenderer";
import { MODELS } from "../../three/models";

export default function RenderPanel({ controls, update }) {
  const gpu = webgpuAvailable();
  return (
    <Panel
      id="rendu"
      title="Rendu PBR"
      code="//05"
      actions={<Badge color={gpu ? "success" : "legendary"}>{gpu ? "WebGPU dispo" : "WebGPU absent"}</Badge>}
    >
      <div className="flex flex-col gap-5">
        <Segmented
          label="Modèle"
          color="secondary"
          value={controls.model}
          onChange={(v) => update({ model: v }, `Modèle → ${v}`)}
          options={Object.entries(MODELS).map(([value, m]) => ({ value, label: m.label }))}
        />
        <Segmented
          label="Moteur de rendu"
          color="accent"
          value={controls.backend}
          onChange={(v) => update({ backend: v }, `Moteur → ${v}`)}
          options={[
            { value: "webgl", label: "WebGL 2" },
            { value: "webgpu", label: gpu ? "WebGPU" : "WebGPU (repli)" },
          ]}
        />
        <Selector
          label="Tone mapping"
          value={controls.toneMapping}
          onChange={(v) => update({ toneMapping: v })}
          items={[
            { value: "agx", label: "AgX" },
            { value: "aces", label: "ACES" },
            { value: "neutral", label: "Neutral" },
            { value: "none", label: "Aucun" },
          ]}
        />
        <Selector
          label="Arrière-plan"
          value={controls.background}
          onChange={(v) => update({ background: v })}
          items={[
            { value: "void", label: "Vide" },
            { value: "black", label: "Noir" },
            { value: "transparent", label: "Transparent" },
          ]}
        />
        <Slider label="Exposition" value={controls.exposure} min={0.1} max={3} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => update({ exposure: v })} />
        <Slider
          label="Intensité de l'environnement (IBL)"
          value={controls.envIntensity}
          min={0}
          max={3}
          step={0.05}
          color="secondary"
          format={(v) => v.toFixed(2)}
          onChange={(v) => update({ envIntensity: v })}
        />
        <p className="font-serif text-sm uppercase tracking-wider text-foreground/60 -mb-2">Réalisme (désactiver si les FPS baissent)</p>
        <Checkbox label="Ombres douces (paupières sur l'oeil)" checked={controls.shadows !== false} onChange={(v) => update({ shadows: v }, `Ombres ${v ? "ON" : "OFF"}`)} />
        <Checkbox label="Profondeur de champ (net sur l'iris)" checked={!!controls.dof} onChange={(v) => update({ dof: v }, `Profondeur de champ ${v ? "ON" : "OFF"}`)} />
        <Checkbox label="Vignette + grain de film" checked={!!controls.grain} onChange={(v) => update({ grain: v }, `Grain ${v ? "ON" : "OFF"}`)} />
        <Checkbox label="Superposition debug (axes, cible, HUD)" checked={controls.debug} onChange={(v) => update({ debug: v }, `Debug ${v ? "ON" : "OFF"}`)} />
      </div>
    </Panel>
  );
}
