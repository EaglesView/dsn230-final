
import * as THREE from "three";
import { Lashes } from "./Lashes";
import { MeshBasicNodeMaterial, MeshSSSNodeMaterial } from "three/webgpu";
import {
  Fn,
  texture,
  uv,
  vec2,
  vec3,
  float,
  uniform,
  smoothstep,
  mix,
  positionGeometry,
  positionView,
  normalGeometry,
  normalView,
  normalMap,
  faceDirection,
  mx_noise_float,
  mx_fractal_noise_float,
  mx_worley_noise_float,
} from "three/tsl";

const BASE = import.meta.env.BASE_URL;

/**
 * Eye models. `setup(root)` adapts the loaded glTF to the app's conventions
 * (eye centered at the origin, radius ~1, iris facing +Z) and returns the
 * handles the scene can drive, e.g. `{ setPupil, getPupil }`.
 */
export const MODELS = {
  realistic: {
    label: "Réaliste (Blender)",
    url: `${BASE}models/realistic-eye/RealisticEye.glb`,
    setup: setupRealistic,
  },
  classic: {
    label: "Classique (Sketchfab)",
    url: `${BASE}models/eye/scene.gltf`,
    setup: () => ({}),
  },
};

/**
 * Realistic eye, rigged by tools/blender/rig_pupil.py from
 * dump/Blender assets/RealisticEye.blend.
 *
 * Already in the app's conventions (pupil on +Z, centered, radius ~1).
 * Meshes: "Lids" (skin around the eye with the WakeUp / Blink / CrispedEye
 * shape keys, baked skin maps), "Eye" (sclera + flat recessed iris, PBR maps) and "Cornea"
 * (clear dome: transmission, IOR 1.376, thickness -> real refraction). The
 * pupil is morph targets — PupilDilate / PupilConstrict (+ PupilFull for the
 * press) — that slide the
 * iris vertices over the photo texture, and the file has one animation clip
 * per FSM state (EyeScene plays them by name).
 */
function setupRealistic(root) {
  // The eye mesh has two primitives (sclera, iris) -> two three.js meshes,
  // each with the same morph targets. Drive them all.
  const meshes = [];
  root.traverse((o) => {
    if (o.isMesh && o.morphTargetDictionary?.PupilDilate !== undefined) meshes.push(o);
  });
  if (!meshes.length) return {};
  // Keep the iris sharp when the eye turns away (grazing angles).
  root.traverse((o) => {
    for (const v of Object.values(o.material ?? {})) if (v?.isTexture) v.anisotropy = 8;
  });
  const slots = meshes.map((m) => ({
    w: m.morphTargetInfluences,
    dil: m.morphTargetDictionary.PupilDilate,
    con: m.morphTargetDictionary.PupilConstrict,
    full: m.morphTargetDictionary.PupilFull,
  }));
  slots.forEach((s) => s.w.fill(0));
  const first = slots[0];

  const screen = createMediaDisc(root);
  const lids = findLids(root);
  const cornea = findCornea(root);
  const lashes = lids ? new Lashes(lids.mesh) : null;

  return {
    /**
     * The eyelid mesh ("Lids", skin around the eye) or null. It must NOT turn
     * with the eyeball: EyeScene moves it out of the gaze pivot.
     */
    lids: lids?.mesh ?? null,
    /**
     * Eyelid shape keys, each 0 (open) .. 1: wake = slow sleepy close,
     * blink = quick close, crisp = squeezed shut (see lib/animator.js).
     */
    setLids: lids
      ? ({ wake, blink, crisp }) => {
          const w = lids.mesh.morphTargetInfluences;
          w[lids.wake] = wake;
          w[lids.blink] = blink;
          w[lids.crisp] = crisp;
          // The lids were modelled over a plain sphere: the cornea dome would
          // poke through them as they close. Flatten it toward its rim (the
          // limbus stays put), fully inside the eyeball when shut.
          if (cornea) {
            const s = 1 - 0.55 * Math.min(1, 3 * (wake + blink + crisp));
            cornea.mesh.scale.z = s;
            cornea.mesh.position.z = cornea.rim * (1 - s);
          }
          // The socket shadow belongs to the open eye (see findLids).
          lids.open.value = 1 - Math.min(1, 2 * (wake + blink + crisp));
          lashes?.update();
        }
      : null,
    /**
     * Show `tex` (aspect = width / height) on the media disc. k = 0..1 opens
     * the disc like a shutter; size = disc radius in eye radii. Independent
     * of the pupil.
     */
    setMedia(tex, aspect, k, size) {
      if (screen.tex.value !== tex) screen.tex.value = tex;
      screen.aspect.value = aspect;
      screen.show.value = k;
      screen.mesh.visible = k > 0;
      screen.mesh.scale.setScalar(size);
    },
    /** pupil > 0 constricted, < 0 dilated, in -1..1 */
    setPupil(p) {
      for (const { w, dil, con } of slots) {
        w[dil] = Math.min(Math.max(-p, 0), 1);
        w[con] = Math.min(Math.max(p, 0), 1);
      }
    },
    getPupil: () => first.w[first.con] - first.w[first.dil],
    /**
     * Open the pupil partway toward PupilDilate (k = 0..1) over the clip.
     * Used for the camera's "waving" reaction. Call before applyPress.
     */
    applyWave(k) {
      if (k <= 0) return;
      for (const { w, dil, con } of slots) {
        w[dil] += (1 - w[dil]) * k;
        w[con] *= 1 - k;
      }
    },
    /**
     * Blend "fully open" over whatever the clip / app set this frame.
     * k = 0 leaves it untouched, k = 1 is fully open. Call after setPupil
     * and after the mixer, every frame.
     */
    applyPress(k) {
      for (const { w, dil, con, full } of slots) {
        if (full === undefined) {
          w[dil] += (1 - w[dil]) * k;
          w[con] *= 1 - k;
          continue;
        }
        w[dil] *= 1 - k;
        w[con] *= 1 - k;
        w[full] = k;
      }
    },
  };
}

