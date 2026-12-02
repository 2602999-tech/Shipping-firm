import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';
import { AircraftSceneState, LIVERY_SPECS, LiveryId } from './types';

export interface CargoPlaneHandle {
  group: THREE.Group;
  exportGroup: THREE.Group;
  setLivery: (liveryId: LiveryId) => void;
  update: (elapsed: number, delta: number, state: AircraftSceneState) => void;
  getWingtipWorldPositions: (portOut: THREE.Vector3, starboardOut: THREE.Vector3) => void;
  dispose: () => void;
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function bellField(x: number, a: number, b: number, c: number, d: number): number {
  return smootherstep(a, b, x) * (1 - smootherstep(c, d, x));
}

/**
 * Welds vertex normals across coincident 3D positions (closed UV seams and poles)
 * after computeVertexNormals() so specular highlights roll cleanly without bands.
 */
function computeWeldedSmoothNormals(geo: THREE.BufferGeometry, precision = 10000) {
  geo.computeVertexNormals();
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  if (!pos || !norm) return;

  const groups = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i++) {
    const kx = Math.round(pos.getX(i) * precision);
    const ky = Math.round(pos.getY(i) * precision);
    const kz = Math.round(pos.getZ(i) * precision);
    const key = `${kx},${ky},${kz}`;
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(i);
  }

  const acc = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    acc.set(0, 0, 0);
    for (let k = 0; k < list.length; k++) {
      tmp.fromBufferAttribute(norm, list[k]);
      acc.add(tmp);
    }
    if (acc.lengthSq() > 1e-10) {
      acc.normalize();
      for (let k = 0; k < list.length; k++) {
        norm.setXYZ(list[k], acc.x, acc.y, acc.z);
      }
    }
  }
  norm.needsUpdate = true;
}

interface HullSample {
  z: number;
  rx: number;
  ryTop: number;
  ryBot: number;
  yOff: number;
  sq: number;
}

function evalCatmullRomSegment(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Arc-length parameterized C1/C2 cubic spline hull with symmetric phantom endpoints
 * so the nose dome and tail cone close with exact ellipsoidal curvature (zero creases/pinches),
 * plus C2-continuous integrated wing-root fairing, sponsons, and vertical tail dorsal fillet.
 */
function createSplineHullSampler() {
  // [z, rx, ryTop, ryBot, yOff, bellySq]
  const stations: [number, number, number, number, number, number][] = [
    [8.78, -0.22, -0.20, -0.19, -0.34, 0.0], // Phantom nose mirror for dz/ds = 0
    [8.90, 0.0, 0.0, 0.0, -0.35, 0.0], // Sleek extended radome nose pole (index 1)
    [8.78, 0.22, 0.20, 0.19, -0.34, 0.0],
    [8.46, 0.46, 0.41, 0.39, -0.29, 0.02],
    [7.86, 0.74, 0.64, 0.59, -0.20, 0.06],
    [7.04, 1.00, 0.86, 0.78, -0.10, 0.12],
    [5.96, 1.19, 1.16, 0.96, 0.02, 0.18],
    [4.62, 1.27, 1.30, 1.06, 0.05, 0.22],
    [2.40, 1.28, 1.32, 1.09, 0.05, 0.24],
    [0.0, 1.28, 1.32, 1.09, 0.05, 0.24],
    [-2.40, 1.26, 1.29, 1.06, 0.07, 0.22],
    [-4.15, 1.14, 1.20, 0.90, 0.20, 0.16],
    [-5.85, 0.88, 1.00, 0.58, 0.48, 0.08],
    [-7.45, 0.54, 0.68, 0.32, 0.78, 0.02],
    [-8.90, 0.25, 0.32, 0.17, 0.96, 0.0],
    [-9.75, 0.0, 0.0, 0.0, 1.04, 0.0], // Tapered tailcone aligned cleanly aft of v-stab root (index 15)
    [-9.63, -0.12, -0.15, -0.08, 1.02, 0.0], // Phantom tail mirror
  ];

  const firstIdx = 1;
  const lastIdx = stations.length - 2;
  const segCount = lastIdx - firstIdx;

  const evalRaw = (uGlobal: number): HullSample => {
    const clamped = THREE.MathUtils.clamp(uGlobal, 0, segCount);
    const seg = Math.min(Math.floor(clamped), segCount - 1);
    const t = clamped - seg;
    const i1 = firstIdx + seg;
    const p0 = stations[i1 - 1];
    const p1 = stations[i1];
    const p2 = stations[i1 + 1];
    const p3 = stations[i1 + 2];

    return {
      z: evalCatmullRomSegment(p0[0], p1[0], p2[0], p3[0], t),
      rx: Math.max(0, evalCatmullRomSegment(p0[1], p1[1], p2[1], p3[1], t)),
      ryTop: Math.max(0, evalCatmullRomSegment(p0[2], p1[2], p2[2], p3[2], t)),
      ryBot: Math.max(0, evalCatmullRomSegment(p0[3], p1[3], p2[3], p3[3], t)),
      yOff: evalCatmullRomSegment(p0[4], p1[4], p2[4], p3[4], t),
      sq: THREE.MathUtils.clamp(evalCatmullRomSegment(p0[5], p1[5], p2[5], p3[5], t), 0, 0.35),
    };
  };

  // Pre-build high-density arc-length table for perfectly uniform station spacing
  const N = 2200;
  const rawSamples: HullSample[] = new Array(N + 1);
  const arcTable = new Float64Array(N + 1);
  rawSamples[0] = evalRaw(0);
  arcTable[0] = 0;

  for (let i = 1; i <= N; i++) {
    const s = evalRaw((i / N) * segCount);
    rawSamples[i] = s;
    const prev = rawSamples[i - 1];
    const dz = s.z - prev.z;
    const dr = 0.5 * (s.rx + s.ryTop - (prev.rx + prev.ryTop));
    arcTable[i] = arcTable[i - 1] + Math.hypot(dz, dr);
  }
  const totalArc = arcTable[N];
  for (let i = 0; i <= N; i++) {
    arcTable[i] /= totalArc;
  }

  const lerpSample = (a: HullSample, b: HullSample, f: number): HullSample => ({
    z: THREE.MathUtils.lerp(a.z, b.z, f),
    rx: THREE.MathUtils.lerp(a.rx, b.rx, f),
    ryTop: THREE.MathUtils.lerp(a.ryTop, b.ryTop, f),
    ryBot: THREE.MathUtils.lerp(a.ryBot, b.ryBot, f),
    yOff: THREE.MathUtils.lerp(a.yOff, b.yOff, f),
    sq: THREE.MathUtils.lerp(a.sq, b.sq, f),
  });

  const sample = (tArc: number): HullSample => {
    const t = THREE.MathUtils.clamp(tArc, 0, 1);
    if (t <= 0) return rawSamples[0];
    if (t >= 1) return rawSamples[N];
    let lo = 0;
    let hi = N;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (arcTable[mid] <= t) lo = mid;
      else hi = mid;
    }
    const span = arcTable[hi] - arcTable[lo];
    const f = span > 1e-12 ? (t - arcTable[lo]) / span : 0;
    return lerpSample(rawSamples[lo], rawSamples[hi], f);
  };

  // z decreases monotonically from 8.90 (index 0) to -9.75 (index N)
  const sampleAtZ = (zTarget: number): HullSample => {
    if (zTarget >= rawSamples[0].z) return rawSamples[0];
    if (zTarget <= rawSamples[N].z) return rawSamples[N];
    let lo = 0;
    let hi = N;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (rawSamples[mid].z >= zTarget) lo = mid;
      else hi = mid;
    }
    const span = rawSamples[lo].z - rawSamples[hi].z;
    const f = span > 1e-12 ? (rawSamples[lo].z - zTarget) / span : 0;
    return lerpSample(rawSamples[lo], rawSamples[hi], f);
  };

  // Panoramic wraparound 6-pane flight-deck perimeter shared by hull pocket, glass, and flush mullions
  const winHalfAngle = 1.02;
  const getWindshieldBounds = (uWin: number) => {
    const theta = THREE.MathUtils.lerp(Math.PI * 0.5 - winHalfAngle, Math.PI * 0.5 + winHalfAngle, uWin);
    const sideFrac = Math.abs(uWin - 0.5) * 2.0;
    const zBottom = THREE.MathUtils.lerp(7.16, 6.46, sideFrac * sideFrac);
    const zTop = THREE.MathUtils.lerp(6.16, 5.98, Math.pow(sideFrac, 1.35));
    return { theta, zBottom, zTop };
  };

  const evalHullPoint = (
    s: HullSample,
    theta: number,
    radialOffset: number,
    out: THREE.Vector3,
    includeRecess = true,
  ) => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    // Pole collapse: exact single point at nose & tail tips
    if (s.rx <= 1e-6 && s.ryTop <= 1e-6) {
      out.set(0, s.yOff, s.z);
      return;
    }

    // C2-continuous transition between upper crown and lower cargo belly
    const ryBase = THREE.MathUtils.lerp(s.ryBot, s.ryTop, smootherstep(-0.42, 0.42, sinT));
    const bellyWeight = sinT < 0 ? Math.pow(-sinT, 2.2) : 0;
    const chineWeight = sinT < 0 ? Math.pow(-sinT, 2.0) * (cosT * cosT) : 0;

    let rx = s.rx + radialOffset;
    let ry = ryBase + radialOffset;

    // Subtle cockpit glass pocket recess on the main hull so glass sits 100% flush with brow
    if (includeRecess && s.z > 5.90 && s.z < 7.22 && sinT > 0.36) {
      const angTheta = ((theta % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      const uWin = THREE.MathUtils.clamp(
        (angTheta - (Math.PI * 0.5 - winHalfAngle)) / (2 * winHalfAngle),
        0,
        1,
      );
      if (angTheta >= Math.PI * 0.5 - winHalfAngle && angTheta <= Math.PI * 0.5 + winHalfAngle) {
        const { zBottom, zTop } = getWindshieldBounds(uWin);
        const vWin = THREE.MathUtils.clamp((zBottom - s.z) / Math.max(zBottom - zTop, 0.01), 0, 1);
        const uFade = bellField(uWin, 0.0, 0.05, 0.95, 1.0);
        const vFade = bellField(vWin, 0.0, 0.10, 0.90, 1.0);
        const recess = 0.012 * uFade * vFade;
        rx -= recess;
        ry -= recess;
      }
    }

    let x = rx * cosT * (1.0 + s.sq * 0.20 * chineWeight);
    let y = s.yOff + ry * sinT + ry * s.sq * 0.24 * bellyWeight;

    // Integrated C2 Wing-Root Dorsal Saddle Fairing (seamless over-fuselage wingbox)
    const saddleZ = bellField(s.z, -2.8, -0.6, 2.3, 4.1);
    if (saddleZ > 1e-5) {
      const saddleAng = smootherstep(-0.18, 0.65, sinT);
      y += 0.36 * saddleZ * saddleAng;
      x += 0.13 * saddleZ * (1.0 - sinT * sinT) * cosT;
    }

    // Integrated C2 Lower Landing-Gear Sponsons (smooth wide lower-flank fairings)
    const sponsonZ = bellField(s.z, -3.9, -1.7, 1.2, 3.3);
    if (sponsonZ > 1e-5 && sinT < 0.28) {
      const ang = Math.atan2(-sinT, Math.abs(cosT));
      const angCenter = 0.16 * Math.PI;
      const angHalf = 0.27 * Math.PI;
      const dAng = Math.abs(ang - angCenter) / angHalf;
      if (dAng < 1.0) {
        const sponsonAng = Math.pow(Math.cos(dAng * Math.PI * 0.5), 2);
        const signX = cosT >= 0 ? 1 : -1;
        x += signX * 0.44 * sponsonZ * sponsonAng;
        y -= 0.15 * sponsonZ * sponsonAng;
      }
    }

    // Integrated C2 Vertical Tail Base Dorsal Fillet
    const tailZ = bellField(s.z, -9.2, -8.0, -5.8, -3.5);
    if (tailZ > 1e-5 && sinT > 0) {
      const tailAng = Math.pow(sinT, 8);
      y += 0.25 * tailZ * tailAng;
    }

    out.set(x, y, s.z);
  };

  return { sample, sampleAtZ, evalHullPoint, getWindshieldBounds };
}

