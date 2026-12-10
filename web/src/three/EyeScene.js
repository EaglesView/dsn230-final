import * as THREE from "three";
import { RenderPipeline } from "three/webgpu";
import { pass, uniform, screenUV, smoothstep, float } from "three/tsl";
import { dof } from "three/addons/tsl/display/DepthOfFieldNode.js";
import { film } from "three/addons/tsl/display/FilmNode.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { gaze } from "../lib/gaze";
import { MODELS } from "./models";
import { PupilMedia } from "./PupilMedia";
import { RetinaFace } from "./RetinaFace";
import { media } from "../lib/media";
import { initialMachine, step, TUNING, STATES } from "../lib/behavior";
import { EyeAnimator, noise1 } from "../lib/animator";
import { perception, simFrame } from "../lib/perception";

const TONE_MAPPING = {
  none: THREE.NoToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
};
const BACKGROUND = { void: 0x0e0e17, black: 0x000000 };

// Rim-light color per FSM state, so scene changes are visible on the eye.
const STATE_COLOR = {
  Boot: 0x333344,
  Connecting: 0x2570d4,
  Idle: 0x5ef6ff,
  Scene1: 0x9d2bf5,
  Scene2: 0xfb932e,
  Scene3: 0x1ded83,
  Error: 0xf75049,
};

// Pupil target per FSM state (> 0 constricted, < 0 dilated), used when
// "pupille auto" is on but the model has no clip for that state.
const STATE_PUPIL = {
  Boot: -0.4,
  Connecting: -0.4,
  Idle: 0.45,
  Scene1: 0.2,
  Scene2: -0.35,
  Scene3: 0.75,
  Error: 0.95,
};

// Rim light per behavior state (lib/behavior.js), subtle on the skin.
const BEHAVIOR_COLOR = {
  Boot: 0x333344,
  Offline: 0x2570d4,
  Sleep: 0x30304a,
  Waking: 0x5ef6ff,
  Follow: 0x5ef6ff,
  Inspect: 0x9d2bf5,
  SnapBack: 0x5ef6ff,
  Reveal: 0x1ded83,
  Hide: 0xfb932e,
  Peek: 0xfb932e,
  Flinch: 0xf75049,
  Sulk: 0xf75049,
  FallAsleep: 0x30304a,
  Enraged: 0xf75049,
  Offended: 0xf75049,
};

const FORWARD = new THREE.Vector3(0, 0, 1); // the model's iris faces +Z
const IDLE_AFTER_MS = 4000;