/**
 * Skin with a socket shadow. Where the patch curls into the socket (close to
 * the eyeball, and turned away from the viewer) it was lit like the cheek, so
 * the corners showed flat, light, stretched faces. Darken it like the real
 * cavity: dark and a bit red, right against the eye. Shading only, no
 * geometry moves, so nothing can clip.
 *
 * It uses the rest pose (positionGeometry / normalGeometry, before the shape
 * keys) and fades out as the lids close (`open`): the fold hidden in the
 * socket becomes the visible lid when they shut.
 */
function skinMaterial(src, open) {
  // MeshSSSNodeMaterial = physical + fast subsurface scattering: light passing
  // through thin skin (lid edges against the rim light) glows warm.
  const m = new MeshSSSNodeMaterial({
    map: src.map,
    roughness: 0.6,
    metalness: 0,
    sheen: 1, // amount and color come from sheenNode
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xffd2c0),
    side: src.side,
  });
  // Everything below is in rest-pose coordinates (before the shape keys), so
  // details and color zones stay attached to the skin when the lids move.
  // Units: eye radius ~1 = 12 mm, so 1 mm ~ 0.083.
  const p = positionGeometry;
  const r = p.length();

  // ---- Socket cavity (see above): dark, no IBL / sheen / specular.
  // Faces turned away from the viewer (+Z) inside the socket, which reaches
  // past the eyeball's sides at the corners: radius ~1.6 from its center.
  // Measured by painting both terms on the model (see git history).
  const hidden = smoothstep(0.65, 0.25, normalGeometry.z);
  const inSocket = smoothstep(2.0, 1.5, r);
  const k = hidden.mul(inSocket).mul(open);
  const lit = float(1).sub(k);

  // ---- Micro-detail: a height field, turned into a bumped normal on top of
  // the baked normal map. Procedural, so it stays sharp at any zoom.
  // What makes a bump read strong is its slope (depth x frequency): keep
  // slopes around 0.1-0.2, like real skin, or it turns into wood grain.
  const pores = smoothstep(0.0, 0.28, mx_worley_noise_float(p.mul(60))); // ~0.2 mm apart; 0 in a pore
  const lidZone = smoothstep(1.55, 1.1, r); // the lids only
  // Fine lines follow the eye opening (roughly concentric), in patches.
  const wrinkles = float(1).sub(mx_noise_float(vec3(r.mul(42), p.x.mul(1.2), p.y.mul(1.2))).abs());
  const patches = smoothstep(-0.1, 0.5, mx_noise_float(p.mul(2.5)));
  const uneven = mx_fractal_noise_float(p.mul(5), 3, 2, 0.5, 1);
  const height = pores
    .mul(0.0012)
    .add(wrinkles.mul(wrinkles).mul(lidZone).mul(patches).mul(0.0013))
    .add(uneven.mul(0.005));
  const baseNormal = src.normalMap ? normalMap(texture(src.normalMap, uv()), vec2(src.normalScale?.x ?? 1)) : normalView;
  m.normalNode = bumpFromHeight(height, baseNormal);

  // ---- Color zones (multiplied onto the baked UltimateSkin color).
  const base = texture(src.map, uv()).rgb;
  const blotch = mx_fractal_noise_float(p.mul(2.2), 3, 2, 0.5, 1); // uneven tone
  let color = base.mul(vec3(1).add(vec3(0.08, -0.02, -0.05).mul(blotch)));
  // Lid edges (the skin right around the opening): redder, a bit darker.
  const margin = smoothstep(1.42, 1.06, r).mul(float(1).sub(hidden));
  color = mix(color, color.mul(vec3(1.0, 0.68, 0.66)), margin.mul(0.75));
  // Faint veins on the upper lid: thin ridges of noise, bluish.
  const vein = float(1).sub(mx_noise_float(p.mul(7)).abs()).pow(14);
  const upperLid = smoothstep(0.35, 0.85, p.y).mul(smoothstep(1.9, 1.25, r));
  color = mix(color, color.mul(vec3(0.82, 0.8, 0.98)), vein.mul(upperLid).mul(0.55));
  // A little darker and cooler under the eye.
  const under = smoothstep(-0.55, -1.05, p.y).mul(smoothstep(2.1, 1.4, r));
  color = mix(color, color.mul(vec3(0.9, 0.86, 0.92)), under.mul(0.6));
  m.colorNode = mix(color, base.mul(vec3(0.1, 0.035, 0.03)), k);

  // Roughness: wetter at the lid edges, varying with the unevenness.
  m.roughnessNode = float(0.58).add(uneven.mul(0.08)).sub(margin.mul(0.18)).add(float(1).sub(pores).mul(0.04));

  // Most of the light in the cavity came from the environment (IBL), the
  // sheen and the specular, not the base color: shut those off there too.
  m.aoNode = float(1).sub(k.mul(0.92));
  m.sheenNode = vec3(1, 0.82, 0.75).mul(0.4).mul(lit);
  m.specularIntensityNode = lit;
  m.thicknessColorNode = vec3(0.9, 0.3, 0.2).mul(lit);
  m.thicknessDistortionNode = float(0.15);
  m.thicknessAmbientNode = float(0.02);
  m.thicknessAttenuationNode = float(0.6);
  m.thicknessPowerNode = float(4);
  m.thicknessScaleNode = float(2.5);
  m.name = "Skin";
  src.dispose();
  return m;
}

