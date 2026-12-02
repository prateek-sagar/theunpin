import { useEffect, useRef, useState } from "react";
import "./ThreadField.css";

/* A field of thin threads that enter from the left edge and wander to the
   right. Each thread is a smoothed random walk: it steps forward in x while
   its heading turns a little every step, pulled gently back toward its starting
   lane. On top of that static pose every thread slowly breathes between two
   seeded waypoint poses, and the accent threads carry a slow travelling
   highlight. All variation is seeded, so the field is identical on every
   render. Tune the field and the motion with the constants below. */

/* Field. */
const THREAD_COUNT = 56;
const TOP_BOTTOM_PADDING = 100;
const ACCENT_EVERY = 12;

const VIEWBOX_WIDTH = 1600;
const VIEWBOX_HEIGHT = 960;

const SEED = 20241011;

/* Random-walk shape. */
const WAYPOINT_COUNT = 10;
const MAX_HEADING_DEG = 40;
const TURN_RATE = 7;
const TURN_RATE_VARIATION = 0.8;
const START_HEADING_DEG = 30;
const STEP_X_JITTER = 0.30;
const RETURN_PULL = 160;
const OVERSHOOT_X = 1.04;

/* Left-edge start spacing: a smooth non-linear warp of the lanes (so the field
   is not evenly gridded) plus a little seeded jitter. */
const START_SPACING_SHAPE = 0.5; // 0 = even spacing, higher = more curvature
const START_SPACING_JITTER = 0.4; // jitter, as a fraction of one even lane gap
const MIN_START_GAP = 8; // px floor so non-linear starts never clump together

/* Appearance. */
const OPACITY_MIN = 0.12;
const OPACITY_RANGE = 0.18;
const ACCENT_OPACITY = 0.55;
const ACCENT_HIGHLIGHT_OPACITY = 0.85;

/* Palette. Flat muted tints chosen with the seeded generator. Neutral and accent
   are rendered from CSS variables, so the palette can be swapped for the live
   brand colours; the rest is data driven. Set COLOR_ENABLED to false to return
   to the neutral-only look. */
const COLOR_ENABLED = true;
const THREAD_PALETTE = {
  neutral: "#F3F5F7",
  cool: ["#5EEAD4", "#93C5FD", "#A5B4FC", "#A7F3D0"],
  warm: ["#FDE68A", "#FBCFE8"],
};
const NEUTRAL_WEIGHT = 0.4;
const COOL_WEIGHT = 0.45;
const WARM_WEIGHT = 0.15;
const COLORED_OPACITY_MAX = 0.35;

/* Brand accent threads are forced to this tone and drawn from --tf-accent. */
const ACCENT_TONE = "accent";
const NEUTRAL_TONE = "neutral";

/* Motion. Set MOTION_ENABLED to false to freeze the whole field. */
const MOTION_ENABLED = true;
const MORPH_SHIFT = 0.035; // sway amplitude, as a fraction of the viewBox height (2–5%)
const MORPH_DURATION_MIN = 12; // seconds for one full A → B → A breath
const MORPH_DURATION_MAX = 24;
const ACCENT_TRAVEL_DURATION = 10; // seconds for the highlight to cross a thread
const ACCENT_DASH_LENGTH = 90; // highlight length, in normalised path units
const ACCENT_PATH_LENGTH = 1000; // pathLength each thread is normalised to

/* Deterministic pseudo-random generator (mulberry32) so every render produces
   the identical field and the output is safe for server rendering. */
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (value) => Math.round(value * 100) / 100;
const deg2rad = (deg) => (deg * Math.PI) / 180;

const random = createSeededRandom(SEED);
const laneSpan = VIEWBOX_HEIGHT - TOP_BOTTOM_PADDING * 2;
const spanX = VIEWBOX_WIDTH * OVERSHOOT_X;

/* Separate seeded stream for the start spacing, so the walk and colour streams
   stay exactly as they were. */
const startRandom = createSeededRandom(SEED ^ 0x27d4eb2f);

/* Non-linear start positions: warp the even lane parameter through a seeded
   power curve, add a little jitter, keep it monotonic, then fit the padded
   band. The gaps between starts vary smoothly instead of being equal. */
function buildStartYs() {
  const n = THREAD_COUNT;
  const gamma = 1 + (startRandom() * 2 - 1) * START_SPACING_SHAPE;
  const jitter = START_SPACING_JITTER / (n - 1);
  const raw = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    raw.push(Math.pow(t, gamma) + (startRandom() * 2 - 1) * jitter);
  }
  const minGap = MIN_START_GAP / laneSpan;
  for (let i = 1; i < n; i++) {
    if (raw[i] < raw[i - 1] + minGap) raw[i] = raw[i - 1] + minGap;
  }
  const lo = raw[0];
  const scale = laneSpan / (raw[n - 1] - lo);
  return raw.map((e) => TOP_BOTTOM_PADDING + (e - lo) * scale);
}

