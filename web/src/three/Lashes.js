import * as THREE from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";

/**
 * Eyelashes, generated on the lid mesh at load time and moved every frame
 * with its shape keys (WakeUp / Blink / CrispedEye).
 *
 * Roots: the lid edges are found in the rest pose. Across the width of the
 * eye opening, the lowest point of the upper lid's front-facing skin that
 * touches the eyeball is the upper edge (the highest of the lower lid's,
 * the lower edge). Lashes are spread along those two polylines.
 *
 * Motion: each frame, the root vertices are morphed on the CPU (rest +
 * sum of weight x delta, ~160 vertices) and each lash points outward from
 * the eye center (+ up for the upper lid, down for the lower), so it follows
 * the lid as it closes. One InstancedMesh, child of the lid mesh.
 *
 * Units: eye radius ~1 = 12 mm.
 */
const EYE_R = 1.025;
const BINS = 70; // samples across the opening, per lid

const LIDS = {
  // Real lashes leave the rim toward the viewer (forward), then curl up
  // (upper) or down (lower): from the front they read as a fringe on the
  // lid edge with the tips turning away, not as hairs standing up.
  upper: { count: 170, length: 0.44, curl: 0.75, lift: 0.18, forward: 0.9, rows: 3 },
  lower: { count: 90, length: 0.15, curl: 0.45, lift: -0.2, forward: 0.8, rows: 2 },
};

export class Lashes {
  constructor(lidMesh) {
    this.mesh = lidMesh;
    const g = lidMesh.geometry;
    this.rest = g.attributes.position;
    this.morphs = g.morphAttributes.position ?? [];
    this.relative = g.morphTargetsRelative;
    this.lines = { upper: [], lower: [] }; // vertex indices along each edge
    this.#findEdges(g);

    const strand = strandGeometry();
    const mat = new MeshStandardNodeMaterial({ color: 0x0b0806, roughness: 0.45, metalness: 0 });
    mat.name = "Lashes";
    this.lashes = [];
    const rand = mulberry32(7);
    for (const [lid, cfg] of Object.entries(LIDS)) {
      if (!this.lines[lid][0]?.some((i) => i >= 0)) continue;
      for (let i = 0; i < cfg.count; i++) {
        const t = (i + rand() * 0.8) / cfg.count; // along the edge, 0..1
        const taper = Math.pow(Math.sin(Math.PI * t), 0.6); // short at the corners
        this.lashes.push({
          lid,
          t,
          row: Math.floor(rand() * cfg.rows), // a few rows, slightly behind each other
          length: cfg.length * (0.25 + 0.75 * taper) * (0.75 + rand() * 0.45),
          curl: cfg.curl * (0.7 + rand() * 0.6),
          lift: cfg.lift,
          forward: cfg.forward,
          // Lashes at the corners sweep outward, toward their corner.
          splay: (t - 0.5) * 0.9 + (rand() - 0.5) * 0.25,
          twist: (rand() - 0.5) * 0.5,
        });
      }
    }
    this.instanced = new THREE.InstancedMesh(strand, mat, this.lashes.length);
    this.instanced.name = "Lashes";
    this.instanced.castShadow = true; // their shadow on the eye helps a lot
    this.instanced.frustumCulled = false;
    lidMesh.add(this.instanced);

    // Scratch
    this._roots = new Map();
    this._m = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._curl = new THREE.Vector3();
    this._side = new THREE.Vector3();
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this.update();
  }