/**
 * Bump mapping from a procedural height (world units), without UVs:
 * Mikkelsen's surface-gradient method with screen-space derivatives
 * (three's bumpMap() only takes textures). `baseNormal` = view-space normal
 * to perturb (here: the baked normal map).
 */
const bumpFromHeight = Fn(([height, baseNormal]) => {
  const dH = vec2(height.dFdx(), height.dFdy());
  const sx = positionView.dFdx();
  const sy = positionView.dFdy();
  const r1 = sy.cross(baseNormal);
  const r2 = baseNormal.cross(sx);
  const det = sx.dot(r1).mul(faceDirection);
  const grad = det.sign().mul(dH.x.mul(r1).add(dH.y.mul(r2)));
  return det.abs().mul(baseNormal).sub(grad).normalize();
});

/** The clear dome over the iris, and the height of its rim (limbus) on +Z. */
function findCornea(root) {
  let mesh = null;
  root.traverse((o) => {
    if (o.isMesh && o.material?.name === "Cornea") mesh = o;
  });
  if (!mesh) return null;
  mesh.geometry.computeBoundingBox();
  return { mesh, rim: mesh.geometry.boundingBox.min.z };
}

/** The eyelid mesh exported by rig_pupil.py, with its three shape keys. */
function findLids(root) {
  let mesh = null;
  root.traverse((o) => {
    if (o.isMesh && o.morphTargetDictionary?.WakeUp !== undefined) mesh = o;
  });
  if (!mesh) return null;
  const d = mesh.morphTargetDictionary;
  mesh.morphTargetInfluences.fill(0);
  const open = uniform(1);
  mesh.material = skinMaterial(mesh.material, open);
  return { mesh, open, wake: d.WakeUp, blink: d.Blink, crisp: d.CrispedEye };
}

/**
 * A disc for the image/video, sitting just above the iris (under the cornea)
 * and turning with the eye. It is its own mesh, so its size never follows the
 * pupil.
 *
 * It stays an *opaque* material (alphaTest cut-out, no blending): three.js only
 * refracts opaque objects through a transmissive surface, so this keeps the
 * media visible through the cornea. It therefore fades in as a shutter (the
 * cut-out radius grows) rather than with transparency.
 */
function createMediaDisc(root) {
  // Height of the iris dome's apex, so the disc sits just in front of it.
  let apex = 0;
  root.traverse((o) => {
    if (o.isMesh && o.material?.name === "Iris") {
      o.geometry.computeBoundingBox();
      apex = Math.max(apex, o.geometry.boundingBox.max.z);
    }
  });

  const show = uniform(0);
  const aspect = uniform(1);
  // Cover-fit into the circle: crop the long side. CircleGeometry UVs are
  // 0..1 with v up, which matches media textures (flipY).
  const p = uv().sub(0.5);
  const fit = vec2(p.x.div(aspect.max(1)).add(0.5), p.y.mul(aspect.min(1)).add(0.5));
  const tex = texture(new THREE.Texture(), fit);
  const d = p.length().mul(2); // 0 at the center, 1 at the rim
  const radius = show; // shutter: the visible radius grows with show

  const mat = new MeshBasicNodeMaterial({ alphaTest: 0.5, toneMapped: false });
  mat.colorNode = tex.rgb;
  mat.opacityNode = float(1).sub(smoothstep(radius.sub(0.04), radius, d));

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 96), mat);
  mesh.name = "PupilMedia";
  mesh.position.z = apex + 0.004;
  mesh.visible = false;
  root.add(mesh);
  return { mesh, tex, show, aspect };
}
