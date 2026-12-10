import { useEffect, useRef, useState } from "react";
import EyeCanvas from "../components/EyeCanvas";
import { controlsStore } from "../lib/controls";
import { createBus, clientId } from "../lib/bus";
import { attachMouse, attachWebSocket, setGaze, setPressed } from "../lib/gaze";
import { mediaKind, setMediaShown, setMediaSource } from "../lib/media";
import { perception, touch, observedPerson } from "../lib/perception";
import { noteSignals, noteTransition, peopleStore, watchPeople } from "../lib/people";
import LayoutSetup from "../components/LayoutSetup";
import PeopleWall from "../components/PeopleWall";
import NoPhone from "../components/NoPhone";
import Legend, { legendBox } from "../components/Legend";
import BigBrother from "../components/BigBrother";

const FULL = { x: 0, y: 0, w: 1, h: 1 };

/**
 * The display, meant for the projector. The eye occupies a rectangle of the
 * screen (set at first launch on the projector itself, reopen with L); the
 * rest is the wall of people it has met. Takes orders from the admin
 * dashboard over the bus. ?embed (the dashboard preview) shows the eye alone.
 */
export default function EyeView() {
  const controls = controlsStore.use();
  const embed = new URLSearchParams(location.search).has("embed");
  const [telemetry, setTelemetry] = useState(null);
  const [wsStatus, setWsStatus] = useState("—");
  const busRef = useRef(null);
  const [mediaFile, setMediaFile] = useState(null); // { url, kind } from the dashboard
  // A phone is out (the eye hides from it): NO PHONE over the projection.
  const [phoneAlert, setPhoneAlert] = useState(false);
  // A middle finger is up (Enraged): the whole projection turns red.
  const [rage, setRage] = useState(false);
  // Screen size (the legend's height follows the eye's width) and where the
  // BIG BROTHER banner sits: both are kept clear of the wall's cards.
  const [screen, setScreen] = useState({ w: innerWidth, h: innerHeight });
  const [bannerBox, setBannerBox] = useState(null);
  useEffect(() => {
    const r = () => setScreen({ w: innerWidth, h: innerHeight });
    addEventListener("resize", r);
    return () => removeEventListener("resize", r);
  }, []);
  // First launch (no saved layout): open the projection setup.
  const [setup, setSetup] = useState(() => !embed && !controlsStore.get().layout);

  // Bus: receive controls + pad gaze, announce ourselves.
  useEffect(() => {
    const role = embed ? "preview" : "display";
    const bus = createBus();
    busRef.current = bus;
    const off = bus.on((m) => {
      if (m.type === "controls") controlsStore.set(m.controls);
      if (m.type === "gaze" && controlsStore.get().input === "pad") setGaze(m.x, m.y);
      if (m.type === "press") setPressed(m.down);
      if (m.type === "media") setMediaShown(m.show);
      if (m.type === "mediaFile" && m.file) {
        setMediaFile((prev) => {
          if (prev) URL.revokeObjectURL(prev.url);
          return { url: URL.createObjectURL(m.file), kind: mediaKind(m.file.type) };
        });
      }
      // Behavior: operator overrides and rehearsal from the dashboard.
      if (m.type === "behaviorForce") perception.force = m.state;
      if (m.type === "sim") Object.assign(perception.sim, m.sim);
      if (m.type === "touch") touch(m.down);
      if (m.type === "layoutSetup" && !embed) setSetup(true);
      if (m.type === "peopleClear") peopleStore.set({ people: [], stats: {}, currentId: null });
      if (m.type === "ping") bus.send({ type: "hello", id: clientId, role });
    });
    bus.send({ type: "hello", id: clientId, role });
    const bye = () => bus.send({ type: "bye", id: clientId });
    window.addEventListener("pagehide", bye);
    return () => {
      bye();
      off();
      window.removeEventListener("pagehide", bye);
      bus.close();
      busRef.current = null;
    };
  }, [embed]);

  // Hold F: show the media in the pupil (ignored while typing in a field).
  useEffect(() => {
    const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    const down = (e) => e.key.toLowerCase() === "f" && !e.repeat && !typing(e) && setMediaShown(true);
    const up = (e) => e.key.toLowerCase() === "f" && setMediaShown(false);
    const blur = () => setMediaShown(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // Rehearsal without a camera (behavior mode): 1 = someone present,
  // 2 = looking at the eye, P = phone, hold T = touch (works with the camera too).
  useEffect(() => {
    const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    const sim = perception.sim;
    const down = (e) => {
      if (typing(e) || e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === "1") sim.present = !sim.present;
      if (k === "2") sim.looking = !sim.looking;
      if (k === "p") sim.phone = !sim.phone;
      if (k === "e") sim.eyesClosed = !sim.eyesClosed;
      if (k === "m") sim.middleFinger = !sim.middleFinger;
      if (k === "t") touch(true);
    };
    const up = (e) => e.key.toLowerCase() === "t" && touch(false);
    const blur = () => touch(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // What the pupil shows.
  useEffect(() => {
    const { mediaSource, mediaUrl } = controls;
    if (mediaSource === "url" && mediaUrl) setMediaSource({ kind: mediaKind(mediaUrl), url: mediaUrl });
    else if (mediaSource === "file" && mediaFile) setMediaSource(mediaFile);
    else setMediaSource({ kind: "demo" });
  }, [controls.mediaSource, controls.mediaUrl, mediaFile]);

  // Input source. Behavior mode: the camera server is the eye's perception (and
  // gaze) unless the operator picked the simulation. Old scene mode: the camera
  // takes over during its FSM state (see cameraState).
  const input = controls.behavior
    ? controls.perception === "sim"
      ? controls.input === "camera" ? "mouse" : controls.input
      : "camera"
    : controls.cameraState && controls.fsm === controls.cameraState
      ? "camera"
      : controls.input;
  useEffect(() => {
    perception.source = input === "camera" ? "camera" : "sim";
  }, [input]);
  useEffect(() => {
    if (input === "mouse") return attachMouse();
    if (input === "esp32") return attachWebSocket(controls.wsUrl, setWsStatus);
    if (input === "camera") return attachWebSocket(controls.cameraUrl, setWsStatus);
  }, [input, controls.wsUrl, controls.cameraUrl]);

  const onTelemetry = (t) => {
    setTelemetry(t);
    if (!embed && t.behavior) noteSignals(t.behavior.signals, t.behavior.state, observedPerson());
    busRef.current?.send({
      type: "telemetry",
      id: clientId,
      role: embed ? "preview" : "display",
      input,
      ws: wsStatus,
      ...t,
    });
  };

  const onBehavior = (b) => {
    busRef.current?.send({ type: "behaviorState", id: clientId, role: embed ? "preview" : "display", ...b });
    if (!embed) noteTransition(b, observedPerson()); // the wall's tallies
    setPhoneAlert(b.state === "Hide" || b.state === "Peek");
    setRage(b.state === "Enraged");
  };

  // L: reopen the projection setup.
  useEffect(() => {
    if (embed) return;
    const key = (e) => !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.key.toLowerCase() === "l" && !e.repeat && setSetup(true);
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [embed]);

  // The wall: the camera server's memory of people, polled while shown.
  const wall = !embed && controls.wall !== false && controls.behavior && controls.perception !== "sim";
  useEffect(() => {
    if (!wall) return;
    return watchPeople(controls.cameraUrl, () => observedPerson());
  }, [wall, controls.cameraUrl]);

  const saveLayout = (layout) => {
    controlsStore.set({ layout });
    try {
      localStorage.setItem("oeil.controls", JSON.stringify(controlsStore.get()));
    } catch {
      /* storage blocked: the dashboard keeps it if it is open */
    }
    busRef.current?.send({ type: "controlsPatch", patch: { layout } }); // the dashboard owns the controls
    setSetup(false);
  };

  const rect = embed ? FULL : controls.layout ?? FULL;
  const full = rect.w >= 0.999 && rect.h >= 0.999;
  const noPhoneShown = phoneAlert && !embed && controls.behavior && controls.noPhone !== false;
  const showLegend = !embed && controls.legend !== false;
  const showBanner = !embed && controls.bigBrother !== false && !noPhoneShown;
  const legend = legendBox(rect, screen.w, screen.h);
  const blocked = [...(showLegend ? [legend] : []), ...(showBanner && bannerBox ? [bannerBox] : [])];

  return (
    <main
      className={`relative w-screen h-screen overflow-hidden ${full ? "bg-background" : "bg-black"} ${input === "mouse" ? "cursor-crosshair" : ""}`}
    >
      {wall && !full && <PeopleWall rect={rect} blocked={blocked} />}
      <div
        className="absolute"
        style={{
          left: `${rect.x * 100}%`,
          top: `${rect.y * 100}%`,
          width: `${rect.w * 100}%`,
          height: `${rect.h * 100}%`,
          // Soft edges so the eye's area melts into the black of the projection.
          ...(full || controls.eyeFeather === false
            ? {}
            : {
                maskImage:
                  "linear-gradient(to right, transparent, #000 6%, #000 94%, transparent), linear-gradient(to bottom, transparent, #000 6%, #000 94%, transparent)",
                maskComposite: "intersect",
                WebkitMaskComposite: "source-in",
              }),
        }}
      >
        <EyeCanvas controls={controls} onTelemetry={onTelemetry} onBehavior={onBehavior} className="absolute inset-0" />
      </div>
      {showLegend && <Legend box={legend} />}
      {showBanner && <BigBrother centerX={rect.x + rect.w / 2} onBox={setBannerBox} />}
      {noPhoneShown && <NoPhone centerX={rect.x + rect.w / 2} />}
      {!embed && controls.rageTint !== false && <RageTint on={rage && controls.behavior} />}
      {setup && <LayoutSetup rect={controls.layout ?? undefined} onSave={saveLayout} onCancel={controls.layout ? () => setSetup(false) : undefined} />}

      {controls.debug && telemetry && (
        <aside className="absolute top-4 left-4 border border-secondary/60 bg-background/80 px-4 py-3 font-mono text-xs text-secondary space-y-0.5 pointer-events-none">
          <p className="font-sans tracking-[0.25em] text-primary mb-1">OEIL // DEBUG</p>
          <p>ID       {clientId}</p>
          <p>RENDU    {telemetry.backend}</p>
          <p>FPS      {telemetry.fps}</p>
          {controls.behavior && telemetry.behavior ? (
            <>
              <p>ÉTAT     {telemetry.behavior.state}  ({(telemetry.behavior.age / 1000).toFixed(1)} s)</p>
              <p>
                SIGNAUX  {Object.entries(telemetry.behavior.signals)
                  .filter(([, v]) => v === true)
                  .map(([k]) => k)
                  .join(" ") || "—"}
              </p>
              <p>
                SIMUL.   {perception.source === "sim" ? "1 présent · 2 regarde · E yeux fermés · M doigt · P tél. · T toucher" : "caméra · T toucher"}
              </p>
            </>
          ) : (
            <p>ÉTAT     {controls.fsm}</p>
          )}
          <p>ENTRÉE   {input}{input === "esp32" || input === "camera" ? ` (${wsStatus})` : ""}</p>
          <p>
            REGARD   {telemetry.gaze[0].toFixed(2)}, {telemetry.gaze[1].toFixed(2)}
          </p>
          <p>MODÈLE   {controls.model}</p>
          {telemetry.pupil != null && <p>PUPILLE  {telemetry.pupil.toFixed(2)}</p>}
          {telemetry.press != null && <p>PRESSION {telemetry.press.toFixed(2)}</p>}
          {telemetry.media != null && <p>MÉDIA    {telemetry.media.toFixed(2)} ({controls.mediaSource})</p>}
          {telemetry.wave != null && <p>SALUT    {telemetry.wave.toFixed(2)}</p>}
        </aside>
      )}

      {!embed && (
        <a
          href="/admin"
          className="absolute bottom-3 right-4 font-sans text-[10px] tracking-[0.3em] text-foreground/20 hover:text-primary transition-colors"
        >
          ADMIN
        </a>
      )}
    </main>
  );
}

/** Red over the whole projection while a middle finger is up. Multiply keeps
 *  the blacks black and turns the eye white and the wall red; a slow pulse
 *  on top. Always mounted so it fades in (fast) and out (slow). */
function RageTint({ on }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{ opacity: on ? 1 : 0, transition: `opacity ${on ? 150 : 900}ms ease-out` }}
    >
      <div className="absolute inset-0" style={{ background: "#f75049", mixBlendMode: "multiply" }} />
      <div
        className="absolute inset-0 animate-pulse"
        style={{ background: "radial-gradient(ellipse at center, transparent 35%, rgba(247, 80, 73, 0.55) 100%)" }}
      />
    </div>
  );
}