export class EyeScene {
  constructor({ renderer, PMREMGenerator }) {
    this.renderer = renderer;
    this.PMREMGenerator = PMREMGenerator;
    this.controls = {};

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    this.camera.position.set(0, 0, 6);

    // head: what Inspect moves and scales (eyeball + lids together).
    // pivot: the eyeball turns inside it; the lids stay still around it.
    this.head = new THREE.Group();
    this.pivot = new THREE.Group();
    this.head.add(this.pivot);
    this.scene.add(this.head);
    this.viewDistance = 6; // camera distance for a landscape screen
    this.size = [0, 0];

    this.key = new THREE.DirectionalLight(0xffffff, 1.6);
    this.key.position.set(1.4, 3.4, 5); // a bit above: the upper lid casts a soft band on the eye
    // Soft shadow from the key light: the upper lid shading the eyeball is one
    // of the strongest "real eye" cues. Tight frustum around the eye.
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 14 });
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.key.shadow.radius = 6;
    this.rim = new THREE.PointLight(STATE_COLOR.Idle, 25, 0, 2);
    this.rim.position.set(-2.5, 1.8, 0.5);
    this.scene.add(this.key, this.rim);

    this.raycaster = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
    this.ndc = new THREE.Vector2();
    this.target = new THREE.Vector3(0, 0, 3);
    this.goal = new THREE.Quaternion();
    this.dir = new THREE.Vector3();
    this.identity = new THREE.Quaternion();
    this.eyePos = new THREE.Vector3();
    this.rimGoal = new THREE.Color(STATE_COLOR.Idle);

    this.wander = { x: 0, y: 0, next: 0 };
    this.output = { x: 0, y: 0 }; // where the eye is actually looking (NDC)
    this.time = 0;
    this.pupil = 0;
    this.press = 0; // 0..1, eased toward gaze.pressed
    this.mediaK = 0; // 0..1, eased toward media.shown
    this.waveK = 0; // 0..1, eased toward gaze.waving (camera)
    this.pupilMedia = new PupilMedia();
    this.retina = new RetinaFace(); // the staring person's face (Reveal)
    this.pipeline = null;
    this.pipelineKey = "";
    this.focus = uniform(3); // world distance camera -> cornea, updated per frame
    this.focusRange = uniform(1.1); // how far from it things stay (nearly) sharp
    this.bokeh = uniform(1.6);
    this.mediaVersion = -1;
    this.handles = {};
    this.mixer = null;
    this.clips = {};
    this.playing = null;

    // Behavior (lib/behavior.js) -> animator -> lids, gaze, zoom, pupil.
    this.machine = initialMachine(performance.now());
    this.animator = new EyeAnimator();
    this.signals = null;
    this.look = null; // last animator output
    this.linger = { x: 0, y: 0 };

    this.#buildDebug();
  }

  /**
   * Post-processing (TSL RenderPipeline, both backends): depth of field
   * focused on the cornea (macro-photo look, softens the low-detail skin
   * further away), a light vignette and film grain. Rebuilt when toggled.
   */
  #buildPipeline() {
    const c = this.controls;
    const key = `${!!c.dof}:${!!c.grain}`;
    if (key === this.pipelineKey) return;
    this.pipelineKey = key;
    if (!c.dof && !c.grain) {
      this.pipeline = null;
      return;
    }
    this.pipeline ??= new RenderPipeline(this.renderer);
    const scenePass = pass(this.scene, this.camera);
    let out = scenePass.getTextureNode("output");
    if (c.dof) out = dof(out, scenePass.getViewZNode(), this.focus, this.focusRange, this.bokeh);
    if (c.grain) {
      const v = smoothstep(float(0.95), float(0.35), screenUV.sub(0.5).length());
      out = film(out.mul(v.mul(0.35).add(0.65)), uniform(0.05));
    }
    this.pipeline.outputNode = out;
    this.pipeline.needsUpdate = true;
  }

  init() {
    const pmrem = new this.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    // The renderer is already initialized (createRenderer awaits init()).
    this.envMap = pmrem.fromScene(room, 0.04).texture;
    this.scene.environment = this.envMap;
    pmrem.dispose();
  }

  async load(modelId) {
    const def = MODELS[modelId] ?? MODELS.realistic;
    const gltf = await new GLTFLoader().loadAsync(def.url);
    this.handles = def.setup(gltf.scene) ?? {};
    this.model = gltf.scene;
    this.pivot.add(this.model);
    // Shadows: everything opaque casts and receives; the clear cornea and the
    // media disc stay out of it.
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const clear = o.material?.name === "Cornea" || o.name === "PupilMedia";
      o.castShadow = !clear;
      o.receiveShadow = !clear;
    });
    // The lids belong to the head, not to the turning eyeball.
    if (this.handles.lids) {
      this.head.attach(this.handles.lids);
      this.viewDistance = 4.2; // frame the eye and the skin around it, not the patch's edges
      this.resize(...this.size);
    }

    // Clips named after an FSM state ("Idle", "Scene1", "Error", ...) play
    // when that state is active — name the Blender actions that way.
    this.mixer = new THREE.AnimationMixer(gltf.scene);
    this.clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
    this.#playStateClip(this.controls.fsm);
  }

  #playStateClip(state) {
    if (!this.mixer) return;
    // Auto mode: the Blender clip for this state drives the pupil.
    // Behavior mode: the animator drives the pupil, no clips.
    const clip = this.controls.pupilAuto && !this.controls.behavior ? this.clips[state] : null;
    const next = clip ? this.mixer.clipAction(clip) : null;
    if (next === this.playing) return;
    this.playing?.fadeOut(0.4);
    next?.reset().fadeIn(0.4).play();
    this.playing = next;
  }

  setControls(c) {
    this.controls = c;
    const r = this.renderer;
    r.toneMapping = TONE_MAPPING[c.toneMapping] ?? THREE.AgXToneMapping;
    r.toneMappingExposure = c.exposure;
    r.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.environmentIntensity = c.envIntensity;
    if (c.background === "transparent") r.setClearColor(0x000000, 0);
    else r.setClearColor(BACKGROUND[c.background] ?? BACKGROUND.void, 1);
    if (!c.behavior) this.rimGoal.set(STATE_COLOR[c.fsm] ?? STATE_COLOR.Idle);
    // Dashboard overrides of the machine's timings (read live by step()).
    for (const [k, v] of Object.entries(c.tuning ?? {})) if (k in TUNING && Number.isFinite(v)) TUNING[k] = v;
    this.debug.visible = !!c.debug;
    this.retina.setServer(c.cameraUrl);
    r.shadowMap.enabled = c.shadows !== false;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.key.castShadow = c.shadows !== false;
    this.#buildPipeline();
    this.#playStateClip(c.fsm);
    this.axes.visible = !!c.debug;
  }

  resize(width, height) {
    if (!width || !height) return;
    this.size = [width, height];
    const aspect = width / height;
    this.camera.aspect = aspect;
    // Keep the whole eye in frame on portrait screens.
    // Far enough to show the whole eye opening (~2.9 units wide with the
    // lids) whatever the area's shape: a tall, narrow projection area would
    // otherwise crop the corners of the eye.
    const d = this.viewDistance;
    const halfTan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const fitWidth = this.handles.lids ? 2.9 / (2 * halfTan * aspect) : aspect < 1 ? d / aspect : d;
    this.camera.position.z = Math.max(d, fitWidth);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
  }

  frame(dt) {
    this.time += dt;
    const c = this.controls;
    const now = performance.now();

    // 0. Behavior: perception -> state machine -> animation targets.
    let look = null;
    if (c.behavior) {
      if (perception.source !== "camera") simFrame(now);
      this.signals = perception.signals.read(now);
      if (perception.force && STATES.includes(perception.force)) {
        // Operator override: jump there; the state's own rules apply from now on.
        this.machine = { ...this.machine, prev: this.machine.state, state: perception.force, since: now, sulkStart: now };
      }
      perception.force = null;
      this.machine = step(this.machine, this.signals, now);
      look = this.animator.update(this.machine, now, dt, gaze);
      this.look = look;
      this.rimGoal.set(BEHAVIOR_COLOR[this.machine.state] ?? BEHAVIOR_COLOR.Offline);
    }

    // 1. Pick the gaze target in NDC.
    let x = gaze.x;
    let y = gaze.y;
    if (look) {
      if (look.gaze === "target") this.linger = { x, y };
      else if (look.gaze === "linger") ({ x, y } = this.linger);
      else if (look.gaze === "away") {
        x = look.away * 0.75;
        y = -0.45;
      } else if (look.gaze === "rest") {
        x = 0;
        y = -0.15;
      } else ({ x, y } = this.#wander(now));
      // A closed eye looks ahead: the cornea must stay under the lids.
      const closed = Math.min(1, look.lids.wake + look.lids.blink + look.lids.crisp);
      x *= 1 - 0.8 * closed;
      y *= 1 - 0.8 * closed;
    } else if (c.fsm === "Boot" || c.fsm === "Connecting") {
      x = 0;
      y = -0.6; // drowsy: looks down until the system is up
    } else if (c.idleWander && now - gaze.lastInput > IDLE_AFTER_MS) {
      ({ x, y } = this.#wander(now));
    }
    if (!look && c.fsm === "Error") {
      x += (Math.random() - 0.5) * 0.08;
      y += (Math.random() - 0.5) * 0.08;
    }

    // 2. Project the NDC point onto a plane in front of the eye so the eye
    //    looks at where the cursor really is, not just "in that direction".
    this.ndc.set(x, y);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    this.plane.constant = -(c.focusDepth ?? 2.5);
    this.raycaster.ray.intersectPlane(this.plane, this.target);

    // 3. Aim, clamped to the max angle, with frame-rate independent easing.
    this.dir.copy(this.target).sub(this.pivot.getWorldPosition(this.eyePos)).normalize();
    this.goal.setFromUnitVectors(FORWARD, this.dir);
    const angle = FORWARD.angleTo(this.dir);
    const max = THREE.MathUtils.degToRad(c.maxAngle ?? 40);
    if (angle > max) this.goal.copy(this.identity).slerp(this.goal, max / angle);
    const speed = look?.gazeSpeed ?? c.followSpeed ?? 8;
    this.pivot.quaternion.slerp(this.goal, 1 - Math.exp(-speed * dt));

    // 3b. Inspect: the whole eye comes closer, toward the person, head tilted.
    //     Flinch: a short shake.
    const zoom = look?.zoom ?? 1;
    const k = zoom - 1;
    this.head.scale.setScalar(zoom);
    this.head.position.set(this.output.x * k * 0.8, this.output.y * k * 0.5, 0);
    this.head.rotation.z = -this.output.x * k * 0.25;
    if (look?.shake) this.head.position.x += Math.sin(this.time * 90) * 0.03 * look.shake;
    this.handles.setLids?.(look?.lids ?? { wake: 0, blink: 0, crisp: 0 });
    this.output.x = x;
    this.output.y = y;

    // 4. Lighting follows the FSM state.
    this.rim.color.lerp(this.rimGoal, 1 - Math.exp(-4 * dt));
    this.rim.intensity = !look && c.fsm === "Error" ? 25 + Math.sin(this.time * 12) * 15 : 25;

    // 5. Pupil: the state's clip if there is one, else a per-state target
    //    + slow noise ("breathing"), or the manual value from the dashboard.
    this.mixer?.update(dt);
    if (this.handles.setPupil) {
      if (look && c.pupilAuto) {
        this.pupil = look.pupil;
        this.handles.setPupil(this.pupil);
      } else if (c.pupilAuto && this.playing) {
        this.pupil = this.handles.getPupil();
      } else {
        const goal = c.pupilAuto
          ? (STATE_PUPIL[c.fsm] ?? 0.45) + noise1(this.time * 1.5) * 0.3
          : c.pupil ?? 0;
        this.pupil += (goal - this.pupil) * (1 - Math.exp(-6 * dt));
        this.handles.setPupil(this.pupil);
      }
    }

    // 6. Press: open fully, fast in / slower out, on top of the clip. On
    //    release the state's clip (still running underneath) takes over again.
    const pressGoal = gaze.pressed ? 1 : 0;
    const rate = pressGoal > this.press ? 14 : 4;
    this.press += (pressGoal - this.press) * (1 - Math.exp(-rate * dt));
    if (this.press < 1e-3 && !gaze.pressed) this.press = 0;

    // 7. Media (hold F): a disc of its own, shown over the pupil. Independent
    //    of the pupil size and of the press.
    if (media.version !== this.mediaVersion) {
      this.mediaVersion = media.version;
      this.pupilMedia.set(media.source);
    }
    const mediaGoal = media.shown ? 1 : 0;
    this.mediaK += (mediaGoal - this.mediaK) * (1 - Math.exp(-(mediaGoal > this.mediaK ? 10 : 6) * dt));
    if (this.mediaK < 1e-3 && !media.shown) this.mediaK = 0;
    // Reveal (stared at for 10 s): the person's face fades into the pupil.
    // Fetch it already while they stare in Follow, so it's there in time.
    // Without a camera face (simulation), the pupil media stands in.
    const st = this.machine.state;
    const staring = st === "Reveal" || (st === "Follow" && this.signals?.looking);
    this.retina.update(now, !!look && perception.source === "camera" && (staring || look.reveal > 0));
    const reveal = look?.reveal ?? 0;
    const useFace = reveal > 0 && reveal >= this.mediaK && this.retina.hasFace;
    const shownK = Math.max(this.mediaK, reveal);
    this.pupilMedia.update(dt, shownK > 0 && !useFace);
    if (useFace) this.handles.setMedia?.(this.retina.texture, 1, shownK, Math.max(c.mediaSize ?? 0.2, 0.24));
    else this.handles.setMedia?.(this.pupilMedia.texture, this.pupilMedia.aspect, shownK, c.mediaSize ?? 0.2);
    // 8. Camera: the followed person waves -> open the pupil a little.
    //    Fast in, gentle out; the state clip keeps running underneath.
    const waveGoal = gaze.waving ? 1 : 0;
    this.waveK += (waveGoal - this.waveK) * (1 - Math.exp(-(waveGoal > this.waveK ? 8 : 3) * dt));
    if (this.waveK < 1e-3 && !gaze.waving) this.waveK = 0;
    this.handles.applyWave?.(this.waveK * (c.waveDilate ?? 0.5));

    this.handles.applyPress?.(this.press);
    if (this.debug.visible) this.#updateDebug();
    if (this.pipeline) {
      // Focus on the cornea's apex, wherever Inspect moved / scaled the eye.
      this.focus.value = Math.max(0.5, this.camera.position.z - (this.head.position.z + 1.15 * this.head.scale.z));
      this.pipeline.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Saccades: hop to a new random point every 0.8–2.6 s. */
  #wander(now) {
    if (now > this.wander.next) {
      this.wander.x = (Math.random() * 2 - 1) * 0.7;
      this.wander.y = (Math.random() * 2 - 1) * 0.5;
      this.wander.next = now + 800 + Math.random() * 1800;
    }
    return { x: this.wander.x, y: this.wander.y };
  }

  dispose() {
    this.scene.traverse((o) => {
      o.geometry?.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
        m.dispose();
      }
    });
    this.envMap?.dispose();
    this.pupilMedia.dispose();
    this.retina.dispose();
    this.pipeline?.dispose();
    this.renderer.dispose();
  }

  #buildDebug() {
    this.debug = new THREE.Group();
    this.debug.visible = false;
    this.marker = new THREE.Mesh(
      new THREE.SphereGeometry(0.05, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0x5ef6ff })
    );
    this.lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    this.line = new THREE.Line(this.lineGeo, new THREE.LineBasicMaterial({ color: 0xf75049 }));
    this.axes = new THREE.AxesHelper(1.6);
    this.axes.visible = false;
    this.pivot.add(this.axes);
    this.debug.add(this.marker, this.line);
    this.scene.add(this.debug);
  }

  #updateDebug() {
    this.marker.position.copy(this.target);
    const p = this.lineGeo.attributes.position;
    p.setXYZ(1, this.target.x, this.target.y, this.target.z);
    p.needsUpdate = true;
  }
}