/**
 * Seamless high-density lofted fuselage mesh (>= 96 radial segments, >= 120 longitudinal stations)
 * with welded smooth normals across UV seam and poles.
 */
function createSmoothFuselageGeometry(
  hullSampler: ReturnType<typeof createSplineHullSampler>,
  longitudinalSegments = 148,
  radialSegments = 96,
): THREE.BufferGeometry {
  const rows = longitudinalSegments + 1;
  const cols = radialSegments + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let i = 0; i < rows; i++) {
    const t = i / longitudinalSegments;
    const s = hullSampler.sample(t);
    const vCoord = THREE.MathUtils.clamp((8.90 - s.z) / (8.90 - -9.75), 0, 1);

    for (let j = 0; j < cols; j++) {
      const uCoord = j / radialSegments;
      const theta = uCoord * Math.PI * 2;
      hullSampler.evalHullPoint(s, theta, 0, tmp, true);

      positions.push(tmp.x, tmp.y, tmp.z);
      uvs.push(uCoord, vCoord);
    }
  }

  for (let i = 0; i < longitudinalSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);

      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Flush smoked-glass windshield lofted cleanly onto the un-recessed brow contour.
 */
function createConformalCanopyGlass(
  hullSampler: ReturnType<typeof createSplineHullSampler>,
  gridU = 64,
  gridV = 20,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Vector3();

  for (let iv = 0; iv <= gridV; iv++) {
    const v = iv / gridV; // 0 = bottom sill, 1 = top brow
    for (let iu = 0; iu <= gridU; iu++) {
      const u = iu / gridU;
      const { theta, zBottom, zTop } = hullSampler.getWindshieldBounds(u);
      const zHull = THREE.MathUtils.lerp(zBottom, zTop, v);
      const s = hullSampler.sampleAtZ(zHull);
      hullSampler.evalHullPoint(s, theta, 0.0008, tmp, false);
      positions.push(tmp.x, tmp.y, tmp.z);
      uvs.push(u, v);
    }
  }

  const cols = gridU + 1;
  for (let iv = 0; iv < gridV; iv++) {
    for (let iu = 0; iu < gridU; iu++) {
      const a = iv * cols + iu;
      const b = iv * cols + (iu + 1);
      const c = (iv + 1) * cols + (iu + 1);
      const d = (iv + 1) * cols + iu;
      indices.push(a, c, b);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Builds flush, low-profile beveled metallic window mullions conforming tightly to the curved
 * windshield surface (zero protruding round tubes).
 */
function createConformalWindowPillars(
  hullSampler: ReturnType<typeof createSplineHullSampler>,
  mat: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  const samplePoint = (u: number, v: number, radialOffset: number) => {
    const { theta, zBottom, zTop } = hullSampler.getWindshieldBounds(u);
    const zHull = THREE.MathUtils.lerp(zBottom, zTop, v);
    const s = hullSampler.sampleAtZ(zHull);
    const p = new THREE.Vector3();
    hullSampler.evalHullPoint(s, theta, radialOffset, p, false);
    return p;
  };

  const buildFlushStrip = (u0: number, v0: number, u1: number, v1: number, halfWidth: number, steps: number) => {
    const positions: number[] = [];
    const indices: number[] = [];
    const pCenter = new THREE.Vector3();
    const pAlong = new THREE.Vector3();
    const pNormal = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const sideDir = new THREE.Vector3();

    // 4-point cross-section (inner-left, outer-left, outer-right, inner-right) for low-profile flush trim
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const u = THREE.MathUtils.lerp(u0, u1, t);
      const v = THREE.MathUtils.lerp(v0, v1, t);
      const tNext = Math.min(1, t + 0.02);
      const tPrev = Math.max(0, t - 0.02);

      pCenter.copy(samplePoint(u, v, 0.001));
      pAlong.copy(
        samplePoint(
          THREE.MathUtils.lerp(u0, u1, tNext),
          THREE.MathUtils.lerp(v0, v1, tNext),
          0.001,
        ),
      );
      const pBack = samplePoint(
        THREE.MathUtils.lerp(u0, u1, tPrev),
        THREE.MathUtils.lerp(v0, v1, tPrev),
        0.001,
      );

      tangent.subVectors(pAlong, pBack).normalize();
      pNormal.set(pCenter.x, pCenter.y - 0.05, 0.35 * (pCenter.z - 6.4)).normalize();
      sideDir.crossVectors(tangent, pNormal).normalize();

      const outerOff = 0.0038;
      const innerOff = -0.002;
      const hw = halfWidth;

      // 4 vertices across low-profile trapezoid
      positions.push(
        pCenter.x - sideDir.x * hw + pNormal.x * innerOff,
        pCenter.y - sideDir.y * hw + pNormal.y * innerOff,
        pCenter.z - sideDir.z * hw + pNormal.z * innerOff,

        pCenter.x - sideDir.x * (hw * 0.72) + pNormal.x * outerOff,
        pCenter.y - sideDir.y * (hw * 0.72) + pNormal.y * outerOff,
        pCenter.z - sideDir.z * (hw * 0.72) + pNormal.z * outerOff,

        pCenter.x + sideDir.x * (hw * 0.72) + pNormal.x * outerOff,
        pCenter.y + sideDir.y * (hw * 0.72) + pNormal.y * outerOff,
        pCenter.z + sideDir.z * (hw * 0.72) + pNormal.z * outerOff,

        pCenter.x + sideDir.x * hw + pNormal.x * innerOff,
        pCenter.y + sideDir.y * hw + pNormal.y * innerOff,
        pCenter.z + sideDir.z * hw + pNormal.z * innerOff,
      );
    }

    for (let i = 0; i < steps; i++) {
      const r0 = i * 4;
      const r1 = (i + 1) * 4;
      for (let k = 0; k < 3; k++) {
        const a = r0 + k;
        const b = r0 + k + 1;
        const c = r1 + k + 1;
        const d = r1 + k;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    computeWeldedSmoothNormals(geo);
    group.add(new THREE.Mesh(geo, mat));
  };

  // Flush top brow & bottom sill perimeter bezels
  buildFlushStrip(0.0, 0.015, 1.0, 0.015, 0.016, 48);
  buildFlushStrip(0.0, 0.985, 1.0, 0.985, 0.016, 48);

  // Flush side edges & 5 interior mullions (6-pane panoramic A400M flight deck)
  const uPillars = [0.008, 0.16, 0.34, 0.50, 0.66, 0.84, 0.992];
  for (let idx = 0; idx < uPillars.length; idx++) {
    const uVal = uPillars[idx];
    const isOuter = idx === 0 || idx === uPillars.length - 1;
    buildFlushStrip(uVal, 0.01, uVal, 0.99, isOuter ? 0.016 : 0.012, 16);
  }

  return group;
}

/**
 * Builds flush, hull-conforming rounded-rectangle side cabin windows + beveled metallic bezels
 * along both port (+X) and starboard (-X) flanks just above the fuselage livery stripe.
 */
function createSideCabinWindows(
  hullSampler: ReturnType<typeof createSplineHullSampler>,
  glassMat: THREE.Material,
  frameMat: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();

  const windowSpecs = [
    // Forward crew / observer station windows aft of cockpit
    { z: 5.10, thetaOff: 0.215, halfZ: 0.11, halfTheta: 0.115 },
    { z: 4.30, thetaOff: 0.210, halfZ: 0.11, halfTheta: 0.115 },
    // Main cargo compartment side observation portholes
    { z: 2.95, thetaOff: 0.195, halfZ: 0.125, halfTheta: 0.125 },
    { z: 2.02, thetaOff: 0.195, halfZ: 0.125, halfTheta: 0.125 },
    { z: 1.09, thetaOff: 0.195, halfZ: 0.125, halfTheta: 0.125 },
    { z: 0.16, thetaOff: 0.195, halfZ: 0.125, halfTheta: 0.125 },
    { z: -0.77, thetaOff: 0.195, halfZ: 0.125, halfTheta: 0.125 },
    { z: -1.70, thetaOff: 0.195, halfZ: 0.125, halfTheta: 0.125 },
  ];

  const glassPositions: number[] = [];
  const glassUvs: number[] = [];
  const glassIndices: number[] = [];

  const framePositions: number[] = [];
  const frameIndices: number[] = [];

  const angSegs = 18;
  const glassRings = [0.0, 0.5, 1.0];
  const frameRings = [
    { scale: 0.95, offset: 0.002 },
    { scale: 1.08, offset: 0.0044 },
    { scale: 1.25, offset: -0.0005 },
  ];

  const tmp = new THREE.Vector3();

  const evalRoundedRect = (angle: number) => {
    const cx = Math.cos(angle);
    const sy = Math.sin(angle);
    const denom = Math.pow(Math.abs(cx), 4.2) + Math.pow(Math.abs(sy), 4.2);
    const rNorm = Math.pow(Math.max(denom, 1e-8), -1 / 4.2);
    return { u: cx * rNorm, v: sy * rNorm };
  };

  for (const side of [1, -1] as const) {
    const isPort = side === 1;
    for (const w of windowSpecs) {
      const thetaCenter = isPort ? w.thetaOff : Math.PI - w.thetaOff;

      // 1. Conformal curved glass pane
      const glassBaseVert = glassPositions.length / 3;
      for (let ri = 0; ri < glassRings.length; ri++) {
        const sScale = glassRings[ri];
        for (let ai = 0; ai <= angSegs; ai++) {
          const angle = (ai / angSegs) * Math.PI * 2;
          const rr = evalRoundedRect(angle);
          const u = rr.u * sScale;
          const v = rr.v * sScale;
          const z = w.z + u * w.halfZ;
          const theta = thetaCenter + side * v * w.halfTheta;
          const sample = hullSampler.sampleAtZ(z);
          hullSampler.evalHullPoint(sample, theta, 0.0028, tmp, false);

          glassPositions.push(tmp.x, tmp.y, tmp.z);
          glassUvs.push(0.5 + 0.5 * u, 0.5 + 0.5 * v);
        }
      }

      const ringStride = angSegs + 1;
      for (let ri = 0; ri < glassRings.length - 1; ri++) {
        for (let ai = 0; ai < angSegs; ai++) {
          const a = glassBaseVert + ri * ringStride + ai;
          const b = glassBaseVert + (ri + 1) * ringStride + ai;
          const c = glassBaseVert + (ri + 1) * ringStride + (ai + 1);
          const d = glassBaseVert + ri * ringStride + (ai + 1);
          if (isPort) {
            glassIndices.push(a, c, b);
            glassIndices.push(a, d, c);
          } else {
            glassIndices.push(a, b, c);
            glassIndices.push(a, c, d);
          }
        }
      }

      // 2. Low-profile beveled metallic bezel ring hugging hull curvature
      const frameBaseVert = framePositions.length / 3;
      for (let ri = 0; ri < frameRings.length; ri++) {
        const fr = frameRings[ri];
        for (let ai = 0; ai <= angSegs; ai++) {
          const angle = (ai / angSegs) * Math.PI * 2;
          const rr = evalRoundedRect(angle);
          const u = rr.u * fr.scale;
          const v = rr.v * fr.scale;
          const z = w.z + u * w.halfZ;
          const theta = thetaCenter + side * v * w.halfTheta;
          const sample = hullSampler.sampleAtZ(z);
          hullSampler.evalHullPoint(sample, theta, fr.offset, tmp, false);

          framePositions.push(tmp.x, tmp.y, tmp.z);
        }
      }

      for (let ri = 0; ri < frameRings.length - 1; ri++) {
        for (let ai = 0; ai < angSegs; ai++) {
          const a = frameBaseVert + ri * ringStride + ai;
          const b = frameBaseVert + (ri + 1) * ringStride + ai;
          const c = frameBaseVert + (ri + 1) * ringStride + (ai + 1);
          const d = frameBaseVert + ri * ringStride + (ai + 1);
          if (isPort) {
            frameIndices.push(a, c, b);
            frameIndices.push(a, d, c);
          } else {
            frameIndices.push(a, b, c);
            frameIndices.push(a, c, d);
          }
        }
      }
    }
  }

  const glassGeo = new THREE.BufferGeometry();
  glassGeo.setAttribute('position', new THREE.Float32BufferAttribute(glassPositions, 3));
  glassGeo.setAttribute('uv', new THREE.Float32BufferAttribute(glassUvs, 2));
  glassGeo.setIndex(glassIndices);
  computeWeldedSmoothNormals(glassGeo);
  group.add(new THREE.Mesh(glassGeo, glassMat));

  const frameGeo = new THREE.BufferGeometry();
  frameGeo.setAttribute('position', new THREE.Float32BufferAttribute(framePositions, 3));
  frameGeo.setIndex(frameIndices);
  computeWeldedSmoothNormals(frameGeo);
  group.add(new THREE.Mesh(frameGeo, frameMat));

  return group;
}

/**
 * Smooth lofted teardrop pod geometry (used for flap track fairings & T-tail bullet fairing).
 */
function createLoftedPodGeometry(
  length: number,
  maxRx: number,
  maxRyTop: number,
  maxRyBot: number,
  longSegs = 32,
  radSegs = 36,
): THREE.BufferGeometry {
  const rows = longSegs + 1;
  const cols = radSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / longSegs; // 0 = nose (+Z), 1 = tail (-Z)
    const z = (0.5 - t) * length;
    const profile =
      t < 0.35
        ? Math.sin((t / 0.35) * Math.PI * 0.5)
        : Math.pow(Math.cos(((t - 0.35) / 0.65) * Math.PI * 0.5), 0.85);
    const rx = maxRx * profile;
    const ryTop = maxRyTop * profile;
    const ryBot = maxRyBot * profile;

    for (let j = 0; j < cols; j++) {
      const u = j / radSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = rx * cosT;
      const y = (sinT >= 0 ? ryTop : ryBot) * sinT;

      positions.push(x, y, z);
      uvs.push(u, t);
    }
  }

  for (let i = 0; i < longSegs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Continuous airfoil wing + wide smooth root fillet + smoothly curved blended winglet.
 */
function createBlendedWingGeometry(mirrorX: boolean): THREE.BufferGeometry {
  const spanSegs = 44;
  const profilePts = 36;
  const rows = spanSegs + 1;
  const cols = profilePts + 1;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / spanSegs;
    const rootFillet = Math.pow(Math.max(0, 1 - t / 0.20), 2.5);

    let x = 0;
    let y = 0;
    let zLE = 0;
    let chord = 0;
    let thickness = 0;
    let bankAngle = 0;

    if (t <= 0.86) {
      const w = t / 0.86;
      x = THREE.MathUtils.lerp(0.62, 9.75, w);
      y = -0.36 * w - 0.05 * Math.sin(w * Math.PI);
      zLE = THREE.MathUtils.lerp(0.18, -2.15, w) + rootFillet * 0.78;
      chord = THREE.MathUtils.lerp(3.48, 1.48, w) + rootFillet * 1.20;
      thickness = THREE.MathUtils.lerp(0.38, 0.15, w) + rootFillet * 0.24;
      bankAngle = -0.042;
    } else {
      const u = (t - 0.86) / 0.14;
      const arcEase = smootherstep(0, 1, u) * 0.24 + u * 0.94;
      const bendR = 0.88;
      const baseTipX = 9.75;
      const baseTipY = -0.36;
      const baseTipZ = -2.15;

      x = baseTipX + Math.sin(arcEase) * bendR * 0.92;
      y = baseTipY + (1 - Math.cos(arcEase)) * bendR * 1.35 + u * 0.38;
      zLE = baseTipZ - Math.pow(u, 1.15) * 0.92;
      chord = THREE.MathUtils.lerp(1.48, 0.50, Math.pow(u, 0.9));
      thickness = THREE.MathUtils.lerp(0.15, 0.042, u);
      bankAngle = -0.042 + arcEase;
    }

    // Smoothly seal the winglet tip into an aerodynamic rounded edge
    const tipT = THREE.MathUtils.clamp((t - 0.955) / 0.045, 0, 1);
    const tipCap = Math.sqrt(Math.max(0, 1 - tipT * tipT));
    const localChord = chord * THREE.MathUtils.lerp(0.28, 1.0, tipCap);
    const localThickness = thickness * tipCap;
    const zLeadTipShift = (1 - tipCap) * chord * 0.42;

    const cosB = Math.cos(bankAngle);
    const sinB = Math.sin(bankAngle);

    for (let j = 0; j < cols; j++) {
      const p = j / profilePts;
      const angle = p * Math.PI * 2;
      const c = 0.5 * (1 - Math.cos(angle));
      const signY = Math.sin(angle) >= 0 ? 1 : -1;

      const yt =
        5 *
        localThickness *
        (0.2969 * Math.sqrt(Math.max(c, 0)) -
          0.126 * c -
          0.3516 * c * c +
          0.2843 * c * c * c -
          0.1015 * c * c * c * c);
      const camber = 0.036 * localChord * Math.sin(c * Math.PI) * (t <= 0.86 ? 1 : 0.35);
      const localThick = camber + signY * yt * (signY > 0 ? 1.12 : 0.74);

      const px = x - sinB * localThick;
      const py = y + cosB * localThick;
      const pz = zLE - zLeadTipShift - c * localChord;

      positions.push(mirrorX ? -px : px, py, pz);
      uvs.push(t, c);
    }
  }

  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < profilePts; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      if (mirrorX) {
        indices.push(a, c, b);
        indices.push(a, d, c);
      } else {
        indices.push(a, b, c);
        indices.push(a, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Airfoil-profiled swept vertical stabilizer with wide smooth dorsal root fillet.
 */
function createVerticalStabilizerGeometry(): THREE.BufferGeometry {
  const heightSegs = 40;
  const profilePts = 44;
  const rows = heightSegs + 1;
  const cols = profilePts + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / heightSegs;
    const y = t * 3.55;
    const dorsalFillet = Math.pow(Math.max(0, 1 - t / 0.34), 2.4) * 1.65;
    const rootWidthFlare = 1.0 + Math.pow(Math.max(0, 1 - t / 0.24), 2.2) * 0.88;
    const zLE = THREE.MathUtils.lerp(0.90, -1.05, t) + dorsalFillet;
    const chord = THREE.MathUtils.lerp(2.85, 1.75, t) + dorsalFillet;
    const thickness = THREE.MathUtils.lerp(0.28, 0.16, t) * rootWidthFlare;

    for (let j = 0; j < cols; j++) {
      const p = j / profilePts;
      const angle = p * Math.PI * 2;
      const c = 0.5 * (1 - Math.cos(angle));
      const signX = Math.sin(angle) >= 0 ? 1 : -1;

      const xt =
        5 *
        thickness *
        (0.2969 * Math.sqrt(Math.max(c, 0)) -
          0.126 * c -
          0.3516 * c * c +
          0.2843 * c * c * c -
          0.1015 * c * c * c * c);

      const x = signX * xt;
      const z = zLE - c * chord;

      positions.push(x, y, z);
      uvs.push(t, c);
    }
  }

  for (let i = 0; i < heightSegs; i++) {
    for (let j = 0; j < profilePts; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      indices.push(a, c, b);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Airfoil-profiled swept T-tail horizontal stabilizer half-span with sealed rounded tip.
 */
function createHorizontalStabilizerGeometry(mirrorX: boolean): THREE.BufferGeometry {
  const spanSegs = 36;
  const profilePts = 44;
  const rows = spanSegs + 1;
  const cols = profilePts + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / spanSegs;
    const x = t * 4.15;
    const y = -t * 0.20;
    const zLE = THREE.MathUtils.lerp(0.35, -1.28, t);
    const chord = THREE.MathUtils.lerp(1.78, 0.72, t);
    const thickness = THREE.MathUtils.lerp(0.16, 0.068, t);

    const tipT = THREE.MathUtils.clamp((t - 0.935) / 0.065, 0, 1);
    const tipCap = Math.sqrt(Math.max(0, 1 - tipT * tipT));
    const localChord = chord * THREE.MathUtils.lerp(0.32, 1.0, tipCap);
    const localThickness = thickness * tipCap;
    const zLeadTipShift = (1 - tipCap) * chord * 0.38;

    for (let j = 0; j < cols; j++) {
      const p = j / profilePts;
      const angle = p * Math.PI * 2;
      const c = 0.5 * (1 - Math.cos(angle));
      const signY = Math.sin(angle) >= 0 ? 1 : -1;

      const yt =
        5 *
        localThickness *
        (0.2969 * Math.sqrt(Math.max(c, 0)) -
          0.126 * c -
          0.3516 * c * c +
          0.2843 * c * c * c -
          0.1015 * c * c * c * c);

      positions.push(mirrorX ? -x : x, y + signY * yt, zLE - zLeadTipShift - c * localChord);
      uvs.push(t, c);
    }
  }

  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < profilePts; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      if (mirrorX) {
        indices.push(a, c, b);
        indices.push(a, d, c);
      } else {
        indices.push(a, b, c);
        indices.push(a, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Contoured aerodynamic turboprop engine cowling with sculpted chin air-intake lip and
 * smooth upper wing-blend fairing ridge so each nacelle flows organically into the wing.
 */
function createNacelleCowlingGeometry(): THREE.BufferGeometry {
  const longSegs = 36;
  const radSegs = 36;
  const rows = longSegs + 1;
  const cols = radSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / longSegs; // 0 = front prop interface (+1.28), 1 = tail fairing (-1.68)
    const z = THREE.MathUtils.lerp(1.28, -1.68, t);

    const rx =
      t < 0.24
        ? THREE.MathUtils.lerp(0.282, 0.435, Math.sin((t / 0.24) * Math.PI * 0.5))
        : THREE.MathUtils.lerp(0.435, 0.0, Math.pow((t - 0.24) / 0.76, 1.48));

    const ryTop = rx * 0.96;
    // Sculpted chin intake lip & smooth aerodynamic under-cowl belly
    const intakeLip = bellField(t, 0.04, 0.13, 0.22, 0.34) * 0.08;
    const chinScoop =
      t > 0.05 && t < 0.76
        ? Math.sin(((t - 0.05) / 0.71) * Math.PI) * 0.24 + intakeLip
        : 0;
    // Upper wing-root pylon fillet rising cleanly into the wing underside/leading edge
    const wingBlend = bellField(t, 0.13, 0.36, 0.76, 0.96) * 0.25;

    for (let j = 0; j < cols; j++) {
      const u = j / radSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = rx * cosT * (1.0 + (sinT > 0.2 ? wingBlend * 0.65 * (1 - sinT * sinT) : 0));
      const botWeight = sinT < 0 ? Math.pow(-sinT, 1.6) : 0;
      const topFillet = sinT > 0 ? Math.pow(sinT, 3.0) * wingBlend : 0;
      const y = sinT >= 0 ? ryTop * sinT + topFillet : -(rx * 0.96 * -sinT + chinScoop * botWeight);

      positions.push(x, y, z);
      uvs.push(u, t);
    }
  }

  for (let i = 0; i < longSegs; i++) {
    for (let j = 0; j < radSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      indices.push(a, b, c);
      indices.push(a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Thin sleek lofted 6-blade scimitar propeller airfoil blade (radius = 1.15m) with rounded tip cap.
 */
function createScimitarBladeGeometry(): THREE.BufferGeometry {
  const spanSegs = 12;
  const profilePts = 12;
  const rows = spanSegs + 1;
  const cols = profilePts + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < rows; i++) {
    const t = i / spanSegs;
    const r = THREE.MathUtils.lerp(0.14, 1.15, t);
    const chord =
      t < 0.15
        ? THREE.MathUtils.lerp(0.06, 0.125, t / 0.15)
        : THREE.MathUtils.lerp(0.125, 0.036, Math.pow((t - 0.15) / 0.85, 1.25));
    const thickness = THREE.MathUtils.lerp(0.018, 0.005, t);
    const tipT = THREE.MathUtils.clamp((t - 0.93) / 0.07, 0, 1);
    const tipCap = Math.sqrt(Math.max(0, 1 - tipT * tipT));
    const localChord = chord * THREE.MathUtils.lerp(0.22, 1.0, tipCap);
    const localThickScale = thickness * tipCap;

    const sweepOffset = Math.sin(t * Math.PI * 1.15) * 0.095 - t * 0.04;
    const pitchAngle = THREE.MathUtils.lerp(0.62, 0.22, t);
    const cosP = Math.cos(pitchAngle);
    const sinP = Math.sin(pitchAngle);

    for (let j = 0; j < cols; j++) {
      const p = j / profilePts;
      const angle = p * Math.PI * 2;
      const localC = (0.5 * (1 - Math.cos(angle)) - 0.45) * localChord;
      const signT = Math.sin(angle) >= 0 ? 1 : -1;
      const cNorm = 0.5 * (1 - Math.cos(angle));
      const localThick =
        signT *
        localThickScale *
        2.4 *
        (0.2969 * Math.sqrt(Math.max(cNorm, 0)) -
          0.126 * cNorm -
          0.3516 * cNorm * cNorm +
          0.2843 * cNorm * cNorm * cNorm -
          0.1015 * cNorm * cNorm * cNorm * cNorm);

      const xRaw = localC + sweepOffset;
      const zRaw = localThick;
      const x = xRaw * cosP - zRaw * sinP;
      const z = xRaw * sinP + zRaw * cosP;

      positions.push(x, r, z);
      uvs.push(t, cNorm);
    }
  }

  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < profilePts; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      indices.push(a, c, b);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

/**
 * Radial-gradient propeller motion-blur disc ShaderMaterial with smooth tip alpha falloff,
 * anisotropic moonlight reflection glint, and swirling 6-blade streaks.
 */
function createPropMotionDiscMaterial(dir: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDir: { value: dir },
      uPower: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uDir;
      uniform float uPower;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0 || r < 0.16) discard;

        float theta = atan(p.y, p.x);
        float innerFade = smoothstep(0.18, 0.30, r);
        float outerFade = 1.0 - smoothstep(0.68, 1.0, r);
        float radialEnvelope = innerFade * outerFade;

        float speed = 18.0 + uPower * 10.0;
        float spinAngle = theta - uTime * speed * uDir - r * 1.9 * uDir;
        float streak6 = pow(0.5 + 0.5 * cos(spinAngle * 6.0), 4.0);
        float streak12 = pow(0.5 + 0.5 * cos(spinAngle * 12.0 + 0.7), 6.0);
        float tipBand = exp(-pow((r - 0.89) / 0.028, 2.0));
        float vortexRing = exp(-pow((r - 0.94) / 0.022, 2.0)) * (0.45 + 0.55 * sin(theta * 4.0 + uTime * 9.0));

        // Anisotropic moonlight glint across spinning prop disc plane
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float aniso = pow(abs(sin(theta + 0.65)), 8.0) * (0.35 + 0.65 * abs(dot(viewDir, vWorldNormal)));

        vec3 baseCol = vec3(0.54, 0.64, 0.78);
        vec3 glintCol = vec3(0.88, 0.94, 1.04);
        vec3 tipCol = vec3(0.98, 0.72, 0.28);

        vec3 col = mix(baseCol, glintCol, streak6 * 0.55 + streak12 * 0.35 + aniso * 0.45);
        col = mix(col, tipCol, tipBand * 0.52);

        float alpha = radialEnvelope * (0.08 + streak6 * 0.18 + streak12 * 0.07 + aniso * 0.09 + tipBand * 0.09 + vortexRing * 0.05);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Animated turboprop turbine exhaust plume & turbulent heat-shimmer shader.
 */
function createExhaustPlumeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      uniform float uTime;

      void main() {
        vUv = uv;
        vec3 pos = position;
        // Subtle high-speed airflow flutter downstream
        float aft = 1.0 - uv.y;
        pos.x += sin(uTime * 34.0 + aft * 10.0) * 0.012 * aft;
        pos.y += cos(uTime * 29.0 + aft * 9.0) * 0.012 * aft;

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vViewPos = mvPos.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      uniform float uTime;
      uniform float uPower;

      void main() {
        float axial = vUv.y; // 1.0 at nozzle exit, 0.0 downstream tail
        float fresnel = pow(abs(dot(normalize(vNormal), normalize(-vViewPos))), 1.5);
        float turb = 0.72 + 0.28 * sin(axial * 22.0 + uTime * 38.0) * cos(vUv.x * 18.84 + uTime * 19.0);

        float coreMask = pow(axial, 2.8) * fresnel;
        float tailMask = pow(axial, 1.4) * fresnel * turb;

        vec3 hotCore = vec3(1.0, 0.56, 0.20);
        vec3 coolWash = vec3(0.42, 0.58, 0.85);
        vec3 col = mix(coolWash, hotCore, smoothstep(0.45, 0.96, axial));

        float alpha = (coreMask * 0.34 + tailMask * 0.14) * (0.35 + 0.65 * uPower);
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export function createCargoPlane(textures: ProceduralTextureSet, isSoftwareGl: boolean): CargoPlaneHandle {
  void isSoftwareGl;
  const root = new THREE.Group();
  root.name = 'AtlasC40CargoPlane';

  const exportGroup = new THREE.Group();
  exportGroup.name = 'AtlasC40_Airframe';
  root.add(exportGroup);

  const initialLivery = LIVERY_SPECS['storm-slate'];
  const initialMaps = textures.getLiveryMaps(initialLivery);

  // Satin-Gloss Aerospace Paint Materials (metalness 0.15, roughness 0.26, clearcoat 0.85, ior 1.5)
  const hullMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: initialMaps.fuselageMap,
    bumpMap: textures.fuselageBump,
    bumpScale: 0.0025,
    roughness: initialLivery.roughness,
    metalness: initialLivery.metalness,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    ior: 1.5,
    flatShading: false,
    envMapIntensity: 1.45,
  });

  const nacelleMat = new THREE.MeshPhysicalMaterial({
    color: initialLivery.hullColor,
    map: textures.nacelleMap,
    bumpMap: textures.fuselageBump,
    bumpScale: 0.002,
    roughnessMap: textures.nacelleRoughness,
    roughness: initialLivery.roughness,
    metalness: initialLivery.metalness,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    ior: 1.5,
    flatShading: false,
    envMapIntensity: 1.45,
  });

  const bellyMat = new THREE.MeshPhysicalMaterial({
    color: initialLivery.bellyColor,
    bumpMap: textures.fuselageBump,
    bumpScale: 0.002,
    roughness: initialLivery.roughness,
    metalness: initialLivery.metalness,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    ior: 1.5,
    flatShading: false,
    envMapIntensity: 1.35,
  });

  // Wing material uses clean satin-gloss paint + bare-metal leading edge via maps
  const wingMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: initialMaps.wingMap,
    bumpMap: textures.wingBump,
    bumpScale: 0.0025,
    roughnessMap: textures.wingRoughness,
    metalnessMap: textures.wingMetalness,
    roughness: 1.0,
    metalness: 1.0,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    ior: 1.5,
    flatShading: false,
    envMapIntensity: 1.45,
  });

  const tailMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: initialMaps.tailMap,
    bumpMap: textures.wingBump,
    bumpScale: 0.0025,
    roughness: initialLivery.roughness,
    metalness: initialLivery.metalness,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    ior: 1.5,
    flatShading: false,
    envMapIntensity: 1.45,
  });

  // Brushed bare-metal spinner with silky smooth ogive normals
  const spinnerMat = new THREE.MeshPhysicalMaterial({
    color: 0xc2ccd8,
    metalness: 0.85,
    roughness: 0.20,
    roughnessMap: textures.spinnerRoughness,
    clearcoat: 0.45,
    clearcoatRoughness: 0.14,
    flatShading: false,
    envMapIntensity: 1.7,
  });

  const darkCompositeMat = new THREE.MeshStandardMaterial({
    color: 0x161c26,
    roughness: 0.55,
    metalness: 0.25,
    flatShading: false,
  });

  const propBladeMat = new THREE.MeshPhysicalMaterial({
    color: 0x1d2533,
    roughness: 0.30,
    metalness: 0.35,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    flatShading: false,
  });

  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x8692a2,
    roughness: 0.22,
    metalness: 0.85,
    flatShading: false,
    envMapIntensity: 1.5,
  });

  const exhaustMat = new THREE.MeshStandardMaterial({
    color: 0x3b4049,
    roughness: 0.30,
    metalness: 0.90,
    flatShading: false,
  });

  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x13161b,
    roughness: 0.90,
    metalness: 0.04,
    flatShading: false,
  });

  // =========================================================================
  // 1. SEAMLESS HIGH-DENSITY LOFTED CHASSIS (136x96 welded smooth mesh)
  //    Integrates nose cone, cockpit brow, wing-root saddle, lower sponsons,
  //    and vertical-tail dorsal fillet into one continuous hull surface.
  // =========================================================================
  const hullSampler = createSplineHullSampler();
  const fuselageGeo = createSmoothFuselageGeometry(hullSampler, 96, 64);
  const fuselageMesh = new THREE.Mesh(fuselageGeo, hullMat);
  fuselageMesh.castShadow = true;
  fuselageMesh.receiveShadow = true;
  exportGroup.add(fuselageMesh);

  // =========================================================================
  // 2. FLUSH SMOKED-GLASS COCKPIT WINDSHIELD & THIN SMOOTH METALLIC PILLARS
  // =========================================================================
  const cockpitGroup = new THREE.Group();
  exportGroup.add(cockpitGroup);

  const canopyGlassGeo = createConformalCanopyGlass(hullSampler, 40, 14);
  const canopyGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x070b12,
    roughness: 0.04,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    reflectivity: 1.0,
    ior: 1.5,
    envMapIntensity: 2.2,
    flatShading: false,
  });
  const canopyGlassMesh = new THREE.Mesh(canopyGlassGeo, canopyGlassMat);
  cockpitGroup.add(canopyGlassMesh);

  const canopyFrameMat = new THREE.MeshPhysicalMaterial({
    color: 0x384354,
    metalness: 0.78,
    roughness: 0.24,
    clearcoat: 0.65,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.55,
    flatShading: false,
  });
  const canopyPillarsGroup = createConformalWindowPillars(hullSampler, canopyFrameMat);
  cockpitGroup.add(canopyPillarsGroup);

  const sideWindowGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x090f1a,
    emissive: 0xffcf8b,
    emissiveMap: textures.cabinWindowGlowMap,
    emissiveIntensity: 0.72,
    roughness: 0.04,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    reflectivity: 1.0,
    ior: 1.5,
    envMapIntensity: 2.0,
    flatShading: false,
  });
  const sideWindowsGroup = createSideCabinWindows(hullSampler, sideWindowGlassMat, canopyFrameMat);
  exportGroup.add(sideWindowsGroup);

  // =========================================================================
  // 3. ARTICULATED REAR CARGO RAMP & HOLD (FLUSH WHEN CLOSED)
  // =========================================================================
  const cargoBayGroup = new THREE.Group();
  exportGroup.add(cargoBayGroup);

  const cargoCrateMat = new THREE.MeshStandardMaterial({
    color: 0x5c6352,
    roughness: 0.75,
    metalness: 0.12,
  });

  const rampPivot = new THREE.Group();
  rampPivot.position.set(0, -0.70, -3.95);
  exportGroup.add(rampPivot);

  const rampMesh = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.10, 2.45), bellyMat);
  rampMesh.position.set(0, 0.0, -1.22);
  rampPivot.rotation.x = 0.42;
  rampPivot.visible = false;
  rampPivot.add(rampMesh);

  for (let r = 0; r < 5; r++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.025, 0.07), titaniumMat);
    rib.position.set(0, 0.06, -0.35 - r * 0.42);
    rampPivot.add(rib);
  }

  const crateMesh = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.62, 1.1), cargoCrateMat);
  crateMesh.position.set(0, 0.36, -1.1);
  rampPivot.add(crateMesh);

  // =========================================================================
  // 4. AIRFOIL-PROFILED HIGH WINGS + SMOOTH BLENDED WINGLETS
  // =========================================================================
  const wingRootGroup = new THREE.Group();
  wingRootGroup.position.set(0, 1.15, 1.65);
  exportGroup.add(wingRootGroup);

  const portWingGeo = createBlendedWingGeometry(false);
  const portWingMesh = new THREE.Mesh(portWingGeo, wingMat);
  portWingMesh.castShadow = true;
  portWingMesh.receiveShadow = true;
  wingRootGroup.add(portWingMesh);

  const starboardWingGeo = createBlendedWingGeometry(true);
  const starboardWingMesh = new THREE.Mesh(starboardWingGeo, wingMat);
  starboardWingMesh.castShadow = true;
  starboardWingMesh.receiveShadow = true;
  wingRootGroup.add(starboardWingMesh);

  const flapFairingGeo = createLoftedPodGeometry(1.38, 0.075, 0.07, 0.085, 24, 28);
  for (const side of [1, -1]) {
    for (const fx of [2.4, 4.6, 7.3, 8.7]) {
      const ftf = new THREE.Mesh(flapFairingGeo, bellyMat);
      const w = (fx - 0.65) / (9.75 - 0.65);
      const zTE = THREE.MathUtils.lerp(0.18, -2.15, w) - THREE.MathUtils.lerp(3.48, 1.48, w) * 0.72;
      const yWing = -0.36 * w - 0.14;
      ftf.position.set(side * fx, yWing, zTE);
      wingRootGroup.add(ftf);
    }
  }

  // =========================================================================
  // 5. FOUR CONTOURED TURBOPROP NACELLES, SMOOTH OGIVE SPINNERS & THIN PROPS
  // =========================================================================
  const propellers: { hub: THREE.Group; discMat: THREE.ShaderMaterial; dir: number }[] = [];
  const bladeGeo = createScimitarBladeGeometry();
  const propDiscGeo = new THREE.PlaneGeometry(2.38, 2.38, 1, 1);
  const nacelleGeo = createNacelleCowlingGeometry();
  const intakeInsertGeo = createLoftedPodGeometry(0.44, 0.175, 0.072, 0.072, 18, 24);

  // High-resolution smooth ogive spinner (open back avoids 90-deg normal crease!)
  const spinnerPoints: THREE.Vector2[] = [];
  const spinnerSegs = 28;
  for (let i = 0; i <= spinnerSegs; i++) {
    const t = i / spinnerSegs; // 0 = tip (y=0.58, r=0), 1 = base (y=0, r=0.285)
    const r = 0.285 * Math.pow(Math.sin(t * Math.PI * 0.5), 0.76);
    const y = 0.58 * (1 - t);
    spinnerPoints.push(new THREE.Vector2(r, y));
  }
  const spinnerGeo = new THREE.LatheGeometry(spinnerPoints, 52);
  spinnerGeo.rotateX(Math.PI / 2);
  computeWeldedSmoothNormals(spinnerGeo);

  const engineSpecs = [
    { x: 3.15, y: -0.22, z: -0.05, dir: 1 },
    { x: 6.15, y: -0.36, z: -0.82, dir: -1 },
    { x: -3.15, y: -0.22, z: -0.05, dir: -1 },
    { x: -6.15, y: -0.36, z: -0.82, dir: 1 },
  ];

  const exhaustPlumeMat = createExhaustPlumeMaterial();
  const exhaustPlumeGeo = new THREE.CylinderGeometry(0.135, 0.025, 1.35, 24, 1, true);
  exhaustPlumeGeo.rotateX(Math.PI / 2);

  for (const spec of engineSpecs) {
    const engineGroup = new THREE.Group();
    engineGroup.position.set(spec.x, spec.y, spec.z);
    wingRootGroup.add(engineGroup);

    const nacelle = new THREE.Mesh(nacelleGeo, nacelleMat);
    nacelle.castShadow = true;
    nacelle.receiveShadow = true;
    engineGroup.add(nacelle);

    const intakeMouth = new THREE.Mesh(intakeInsertGeo, darkCompositeMat);
    intakeMouth.position.set(0, -0.37, 0.94);
    engineGroup.add(intakeMouth);

    const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.145, 0.58, 28), exhaustMat);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(0, -0.05, -1.46);
    engineGroup.add(exhaust);

    const exhaustPlume = new THREE.Mesh(exhaustPlumeGeo, exhaustPlumeMat);
    exhaustPlume.position.set(0, -0.05, -2.35);
    exhaustPlume.renderOrder = 4;
    engineGroup.add(exhaustPlume);

    const propHub = new THREE.Group();
    propHub.position.set(0, 0, 1.26);
    engineGroup.add(propHub);

    const spinner = new THREE.Mesh(spinnerGeo, spinnerMat);
    propHub.add(spinner);

    for (let b = 0; b < 6; b++) {
      const bladeWrap = new THREE.Group();
      bladeWrap.rotation.z = (b * Math.PI * 2) / 6;
      const blade = new THREE.Mesh(bladeGeo, propBladeMat);
      blade.castShadow = false;
      blade.renderOrder = 3;
      bladeWrap.add(blade);
      propHub.add(bladeWrap);
    }

    const discMat = createPropMotionDiscMaterial(spec.dir);
    const blurDisc = new THREE.Mesh(propDiscGeo, discMat);
    blurDisc.position.set(0, 0, 1.30);
    blurDisc.renderOrder = 4;
    engineGroup.add(blurDisc);

    propellers.push({ hub: propHub, discMat, dir: spec.dir });
  }

  // =========================================================================
  // 6. AIRFOIL-PROFILED T-TAIL EMPENNAGE
  // =========================================================================
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, 0.96, -7.32);
  exportGroup.add(tailGroup);

  const vStabGeo = createVerticalStabilizerGeometry();
  const vStabMesh = new THREE.Mesh(vStabGeo, tailMat);
  vStabMesh.castShadow = true;
  vStabMesh.receiveShadow = true;
  tailGroup.add(vStabMesh);

  const hStabPort = new THREE.Mesh(createHorizontalStabilizerGeometry(false), wingMat);
  hStabPort.position.set(0, 3.52, -1.25);
  hStabPort.castShadow = true;
  hStabPort.receiveShadow = true;
  tailGroup.add(hStabPort);

  const hStabStarboard = new THREE.Mesh(createHorizontalStabilizerGeometry(true), wingMat);
  hStabStarboard.position.set(0, 3.52, -1.25);
  hStabStarboard.castShadow = true;
  hStabStarboard.receiveShadow = true;
  tailGroup.add(hStabStarboard);

  const bulletGeo = createLoftedPodGeometry(2.35, 0.23, 0.24, 0.19, 36, 40);
  const tailBullet = new THREE.Mesh(bulletGeo, nacelleMat);
  tailBullet.position.set(0, 3.52, -1.92);
  tailGroup.add(tailBullet);

  // =========================================================================
  // 7. RETRACTABLE TRICYCLE LANDING GEAR (Toroidal Aviation Tires & Oleo Struts)
  // =========================================================================
  const createAircraftTireGeometry = (outerR: number, width: number, rimR: number): THREE.BufferGeometry => {
    const profilePts: THREE.Vector2[] = [];
    const halfW = width * 0.5;
    const sidewallSegs = 12;
    // Left sidewall from rim up to tread shoulder
    for (let i = 0; i <= sidewallSegs; i++) {
      const a = (i / sidewallSegs) * (Math.PI * 0.5);
      const r = THREE.MathUtils.lerp(rimR, outerR, Math.sin(a));
      const y = -halfW * THREE.MathUtils.lerp(0.66, 1.0, Math.sin(a * 0.9)) * Math.cos(a * 0.55);
      profilePts.push(new THREE.Vector2(r, y));
    }
    // Gently crowned tread face
    for (let i = 1; i < 6; i++) {
      const t = i / 6;
      const y = THREE.MathUtils.lerp(-halfW * 0.52, halfW * 0.52, t);
      const crown = Math.sin(t * Math.PI) * 0.012;
      profilePts.push(new THREE.Vector2(outerR + crown, y));
    }
    // Right sidewall back to rim
    for (let i = sidewallSegs; i >= 0; i--) {
      const a = (i / sidewallSegs) * (Math.PI * 0.5);
      const r = THREE.MathUtils.lerp(rimR, outerR, Math.sin(a));
      const y = halfW * THREE.MathUtils.lerp(0.66, 1.0, Math.sin(a * 0.9)) * Math.cos(a * 0.55);
      profilePts.push(new THREE.Vector2(r, y));
    }
    const geo = new THREE.LatheGeometry(profilePts, 32);
    geo.rotateZ(Math.PI / 2);
    computeWeldedSmoothNormals(geo);
    return geo;
  };

  const noseGearPivot = new THREE.Group();
  noseGearPivot.position.set(0, -0.82, 5.85);
  exportGroup.add(noseGearPivot);

  const noseStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.052, 0.92, 18), titaniumMat);
  noseStrut.position.set(0, -0.46, 0);
  noseGearPivot.add(noseStrut);

  const nosePiston = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.34, 16), darkCompositeMat);
  nosePiston.position.set(0, -0.74, 0);
  noseGearPivot.add(nosePiston);

  const noseAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.44, 14), titaniumMat);
  noseAxle.rotation.z = Math.PI / 2;
  noseAxle.position.set(0, -0.92, 0);
  noseGearPivot.add(noseAxle);

  const noseWheelGeo = createAircraftTireGeometry(0.23, 0.145, 0.11);
  const noseHubGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.12, 20);
  noseHubGeo.rotateZ(Math.PI / 2);
  for (const wx of [-0.16, 0.16]) {
    const tire = new THREE.Mesh(noseWheelGeo, rubberMat);
    tire.position.set(wx, -0.92, 0);
    tire.castShadow = true;
    noseGearPivot.add(tire);

    const hub = new THREE.Mesh(noseHubGeo, titaniumMat);
    hub.position.set(wx, -0.92, 0);
    noseGearPivot.add(hub);
  }

  const mainGearLeftPivot = new THREE.Group();
  mainGearLeftPivot.position.set(1.18, -0.82, -0.35);
  exportGroup.add(mainGearLeftPivot);

  const mainGearRightPivot = new THREE.Group();
  mainGearRightPivot.position.set(-1.18, -0.82, -0.35);
  exportGroup.add(mainGearRightPivot);

  const mainWheelGeo = createAircraftTireGeometry(0.31, 0.215, 0.145);
  const hubCapGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.17, 22);
  hubCapGeo.rotateZ(Math.PI / 2);

  for (const [pivot, sign] of [
    [mainGearLeftPivot, 1],
    [mainGearRightPivot, -1],
  ] as const) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.9, 18), titaniumMat);
    strut.position.set(sign * 0.14, -0.42, 0);
    strut.rotation.z = sign * 0.16;
    pivot.add(strut);

    const bogieBeam = new THREE.Mesh(
      createLoftedPodGeometry(1.05, 0.055, 0.055, 0.055, 16, 16),
      titaniumMat,
    );
    bogieBeam.position.set(sign * 0.21, -0.86, 0);
    pivot.add(bogieBeam);

    for (const wz of [-0.44, 0.44]) {
      const wheel = new THREE.Mesh(mainWheelGeo, rubberMat);
      wheel.position.set(sign * 0.23, -0.86, wz);
      wheel.castShadow = true;
      pivot.add(wheel);

      const hub = new THREE.Mesh(hubCapGeo, titaniumMat);
      hub.position.set(sign * 0.23, -0.86, wz);
      pivot.add(hub);
    }
  }

  // =========================================================================
  // 8. AVIATION NAVIGATION LIGHTS, ADDITIVE SPRITE HALOS & SPINE BEACON
  // =========================================================================
  const createHaloSprite = (hex: number, scale: number, opacity: number) => {
    const mat = new THREE.SpriteMaterial({
      map: textures.haloGlowMap,
      color: hex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scale, scale, 1);
    sprite.renderOrder = 6;
    return { sprite, mat };
  };

  // Port Wingtip Red Nav Light (+X)
  const portNavMat = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1a1a,
    emissiveIntensity: 3.5,
  });
  const portNavBulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 14, 14), portNavMat);
  portNavBulb.position.set(10.02, 0.92, -0.78);
  exportGroup.add(portNavBulb);

  const portNavHalo = createHaloSprite(0xff2b2b, 0.85, 0.85);
  portNavHalo.sprite.position.copy(portNavBulb.position);
  root.add(portNavHalo.sprite);

  // Starboard Wingtip Green Nav Light (-X)
  const stbdNavMat = new THREE.MeshStandardMaterial({
    color: 0x10b981,
    emissive: 0x10f598,
    emissiveIntensity: 3.5,
  });
  const stbdNavBulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 12), stbdNavMat);
  stbdNavBulb.position.set(-10.02, 0.92, -0.78);
  exportGroup.add(stbdNavBulb);

  const stbdNavHalo = createHaloSprite(0x14f59d, 0.85, 0.85);
  stbdNavHalo.sprite.position.copy(stbdNavBulb.position);
  root.add(stbdNavHalo.sprite);

  // Anti-collision Red Dorsal Spine Beacon (aligned to top of integrated wing-root saddle)
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff1e1e,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.25,
  });
  const dorsalBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), beaconMat);
  dorsalBeacon.scale.set(1, 0.65, 1.3);
  dorsalBeacon.position.set(0, 1.73, 1.95);
  exportGroup.add(dorsalBeacon);

  const dorsalBeaconHalo = createHaloSprite(0xff2020, 1.35, 0.0);
  dorsalBeaconHalo.sprite.position.set(0, 1.79, 1.95);
  root.add(dorsalBeaconHalo.sprite);

  const beaconLight = new THREE.PointLight(0xff1e1e, 0, 8.5, 1.8);
  beaconLight.position.set(0, 1.95, 1.95);
  root.add(beaconLight);

  const ventralBeaconHalo = createHaloSprite(0xff2020, 1.15, 0.0);
  ventralBeaconHalo.sprite.position.set(0, -1.06, 1.2);
  root.add(ventralBeaconHalo.sprite);

  // Wingtip White Strobe Lights with bloom halos
  const strobeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    emissive: 0xffffff,
    emissiveIntensity: 0,
  });
  const portStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), strobeMat);
  portStrobe.position.set(10.48, 1.89, -1.62);
  exportGroup.add(portStrobe);

  const stbdStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), strobeMat);
  stbdStrobe.position.set(-10.48, 1.89, -1.62);
  exportGroup.add(stbdStrobe);

  const portStrobeHalo = createHaloSprite(0xe0f2fe, 1.55, 0.0);
  portStrobeHalo.sprite.position.copy(portStrobe.position);
  root.add(portStrobeHalo.sprite);

  const stbdStrobeHalo = createHaloSprite(0xe0f2fe, 1.55, 0.0);
  stbdStrobeHalo.sprite.position.copy(stbdStrobe.position);
  root.add(stbdStrobeHalo.sprite);

  const strobeLight = new THREE.PointLight(0xdbeafe, 0, 12, 2);
  strobeLight.position.set(0, 2.4, -1.4);
  root.add(strobeLight);

  // Tail White Position Light + Soft Halo aligned cleanly to the T-tail bullet tip
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: 0xe2e8f0,
    emissiveIntensity: 2.8,
  });
  const tailLightMesh = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 10), tailLightMat);
  tailLightMesh.position.set(0, 4.48, -10.35);
  exportGroup.add(tailLightMesh);

  const tailHalo = createHaloSprite(0xf1f5f9, 0.72, 0.75);
  tailHalo.sprite.position.set(0, 4.48, -10.40);
  root.add(tailHalo.sprite);

  // Landing Floodlights + Volumetric Beams
  const landingLampMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe0f2fe,
    emissiveIntensity: 5.0,
  });

  const beamConeGeo = new THREE.ConeGeometry(2.6, 16.5, 28, 1, true);
  beamConeGeo.translate(0, -8.25, 0);
  beamConeGeo.rotateX(-Math.PI / 2);

  const beamConeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uMap: { value: textures.lightConeMap },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = mvPos.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      uniform float uTime;
      uniform float uIntensity;
      uniform sampler2D uMap;

      void main() {
        // Soft Fresnel grazing-angle edge fade so volumetric searchlights have zero hard cone edges
        float viewDot = abs(dot(normalize(vNormal), normalize(-vViewPos)));
        float edgeFade = pow(viewDot, 1.75);
        float axial = texture2D(uMap, vUv).a;
        float dustDrift = 0.84 + 0.16 * sin(vUv.y * 18.0 - uTime * 9.5 + vUv.x * 12.56);

        vec3 col = mix(vec3(0.68, 0.85, 1.0), vec3(0.95, 0.98, 1.0), pow(vUv.y, 2.0));
        float alpha = axial * edgeFade * dustDrift * 0.42 * uIntensity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const landingBeamGroup = new THREE.Group();
  root.add(landingBeamGroup);

  const landingSpotLights: THREE.SpotLight[] = [];

  const lampPodGeo = createLoftedPodGeometry(0.46, 0.115, 0.095, 0.095, 18, 22);

  for (const sx of [1.28, -1.28]) {
    const lampHousing = new THREE.Mesh(lampPodGeo, bellyMat);
    lampHousing.position.set(sx, -0.68, 1.72);
    exportGroup.add(lampHousing);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.082, 14, 14), landingLampMat);
    lamp.position.set(sx, -0.68, 1.90);
    exportGroup.add(lamp);

    const cone = new THREE.Mesh(beamConeGeo, beamConeMat);
    cone.position.set(sx, -0.68, 1.94);
    cone.rotation.x = 0.08;
    cone.renderOrder = 5;
    landingBeamGroup.add(cone);

    const spot = new THREE.SpotLight(0xe0f2fe, 14, 34, Math.PI / 7, 0.65, 1.5);
    spot.position.set(sx, -0.68, 1.98);
    spot.target.position.set(sx * 1.4, -2.5, 22);
    landingBeamGroup.add(spot);
    landingBeamGroup.add(spot.target);
    landingSpotLights.push(spot);
  }

  let gearProgress = 0;
  let rampProgress = 0;
  let lightsProgress = 1;

  const setLivery = (liveryId: LiveryId) => {
    const spec = LIVERY_SPECS[liveryId];
    const maps = textures.getLiveryMaps(spec);

    hullMat.map = maps.fuselageMap;
    hullMat.roughness = spec.roughness;
    hullMat.metalness = spec.metalness;
    hullMat.needsUpdate = true;

    wingMat.map = maps.wingMap;
    wingMat.needsUpdate = true;

    tailMat.map = maps.tailMap;
    tailMat.roughness = spec.roughness;
    tailMat.metalness = spec.metalness;
    tailMat.needsUpdate = true;

    nacelleMat.color.setHex(spec.hullColor);
    nacelleMat.roughness = spec.roughness;
    nacelleMat.metalness = spec.metalness;

    bellyMat.color.setHex(spec.bellyColor);
    bellyMat.roughness = spec.roughness;
    bellyMat.metalness = spec.metalness;
  };

  const update = (elapsed: number, delta: number, state: AircraftSceneState) => {
    const dt = Math.min(delta, 0.05);

    // 1. Spin 4 turboprop propellers + motion-blur disc & turbine exhaust shaders
    const rpmSpeed = (18 + state.enginePower * 22) * dt;
    for (const p of propellers) {
      p.hub.rotation.z += rpmSpeed * p.dir;
      p.discMat.uniforms.uTime.value = elapsed;
      p.discMat.uniforms.uPower.value = state.enginePower;
    }
    exhaustPlumeMat.uniforms.uTime.value = elapsed;
    exhaustPlumeMat.uniforms.uPower.value = state.enginePower;

    // 2. Smooth airborne flight kinematics (cruise AoA trim, gentle bank turn, fluid airflow sway)
    const heave = Math.sin(elapsed * 0.95) * 0.14 + Math.sin(elapsed * 2.15) * 0.03;
    const bankRoll = Math.sin(elapsed * 0.54) * 0.045 + Math.cos(elapsed * 1.45) * 0.010;
    const pitchAoA = 0.022 + Math.cos(elapsed * 0.82) * 0.015 + Math.sin(elapsed * 1.9) * 0.003;
    const yawTrim = Math.sin(elapsed * 0.42) * 0.015;

    root.position.y = heave;
    root.rotation.z = bankRoll;
    root.rotation.x = pitchAoA;
    root.rotation.y = yawTrim;

    // 3. Smooth damped landing gear retraction/extension
    gearProgress = THREE.MathUtils.damp(gearProgress, state.gearDown ? 1 : 0, 4.5, dt);
    noseGearPivot.rotation.x = THREE.MathUtils.lerp(-Math.PI * 0.48, 0, gearProgress);
    noseGearPivot.visible = gearProgress > 0.02;
    mainGearLeftPivot.rotation.z = THREE.MathUtils.lerp(-Math.PI * 0.45, 0, gearProgress);
    mainGearLeftPivot.visible = gearProgress > 0.02;
    mainGearRightPivot.rotation.z = THREE.MathUtils.lerp(Math.PI * 0.45, 0, gearProgress);
    mainGearRightPivot.visible = gearProgress > 0.02;

    // 4. Smooth damped rear cargo ramp deployment
    rampProgress = THREE.MathUtils.damp(rampProgress, state.rampOpen ? 1 : 0, 3.8, dt);
    rampPivot.visible = rampProgress > 0.03;
    rampPivot.rotation.x = THREE.MathUtils.lerp(0.42, -0.45, rampProgress);

    // 5. Volumetric landing floodlights smooth fade & dust drift
    lightsProgress = THREE.MathUtils.damp(lightsProgress, state.landingLights ? 1 : 0, 7.0, dt);
    landingBeamGroup.visible = lightsProgress > 0.02;
    beamConeMat.uniforms.uTime.value = elapsed;
    beamConeMat.uniforms.uIntensity.value = lightsProgress;
    landingLampMat.emissiveIntensity = 0.2 + 4.8 * lightsProgress;
    for (const spot of landingSpotLights) {
      spot.intensity = 16 * lightsProgress;
    }

    // 6. Subtle pulsing red anti-collision beacon + wingtip strobes
    const beaconPulse = Math.pow(Math.max(0, Math.sin(elapsed * 3.8)), 6);
    beaconMat.emissiveIntensity = 0.28 + beaconPulse * 5.2;
    beaconLight.intensity = beaconPulse * 5.2;
    dorsalBeaconHalo.mat.opacity = 0.14 + beaconPulse * 0.84;
    const dScale = 0.72 + beaconPulse * 1.05;
    dorsalBeaconHalo.sprite.scale.set(dScale, dScale, 1);
    ventralBeaconHalo.mat.opacity = 0.10 + beaconPulse * 0.72;
    ventralBeaconHalo.sprite.scale.set(dScale * 0.85, dScale * 0.85, 1);

    const strobeCycle = elapsed % 1.45;
    const isStrobeFlash =
      (strobeCycle > 0.05 && strobeCycle < 0.11) || (strobeCycle > 0.18 && strobeCycle < 0.24);
    strobeMat.emissiveIntensity = isStrobeFlash ? 8.5 : 0.12;
    strobeLight.intensity = isStrobeFlash ? 6.0 : 0;
    portStrobeHalo.mat.opacity = isStrobeFlash ? 0.95 : 0.0;
    stbdStrobeHalo.mat.opacity = isStrobeFlash ? 0.95 : 0.0;
  };

  const getWingtipWorldPositions = (portOut: THREE.Vector3, starboardOut: THREE.Vector3) => {
    portOut.set(10.48, 1.89, -1.62);
    starboardOut.set(-10.48, 1.89, -1.62);
    root.localToWorld(portOut);
    root.localToWorld(starboardOut);
  };

  const dispose = () => {
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
      }
    });
    hullMat.dispose();
    nacelleMat.dispose();
    bellyMat.dispose();
    wingMat.dispose();
    tailMat.dispose();
    spinnerMat.dispose();
    darkCompositeMat.dispose();
    propBladeMat.dispose();
    titaniumMat.dispose();
    exhaustMat.dispose();
    rubberMat.dispose();
    canopyGlassMat.dispose();
    canopyFrameMat.dispose();
    sideWindowGlassMat.dispose();
    cargoCrateMat.dispose();
    for (const p of propellers) {
      p.discMat.dispose();
    }
    portNavMat.dispose();
    portNavHalo.mat.dispose();
    stbdNavMat.dispose();
    stbdNavHalo.mat.dispose();
    beaconMat.dispose();
    dorsalBeaconHalo.mat.dispose();
    ventralBeaconHalo.mat.dispose();
    strobeMat.dispose();
    portStrobeHalo.mat.dispose();
    stbdStrobeHalo.mat.dispose();
    tailLightMat.dispose();
    tailHalo.mat.dispose();
    landingLampMat.dispose();
    beamConeMat.dispose();
    exhaustPlumeMat.dispose();
  };

  return {
    group: root,
    exportGroup,
    setLivery,
    update,
    getWingtipWorldPositions,
    dispose,
  };
}
