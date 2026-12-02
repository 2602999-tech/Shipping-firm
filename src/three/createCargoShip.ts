import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';

export interface CargoShipHandle {
  group: THREE.Group;
  oceanMesh: THREE.Mesh;
  update: (
    elapsed: number,
    delta: number,
    lightningIntensity: number,
    flashDir: THREE.Vector3,
    moonDir: THREE.Vector3,
  ) => void;
  setOceanOpacity: (opacity: number) => void;
  dispose: () => void;
}

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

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

interface ShipStation {
  z: number;
  halfBeamWL: number;
  halfBeamDeck: number;
  keelY: number;
  deckY: number;
  bilgeFullness: number;
}

function evalShipStation(zNorm: number): ShipStation {
  // Sleek Panamax proportions: 32.0 units long (stern -15.6 -> bow +16.4), ~4.16 beam (~7.7:1 L/B ratio)
  const z = THREE.MathUtils.lerp(-15.6, 16.4, zNorm);

  const sternWidth = 0.68 + 0.32 * smootherstep(0.0, 0.22, zNorm);
  const bowPinchWL = 1.0 - Math.pow(smootherstep(0.62, 1.0, zNorm), 1.48);
  const bowPinchDeck = 1.0 - Math.pow(smootherstep(0.70, 1.0, zNorm), 1.88);

  const halfBeamWL = Math.max(0.012, 2.08 * sternWidth * bowPinchWL);

  // Pronounced flared container-ship forecastle bow & wide cruiser transom stern
  const sternDeckFlare = 1.0 + 0.16 * (1.0 - smootherstep(0.0, 0.16, zNorm));
  const bowFlare = 1.0 + 0.38 * smootherstep(0.68, 0.94, zNorm) * (1.0 - smootherstep(0.96, 1.0, zNorm));
  const halfBeamDeck = Math.max(0.022, 2.08 * sternDeckFlare * bowPinchDeck * bowFlare);

  // Keel rises smoothly aft for stern propeller arch and rakes cleanly into the bow stem
  const sternTunnel = smootherstep(0.14, 0.0, zNorm) * 0.88;
  const bowRake = Math.pow(smootherstep(0.92, 1.0, zNorm), 1.7) * 0.92;
  const keelY = -1.24 + sternTunnel + bowRake;

  // Naval sheer curve: slight aft lift, level cargo midbody, commanding sweep up to forecastle
  const sternSheer = Math.pow(1.0 - smootherstep(0.0, 0.20, zNorm), 2.0) * 0.26;
  const bowSheer = Math.pow(smootherstep(0.72, 1.0, zNorm), 1.65) * 0.84;
  const deckY = 1.98 + sternSheer + bowSheer;

  const bilgeFullness =
    0.24 + 0.68 * smootherstep(0.06, 0.28, zNorm) * (1.0 - smootherstep(0.68, 0.96, zNorm));

  return { z, halfBeamWL, halfBeamDeck, keelY, deckY, bilgeFullness };
}

function createLoftedShipHullGeometry(): THREE.BufferGeometry {
  const longSegs = 96;
  const crossSegs = 40;
  const cols = crossSegs + 1;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= longSegs; i++) {
    const zNorm = i / longSegs;
    const st = evalShipStation(zNorm);

    for (let j = 0; j <= crossSegs; j++) {
      const uSigned = (j / crossSegs) * 2 - 1;
      const s = Math.abs(uSigned);
      const sideSign = uSigned >= 0 ? 1 : -1;

      let x = 0;
      let y = st.keelY;

      if (s <= 0.42) {
        const bt = s / 0.42;
        const p = THREE.MathUtils.lerp(1.4, 3.6, st.bilgeFullness);
        const bx = Math.pow(Math.sin(bt * Math.PI * 0.5), 1.0 / p);
        const by = 1.0 - Math.pow(Math.cos(bt * Math.PI * 0.5), 1.0 / (p * 0.75));
        x = sideSign * st.halfBeamWL * bx;
        y = THREE.MathUtils.lerp(st.keelY, 0.0, by);
      } else {
        const ft = (s - 0.42) / 0.58;
        const flareCurve = Math.pow(ft, 1.48);
        x = sideSign * THREE.MathUtils.lerp(st.halfBeamWL, st.halfBeamDeck, flareCurve);
        y = THREE.MathUtils.lerp(0.0, st.deckY, ft);
      }

      const vTex =
        s <= 0.42
          ? THREE.MathUtils.lerp(0.0, 0.34, s / 0.42)
          : THREE.MathUtils.lerp(0.34, 1.0, (s - 0.42) / 0.58);

      positions.push(x, y, st.z);
      uvs.push(zNorm * 3.5, vTex);
    }
  }

  for (let i = 0; i < longSegs; i++) {
    for (let j = 0; j < crossSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);
      indices.push(a, d, c);
      indices.push(a, c, b);
    }
  }

  // Close stern transom cap cleanly
  const sternStart = positions.length / 3;
  const sternSt = evalShipStation(0);
  positions.push(0, (sternSt.keelY + sternSt.deckY) * 0.52, sternSt.z);
  uvs.push(0, 0.65);
  for (let j = 0; j < crossSegs; j++) {
    const a = j;
    const b = j + 1;
    indices.push(sternStart, b, a);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  computeWeldedSmoothNormals(geo);
  return geo;
}

function createShipDeckGeometry(): THREE.BufferGeometry {
  const longSegs = 96;
  const widthSegs = 12;
  const cols = widthSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= longSegs; i++) {
    const zNorm = i / longSegs;
    const st = evalShipStation(zNorm);
    const deckW = Math.max(0.01, st.halfBeamDeck - 0.03);
    for (let j = 0; j <= widthSegs; j++) {
      const u = j / widthSegs;
      const x = THREE.MathUtils.lerp(-deckW, deckW, u);
      const camber = (1.0 - Math.pow(u * 2 - 1, 2)) * 0.055;
      positions.push(x, st.deckY - 0.025 + camber, st.z);
      uvs.push(u, zNorm);
    }
  }

  for (let i = 0; i < longSegs; i++) {
    for (let j = 0; j < widthSegs; j++) {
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

function createGunwaleCoamingGeometry(): THREE.BufferGeometry {
  // Continuous extruded rail cap tracing the sheer perimeter around port -> bow -> starboard
  const pts: THREE.Vector3[] = [];
  const steps = 42;
  for (let i = 0; i <= steps; i++) {
    const zNorm = i / steps;
    const st = evalShipStation(zNorm);
    pts.push(new THREE.Vector3(st.halfBeamDeck - 0.02, st.deckY + 0.05, st.z));
  }
  for (let i = steps - 1; i >= 0; i--) {
    const zNorm = i / steps;
    const st = evalShipStation(zNorm);
    pts.push(new THREE.Vector3(-(st.halfBeamDeck - 0.02), st.deckY + 0.05, st.z));
  }
  const curve = new THREE.CatmullRomCurve3(pts, false);
  const geo = new THREE.TubeGeometry(curve, 140, 0.055, 8, false);
  computeWeldedSmoothNormals(geo);
  return geo;
}

function createBulbousBowGeometry(): THREE.BufferGeometry {
  const segU = 32;
  const segV = 28;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const z = THREE.MathUtils.lerp(14.55, 17.15, u);
    const profile = Math.sin(Math.pow(1.0 - u, 0.72) * Math.PI * 0.90);
    const rx = 0.36 * profile * (1.0 - u * 0.22);
    const ry = 0.48 * profile * (1.0 - u * 0.16);
    const cy = -0.44 + u * 0.14;

    for (let j = 0; j <= segV; j++) {
      const theta = (j / segV) * Math.PI * 2;
      positions.push(Math.cos(theta) * rx, cy + Math.sin(theta) * ry, z);
      uvs.push(j / segV, u);
    }
  }

  const cols = segV + 1;
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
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

function createBeveledContainerGeometry(): THREE.BufferGeometry {
  // Subtle edge bevels so each unit box catches clean rim highlights like steel ISO containers
  const w = 0.94;
  const h = 0.94;
  const shape = new THREE.Shape();
  shape.moveTo(-w * 0.5, -h * 0.5);
  shape.lineTo(w * 0.5, -h * 0.5);
  shape.lineTo(w * 0.5, h * 0.5);
  shape.lineTo(-w * 0.5, h * 0.5);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.94,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 2,
    steps: 1,
  });
  geo.center();
  return geo;
}

