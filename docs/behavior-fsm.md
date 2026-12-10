# The eye's behavior state machine

What the eye does, and why, for every situation in front of it. The code is
`web/src/lib/behavior.js` (pure, no rendering). The tests are in
`web/test/behavior.test.mjs` (`cd web && npm test`), including a simulated
4-hour run.

## 1. Three layers

```
 camera frames ─┐                                      ┌─▶ lids (open 0..1, blink)
 touch sensor ──┼─▶ createSignals() ─▶ step() ─▶ state ─┼─▶ gaze (target / wander / away)
                │   debounce,          the FSM          ├─▶ zoom + position (Inspect)
                │   hysteresis,                         ├─▶ pupil bias
                │   staleness                           └─▶ retina face (Reveal)
              perception            behavior                animator (springs)
```

- **Perception → signals.** Raw detections flicker. `createSignals` turns them
  into stable booleans with separate on and off delays: `present`, `near`,
  `looking`, `phone`, `cameraOk`, plus `touchSeq` (a touch counter, so a touch
  is never missed or counted twice).
- **Behavior (`step`).** Only states and timers. The function is pure:
  `(machine, signals, now) → machine`, so it can be tested with a fake clock.
- **Animator.** Each state sets *targets* (lids, zoom, gaze mode, pupil). Springs
  move toward them every frame. Any state can therefore interrupt any other
  mid-animation without a jump: SnapBack starts from wherever Inspect had got to.

## 2. States and reactions

```
                         ┌──────────── touch (from any state) ────────────┐
                         ▼                                                 │
   ┌──────┐ cam ok  ┌────────┐ near   ┌────────┐ 1.2 s ┌────────┐ stare 10 s ┌────────┐
   │ Boot │────────▶│ Sleep  │───────▶│ Waking │──────▶│ Follow │───────────▶│ Reveal │
   └──────┘         └────────┘        └────────┘       └────────┘◀───────────└────────┘
      │ 6 s            ▲  ▲                             │ ▲   ▲    looks away > 1 s
      ▼                │  │ 3 s     ┌────────────┐      │ │   │
  ┌─────────┐          │  └─────────│ FallAsleep │◀─────┘ │   │ 0.5 s
  │ Offline │          │   gone     └────────────┘  gone  │ ┌──────────┐
  └─────────┘          │            returns ──▶ Follow    │ │ SnapBack │
   camera lost         │                                  │ └──────────┘
   (any state)         │      not looking 2.5 s ┌─────────┐    ▲ looks back
                       │                        │ Inspect │────┘
                       │                        └─────────┘
                       │
   phone (awake states) ─▶ ┌──────┐ phone gone / every 6 s ┌──────┐ 1.2 s ─▶ settle
                           │ Hide │───────────────────────▶│ Peek │
                           └──────┘◀───────────────────────└──────┘  phone still there
   touch ─▶ ┌────────┐ 1.4 s ─▶ settle      3 touches in 15 s ─▶ ┌──────┐ 8 s ─▶ settle
            │ Flinch │                                          │ Sulk │
            └────────┘                                          └──────┘
```

*settle* = re-read the world: camera lost → Offline, phone → Hide,
someone present → Follow, otherwise → Sleep.