  /**
   * Find both lid edges in every pose: open (rest) and each shape key at 1.
   * The shape keys don't keep the same vertices on the edge (closing, the
   * lid unrolls skin that was tucked in the fold), so one set of roots
   * can't follow; at runtime the per-pose edges are blended with the same
   * weights as the shape keys (see #edgePoint).
   * this.lines[lid][pose] = BINS vertex indices along the edge.
   */
  #findEdges(g) {
    const rest = this.rest;
    const count = rest.count;
    // Bins across the opening, from the rest pose.
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = rest.getX(i);
      if (Math.abs(rest.getY(i)) < 1.1 && Math.hypot(x, rest.getY(i), rest.getZ(i)) < EYE_R + 0.3) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    }
    const w = (maxX - minX) / BINS;
    const temp = new THREE.BufferGeometry();
    temp.setIndex(g.index);
    const poses = [-1, ...this.morphs.map((_, k) => k)];
    this.lines = { upper: [], lower: [] };
    for (const k of poses) {
      const pos = new Float32Array(rest.array.length);
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < 3; c++) {
          const r0 = rest.array[i * 3 + c];
          const d = k < 0 ? 0 : this.relative ? this.morphs[k].array[i * 3 + c] : this.morphs[k].array[i * 3 + c] - r0;
          pos[i * 3 + c] = r0 + d;
        }
      }
      temp.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      temp.computeVertexNormals();
      const n = temp.attributes.normal.array;
      const upper = new Array(BINS).fill(-1);
      const lower = new Array(BINS).fill(-1);
      for (let i = 0; i < count; i++) {
        const x = pos[i * 3];
        const y = pos[i * 3 + 1];
        const z = pos[i * 3 + 2];
        // The lid rims: near the eyeball (the upper lid is thick: its front
        // rim sits ~0.2 out), clearly facing the viewer, within the opening.
        // Checked on the exported mesh, open: rims at y ~ +0.64 / -0.39.
        // Closed, the lid edge curls in and barely faces the viewer: looser.
        // It also bulges further out (over the eye, in front of the lower lid).
        const facing = k < 0 ? 0.45 : 0.1;
        const reach = k < 0 ? 0.3 : 0.6;
        if (Math.hypot(x, y, z) > EYE_R + reach || n[i * 3 + 2] < facing || Math.abs(y) > 1.1) continue;
        const b = Math.floor((x - minX) / w);
        if (b < 0 || b >= BINS) continue;
        // Which lid: decided in the rest pose (vertices don't change lids).
        if (rest.getY(i) >= 0) {
          if (upper[b] < 0 || y < pos[upper[b] * 3 + 1]) upper[b] = i;
        } else if (lower[b] < 0 || y > pos[lower[b] * 3 + 1]) lower[b] = i;
      }
      this.lines.upper.push(despike(fillGaps(upper), pos));
      this.lines.lower.push(despike(fillGaps(lower), pos));
    }
    temp.dispose();
  }

  /** Rest + morph deltas for vertex i, into `out`. */
  #morphed(i, out) {
    out.fromBufferAttribute(this.rest, i);
    const w = this.mesh.morphTargetInfluences;
    for (let k = 0; k < this.morphs.length; k++) {
      if (!w[k]) continue;
      const a = this.morphs[k];
      if (this.relative) {
        out.x += a.getX(i) * w[k];
        out.y += a.getY(i) * w[k];
        out.z += a.getZ(i) * w[k];
      } else {
        out.x += (a.getX(i) - this.rest.getX(i)) * w[k];
        out.y += (a.getY(i) - this.rest.getY(i)) * w[k];
        out.z += (a.getZ(i) - this.rest.getZ(i)) * w[k];
      }
    }
    return out;
  }

  /**
   * Point on a lid edge at t (0..1) for the current shape key weights, with
   * the edge's tangent: the edges found for each pose, each morphed with the
   * current weights, blended by those weights (rest gets 1 - their sum).
   */
  #edgePoint(lid, t, out, tangent) {
    const w = this.mesh.morphTargetInfluences;
    const lines = this.lines[lid];
    out.set(0, 0, 0);
    tangent.set(0, 0, 0);
    let restW = 1;
    for (let k = 0; k < this.morphs.length; k++) restW -= w[k] || 0;
    for (let p = 0; p < lines.length; p++) {
      const weight = p === 0 ? Math.max(0, restW) : w[p - 1] || 0;
      if (weight < 1e-4) continue;
      const line = lines[p];
      const f = t * (line.length - 1);
      const i = Math.min(line.length - 2, Math.floor(f));
      const u = f - i;
      const a = this.#root(line[i], this._a);
      const b = this.#root(line[i + 1], this._b);
      out.addScaledVector(a.lerp(b, u), weight);
      tangent.addScaledVector(this._b.sub(this.#root(line[i], this._a)), weight);
    }
    tangent.normalize();
    return out;
  }

  #root(i, out) {
    let v = this._roots.get(i);
    if (!v) {
      v = this.#morphed(i, new THREE.Vector3());
      this._roots.set(i, v);
    }
    return out.copy(v);
  }

  /** Call every frame, after the lid shape keys are set. */
  update() {
    this._roots.clear();
    const up = this._v;
    const m = this._m;
    const pos = new THREE.Vector3();
    const tan = this._side;
    const q = new THREE.Quaternion();
    const basis = new THREE.Matrix4();
    const x = new THREE.Vector3();
    for (let i = 0; i < this.lashes.length; i++) {
      const L = this.lashes[i];
      this.#edgePoint(L.lid, L.t, pos, tan);
      // Rows: a bit behind (toward the eye center) and outward for the next.
      const row = L.row * 0.012;
      pos.multiplyScalar(1 - row * 0.5);
      // Growth: outward from the eye center, lifted up / down, splayed
      // toward the corners along the edge.
      this._dir.copy(pos).normalize().multiplyScalar(0.45);
      up.set(0, Math.sign(L.lift), 0);
      this._dir.z += L.forward;
      this._dir.addScaledVector(up, Math.abs(L.lift)).addScaledVector(tan, L.splay).normalize();
      // Curl direction: away from the eye (up for the upper lid), orthogonal to growth.
      this._curl.copy(up).addScaledVector(this._dir, -up.dot(this._dir)).normalize();
      x.crossVectors(this._dir, this._curl).normalize();
      basis.makeBasis(x, this._dir, this._curl);
      q.setFromRotationMatrix(basis);
      if (L.twist) q.multiply(new THREE.Quaternion().setFromAxisAngle(this._dir, L.twist));
      m.compose(pos, q, new THREE.Vector3(L.length, L.length, L.length * L.curl * 2));
      this.instanced.setMatrixAt(i, m);
    }
    this.instanced.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.instanced.geometry.dispose();
    this.instanced.material.dispose();
    this.instanced.removeFromParent();
  }
}