function createRakedDeckTierGeometry(
  width: number,
  height: number,
  depthBottom: number,
  depthTop: number,
  bevel = 0.04,
): THREE.BufferGeometry {
  // Extruded sideways profile (along X) with raked forward bulkhead & beveled naval corners
  const halfB = depthBottom * 0.5;
  const halfT = depthTop * 0.5;
  const shape = new THREE.Shape();
  // X in shape maps to Z after rotateY(Math.PI/2), Y maps to vertical Y
  shape.moveTo(-halfB, 0);
  shape.lineTo(halfB, 0);
  shape.lineTo(halfT - 0.14, height); // Slight sleek aft rake on forward facade
  shape.lineTo(-halfB, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    steps: 1,
  });
  geo.translate(0, 0, -(width - bevel * 2) * 0.5);
  geo.rotateY(Math.PI / 2);
  // Note: rotateY(PI/2) sends shape X -> -Z, so flip Z to keep raked face forward (+Z)
  geo.scale(1, 1, -1);
  // Flip triangle winding after negative Z scale
  const idx = geo.getIndex();
  if (idx) {
    const arr = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    idx.needsUpdate = true;
  } else {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1);
      const y1 = pos.getY(i + 1);
      const z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
    pos.needsUpdate = true;
  }
  geo.computeVertexNormals();
  return geo;
}

function createTeardropFunnelGeometry(height: number, chordBot: number, chordTop: number, width: number): THREE.BufferGeometry {
  // Aerodynamic teardrop funnel casing extruded vertically
  const shape = new THREE.Shape();
  const c = chordBot * 0.5;
  const r = width * 0.5;
  shape.moveTo(0, c);
  shape.bezierCurveTo(r, c * 0.85, r * 0.95, -c * 0.35, 0, -c);
  shape.bezierCurveTo(-r * 0.95, -c * 0.35, -r, c * 0.85, 0, c);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
    steps: 10,
  });
  geo.rotateX(-Math.PI / 2);

  // Taper & sweep funnel slightly aft as Y rises
  const pos = geo.attributes.position;
  const scaleFactor = chordTop / chordBot;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp(y / height, 0, 1);
    const s = THREE.MathUtils.lerp(1.0, scaleFactor, t);
    pos.setX(i, pos.getX(i) * s);
    pos.setZ(i, pos.getZ(i) * s - t * 0.32);
  }
  pos.needsUpdate = true;
  computeWeldedSmoothNormals(geo);
  return geo;
}

function createEnclosedLifeboatGeometry(): THREE.BufferGeometry {
  // Sleek orange enclosed free-fall rescue boat (pointed bow, enclosed cabin dome)
  const pts: THREE.Vector2[] = [];
  const segs = 20;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = THREE.MathUtils.lerp(-0.52, 0.56, t);
    const r = Math.sin(Math.pow(t, 0.72) * Math.PI) * 0.19;
    pts.push(new THREE.Vector2(Math.max(0.004, r), z));
  }
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.rotateX(Math.PI / 2);
  geo.scale(0.88, 0.92, 1.0);
  computeWeldedSmoothNormals(geo);
  return geo;
}

// Multi-scale Gerstner wave parameters (3 long ocean swells + 3 shorter wind chop waves)
const GERSTNER_WAVES = [
  { dx: 0.35, dz: 0.936, amp: 0.36, k: 0.14, speed: 1.35, steep: 0.44 },
  { dx: -0.62, dz: 0.785, amp: 0.24, k: 0.22, speed: 1.65, steep: 0.42 },
  { dx: 0.76, dz: 0.650, amp: 0.15, k: 0.34, speed: 2.05, steep: 0.40 },
  { dx: 0.78, dz: -0.625, amp: 0.085, k: 0.68, speed: 2.65, steep: 0.36 },
  { dx: -0.32, dz: -0.947, amp: 0.055, k: 1.15, speed: 3.30, steep: 0.32 },
  { dx: 0.91, dz: 0.415, amp: 0.032, k: 1.85, speed: 4.10, steep: 0.28 },
];

// Long-period swell sampler for massive vessel buoyancy (naturally filters high-freq chop)
function sampleSwellBuoyancyJS(x: number, z: number, time: number): number {
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const w = GERSTNER_WAVES[i];
    const weight = i < 3 ? 1.0 : 0.35;
    const phase = (w.dx * x + w.dz * z) * w.k - time * w.speed;
    y += Math.sin(phase) * w.amp * weight;
  }
  return y;
}

const HULL_WATERLINE_OFFSET = -0.32;