const START_YS = buildStartYs();

/* A separate seeded stream for the palette, so adding colours never disturbs
   the random-walk stream and the paths and motion stay exactly as they were. */
const colorRandom = createSeededRandom(SEED ^ 0x9e3779b9);

/* Weighted pick from the palette. */
function pickWeightedColor() {
  const roll = colorRandom();
  let options;
  if (roll < NEUTRAL_WEIGHT) options = [NEUTRAL_TONE];
  else if (roll < NEUTRAL_WEIGHT + COOL_WEIGHT) options = THREAD_PALETTE.cool;
  else options = THREAD_PALETTE.warm;

  return options.length === 1
    ? options[0]
    : options[Math.floor(colorRandom() * options.length)];
}

/* Re-pick when a tone would repeat three threads in a row, so no more than two
   neighbours ever share a colour. */
function pickThreadColor(prevTone, prevPrevTone) {
  let tone = pickWeightedColor();
  let guard = 0;
  while (tone === prevTone && tone === prevPrevTone && guard < 12) {
    tone = pickWeightedColor();
    guard += 1;
  }
  return tone;
}

/* Walk forward from the left edge, turning the heading a little each step and
   easing it back toward the thread's starting y. x only ever increases. */
function buildWaypoints(homeY) {
  const stepsX = [];
  let rawTotal = 0;
  for (let j = 0; j < WAYPOINT_COUNT - 1; j++) {
    const length = 1 + (random() * 2 - 1) * STEP_X_JITTER;
    stepsX.push(length);
    rawTotal += length;
  }
  const scale = spanX / rawTotal;

  const turnRate = TURN_RATE * (1 + (random() * 2 - 1) * TURN_RATE_VARIATION);
  let heading = (random() * 2 - 1) * START_HEADING_DEG;

  const points = [{ x: 0, y: homeY }];
  let x = 0;
  let y = homeY;

  for (let j = 0; j < WAYPOINT_COUNT - 1; j++) {
    const dx = stepsX[j] * scale;

    heading += turnRate * (random() * 2 - 1);
    heading += RETURN_PULL * ((homeY - y) / VIEWBOX_HEIGHT);
    if (heading > MAX_HEADING_DEG) heading = MAX_HEADING_DEG;
    if (heading < -MAX_HEADING_DEG) heading = -MAX_HEADING_DEG;

    x += dx;
    y += dx * Math.tan(deg2rad(heading));
    points.push({ x, y });
  }

  return points;
}

/* Pose B: the same waypoints with the left edge pinned and only the y of the
   interior and end points nudged by a small seeded amount. Each leg is clamped
   so the shifted path never exceeds the walk's own heading limit. */
function shiftWaypoints(points) {
  const step = MORPH_SHIFT * VIEWBOX_HEIGHT;
  const limit = Math.tan(deg2rad(MAX_HEADING_DEG));
  const shifted = [{ x: points[0].x, y: points[0].y }];
  let prevY = points[0].y;

  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const maxDy = dx * limit;
    let y = points[i].y + (random() * 2 - 1) * step;
    if (y - prevY > maxDy) y = prevY + maxDy;
    if (prevY - y > maxDy) y = prevY - maxDy;
    shifted.push({ x: points[i].x, y });
    prevY = y;
  }

  return shifted;
}

/* Catmull-Rom through the waypoints, converted to cubic Beziers so the chain
   reads as one smooth curve with no visible corners. */
function toPath(points) {
  const last = points.length - 1;
  let d = `M${round(points[0].x)} ${round(points[0].y)}`;

  for (let i = 0; i < last; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || points[i + 1];

    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;

    d += ` C${round(c1x)} ${round(c1y)} ${round(c2x)} ${round(c2y)} ${round(
      p2.x
    )} ${round(p2.y)}`;
  }

  return d;
}

/* First pass builds pose A exactly as before, so the static starting frame is
   unchanged and the seeded random stream stays in step. Tones are drawn from the
   separate colour stream; accent threads keep the brand teal. */
let prevTone = null;
let prevPrevTone = null;