/**
 * Some bins pick a vertex far off the edge (closed, the rim curls behind the
 * lower lid in places): one such outlier drags a whole stretch of lashes up
 * the lid. Replace bins whose height is far from their neighbors' median
 * by the nearest bin that agrees with it.
 */
function despike(line, pos, win = 7, tol = 0.12) {
  const y = (i) => pos[line[i] * 3 + 1];
  const out = line.slice();
  for (let i = 0; i < line.length; i++) {
    const near = [];
    for (let d = -win; d <= win; d++) if (d && line[i + d] !== undefined) near.push(y(i + d));
    near.sort((a, b) => a - b);
    const med = near[near.length >> 1];
    if (Math.abs(y(i) - med) <= tol) continue;
    for (let d = 1; d <= win; d++) {
      if (line[i - d] !== undefined && Math.abs(y(i - d) - med) <= tol) { out[i] = line[i - d]; break; }
      if (line[i + d] !== undefined && Math.abs(y(i + d) - med) <= tol) { out[i] = line[i + d]; break; }
    }
  }
  return out;
}

/** Replace -1 (empty bins) with the nearest found vertex. */
function fillGaps(line) {
  const out = line.slice();
  for (let i = 0; i < out.length; i++) {
    if (out[i] >= 0) continue;
    for (let d = 1; d < out.length; d++) {
      if (line[i - d] >= 0) { out[i] = line[i - d]; break; }
      if (line[i + d] >= 0) { out[i] = line[i + d]; break; }
    }
  }
  return out;
}

/**
 * One lash, unit length along +Y, curling toward +Z (scaled per instance):
 * a thin tapered tube, 3 sides, 8 segments. Base radius ~0.08 mm at the
 * default length.
 */
function strandGeometry() {
  const SEG = 8;
  const SIDES = 3;
  const pos = [];
  const idx = [];
  for (let s = 0; s <= SEG; s++) {
    const t = s / SEG;
    const cy = t;
    const cz = t * t * 0.5; // the curl (scaled by the instance's z)
    const r = 0.01 * (1 - 0.9 * t);
    for (let k = 0; k < SIDES; k++) {
      const a = (k / SIDES) * Math.PI * 2;
      pos.push(Math.cos(a) * r, cy, cz + Math.sin(a) * r);
    }
  }
  for (let s = 0; s < SEG; s++) {
    for (let k = 0; k < SIDES; k++) {
      const a = s * SIDES + k;
      const b = s * SIDES + ((k + 1) % SIDES);
      idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Small seeded PRNG, so the lashes are the same every load. */
function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t >>> 15) ^ t ^ (t >>> 14)) / 4294967296;
  };
}