export function createCargoShip(textures: ProceduralTextureSet, isSoftwareGl: boolean): CargoShipHandle {
  void isSoftwareGl;
  const root = new THREE.Group();
  root.name = 'AtlasMaritimeCargoShip';

  const vesselGroup = new THREE.Group();
  vesselGroup.name = 'CargoShipVessel';
  vesselGroup.position.y = HULL_WATERLINE_OFFSET;
  root.add(vesselGroup);

  // =========================================================================
  // 1. LOFTED PANAMAX STEEL HULL, BULBOUS BOW, RUDDER/PROP & FORECASTLE
  // =========================================================================
  const hullMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.shipHullMap,
    bumpMap: textures.shipHullBump,
    bumpScale: 0.014,
    roughnessMap: textures.shipHullRoughness,
    roughness: 1.0,
    metalness: 0.26,
    clearcoat: 0.42,
    clearcoatRoughness: 0.24,
    envMapIntensity: 1.35,
    flatShading: false,
  });

  const hullMesh = new THREE.Mesh(createLoftedShipHullGeometry(), hullMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  vesselGroup.add(hullMesh);

  const antifoulMat = new THREE.MeshPhysicalMaterial({
    color: 0x6e1f1d,
    roughness: 0.36,
    metalness: 0.16,
    clearcoat: 0.48,
    clearcoatRoughness: 0.18,
    flatShading: false,
  });
  const bulbousBow = new THREE.Mesh(createBulbousBowGeometry(), antifoulMat);
  bulbousBow.castShadow = true;
  bulbousBow.receiveShadow = true;
  vesselGroup.add(bulbousBow);

  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.shipDeckMap,
    roughness: 0.62,
    metalness: 0.22,
  });
  const deckMesh = new THREE.Mesh(createShipDeckGeometry(), deckMat);
  deckMesh.receiveShadow = true;
  vesselGroup.add(deckMesh);

  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x19212c,
    roughness: 0.42,
    metalness: 0.68,
  });
  const brassSteelMat = new THREE.MeshStandardMaterial({
    color: 0x9aa6b5,
    roughness: 0.24,
    metalness: 0.86,
    envMapIntensity: 1.55,
  });
  const bronzePropMat = new THREE.MeshPhysicalMaterial({
    color: 0xb68a46,
    roughness: 0.24,
    metalness: 0.90,
    clearcoat: 0.3,
    envMapIntensity: 1.6,
  });
  const whiteEnamelMat = new THREE.MeshPhysicalMaterial({
    color: 0xdce4ed,
    roughness: 0.30,
    metalness: 0.12,
    clearcoat: 0.52,
    clearcoatRoughness: 0.15,
    envMapIntensity: 1.4,
  });
  const fleetNavyMat = new THREE.MeshPhysicalMaterial({
    color: 0x1c2738,
    roughness: 0.35,
    metalness: 0.24,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
  });
  const safetyAmberMat = new THREE.MeshPhysicalMaterial({
    color: 0xe67e22,
    roughness: 0.32,
    metalness: 0.16,
    clearcoat: 0.62,
    clearcoatRoughness: 0.15,
  });

  // Continuous gunwale sheer coaming rail wrapping port -> bow -> starboard
  const gunwaleCoaming = new THREE.Mesh(createGunwaleCoamingGeometry(), fleetNavyMat);
  gunwaleCoaming.castShadow = true;
  vesselGroup.add(gunwaleCoaming);

  // V-shaped beveled forecastle breakwater wave-deflector shield
  const bwShape = new THREE.Shape();
  bwShape.moveTo(-1.35, 11.45);
  bwShape.lineTo(0, 12.65);
  bwShape.lineTo(1.35, 11.45);
  bwShape.lineTo(1.22, 11.32);
  bwShape.lineTo(0, 12.44);
  bwShape.lineTo(-1.22, 11.32);
  bwShape.closePath();
  const bwGeo = new THREE.ExtrudeGeometry(bwShape, {
    depth: 0.44,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  bwGeo.rotateX(-Math.PI / 2);
  const breakwater = new THREE.Mesh(bwGeo, fleetNavyMat);
  breakwater.position.set(0, 2.24, 0);
  breakwater.castShadow = true;
  vesselGroup.add(breakwater);

  // Twin recessed hawsepipe pockets & sculpted anchor flukes on flared bow cheeks
  const hawseCollarGeo = new THREE.CylinderGeometry(0.14, 0.16, 0.12, 16);
  hawseCollarGeo.rotateZ(Math.PI / 2);
  const anchorCrownGeo = new THREE.BoxGeometry(0.11, 0.44, 0.24);
  const anchorFlukeGeo = new THREE.BoxGeometry(0.13, 0.26, 0.08);
  for (const side of [1, -1]) {
    const anchorGrp = new THREE.Group();
    anchorGrp.position.set(side * 1.04, 1.56, 14.35);
    anchorGrp.rotation.y = side * 0.46;
    anchorGrp.rotation.z = -side * 0.18;
    vesselGroup.add(anchorGrp);

    const collar = new THREE.Mesh(hawseCollarGeo, darkSteelMat);
    anchorGrp.add(collar);

    const crown = new THREE.Mesh(anchorCrownGeo, darkSteelMat);
    crown.position.set(side * 0.05, -0.14, 0);
    anchorGrp.add(crown);

    for (const fz of [-0.09, 0.09]) {
      const fluke = new THREE.Mesh(anchorFlukeGeo, darkSteelMat);
      fluke.position.set(side * 0.06, -0.25, fz);
      fluke.rotation.x = fz > 0 ? 0.25 : -0.25;
      anchorGrp.add(fluke);
    }
  }

  // Forecastle anchor windlass winch drums & slender forward jackstaff mast
  const winchDrumGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.56, 16);
  winchDrumGeo.rotateZ(Math.PI / 2);
  for (const wx of [-0.42, 0.42]) {
    const winch = new THREE.Mesh(winchDrumGeo, darkSteelMat);
    winch.position.set(wx, 2.58, 13.45);
    vesselGroup.add(winch);
  }
  const foreMast = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.068, 2.35, 12), whiteEnamelMat);
  foreMast.position.set(0, 3.68, 14.85);
  foreMast.rotation.x = 0.06;
  vesselGroup.add(foreMast);
  const foreYard = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.72, 8), whiteEnamelMat);
  foreYard.rotation.z = Math.PI / 2;
  foreYard.position.set(0, 4.45, 14.90);
  vesselGroup.add(foreYard);

  // Stern Rudder & 5-Blade Naval Bronze Propeller tucked in stern tunnel
  const rudderBlade = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.92, 0.62), antifoulMat);
  rudderBlade.position.set(0, -0.58, -14.82);
  vesselGroup.add(rudderBlade);

  const shipPropHub = new THREE.Group();
  shipPropHub.position.set(0, -0.58, -14.22);
  vesselGroup.add(shipPropHub);
  const propBoss = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.36, 16), bronzePropMat);
  propBoss.rotation.x = -Math.PI / 2;
  shipPropHub.add(propBoss);
  const shipPropBladeGeo = new THREE.BoxGeometry(0.12, 0.42, 0.03);
  for (let b = 0; b < 5; b++) {
    const bw = new THREE.Group();
    bw.rotation.z = (b * Math.PI * 2) / 5;
    const blade = new THREE.Mesh(shipPropBladeGeo, bronzePropMat);
    blade.position.y = 0.22;
    blade.rotation.y = 0.38;
    bw.add(blade);
    shipPropHub.add(bw);
  }

  // Mooring bollards along forecastle & stern mooring deck
  const bollardGeo = new THREE.CylinderGeometry(0.052, 0.062, 0.22, 10);
  for (const [bx, by, bz] of [
    [0.88, 2.66, 13.75],
    [-0.88, 2.66, 13.75],
    [1.18, 2.30, -14.65],
    [-1.18, 2.30, -14.65],
  ]) {
    const bollard = new THREE.Mesh(bollardGeo, brassSteelMat);
    bollard.position.set(bx, by, bz);
    vesselGroup.add(bollard);
  }

  // Metallic deck railings (stanchions + twin top/mid safety rails) along forecastle & stern decks
  const stanchionGeo = new THREE.CylinderGeometry(0.016, 0.018, 0.28, 6);
  const addDeckRailingSegment = (pts: THREE.Vector3[]) => {
    for (let i = 0; i < pts.length; i++) {
      const st = new THREE.Mesh(stanchionGeo, brassSteelMat);
      st.position.set(pts[i].x, pts[i].y + 0.14, pts[i].z);
      vesselGroup.add(st);
    }
    for (const railOffset of [0.14, 0.27]) {
      const railPts = pts.map((p) => new THREE.Vector3(p.x, p.y + railOffset, p.z));
      const curve = new THREE.CatmullRomCurve3(railPts, false);
      const railGeo = new THREE.TubeGeometry(curve, Math.max(8, pts.length * 4), 0.013, 6, false);
      vesselGroup.add(new THREE.Mesh(railGeo, brassSteelMat));
    }
  };
  const bowRailPort: THREE.Vector3[] = [];
  const bowRailStbd: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const zNorm = THREE.MathUtils.lerp(0.84, 0.995, i / 10);
    const st = evalShipStation(zNorm);
    const rx = Math.max(0.05, st.halfBeamDeck - 0.06);
    bowRailPort.push(new THREE.Vector3(rx, st.deckY + 0.04, st.z));
    bowRailStbd.push(new THREE.Vector3(-rx, st.deckY + 0.04, st.z));
  }
  addDeckRailingSegment(bowRailPort);
  addDeckRailingSegment(bowRailStbd);

  const sternRailPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const zNorm = i <= 2 ? THREE.MathUtils.lerp(0.08, 0.005, i / 2) : i >= 6 ? THREE.MathUtils.lerp(0.005, 0.08, (i - 6) / 2) : 0.005;
    const st = evalShipStation(zNorm);
    const xSide = THREE.MathUtils.lerp(st.halfBeamDeck - 0.08, -(st.halfBeamDeck - 0.08), t);
    sternRailPts.push(new THREE.Vector3(xSide, st.deckY + 0.04, st.z + (i >= 2 && i <= 6 ? 0.05 : 0)));
  }
  addDeckRailingSegment(sternRailPts);

  // Raised cargo hatch coamings across 4 container bays
  const coamingGeo = new THREE.BoxGeometry(3.48, 0.24, 4.15);
  for (const bz of [8.6, 3.8, -1.0, -5.8]) {
    const coaming = new THREE.Mesh(coamingGeo, darkSteelMat);
    coaming.position.set(0, 2.08, bz);
    coaming.receiveShadow = true;
    vesselGroup.add(coaming);
  }

  // Structural Steel Lashing Bridges (iconic vertical container-ship catwalks between bays)
  const lashingColGeo = new THREE.BoxGeometry(0.08, 1.32, 0.14);
  const lashingDeckGeo = new THREE.BoxGeometry(3.52, 0.06, 0.26);
  const lashingRailGeo = new THREE.BoxGeometry(3.52, 0.03, 0.03);
  for (const lz of [6.2, 1.4, -3.4]) {
    const lbGroup = new THREE.Group();
    lbGroup.position.set(0, 2.15, lz);
    vesselGroup.add(lbGroup);

    for (const lx of [-1.70, -0.85, 0, 0.85, 1.70]) {
      const col = new THREE.Mesh(lashingColGeo, darkSteelMat);
      col.position.set(lx, 0.66, 0);
      lbGroup.add(col);
    }
    for (const ly of [0.65, 1.28]) {
      const catwalk = new THREE.Mesh(lashingDeckGeo, darkSteelMat);
      catwalk.position.set(0, ly, 0);
      lbGroup.add(catwalk);

      const rail = new THREE.Mesh(lashingRailGeo, brassSteelMat);
      rail.position.set(0, ly + 0.18, 0.12);
      lbGroup.add(rail);
    }
  }

  // =========================================================================
  // 2. INSTANCED BEVELED CORRUGATED INTERMODAL CONTAINERS (110+ UNITS)
  // =========================================================================
  const containerPalette = [
    new THREE.Color(0x9b2c2c), // Maritime oxide rust-red
    new THREE.Color(0x1e4d78), // Deep ocean cobalt blue
    new THREE.Color(0x1f625d), // Freight teal green
    new THREE.Color(0xc96a1b), // Industrial freight amber
    new THREE.Color(0x3a4759), // Slate gunmetal grey
    new THREE.Color(0xc4cdd8), // Refrigerated container off-white
    new THREE.Color(0x284366), // Navy line blue
    new THREE.Color(0x7c3f23), // Burnt terracotta
  ];

  interface ContainerTransform {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    colorIdx: number;
  }

  const containers: ContainerTransform[] = [];
  const bayCentersZ = [9.7, 7.4, 5.0, 2.6, 0.2, -2.2, -4.6, -6.9];
  const colOffsetsX = [-1.30, -0.44, 0.44, 1.30];
  const maxTierByBay = [2, 3, 4, 4, 4, 4, 3, 3];

  for (let b = 0; b < bayCentersZ.length; b++) {
    const bz = bayCentersZ[b];
    const maxTier = maxTierByBay[b];
    for (let c = 0; c < colOffsetsX.length; c++) {
      if (b === 0 && (c === 0 || c === 3)) continue;
      const seed = ((b * 13 + c * 7) * 2654435761) >>> 0;
      const tierCount = Math.max(1, maxTier - (seed % 3 === 0 && (c === 0 || c === 3) ? 1 : 0));
      for (let t = 0; t < tierCount; t++) {
        containers.push({
          x: colOffsetsX[c],
          y: 2.40 + t * 0.43,
          z: bz,
          sx: 0.80,
          sy: 0.40,
          sz: 2.02,
          colorIdx: (b * 5 + c * 3 + t * 7 + (seed % 5)) % containerPalette.length,
        });
      }
    }
  }

  const containerGeo = createBeveledContainerGeometry();
  const containerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.containerCorrugatedMap,
    normalMap: textures.containerNormalMap,
    normalScale: new THREE.Vector2(0.88, 0.88),
    roughnessMap: textures.containerRoughnessMap,
    metalness: 0.45,
    roughness: 0.55,
    envMapIntensity: 1.35,
  });

  const containerMesh = new THREE.InstancedMesh(containerGeo, containerMat, containers.length);
  containerMesh.castShadow = true;
  containerMesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const aoColor = new THREE.Color();
  for (let i = 0; i < containers.length; i++) {
    const ct = containers[i];
    dummy.position.set(ct.x, ct.y, ct.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(ct.sx, ct.sy, ct.sz);
    dummy.updateMatrix();
    containerMesh.setMatrixAt(i, dummy.matrix);

    // Subtle ambient-occlusion darkening between tightly stacked inner/lower container rows
    const tierNorm = THREE.MathUtils.clamp((ct.y - 2.40) / 1.29, 0, 1);
    const isInnerCol = Math.abs(ct.x) < 0.8;
    const aoFactor = (0.74 + tierNorm * 0.26) * (isInnerCol && tierNorm < 0.8 ? 0.88 : 1.0);
    aoColor.copy(containerPalette[ct.colorIdx]).multiplyScalar(aoFactor);
    containerMesh.setColorAt(i, aoColor);
  }
  containerMesh.instanceMatrix.needsUpdate = true;
  if (containerMesh.instanceColor) containerMesh.instanceColor.needsUpdate = true;
  containerMesh.computeBoundingSphere();
  vesselGroup.add(containerMesh);

  // =========================================================================
  // 3. THREE ARTICULATED HYDRAULIC SHIPBOARD DECK CRANES
  // =========================================================================
  const craneColGeo = new THREE.CylinderGeometry(0.18, 0.26, 2.05, 18);
  const craneBaseFlangeGeo = new THREE.CylinderGeometry(0.32, 0.36, 0.18, 18);
  const cranePlatformGeo = new THREE.CylinderGeometry(0.30, 0.30, 0.08, 16);
  const craneHouseGeo = createRakedDeckTierGeometry(0.48, 0.50, 0.72, 0.56, 0.03);
  const craneCabGeo = new THREE.BoxGeometry(0.24, 0.34, 0.34);
  const craneBoomGeo = new THREE.CylinderGeometry(0.065, 0.115, 3.35, 8);
  craneBoomGeo.rotateX(Math.PI / 2);
  const hydroPistonGeo = new THREE.CylinderGeometry(0.032, 0.042, 1.35, 10);
  const craneGantryGeo = new THREE.BoxGeometry(0.18, 0.42, 0.10);

  for (const [cz, slewY] of [
    [6.2, 0.0],
    [1.4, 0.0],
    [-3.4, 0.0],
  ] as const) {
    const craneGroup = new THREE.Group();
    craneGroup.position.set(0, 2.0, cz);
    craneGroup.rotation.y = slewY;
    vesselGroup.add(craneGroup);

    const flange = new THREE.Mesh(craneBaseFlangeGeo, darkSteelMat);
    flange.position.set(0, 0.09, 0);
    craneGroup.add(flange);

    const pedestal = new THREE.Mesh(craneColGeo, whiteEnamelMat);
    pedestal.position.set(0, 1.02, 0);
    pedestal.castShadow = true;
    craneGroup.add(pedestal);

    const ringPlatform = new THREE.Mesh(cranePlatformGeo, darkSteelMat);
    ringPlatform.position.set(0, 1.98, 0);
    craneGroup.add(ringPlatform);

    const house = new THREE.Mesh(craneHouseGeo, safetyAmberMat);
    house.position.set(0, 2.02, -0.05);
    house.castShadow = true;
    craneGroup.add(house);

    const gantryHead = new THREE.Mesh(craneGantryGeo, safetyAmberMat);
    gantryHead.position.set(0, 2.66, -0.18);
    craneGroup.add(gantryHead);

    const operatorCab = new THREE.Mesh(craneCabGeo, whiteEnamelMat);
    operatorCab.position.set(0.32, 2.26, 0.14);
    craneGroup.add(operatorCab);

    const boom = new THREE.Mesh(craneBoomGeo, safetyAmberMat);
    boom.position.set(0, 2.78, 1.56);
    boom.rotation.x = -0.35;
    boom.castShadow = true;
    craneGroup.add(boom);

    const ram = new THREE.Mesh(hydroPistonGeo, brassSteelMat);
    ram.position.set(0, 2.48, 0.58);
    ram.rotation.x = 0.85;
    craneGroup.add(ram);

    const sheave = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.18, 14), brassSteelMat);
    sheave.rotation.z = Math.PI / 2;
    sheave.position.set(0, 3.36, 3.12);
    craneGroup.add(sheave);

    const hoistWire = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.05, 8), brassSteelMat);
    hoistWire.position.set(0, 2.82, 3.12);
    craneGroup.add(hoistWire);

    const hookBlock = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.14), safetyAmberMat);
    hookBlock.position.set(0, 2.26, 3.12);
    craneGroup.add(hookBlock);
  }

  // =========================================================================
  // 4. SCULPTED MULTI-TIER AFT SUPERSTRUCTURE, WINGED BRIDGE & TEARDROP FUNNEL
  // =========================================================================
  const superGroup = new THREE.Group();
  superGroup.position.set(0, 2.02, -11.35);
  vesselGroup.add(superGroup);

  const deckTiers = [
    { w: 3.62, h: 0.72, db: 3.45, dt: 3.18, y: 0.0, z: 0.0 },
    { w: 3.40, h: 0.68, db: 2.98, dt: 2.74, y: 0.72, z: -0.05 },
    { w: 3.14, h: 0.66, db: 2.52, dt: 2.32, y: 1.40, z: -0.08 },
    { w: 2.88, h: 0.64, db: 2.12, dt: 1.96, y: 2.06, z: -0.05 },
  ];
  for (const tier of deckTiers) {
    const geo = createRakedDeckTierGeometry(tier.w, tier.h, tier.db, tier.dt, 0.045);
    const block = new THREE.Mesh(geo, whiteEnamelMat);
    block.position.set(0, tier.y, tier.z);
    block.castShadow = true;
    block.receiveShadow = true;
    superGroup.add(block);
  }

  // Aft tier balcony railings & exterior diagonal companionway stairs
  const balconyRailMat = brassSteelMat;
  for (const [rw, ry, rz] of [
    [3.52, 0.88, -1.68],
    [3.30, 1.56, -1.50],
    [3.04, 2.22, -1.32],
  ]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.035, 0.035), balconyRailMat);
    rail.position.set(0, ry, rz);
    superGroup.add(rail);
  }
  const stairGeo = new THREE.BoxGeometry(0.24, 0.06, 1.05);
  for (const side of [1, -1]) {
    const stair1 = new THREE.Mesh(stairGeo, darkSteelMat);
    stair1.position.set(side * 1.48, 1.08, -1.35);
    stair1.rotation.x = 0.65;
    superGroup.add(stair1);

    const stair2 = new THREE.Mesh(stairGeo, darkSteelMat);
    stair2.position.set(side * 1.36, 1.74, -1.18);
    stair2.rotation.x = 0.65;
    superGroup.add(stair2);
  }

  // Warm-lit cabin windows & brass-rimmed superstructure portholes on ALL sides
  const bridgeGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x070b12,
    emissive: 0xffcb80,
    emissiveMap: textures.bridgeWindowGlowMap,
    emissiveIntensity: 1.35,
    roughness: 0.04,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    ior: 1.5,
    envMapIntensity: 2.15,
  });

  // Individual framed cabin windows along forward face & port/starboard flanks
  const winPaneGeo = new THREE.BoxGeometry(0.22, 0.17, 0.04);
  const winFrameGeo = new THREE.BoxGeometry(0.26, 0.21, 0.025);
  const portholeRingGeo = new THREE.TorusGeometry(0.068, 0.014, 8, 16);
  const portholePaneGeo = new THREE.CircleGeometry(0.062, 16);
  for (const [ty, fwdZ, sideHalfW, countX] of [
    [0.98, 1.34, 1.71, 6],
    [1.65, 1.11, 1.58, 5],
    [2.30, 0.94, 1.45, 5],
  ] as const) {
    // Forward windows
    for (let k = 0; k < countX; k++) {
      const wx = ((k / (countX - 1)) - 0.5) * (sideHalfW * 1.55);
      const fr = new THREE.Mesh(winFrameGeo, darkSteelMat);
      fr.position.set(wx, ty, fwdZ);
      superGroup.add(fr);
      const gl = new THREE.Mesh(winPaneGeo, bridgeGlassMat);
      gl.position.set(wx, ty, fwdZ + 0.008);
      superGroup.add(gl);
    }
    // Port & Starboard flank cabin windows + aft portholes
    for (const side of [1, -1]) {
      for (const wz of [-0.55, 0.05, 0.65]) {
        const fr = new THREE.Mesh(winFrameGeo, darkSteelMat);
        fr.rotation.y = Math.PI / 2;
        fr.position.set(side * sideHalfW, ty, wz);
        superGroup.add(fr);
        const gl = new THREE.Mesh(winPaneGeo, bridgeGlassMat);
        gl.rotation.y = Math.PI / 2;
        gl.position.set(side * (sideHalfW + 0.008), ty, wz);
        superGroup.add(gl);
      }
      const pRing = new THREE.Mesh(portholeRingGeo, brassSteelMat);
      pRing.rotation.y = (side * Math.PI) / 2;
      pRing.position.set(side * (sideHalfW + 0.01), ty, -1.04);
      superGroup.add(pRing);
      const pPane = new THREE.Mesh(portholePaneGeo, bridgeGlassMat);
      pPane.rotation.y = (side * Math.PI) / 2;
      pPane.position.set(side * (sideHalfW + 0.012), ty, -1.04);
      superGroup.add(pPane);
    }
  }
  // Lower deck tier circular portholes along superstructure flanks & stern
  for (const side of [1, -1]) {
    for (const wz of [-1.25, -0.70, -0.15, 0.40, 0.95]) {
      const pRing = new THREE.Mesh(portholeRingGeo, brassSteelMat);
      pRing.rotation.y = (side * Math.PI) / 2;
      pRing.position.set(side * 1.80, 0.36, wz);
      superGroup.add(pRing);
      const pPane = new THREE.Mesh(portholePaneGeo, bridgeGlassMat);
      pPane.rotation.y = (side * Math.PI) / 2;
      pPane.position.set(side * 1.802, 0.36, wz);
      superGroup.add(pPane);
    }
  }

  // Swept Navigation Wheelhouse, Sun-Visor Brow & Cantilevered Bridge Wings with Structural Struts
  const bridgeHouseGeo = createRakedDeckTierGeometry(3.08, 0.70, 1.66, 1.78, 0.04);
  const bridgeHousing = new THREE.Mesh(bridgeHouseGeo, whiteEnamelMat);
  bridgeHousing.position.set(0, 2.70, 0.10);
  bridgeHousing.castShadow = true;
  superGroup.add(bridgeHousing);

  // Beveled bridge roof & forward sun-visor overhang
  const bridgeRoofGeo = createRakedDeckTierGeometry(3.38, 0.14, 1.88, 2.02, 0.03);
  const bridgeRoof = new THREE.Mesh(bridgeRoofGeo, whiteEnamelMat);
  bridgeRoof.position.set(0, 3.38, 0.14);
  bridgeRoof.castShadow = true;
  superGroup.add(bridgeRoof);

  // Tapered bridge wings + angled structural under-brackets
  const bridgeWings = new THREE.Mesh(
    createRakedDeckTierGeometry(5.32, 0.34, 0.62, 0.68, 0.035),
    whiteEnamelMat,
  );
  bridgeWings.position.set(0, 2.86, 0.42);
  bridgeWings.castShadow = true;
  superGroup.add(bridgeWings);

  const wingStrutGeo = new THREE.BoxGeometry(0.08, 0.85, 0.16);
  for (const side of [1, -1]) {
    const strut = new THREE.Mesh(wingStrutGeo, whiteEnamelMat);
    strut.position.set(side * 1.98, 2.55, 0.42);
    strut.rotation.z = -side * 0.72;
    superGroup.add(strut);

    // Bridge-wing control console cab
    const wingCab = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.28, 0.56), whiteEnamelMat);
    wingCab.position.set(side * 2.46, 3.06, 0.44);
    superGroup.add(wingCab);
  }

  // Panoramic wrap-around wheelhouse windshield + dark mullions
  const frontBridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.34, 0.08), bridgeGlassMat);
  frontBridgeGlass.position.set(0, 3.08, 0.96);
  frontBridgeGlass.rotation.x = -0.14;
  superGroup.add(frontBridgeGlass);

  const mullionGeo = new THREE.BoxGeometry(0.042, 0.36, 0.11);
  for (let mx = -1.2; mx <= 1.21; mx += 0.48) {
    const mullion = new THREE.Mesh(mullionGeo, darkSteelMat);
    mullion.position.set(mx, 3.08, 0.96);
    mullion.rotation.x = -0.14;
    superGroup.add(mullion);
  }
  for (const side of [1, -1]) {
    const sideBridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.82), bridgeGlassMat);
    sideBridgeGlass.position.set(side * 1.54, 3.08, 0.44);
    superGroup.add(sideBridgeGlass);
  }

  // Enclosed Orange Rescue Lifeboats in Slanted Davit Cradles + Inflatable Life-raft Canisters
  const lifeboatGeo = createEnclosedLifeboatGeometry();
  const davitArmGeo = new THREE.BoxGeometry(0.06, 0.62, 0.08);
  const canisterGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.24, 12);
  canisterGeo.rotateZ(Math.PI / 2);
  for (const side of [1, -1]) {
    const boat = new THREE.Mesh(lifeboatGeo, safetyAmberMat);
    boat.position.set(side * 1.88, 1.05, -0.58);
    boat.castShadow = true;
    superGroup.add(boat);

    for (const dz of [-0.32, -0.84]) {
      const arm = new THREE.Mesh(davitArmGeo, whiteEnamelMat);
      arm.position.set(side * 1.72, 1.02, dz);
      arm.rotation.z = -side * 0.42;
      superGroup.add(arm);
    }

    for (const cz of [0.15, 0.45]) {
      const raft = new THREE.Mesh(canisterGeo, whiteEnamelMat);
      raft.position.set(side * 1.66, 1.52, cz);
      superGroup.add(raft);
    }
  }

  // Sculpted Aerodynamic Teardrop Exhaust Funnel + Twin Exhaust Uptakes + Diesel Plume
  const funnelGroup = new THREE.Group();
  funnelGroup.position.set(0, 1.48, -2.08);
  superGroup.add(funnelGroup);

  const funnelBodyGeo = createTeardropFunnelGeometry(1.92, 1.38, 1.06, 0.88);
  const funnelBody = new THREE.Mesh(funnelBodyGeo, fleetNavyMat);
  funnelBody.castShadow = true;
  funnelGroup.add(funnelBody);

  const funnelBandGeo = createTeardropFunnelGeometry(0.32, 1.24, 1.18, 0.91);
  const funnelBand = new THREE.Mesh(funnelBandGeo, safetyAmberMat);
  funnelBand.position.set(0, 0.88, -0.14);
  funnelGroup.add(funnelBand);

  const funnelCapGeo = createTeardropFunnelGeometry(0.24, 1.08, 1.00, 0.88);
  const funnelCap = new THREE.Mesh(funnelCapGeo, darkSteelMat);
  funnelCap.position.set(0, 1.88, -0.32);
  funnelGroup.add(funnelCap);

  // Twin brushed stainless exhaust uptake pipes
  const uptakeGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.42, 16);
  for (const ux of [-0.15, 0.15]) {
    const pipe = new THREE.Mesh(uptakeGeo, brassSteelMat);
    pipe.position.set(ux, 2.16, -0.36);
    pipe.rotation.x = -0.14;
    funnelGroup.add(pipe);
  }

  const funnelSmokeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      uniform float uTime;

      void main() {
        vUv = uv;
        vec3 pos = position;
        float h = uv.y;
        pos.z -= h * h * 4.2;
        pos.x += sin(uTime * 2.4 + h * 5.0) * 0.35 * h;
        pos.y += cos(uTime * 1.9 + h * 4.5) * 0.14 * h;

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

      void main() {
        float h = vUv.y;
        float fresnel = pow(abs(dot(normalize(vNormal), normalize(-vViewPos))), 1.35);
        float billow = 0.65 + 0.35 * sin(h * 12.0 - uTime * 4.2 + vUv.x * 12.56);
        float alpha = smoothstep(0.0, 0.16, h) * pow(1.0 - h, 1.45) * fresnel * billow * 0.26;
        if (alpha < 0.005) discard;
        vec3 col = mix(vec3(0.18, 0.23, 0.32), vec3(0.38, 0.46, 0.58), h);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const smokeGeo = new THREE.CylinderGeometry(1.18, 0.24, 4.8, 20, 16, true);
  smokeGeo.translate(0, 2.4, 0);
  const smokeMesh = new THREE.Mesh(smokeGeo, funnelSmokeMat);
  smokeMesh.position.set(0, 2.18, -0.38);
  smokeMesh.renderOrder = 4;
  funnelGroup.add(smokeMesh);

  // =========================================================================
  // 5. RADAR MAST, SATCOM RADOMES, SPINNING SCANNERS & NAV / DECK LIGHTS
  // =========================================================================
  const mastBase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.16, 2.15, 14), whiteEnamelMat);
  mastBase.position.set(0, 4.55, -0.10);
  superGroup.add(mastBase);

  const mastCrossarm = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.06, 0.08), whiteEnamelMat);
  mastCrossarm.position.set(0, 4.68, -0.04);
  superGroup.add(mastCrossarm);

  // Twin Satcom VSAT spherical radomes on bridge roof pedestals
  const radomePedGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.24, 12);
  const radomeSphereGeo = new THREE.SphereGeometry(0.24, 18, 16);
  for (const rx of [-1.05, 1.05]) {
    const ped = new THREE.Mesh(radomePedGeo, whiteEnamelMat);
    ped.position.set(rx, 3.60, -0.25);
    superGroup.add(ped);
    const dome = new THREE.Mesh(radomeSphereGeo, whiteEnamelMat);
    dome.position.set(rx, 3.86, -0.25);
    superGroup.add(dome);
  }

  const radarBarMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.3, metalness: 0.4 });
  const radarScannerTop = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.07, 0.12), radarBarMat);
  radarScannerTop.position.set(0, 5.25, -0.10);
  superGroup.add(radarScannerTop);

  const radarScannerMid = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.10), radarBarMat);
  radarScannerMid.position.set(0, 4.72, 0.14);
  superGroup.add(radarScannerMid);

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

  // Port Bridge Wing Red Light (+X) in wing-box housing
  const portNavMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1e1e, emissiveIntensity: 3.4 });
  const portBulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), portNavMat);
  portBulb.position.set(2.72, 3.16, 0.46);
  superGroup.add(portBulb);
  const portHalo = createHaloSprite(0xff2b2b, 0.95, 0.85);
  portHalo.sprite.position.copy(portBulb.position);
  superGroup.add(portHalo.sprite);

  // Starboard Bridge Wing Green Light (-X)
  const stbdNavMat = new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10f598, emissiveIntensity: 3.4 });
  const stbdBulb = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 12), stbdNavMat);
  stbdBulb.position.set(-2.72, 3.16, 0.46);
  superGroup.add(stbdBulb);
  const stbdHalo = createHaloSprite(0x14f59d, 0.95, 0.85);
  stbdHalo.sprite.position.copy(stbdBulb.position);
  superGroup.add(stbdHalo.sprite);

  // Foremast & Mainmast White Steaming Lights + Pulsing Mast Obstruction Red Beacon
  const whiteNavMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe2e8f0, emissiveIntensity: 3.2 });
  const mastWhiteBulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 12), whiteNavMat);
  mastWhiteBulb.position.set(0, 4.92, 0.10);
  superGroup.add(mastWhiteBulb);
  const mastWhiteHalo = createHaloSprite(0xf1f5f9, 1.05, 0.85);
  mastWhiteHalo.sprite.position.copy(mastWhiteBulb.position);
  superGroup.add(mastWhiteHalo.sprite);

  const foreWhiteBulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 12), whiteNavMat);
  foreWhiteBulb.position.set(0, 4.86, 14.94);
  vesselGroup.add(foreWhiteBulb);
  const foreWhiteHalo = createHaloSprite(0xf1f5f9, 0.90, 0.85);
  foreWhiteHalo.sprite.position.copy(foreWhiteBulb.position);
  vesselGroup.add(foreWhiteHalo.sprite);

  const shipBeaconMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1a1a, emissiveIntensity: 0.4 });
  const mastBeaconBulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 12), shipBeaconMat);
  mastBeaconBulb.position.set(0, 5.65, -0.10);
  superGroup.add(mastBeaconBulb);
  const mastBeaconHalo = createHaloSprite(0xff2424, 1.25, 0.0);
  mastBeaconHalo.sprite.position.copy(mastBeaconBulb.position);
  superGroup.add(mastBeaconHalo.sprite);

  // Warm deck floodlights illuminating the container stacks + forward bow searchlight
  const deckFloodLight = new THREE.PointLight(0xffcf88, 13.5, 24, 1.45);
  deckFloodLight.position.set(0, 5.35, -9.2);
  vesselGroup.add(deckFloodLight);

  const midBayFloodLight = new THREE.PointLight(0xffd7a0, 9.5, 18, 1.5);
  midBayFloodLight.position.set(0, 5.10, 1.4);
  vesselGroup.add(midBayFloodLight);

  const floodLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff0d4,
    emissive: 0xffcf88,
    emissiveIntensity: 2.6,
  });
  for (const fx of [-1.25, 1.25]) {
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.08), floodLampMat);
    lamp.position.set(fx, 3.36, 1.12);
    superGroup.add(lamp);
  }

  const bowSearchSpot = new THREE.SpotLight(0xdbeafe, 16.0, 38, Math.PI / 6, 0.70, 1.45);
  bowSearchSpot.position.set(0, 5.45, -10.2);
  bowSearchSpot.target.position.set(0, -0.5, 18.0);
  vesselGroup.add(bowSearchSpot);
  vesselGroup.add(bowSearchSpot.target);

  // =========================================================================
  // 6. KELVIN PROPELLER WAKE RIBBON, BOW WAVE & RISING SPRAY MIST PARTICLES
  // =========================================================================
  const oceanFogColor = new THREE.Color(0x07101f);

  const wakeMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
      uFogColor: { value: oceanFogColor.clone() },
      uFogDensity: { value: 0.0105 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float evalSwellY(vec2 p, float t) {
        float y = 0.0;
        y += sin(dot(normalize(vec2(0.35, 0.936)), p) * 0.14 - t * 1.35) * 0.36;
        y += sin(dot(normalize(vec2(-0.62, 0.785)), p) * 0.22 - t * 1.65) * 0.24;
        y += sin(dot(normalize(vec2(0.76, 0.650)), p) * 0.34 - t * 2.05) * 0.15;
        y += sin(dot(normalize(vec2(0.78, -0.625)), p) * 0.68 - t * 2.65) * 0.085;
        return y;
      }

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float swellY = evalSwellY(wp.xz + vec2(0.0, uTime * 3.8), uTime);
        wp.y = swellY + 0.06;
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float xNorm = abs(vUv.x * 2.0 - 1.0);
        float len = 1.0 - vUv.y;

        // Classic 19.47-degree Kelvin V-wake diverging arms + turbulent center prop wash
        float armA = exp(-pow((xNorm - 0.11 - len * 0.44) / (0.09 + len * 0.16), 2.0));
        float armB = exp(-pow((xNorm - 0.07 - len * 0.30) / (0.08 + len * 0.14), 2.0)) * 0.6;
        float centerPropWash = exp(-pow(xNorm / (0.12 + len * 0.11), 2.0)) * (1.0 - len * 0.45);

        float foamTex = noise(vec2(vUv.x * 22.0, vUv.y * 44.0 + uTime * 3.4)) * 0.55
                      + noise(vec2(vUv.x * 48.0, vUv.y * 92.0 + uTime * 5.2)) * 0.30
                      + noise(vec2(vUv.x * 90.0, vUv.y * 160.0 + uTime * 6.8)) * 0.15;

        float fade = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.88, vUv.y) * smoothstep(1.0, 0.52, xNorm);
        float alpha = (armA * 0.42 + armB * 0.25 + centerPropWash * 0.72) * smoothstep(0.26, 0.84, foamTex) * fade * 0.62 * uOpacity;
        if (alpha < 0.005) discard;

        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = clamp(1.0 - exp(-pow(dist * uFogDensity, 2.0)), 0.0, 1.0);
        vec3 col = mix(vec3(0.74, 0.84, 0.94), uFogColor, fogFactor);
        gl_FragColor = vec4(col, alpha * (1.0 - fogFactor * 0.85));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const wakeGeo = new THREE.PlaneGeometry(24.0, 56.0, 32, 64);
  wakeGeo.rotateX(-Math.PI / 2);
  const wakeMesh = new THREE.Mesh(wakeGeo, wakeMat);
  wakeMesh.position.set(0, 0.0, -40.5);
  wakeMesh.renderOrder = 2;
  root.add(wakeMesh);

  // Rising Sea Spray & Bow Mist Particles (THREE.Points with soft radial droplets)
  const sprayCount = 180;
  const sprayPositions = new Float32Array(sprayCount * 3);
  const sprayMeta = new Float32Array(sprayCount * 3); // x: phase, y: sideSign/spread, z: zone (0=bow, 1=wake)
  for (let i = 0; i < sprayCount; i++) {
    const isBow = i < 120;
    sprayMeta[i * 3] = Math.random();
    sprayMeta[i * 3 + 1] = (Math.random() - 0.5) * 2.0;
    sprayMeta[i * 3 + 2] = isBow ? 0.0 : 1.0;
    sprayPositions[i * 3] = 0;
    sprayPositions[i * 3 + 1] = 0;
    sprayPositions[i * 3 + 2] = isBow ? 16.0 : -16.0;
  }
  const sprayGeo = new THREE.BufferGeometry();
  sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
  const sprayMat = new THREE.PointsMaterial({
    map: textures.sprayMistMap,
    color: 0xd6e6f8,
    size: 1.05,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
  sprayPoints.frustumCulled = false;
  sprayPoints.renderOrder = 3;
  root.add(sprayPoints);

  // =========================================================================
  // 7. HIGH-DENSITY 8400x8400 MULTI-SCALE GERSTNER & DUAL-NORMAL NIGHT OCEAN
  // =========================================================================
  const oceanUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 1.0 },
    uShipZ: { value: 0.0 },
    uLightning: { value: 0 },
    uFlashDir: { value: new THREE.Vector3(-0.6, 0.35, -0.7).normalize() },
    uMoonDir: { value: new THREE.Vector3(0.42, 0.56, -0.71).normalize() },
    uNormalMap1: { value: textures.oceanNormalMapA },
    uNormalMap2: { value: textures.oceanNormalMapB },
    uFogColor: { value: oceanFogColor.clone() },
    uFogDensity: { value: 0.0105 },
  };

  // Expand ocean plane to 8400x8400 with nonlinear axial focus for dense near-ship Gerstner detail
  const oceanGeo = new THREE.PlaneGeometry(8400, 8400, 136, 136);
  oceanGeo.rotateX(-Math.PI / 2);
  const oceanPosAttr = oceanGeo.attributes.position as THREE.BufferAttribute;
  const halfExtent = 4200;
  for (let i = 0; i < oceanPosAttr.count; i++) {
    const x = oceanPosAttr.getX(i);
    const z = oceanPosAttr.getZ(i);
    const ux = x / halfExtent;
    const uz = z / halfExtent;
    const wx = Math.sign(ux) * (0.032 * Math.abs(ux) + 0.968 * Math.pow(Math.abs(ux), 2.75)) * halfExtent;
    const wz = Math.sign(uz) * (0.032 * Math.abs(uz) + 0.968 * Math.pow(Math.abs(uz), 2.75)) * halfExtent;
    oceanPosAttr.setXYZ(i, wx, 0, wz);
  }
  oceanPosAttr.needsUpdate = true;
  oceanGeo.computeBoundingSphere();

  const oceanMat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    transparent: true,
    depthWrite: true,
    vertexShader: /* glsl */ `
      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec3 vNormalDir;
      varying float vCrest;
      varying float vSteepness;

      void evalGerstner(vec2 p, float t, out vec3 disp, out vec3 norm, out float crest, out float steepSum) {
        disp = vec3(0.0);
        vec3 dPdx = vec3(1.0, 0.0, 0.0);
        vec3 dPdz = vec3(0.0, 0.0, 1.0);
        crest = 0.0;
        steepSum = 0.0;

        vec2 dirs[4];
        dirs[0] = normalize(vec2(0.35, 0.936));
        dirs[1] = normalize(vec2(-0.62, 0.785));
        dirs[2] = normalize(vec2(0.76, 0.650));
        dirs[3] = normalize(vec2(0.78, -0.625));

        float amps[4];
        amps[0] = 0.36;
        amps[1] = 0.24;
        amps[2] = 0.15;
        amps[3] = 0.095;

        float ks[4];
        ks[0] = 0.14;
        ks[1] = 0.22;
        ks[2] = 0.34;
        ks[3] = 0.68;

        float speeds[4];
        speeds[0] = 1.35;
        speeds[1] = 1.65;
        speeds[2] = 2.05;
        speeds[3] = 2.65;

        float steeps[4];
        steeps[0] = 0.44;
        steeps[1] = 0.42;
        steeps[2] = 0.40;
        steeps[3] = 0.36;

        for (int i = 0; i < 4; i++) {
          vec2 d = dirs[i];
          float a = amps[i];
          float k = ks[i];
          float s = speeds[i];
          float steep = steeps[i];
          float phase = dot(d, p) * k - t * s;
          float sn = sin(phase);
          float cs = cos(phase);

          disp.x += steep * a * d.x * cs;
          disp.z += steep * a * d.y * cs;
          disp.y += a * sn;
          crest += max(0.0, sn) * a;
          steepSum += max(0.0, sn) * steep;

          float wa = k * a;
          dPdx += vec3(-steep * d.x * d.x * wa * sn, d.x * wa * cs, -steep * d.x * d.y * wa * sn);
          dPdz += vec3(-steep * d.x * d.y * wa * sn, d.y * wa * cs, -steep * d.y * d.y * wa * sn);
        }

        norm = normalize(cross(dPdz, dPdx));
      }

      void main() {
        vec4 worldBase = modelMatrix * vec4(position, 1.0);
        vec2 waveCoord = worldBase.xz + vec2(0.0, uTime * 3.8);
        vec3 disp;
        vec3 norm;
        float crest;
        float steepSum;
        evalGerstner(waveCoord, uTime, disp, norm, crest, steepSum);

        // Gently attenuate vertex displacement far toward the horizon to eliminate subpixel aliasing
        float radialDist = length(worldBase.xz);
        float farAtten = smoothstep(1400.0, 120.0, radialDist);
        vec3 displacedWorld = worldBase.xyz + disp * farAtten;

        vWorldPos = displacedWorld;
        vNormalDir = normalize(mix(vec3(0.0, 1.0, 0.0), norm, farAtten));
        vCrest = crest * farAtten;
        vSteepness = steepSum * farAtten;

        gl_Position = projectionMatrix * viewMatrix * vec4(displacedWorld, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uShipZ;
      uniform float uLightning;
      uniform vec3 uFlashDir;
      uniform vec3 uMoonDir;
      uniform sampler2D uNormalMap1;
      uniform sampler2D uNormalMap2;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying vec3 vNormalDir;
      varying float vCrest;
      varying float vSteepness;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      // Approximate Panamax hull half-beam contour along Z for waterline foam collar
      float evalHullHalfBeam(float relZ) {
        float zNorm = clamp((relZ + 15.6) / 32.0, 0.0, 1.0);
        float sternW = 0.68 + 0.32 * smoothstep(0.0, 0.22, zNorm);
        float bowPinch = 1.0 - pow(smoothstep(0.62, 1.0, zNorm), 1.48);
        return max(0.05, 2.12 * sternW * bowPinch);
      }

      void main() {
        float dist = length(cameraPosition - vWorldPos);
        float detailFade = smoothstep(380.0, 18.0, dist);

        // Dual scrolling high-res procedural normal maps at contrasting scales & angles
        vec2 uv1 = vWorldPos.xz * 0.085 + vec2(0.022, 0.135) * uTime;
        mat2 rotB = mat2(0.82, -0.57, 0.57, 0.82);
        vec2 uv2 = (rotB * vWorldPos.xz) * 0.28 + vec2(-0.070, 0.225) * uTime;

        vec3 tN1 = texture2D(uNormalMap1, uv1).xyz * 2.0 - 1.0;
        vec3 tN2 = texture2D(uNormalMap2, uv2).xyz * 2.0 - 1.0;

        vec2 microSlope = (tN1.xy * 0.55 + tN2.xy * 0.62) * detailFade;
        vec3 N = normalize(vNormalDir + vec3(microSlope.x, 0.0, microSlope.y));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float NdotV = max(dot(N, V), 0.001);

        // Physical Schlick Fresnel optics (water F0 = 0.02)
        float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);

        // Deep dark navy-teal absorption (#020813) looking down -> twilight horizon reflection at grazing angles
        vec3 deepAbsorption = vec3(0.0078, 0.0314, 0.0745);
        vec3 subsurfaceTeal = vec3(0.012, 0.062, 0.096);
        float crestScatter = smoothstep(0.10, 0.62, vCrest);
        vec3 waterBody = mix(deepAbsorption, subsurfaceTeal, crestScatter * 0.65);

        vec3 R = reflect(-V, N);
        float reflElev = clamp(R.y, 0.0, 1.0);
        vec3 twilightHorizon = vec3(0.062, 0.112, 0.195);
        vec3 twilightZenith = vec3(0.012, 0.024, 0.052);
        vec3 reflectedSky = mix(twilightHorizon, twilightZenith, smoothstep(0.0, 0.55, reflElev));

        vec3 col = mix(waterBody, reflectedSky, clamp(fresnel * 0.96, 0.0, 0.98));

        // Crisp high-frequency moonlight glints breaking into thousands of shimmering water facets
        vec3 LMoon = normalize(uMoonDir);
        vec3 H = normalize(LMoon + V);
        float NdotH = max(dot(N, H), 0.0);
        float facetSparkle = pow(NdotH, 480.0) * 6.5;
        float facetGlint = pow(NdotH, 110.0) * 0.68;
        float lunarSheen = pow(NdotH, 18.0) * 0.032;
        col += vec3(0.84, 0.93, 1.06) * (facetSparkle + facetGlint + lunarSheen);

        // Evaluate foam noise only where steep crests or ship wake/collar actually exist
        float relZ = vWorldPos.z - uShipZ;
        float relX = abs(vWorldPos.x);
        bool nearShip = (relZ > -16.6 && relZ < 17.8 && relX < 9.0);
        float crestDrive = vCrest * 0.72 + vSteepness * 0.36;
        if (nearShip || crestDrive > 0.38) {
          float foamPattern = noise(vWorldPos.xz * 1.15 + vec2(0.0, uTime * 3.1));
          float whitecap = smoothstep(0.40, 0.70, crestDrive) * smoothstep(0.42, 0.80, foamPattern);

          float hullFoamTotal = 0.0;
          if (nearShip) {
            float hullHalfW = evalHullHalfBeam(relZ);
            float hullSpan = smoothstep(-16.2, -14.8, relZ) * smoothstep(17.1, 15.8, relZ);
            float distFromHull = abs(relX - hullHalfW);
            float hullCollar = exp(-distFromHull * 2.15) * hullSpan * (0.48 + 0.52 * foamPattern);

            float aftFromBow = max(0.0, 16.8 - relZ);
            float bowVArm = abs(relX - (0.28 + aftFromBow * 0.32));
            float bowVWave = exp(-bowVArm * 1.35) * smoothstep(17.6, 15.8, relZ) * smoothstep(1.5, 13.5, relZ);
            float bowStemFroth = exp(-length(vec2(relX * 1.35, relZ - 16.35)) * 0.65);
            float bowFoam = clamp(bowVWave * 0.72 + bowStemFroth * 0.88, 0.0, 1.0) * (0.42 + 0.58 * foamPattern);
            hullFoamTotal = hullCollar * 0.72 + bowFoam * 0.78;
          }

          float totalFoam = clamp(whitecap * 0.48 + hullFoamTotal, 0.0, 0.88);
          col = mix(col, vec3(0.68, 0.79, 0.90), totalFoam);
        }

        // Lightning flash specular reflection across water facets
        if (uLightning > 0.01) {
          vec3 HFlash = normalize(normalize(uFlashDir) + V);
          float flashSpec = pow(max(dot(N, HFlash), 0.0), 48.0);
          col += vec3(0.48, 0.70, 1.0) * uLightning * (0.12 + flashSpec * 1.35);
        }

        // Seamless exponential FogExp2 dissolve into #07101f horizon (100% match at distance)
        float fogFactor = clamp(1.0 - exp(-pow(dist * uFogDensity, 2.0)), 0.0, 1.0);
        col = mix(col, uFogColor, fogFactor);
        col += (hash(gl_FragCoord.xy + fract(uTime) * 29.0) - 0.5) / 255.0;

        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });

  const oceanMesh = new THREE.Mesh(oceanGeo, oceanMat);
  oceanMesh.position.set(0, -0.05, 0);
  oceanMesh.receiveShadow = false;
  oceanMesh.renderOrder = -3;
  root.add(oceanMesh);

  const setOceanOpacity = (opacity: number) => {
    oceanUniforms.uOpacity.value = opacity;
    wakeMat.uniforms.uOpacity.value = opacity;
    sprayMat.opacity = 0.34 * opacity;
  };

  // Heavy multi-point damped buoyancy state (massive vessel inertia & slow natural swell period)
  let heavePos = HULL_WATERLINE_OFFSET;
  let heaveVel = 0;
  let pitchAngle = 0;
  let pitchVel = 0;
  let rollAngle = 0;
  let rollVel = 0;

  const update = (
    elapsed: number,
    delta: number,
    lightningIntensity: number,
    flashDir: THREE.Vector3,
    moonDir: THREE.Vector3,
  ) => {
    const dt = Math.min(delta, 0.05);

    oceanUniforms.uTime.value = elapsed;
    oceanUniforms.uShipZ.value = root.position.z;
    oceanUniforms.uLightning.value = lightningIntensity;
    oceanUniforms.uFlashDir.value.copy(flashDir);
    oceanUniforms.uMoonDir.value.copy(moonDir);
    oceanMesh.position.z = -root.position.z;

    wakeMat.uniforms.uTime.value = elapsed;
    funnelSmokeMat.uniforms.uTime.value = elapsed;

    // Spin navigation radars & stern screw
    radarScannerTop.rotation.y += dt * 2.8;
    radarScannerMid.rotation.y -= dt * 3.6;
    shipPropHub.rotation.z += dt * 11.5;

    // Mast red obstruction beacon pulse
    const beaconPulse = Math.pow(Math.max(0, Math.sin(elapsed * 2.9)), 6);
    shipBeaconMat.emissiveIntensity = 0.3 + beaconPulse * 4.5;
    mastBeaconHalo.mat.opacity = 0.14 + beaconPulse * 0.84;

    // Animate rising bow-stem spray & stern wake mist droplets
    const spArr = sprayGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < sprayCount; i++) {
      const life = (sprayMeta[i * 3] + elapsed * (sprayMeta[i * 3 + 2] < 0.5 ? 0.58 : 0.34)) % 1.0;
      const spread = sprayMeta[i * 3 + 1];
      if (sprayMeta[i * 3 + 2] < 0.5) {
        // Bow cutwater spray bursting upward & outward along flared cheeks
        const sideSign = spread >= 0 ? 1 : -1;
        const px = sideSign * (0.28 + Math.abs(spread) * 1.45 * life);
        const py = Math.sin(life * Math.PI) * (0.95 + Math.abs(spread) * 0.65) - 0.12;
        const pz = 16.45 - life * 4.2 + spread * 0.4;
        spArr.setXYZ(i, px, py, pz);
      } else {
        // Trailing stern wake mist drifting low over the Kelvin wash
        const px = spread * (0.8 + life * 4.8);
        const py = Math.sin(life * Math.PI) * 0.48 - 0.05;
        const pz = -15.6 - life * 18.0;
        spArr.setXYZ(i, px, py, pz);
      }
    }
    spArr.needsUpdate = true;

    // 4-Point Multi-Swell Buoyancy Physics with heavy maritime mass & slow-period damping
    const advZ = elapsed * 3.8;
    const bowH = sampleSwellBuoyancyJS(0, 12.5 + advZ, elapsed);
    const sternH = sampleSwellBuoyancyJS(0, -12.5 + advZ, elapsed);
    const portH = sampleSwellBuoyancyJS(2.05, advZ, elapsed);
    const stbdH = sampleSwellBuoyancyJS(-2.05, advZ, elapsed);

    const targetHeave = HULL_WATERLINE_OFFSET + (bowH + sternH + portH + stbdH) * 0.14;
    const targetPitch = Math.atan2(sternH - bowH, 25.0) * 0.52;
    const targetRoll = Math.atan2(portH - stbdH, 4.1) * 0.42 + Math.sin(elapsed * 0.48) * 0.014;

    // Heavily damped 2nd-order spring-inertia response (slow, heavy freighter motion)
    const heaveAccel = (targetHeave - heavePos) * 2.8 - heaveVel * 2.9;
    heaveVel += heaveAccel * dt;
    heavePos += heaveVel * dt;

    const pitchAccel = (targetPitch - pitchAngle) * 2.4 - pitchVel * 2.7;
    pitchVel += pitchAccel * dt;
    pitchAngle += pitchVel * dt;

    const rollAccel = (targetRoll - rollAngle) * 1.9 - rollVel * 2.3;
    rollVel += rollAccel * dt;
    rollAngle += rollVel * dt;

    vesselGroup.position.y = heavePos;
    vesselGroup.rotation.x = pitchAngle;
    vesselGroup.rotation.z = rollAngle;
  };

  const dispose = () => {
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh || (obj as THREE.Points).isPoints) {
        (obj as THREE.Mesh).geometry?.dispose();
      }
    });
    hullMat.dispose();
    antifoulMat.dispose();
    deckMat.dispose();
    darkSteelMat.dispose();
    brassSteelMat.dispose();
    bronzePropMat.dispose();
    whiteEnamelMat.dispose();
    fleetNavyMat.dispose();
    safetyAmberMat.dispose();
    containerMat.dispose();
    bridgeGlassMat.dispose();
    floodLampMat.dispose();
    funnelSmokeMat.dispose();
    radarBarMat.dispose();
    portNavMat.dispose();
    portHalo.mat.dispose();
    stbdNavMat.dispose();
    stbdHalo.mat.dispose();
    whiteNavMat.dispose();
    mastWhiteHalo.mat.dispose();
    foreWhiteHalo.mat.dispose();
    shipBeaconMat.dispose();
    mastBeaconHalo.mat.dispose();
    wakeMat.dispose();
    sprayMat.dispose();
    oceanMat.dispose();
  };

  return {
    group: root,
    oceanMesh,
    update,
    setOceanOpacity,
    dispose,
  };
}
