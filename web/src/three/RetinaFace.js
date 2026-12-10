import * as THREE from "three";

const POLL_MS = 100; // ~10 images/s: plenty for a slow fade-in, light on the server

/**
 * The face of the person staring at the eye, for the retina (Reveal).
 *
 * Polls tools/camera/server.py's /face.jpg (a square crop of the followed
 * face, kept in memory only) while `active`, and draws it into a canvas
 * texture, darkened like a retina: dimmed, a deep warm cast, a light cool
 * reflection, and a round falloff that leaves only the middle lit.
 * Keeps the last face when a frame is missing, so a detection hiccup doesn't
 * flash the demo image.
 */
export class RetinaFace {
  constructor() {
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = 256;
    this.ctx = this.canvas.getContext("2d");
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.hasFace = false;
    this.lastFace = 0;
    this.busy = false;
    this.nextPoll = 0;
    this.url = "";
  }

  /** wsUrl: the camera server's WebSocket URL (ws://host:port) */
  setServer(wsUrl) {
    this.url = (wsUrl ?? "").replace(/^ws(s?):/, "http$1:").replace(/\/$/, "") + "/face.jpg";
  }

  /** Call every frame. Fetches while active; forgets the face after 3 s without one. */
  update(now, active) {
    if (this.hasFace && now - this.lastFace > 3000) this.hasFace = false;
    if (!active || this.busy || now < this.nextPoll || !this.url.startsWith("http")) return;
    this.busy = true;
    this.nextPoll = now + POLL_MS;
    fetch(this.url, { cache: "no-store" })
      .then((r) => (r.status === 200 ? r.blob() : null))
      .then((b) => (b ? createImageBitmap(b) : null))
      .then((img) => {
        if (!img) return;
        this.#draw(img);
        img.close?.();
        this.hasFace = true;
        this.lastFace = performance.now();
      })
      .catch(() => {})
      .finally(() => {
        this.busy = false;
      });
  }

  #draw(img) {
    const c = this.ctx;
    const s = this.canvas.width;
    c.save();
    // Darker than the camera: seen from inside the eye, not on a screen.
    c.filter = "saturate(0.5) contrast(1.25) brightness(0.62)";
    c.drawImage(img, 0, 0, s, s);
    c.restore();
    // Retina: a deep warm cast (the back of an eye is red-orange), by multiply
    // so the darks stay dark...
    c.globalCompositeOperation = "multiply";
    c.fillStyle = "rgb(200, 120, 105)";
    c.fillRect(0, 0, s, s);
    // ...then the cool, wet reflection on top, lighter than before.
    c.globalCompositeOperation = "soft-light";
    c.fillStyle = "rgba(60, 120, 160, 0.35)";
    c.fillRect(0, 0, s, s);
    // Falloff into the black of the pupil, starting closer to the centre: only
    // the middle of the face is lit, like through a pupil.
    c.globalCompositeOperation = "source-over";
    const g = c.createRadialGradient(s / 2, s / 2, s * 0.16, s / 2, s / 2, s * 0.5);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.55, "rgba(0,0,0,0.45)");
    g.addColorStop(1, "rgba(0,0,0,1)");
    c.fillStyle = g;
    c.fillRect(0, 0, s, s);
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
  }
}