| State | Trigger | Lids | Gaze | Other | Leaves when |
|---|---|---|---|---|---|
| **Boot** | power on | closed | — | — | camera OK → Sleep; 6 s → Offline |
| **Sleep** | nobody near | closed, slow breathing | — | rare lid twitch | someone **near**, or someone farther away **looking at it for 2 s** (passers-by don't), and no phone up |
| **Waking** | someone approached | open over 1.2 s, a bit sleepy | toward the person | pupil dilates | 1.2 s |
| **Follow** | someone visible | open, natural blinks | follows the target | counts the stare | not looking 2.5 s → Inspect; stare 10 s → Reveal; gone → FallAsleep |
| **Inspect** | present, not looking for 2.5 s | wide | on the face, slower, curious | **zoom ×1.5 toward the person**, slight head tilt, pupil dilated | they look back → SnapBack; 20 s → Follow (bored) |
| **SnapBack** | looked back during Inspect | open | straight at them | **fast spring back** (≈0.3 s) + one "innocent" blink | 0.5 s → Follow (no Inspect for 3 s) |
| **Reveal** | stared 10 s in Follow | open, **no blinks** (staring contest) | locked on them | **their face fades into the pupil** over ~4 s | **closes their eyes** (they lost) or looks away > 1 s → Follow (face fades out fast) |
| **Hide** | phone pointed at it | **shut fast** (0.15 s), eye turns away first | away / down | — | phone gone → Peek; every 6 s → Peek |
| **Peek** | checking | slit (≈20 %) | toward the phone | — | 1.2 s → settle |
| **Flinch** | touched | **slam shut** (60 ms), 2–3 quick blinks | small shake | pupil constricts; reopens *narrowed* (annoyed glare) for a few s | 1.4 s → settle |
| **Sulk** | 3 touches in 15 s | shut | turned away | ignores everyone | 8 s (touches extend it during the first 25 s, so 33 s at most) |
| **Enraged** | a middle finger held up 0.5 s (any awake state) | narrowed | **straight at them**, leaning in (zoom ×1.15) | trembles, pupil pinpoint, **the whole projection turns red** | finger down (0.3 s) or 10 s → Offended |
| **Offended** | after Enraged | narrowed glare | turned away | — | 4 s → Follow (ignores the finger for 3 s) |
| **FallAsleep** | the person left | drowsy, then closed over 3 s | lingers where they left | — | they return → Follow; 3 s → Sleep |
| **Offline** | camera lost | open | wanders (saccades) | touch still works | camera back → settle |

### Priorities

Checked in this order, every tick:

1. **Touch** — always reacts, from any state (except Boot). It's the most direct
   action, so it must always get feedback. A touch while hidden flinches, then
   goes back to Hide.
2. **Camera lost** → Offline. Flinch and Sulk finish first.
3. **Phone** → Hide (only from awake states; Sleep simply stays asleep).
4. The current state's own rules.

## 3. Signals and their thresholds

All values are in `TUNING` at the top of `behavior.js` (to expose in the
dashboard later).

| Signal | Meaning | On after | Off after | Why |
|---|---|---|---|---|
| `present` | a person is seen (any pose) | 0.3 s | 2.5 s | bridges detection drop-outs, so one missed frame never puts it to sleep |
| `near` | the target is big enough in frame (≥ 12 % width) | 0.4 s | 1.5 s | passers-by in the background don't wake it; 80 % hysteresis on size |
| `looking` | someone faces the eye (head yaw / pitch within ~25°) **with their eyes open** | 0.25 s | 0.5 s | Inspect and SnapBack must feel responsive |
| `eyesClosed` | the followed face's eyes are shut (MediaPipe blink score ≥ 0.5) | 0.4 s | 0.15 s | a normal blink (100–300 ms) doesn't count |
| `seen` | someone is in view right now | 0 | 0.4 s | Inspect only on a person actually there, not during the 2.5 s `present` hold |
| `phone` | a phone is held up by someone (server filters: on a person, chest to face; optionally a hand on it) | 2 s, seen in ≥ 70 % of the frames since it appeared | seen in ≤ 20 % of the last 1.5 s | the detector flashes on dark rectangles for a few frames; a vote, not "nonstop", because it also flickers on a real phone |
| `middleFinger` | MediaPipe sees the gesture on someone's hand | 0.5 s | 0.3 s | a passing hand doesn't count |
| `cameraOk` | a camera message arrived < 1.5 s ago | — | — | perception stalls become Offline, not frozen input |
| `touchSeq` | count of touch-down edges | — | — | edges < 250 ms apart are bounce; held > 8 s = stuck sensor (flagged) |

## 4. Edge cases handled (and tested)

| Situation | What happens |
|---|---|
| Face detection flickers for a frame or two | `present` holds 2.5 s, `looking` holds 0.5 s; the stare has a 1 s grace |
| Someone walks past in the background | not `near` → stays asleep |
| Someone steps back after waking it | keeps following (wake needs `near`, follow only needs `present`) |
| Quick glance away | < 2.5 s → no Inspect |
| Eyes closed in front of it | counts as not looking: the stare restarts, Reveal ends at once, and after 2.5 s it leans in to Inspect (opening them → SnapBack) |
| Someone far away stares at it | wakes after 2 s of steady looking (passers-by don't) |
| Back turned / profile | still present (person detector), so Inspect can trigger |
| Look away / look back / look away... game | 3 s cooldown after each SnapBack, so it doesn't twitch |
| Person turns their back for minutes | Inspect max 20 s, then Follow (bored), then may inspect again |
| Person leaves mid-Inspect / mid-Reveal | FallAsleep → Sleep; if they come back while it closes, it reopens |
| Approaching with the phone already up | stays asleep; lowering the phone wakes it |
| Phone lying on a table in view | Hide, peeks every 6 s; after 45 s, that phone is ignored until it disappears. A new phone hides it again |
| Phone during Inspect / Reveal | Hide wins |
| Touch spam (kids) | Flinch restarts each time; 3 in 15 s → Sulk; Sulk lasts 33 s at most |
| Touch while nobody is seen (too close for the camera) | Flinch, then back to Sleep |
| Touch sensor bounce / stuck | bounce filtered; stuck = no new edges, flagged for the dashboard |
| Camera unplugged / server crash | Offline (alive, wandering eye) within 1.5 s; resumes when it's back |
| Display starts before the camera server | Boot waits 6 s, then Offline, then recovers |

**Soak test:** 4 simulated hours of random visitors, phones, touches and camera
hiccups. It checks that every state is valid, that every timed state leaves
within its limit, and that memory stays bounded. All states are visited.

## 5. Not covered by the state machine (deployment checks)

These can't be fixed in `step()`; they need to be handled when setting up:

- **Several people.** The target choice happens in perception: keep the current
  person (stickiness, already in `server.py`), but switch to someone who **is
  looking** when the current target isn't. `looking` means "someone is looking";
  the retina face is cropped from the person staring. A phone held by anyone
  counts.
- **Back turned = no face.** The current camera server only detects faces, so
  someone facing away looks *absent* and Inspect never triggers. Presence must
  come from a **person/body detector**, not the face detector (see §7).
- **Lighting.** The projector lights faces; test detection in the real room, at
  the real distance. Lock the webcam's exposure if it flickers.
- **4 hours of runtime.** Kiosk-mode browser, Wake Lock (no screen sleep),
  disable OS updates and notifications, and clamp `dt` after a hidden tab. The
  Python server reconnects to the camera on its own; the web app reconnects to
  the server (already in place).
- **Operator override.** The dashboard must be able to force a state, disable
  phone detection, and simulate signals (present / looking / phone / touch)
  to rehearse without a camera.
- **Privacy.** The retina face is a live crop, never saved. Post a small notice
  near the installation ("this eye sees you; nothing is recorded").

## 6. Suggested extra interactions

Cheap ones, mostly animator modifiers on top of existing states:

| Interaction | Reaction | Cost |
|---|---|---|
| **Wave** (already detected) | friendly slow blink + pupil opens | exists, just map it |
| **Too close** (face very large) | squints, pupil constricts: "personal space" | 1 threshold |
| **Crowd** (3+ people) | nervous: darting between faces, faster blinks | count already sent |
| **Fast approach** | startle: lids snap wide, pupil pinpoint | size velocity |
| **Leaving** | follows them to the edge of the frame, lingers, then closes | already the FallAsleep "linger" |
| **Touch while asleep** | startled awake, *then* flinch | animator uses `prev` |
| **Smile** (needs face blendshapes, see `app/`) | pupil dilates (attraction) | only with MediaPipe |

## 7. Decisions still open

1. **Perception stack.** Today: Python + OpenCV YuNet (faces only). The machine
   needs person presence (back turned), head direction, phone detection and a
   face crop. Options:
   - **Keep Python, add an ONNX detector** (YOLOX / NanoDet from OpenCV Zoo:
     `person` + `cell phone`) via OpenCV DNN. Head direction from YuNet's
     5 landmarks. No new dependencies, works on Python 3.14.
   - **Move to MediaPipe in the browser** (like `app/`): FaceLandmarker gives an
     accurate head pose and blendshapes (smile, blinks), ObjectDetector gives
     person + phone. More accurate attention, but it shares the GPU with the
     render, and the Python server's wave detection would need rewriting.
2. **Touch sensor.** Which Adafruit board (MPR121, AT42QT1070, a single
   capacitive pad?) and how it reaches the PC: **USB serial** (most reliable for
   a demo) or WiFi/UDP through the ESP32.
3. **Eyelids.** Decided: Blender shape keys. See §8.
4. **The old scene FSM** (`Boot / Idle / Scene1..3`, Wii remote, TouchDesigner).
   It is replaced by this machine. The Wii remote could become a hidden operator
   remote.

## 8. Eyelids and animation (implemented)

- **Source.** `dump/Blender assets/RealisticEye.blend` (main) has the skin patch
  around the eye with three hand-made shape keys: `WakeUp` (slow, sleepy close),
  `Blink` (quick close) and `CrispedEye` (squeezed shut).
- **Export.** `tools/blender/rig_pupil.py` exports it as the `Lids` mesh
  in the same GLB as the eye, in the eye's frame. Three things happen first:
  - The procedural skin (UltimateSkin, 100 % subsurface) is baked to colour and
    normal maps, because glTF can't carry Cycles node graphs.
  - The lid faces had no real UVs (the shader used generated coordinates).
    They get a seamless planar UV from the front, and are baked with the lids
    closed, so the crease shading doesn't come out as dark blobs.
  - Normals are flipped to face outward.
  - The closed shapes stay exactly as modelled. The cornea dome bulges about
    0.16 past the sphere they were made on, so the app flattens it toward its
    rim as the lids close (`setLids` in `models.js`). Pushing the shapes out
    doesn't work, because blended or partly applied keys cut into the dome
    anyway.
  - The lids are not parented to the eyeball. In the app they stay still
    while the eyeball turns inside them.
- **Animator** (`web/src/lib/animator.js`). It sets per-state targets for the
  three keys, gaze mode, zoom, pupil and reveal, each eased by its own spring:
  - Flinch: slams shut in about 60 ms, two quick flutters, then a narrowed glare for 4 s.
  - Hide: blink shut in about 0.1 s.
  - Peek: a slit (`WakeUp` 0.75).
  - Sulk: shut and squeezed.
  - Sleep and FallAsleep: the slow `WakeUp` close.
  - Mixing: the keys add up in the mesh, so their sum is capped at 1. A closed
    eye looks almost straight ahead, so the cornea stays under the lids.
- **Rehearsal without a camera.** On the display, in behavior mode:
  - `1` toggles someone present;
  - `2` toggles looking;
  - `P` toggles the phone;
  - hold `T` to touch (this one also works in camera mode).
  The debug overlay shows the state, its age, and the active signals.
- **Inputs.** Camera messages `{present, size, looking?, phone?}` and the touch
  message `{touch: bool}` arrive over the same WebSocket. Until the server sends
  `looking`, "a face is seen" stands in for it: YuNet only finds faces turned
  toward the camera.