const POSES = Array.from({ length: THREAD_COUNT }, (_, i) => {
  const startY = START_YS[i];
  const isAccent = i % ACCENT_EVERY === 0;
  const points = buildWaypoints(startY);

  let tone;
  if (isAccent) tone = ACCENT_TONE;
  else if (!COLOR_ENABLED) tone = NEUTRAL_TONE;
  else tone = pickThreadColor(prevTone, prevPrevTone);
  prevPrevTone = prevTone;
  prevTone = tone;

  const isTinted = tone !== NEUTRAL_TONE && tone !== ACCENT_TONE;

  return {
    id: `thread-field-thread-${i + 1}`,
    points,
    d: toPath(points),
    color: isTinted ? tone : null,
    isAccent,
    isNeutral: tone === NEUTRAL_TONE,
    opacity: isAccent
      ? ACCENT_OPACITY
      : round(
          OPACITY_MIN +
            random() * (isTinted ? COLORED_OPACITY_MAX - OPACITY_MIN : OPACITY_RANGE)
        ),
  };
});

/* Second pass draws pose B, the per-thread duration and the begin offsets from
   the same generator. Offsets are stratified across the field (plus a seeded
   jitter) so no two threads share a phase and the field never pulses as one
   block. An offset may exceed a thread's own duration; it simply starts the
   loop part-way through, which is exactly what a negative begin does. */
const accentTravel = ACCENT_DASH_LENGTH + ACCENT_PATH_LENGTH;
const THREADS = POSES.map((thread, i) => {
  const morphDuration = round(
    MORPH_DURATION_MIN + random() * (MORPH_DURATION_MAX - MORPH_DURATION_MIN)
  );
  const morphPhase = (i + random() * 0.8) / THREAD_COUNT;
  const accentPhase = (i + random() * 0.8) / THREAD_COUNT;

  return {
    ...thread,
    dB: toPath(shiftWaypoints(thread.points)),
    morphDuration,
    morphBegin: -round(morphPhase * MORPH_DURATION_MAX),
    accentBegin: -round(accentPhase * ACCENT_TRAVEL_DURATION),
  };
});

/* Ease-in-out morph between the two poses. */
function MorphAnimate({ from, to, duration, begin }) {
  return (
    <animate
      attributeName="d"
      dur={`${duration}s`}
      begin={`${begin}s`}
      repeatCount="indefinite"
      calcMode="spline"
      keyTimes="0;0.5;1"
      keySplines="0.45 0 0.55 1;0.45 0 0.55 1"
      values={`${from};${to};${from}`}
    />
  );
}

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return reduced;
}

export default function ThreadField() {
  const sectionRef = useRef(null);
  const svgRef = useRef(null);
  const reducedMotion = usePrefersReducedMotion();
  const motionOn = MOTION_ENABLED && !reducedMotion;

  useEffect(() => {
    if (!motionOn) return undefined;
    const section = sectionRef.current;
    const svg = svgRef.current;
    if (!section || !svg || typeof IntersectionObserver === "undefined") {
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) svg.unpauseAnimations();
        else svg.pauseAnimations();
      },
      { threshold: 0 }
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [motionOn]);

  return (
    <section className="thread-field" ref={sectionRef}>
      <svg
        ref={svgRef}
        className="thread-field-svg"
        viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
        preserveAspectRatio="none"
        aria-hidden="true"
        focusable="false"
      >
        {THREADS.map((thread) => (
          <g key={thread.id}>
            <path
              id={thread.id}
              className={
                thread.isAccent
                  ? "thread-field-thread thread-field-thread--accent"
                  : thread.isNeutral
                  ? "thread-field-thread thread-field-thread--neutral"
                  : "thread-field-thread"
              }
              d={thread.d}
              fill="none"
              stroke={thread.color || undefined}
              strokeWidth="1"
              strokeOpacity={thread.opacity}
              strokeLinecap="round"
            >
              {motionOn && (
                <MorphAnimate
                  from={thread.d}
                  to={thread.dB}
                  duration={thread.morphDuration}
                  begin={thread.morphBegin}
                />
              )}
            </path>

            {thread.isAccent && motionOn && (
              <path
                className="thread-field-thread thread-field-thread--highlight"
                d={thread.d}
                fill="none"
                strokeWidth="1"
                strokeOpacity={ACCENT_HIGHLIGHT_OPACITY}
                strokeLinecap="round"
                pathLength={ACCENT_PATH_LENGTH}
                strokeDasharray={`${ACCENT_DASH_LENGTH} ${ACCENT_PATH_LENGTH}`}
              >
                <MorphAnimate
                  from={thread.d}
                  to={thread.dB}
                  duration={thread.morphDuration}
                  begin={thread.morphBegin}
                />
                <animate
                  attributeName="stroke-dashoffset"
                  from={accentTravel}
                  to="0"
                  dur={`${ACCENT_TRAVEL_DURATION}s`}
                  begin={`${thread.accentBegin}s`}
                  repeatCount="indefinite"
                  calcMode="spline"
                  keyTimes="0;1"
                  keySplines="0.4 0 0.6 1"
                />
              </path>
            )}
          </g>
        ))}
      </svg>
    </section>
  );
}
