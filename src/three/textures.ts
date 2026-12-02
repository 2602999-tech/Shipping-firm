import * as THREE from 'three';
import { LiverySpec } from './types';

export interface ProceduralTextureSet {
  fuselageBump: THREE.CanvasTexture;
  wingBump: THREE.CanvasTexture;
  wingRoughness: THREE.CanvasTexture;
  wingMetalness: THREE.CanvasTexture;
  spinnerRoughness: THREE.CanvasTexture;
  nacelleMap: THREE.CanvasTexture;
  nacelleRoughness: THREE.CanvasTexture;
  haloGlowMap: THREE.CanvasTexture;
  lightConeMap: THREE.CanvasTexture;
  cloudPuffMap: THREE.CanvasTexture;
  cabinWindowGlowMap: THREE.CanvasTexture;
  shipHullMap: THREE.CanvasTexture;
  shipHullBump: THREE.CanvasTexture;
  shipHullRoughness: THREE.CanvasTexture;
  shipDeckMap: THREE.CanvasTexture;
  containerCorrugatedMap: THREE.CanvasTexture;
  containerCorrugatedBump: THREE.CanvasTexture;
  containerNormalMap: THREE.DataTexture;
  containerRoughnessMap: THREE.CanvasTexture;
  oceanNormalMapA: THREE.DataTexture;
  oceanNormalMapB: THREE.DataTexture;
  sprayMistMap: THREE.CanvasTexture;
  bridgeWindowGlowMap: THREE.CanvasTexture;
  getLiveryMaps: (spec: LiverySpec) => {
    fuselageMap: THREE.CanvasTexture;
    wingMap: THREE.CanvasTexture;
    tailMap: THREE.CanvasTexture;
  };
  dispose: () => void;
}

function hexToCss(hex: number): string {
  return '#' + hex.toString(16).padStart(6, '0');
}

function buildFuselageLiveryMap(spec: LiverySpec, anisotropy: number): THREE.CanvasTexture {
  const w = 2048;
  const h = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const hullCss = hexToCss(spec.hullColor);
  const bellyCss = hexToCss(spec.bellyColor);
  const accentCss = hexToCss(spec.accentColor);
  const stripeCss = hexToCss(spec.tailStripeColor);

  // Uniform, seamless satin-gloss base paint (zero checkerboard blocks)
  ctx.fillStyle = hullCss;
  ctx.fillRect(0, 0, w, h);

  // Smooth lower belly paint transition (u in [0.54, 0.96])
  const bellyGrad = ctx.createLinearGradient(w * 0.52, 0, w * 0.98, 0);
  bellyGrad.addColorStop(0, 'rgba(0,0,0,0)');
  bellyGrad.addColorStop(0.14, bellyCss);
  bellyGrad.addColorStop(0.86, bellyCss);
  bellyGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bellyGrad;
  ctx.fillRect(w * 0.52, 0, w * 0.46, h);

  // Sleek flush side cheatline livery stripes at port (u=0/1) and starboard (u=0.5)
  const stripeStartY = h * 0.14;
  const stripeEndY = h * 0.85;
  const stripeLen = stripeEndY - stripeStartY;

  const drawSideStripe = (centerX: number) => {
    ctx.fillStyle = accentCss;
    ctx.fillRect(centerX - 18, stripeStartY, 36, stripeLen);
    ctx.fillStyle = stripeCss;
    ctx.fillRect(centerX - 28, stripeStartY, 7, stripeLen);
  };
  drawSideStripe(0);
  drawSideStripe(w);
  drawSideStripe(w * 0.5);

  // Ultra-low-contrast razor-thin door & cargo seam outlines (<= 4% opacity)
  ctx.strokeStyle = 'rgba(6, 10, 16, 0.04)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(w * 0.035, h * 0.68, 44, 96);
  ctx.strokeRect(w * 0.03, h * 0.34, 48, 86);
  ctx.strokeRect(w * 0.46, h * 0.34, 48, 86);
  ctx.strokeRect(w * 0.71, h * 0.19, w * 0.08, h * 0.18);

  // Smooth radar nose radome transition (v in [0, 0.088] -> canvas y in [h * 0.912, h])
  const noseGrad = ctx.createLinearGradient(0, h * 0.905, 0, h * 0.925);
  noseGrad.addColorStop(0, 'rgba(18, 23, 32, 0)');
  noseGrad.addColorStop(1, '#121720');
  ctx.fillStyle = noseGrad;
  ctx.fillRect(0, h * 0.905, w, h * 0.02);
  ctx.fillStyle = '#121720';
  ctx.fillRect(0, h * 0.925, w, h * 0.075);

  // Razor-thin, ultra-low-contrast panel seam lines (3.5% opacity, zero block shading)
  ctx.strokeStyle = 'rgba(8, 12, 18, 0.035)';
  ctx.lineWidth = 1;
  const stepX = w / 12;
  const stepY = h / 18;
  for (let x = stepX; x < w; x += stepX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h * 0.90);
    ctx.stroke();
  }
  for (let y = stepY; y < h * 0.90; y += stepY) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function buildWingLiveryMap(spec: LiverySpec, anisotropy: number): THREE.CanvasTexture {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const wingCss = hexToCss(spec.wingColor);
  const accentCss = hexToCss(spec.accentColor);
  const stripeCss = hexToCss(spec.tailStripeColor);

  // Uniform sleek wing paint (zero checkerboard blocks)
  ctx.fillStyle = wingCss;
  ctx.fillRect(0, 0, w, h);

  // Brushed bare-metal leading edge anti-ice boot (v in [0, 0.075] -> canvas y in [h * 0.925, h])
  const leGrad = ctx.createLinearGradient(0, h * 0.92, 0, h);
  leGrad.addColorStop(0, '#96a2b2');
  leGrad.addColorStop(0.5, '#b6c2d0');
  leGrad.addColorStop(1, '#8995a4');
  ctx.fillStyle = leGrad;
  ctx.fillRect(0, h * 0.925, w * 0.895, h * 0.075);

  // Subtle soft exhaust feathering behind inboard & outboard turboprop nacelles
  for (const engineU of [0.24, 0.53]) {
    const cx = engineU * w;
    const sootGrad = ctx.createLinearGradient(cx, h * 0.88, cx, h * 0.22);
    sootGrad.addColorStop(0, 'rgba(12, 14, 18, 0.22)');
    sootGrad.addColorStop(0.5, 'rgba(14, 17, 22, 0.08)');
    sootGrad.addColorStop(1, 'rgba(14, 17, 22, 0.0)');
    ctx.fillStyle = sootGrad;
    ctx.beginPath();
    ctx.ellipse(cx, h * 0.55, 52, h * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Smooth blended accent winglet coloring (u in [0.895, 1.0])
  const tipGrad = ctx.createLinearGradient(w * 0.885, 0, w * 0.915, 0);
  tipGrad.addColorStop(0, wingCss);
  tipGrad.addColorStop(1, accentCss);
  ctx.fillStyle = tipGrad;
  ctx.fillRect(w * 0.885, 0, w * 0.03, h);
  ctx.fillStyle = accentCss;
  ctx.fillRect(w * 0.915, 0, w * 0.085, h);

  // Subtle wing walkway markings
  ctx.strokeStyle = stripeCss;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 4;
  ctx.strokeRect(w * 0.14, h * 0.34, w * 0.58, h * 0.34);
  ctx.globalAlpha = 1.0;

  // Razor-thin ultra-low-contrast seam lines (3.5% opacity)
  ctx.strokeStyle = 'rgba(8, 12, 18, 0.035)';
  ctx.lineWidth = 1;
  for (let x = 160; x < w; x += 160) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 128; y < h; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function buildTailLiveryMap(spec: LiverySpec, anisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const hullCss = hexToCss(spec.hullColor);
  const accentCss = hexToCss(spec.accentColor);
  const stripeCss = hexToCss(spec.tailStripeColor);

  ctx.fillStyle = hullCss;
  ctx.fillRect(0, 0, w, h);

  // Brushed metal leading edge de-icer
  ctx.fillStyle = '#9aa6b5';
  ctx.fillRect(0, h * 0.92, w, h * 0.08);

  // Sleek flush accent band near upper fin
  ctx.fillStyle = accentCss;
  ctx.fillRect(w * 0.72, 0, w * 0.13, h * 0.92);
  ctx.fillStyle = stripeCss;
  ctx.fillRect(w * 0.69, 0, w * 0.022, h * 0.92);

  // Razor-thin ultra-low-contrast panel seams (<= 4% opacity)
  ctx.strokeStyle = 'rgba(8, 12, 18, 0.035)';
  ctx.lineWidth = 1;
  for (let x = 128; x < w; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 128; y < h; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextureSet {
  const anisotropy = Math.min(Math.max(maxAnisotropy, 1), 8);

  // 1. Ultra-subtle Fuselage panel-seam bump map (Linear / NoColorSpace)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 1024;
  bumpCanvas.height = 1024;
  const bctx = bumpCanvas.getContext('2d')!;
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 1024, 1024);

  bctx.strokeStyle = '#757575';
  bctx.lineWidth = 1;
  for (let x = 1024 / 12; x < 1024; x += 1024 / 12) {
    bctx.beginPath();
    bctx.moveTo(x, 0);
    bctx.lineTo(x, 1024);
    bctx.stroke();
  }
  for (let y = 1024 / 18; y < 1024 * 0.90; y += 1024 / 18) {
    bctx.beginPath();
    bctx.moveTo(0, y);
    bctx.lineTo(1024, y);
    bctx.stroke();
  }
  const fuselageBump = new THREE.CanvasTexture(bumpCanvas);
  fuselageBump.wrapS = THREE.RepeatWrapping;
  fuselageBump.wrapT = THREE.ClampToEdgeWrapping;
  fuselageBump.anisotropy = anisotropy;

  // 2. Ultra-subtle Wing panel-seam bump map
  const wingBumpCanvas = document.createElement('canvas');
  wingBumpCanvas.width = 1024;
  wingBumpCanvas.height = 512;
  const wbctx = wingBumpCanvas.getContext('2d')!;
  wbctx.fillStyle = '#808080';
  wbctx.fillRect(0, 0, 1024, 512);
  wbctx.strokeStyle = '#757575';
  wbctx.lineWidth = 1;
  for (let x = 80; x < 1024; x += 80) {
    wbctx.beginPath();
    wbctx.moveTo(x, 0);
    wbctx.lineTo(x, 512);
    wbctx.stroke();
  }
  for (let y = 64; y < 512; y += 64) {
    wbctx.beginPath();
    wbctx.moveTo(0, y);
    wbctx.lineTo(1024, y);
    wbctx.stroke();
  }
  const wingBump = new THREE.CanvasTexture(wingBumpCanvas);
  wingBump.wrapS = THREE.ClampToEdgeWrapping;
  wingBump.wrapT = THREE.ClampToEdgeWrapping;
  wingBump.anisotropy = anisotropy;

  // 3. Smooth Wing Roughness & Metalness maps (0.26 painted wing vs 0.20 bare metal leading edge)
  const wingRoughCanvas = document.createElement('canvas');
  wingRoughCanvas.width = 1024;
  wingRoughCanvas.height = 512;
  const wrctx = wingRoughCanvas.getContext('2d')!;
  wrctx.fillStyle = 'rgb(66, 66, 66)'; // 0.26 uniform satin-gloss painted wing
  wrctx.fillRect(0, 0, 1024, 512);

  // Subtle exhaust soot roughness feathering
  for (const engineU of [0.24, 0.53]) {
    const cx = engineU * 1024;
    const sg = wrctx.createRadialGradient(cx, 380, 6, cx, 300, 130);
    sg.addColorStop(0, 'rgba(145,145,145,0.65)');
    sg.addColorStop(1, 'rgba(66,66,66,0)');
    wrctx.fillStyle = sg;
    wrctx.fillRect(cx - 75, 130, 150, 320);
  }
  // Brushed bare-metal leading edge (0.20 = 51)
  wrctx.fillStyle = 'rgb(51, 51, 51)';
  wrctx.fillRect(0, 512 * 0.925, 1024 * 0.895, 512 * 0.075);
  const wingRoughness = new THREE.CanvasTexture(wingRoughCanvas);
  wingRoughness.wrapS = THREE.ClampToEdgeWrapping;
  wingRoughness.wrapT = THREE.ClampToEdgeWrapping;
  wingRoughness.anisotropy = anisotropy;

  const wingMetalCanvas = document.createElement('canvas');
  wingMetalCanvas.width = 1024;
  wingMetalCanvas.height = 512;
  const wmctx = wingMetalCanvas.getContext('2d')!;
  wmctx.fillStyle = 'rgb(38, 38, 38)'; // 0.15 uniform satin-gloss painted wing
  wmctx.fillRect(0, 0, 1024, 512);
  wmctx.fillStyle = 'rgb(217, 217, 217)'; // 0.85 bare-metal leading edge
  wmctx.fillRect(0, 512 * 0.925, 1024 * 0.895, 512 * 0.075);
  const wingMetalness = new THREE.CanvasTexture(wingMetalCanvas);
  wingMetalness.wrapS = THREE.ClampToEdgeWrapping;
  wingMetalness.wrapT = THREE.ClampToEdgeWrapping;
  wingMetalness.anisotropy = anisotropy;

  // 4. Brushed Bare-Metal Spinner Roughness Texture (fine circumferential lathe sheen)
  const spinCanvas = document.createElement('canvas');
  spinCanvas.width = 256;
  spinCanvas.height = 256;
  const spctx = spinCanvas.getContext('2d')!;
  spctx.fillStyle = '#dcdcdc';
  spctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 2) {
    const v = 212 + ((y * 13) % 24);
    spctx.fillStyle = `rgb(${v},${v},${v})`;
    spctx.fillRect(0, y, 256, 1);
  }
  const spinnerRoughness = new THREE.CanvasTexture(spinCanvas);
  spinnerRoughness.wrapS = THREE.RepeatWrapping;
  spinnerRoughness.wrapT = THREE.ClampToEdgeWrapping;
  spinnerRoughness.anisotropy = anisotropy;

  // 5. Nacelle Cowling Map & Roughness (clean paint + faint exhaust soot aft)
  const nacCanvas = document.createElement('canvas');
  nacCanvas.width = 512;
  nacCanvas.height = 512;
  const nctx = nacCanvas.getContext('2d')!;
  nctx.fillStyle = '#ffffff';
  nctx.fillRect(0, 0, 512, 512);
  const nacSoot = nctx.createLinearGradient(0, 230, 0, 0);
  nacSoot.addColorStop(0, 'rgba(20, 22, 26, 0)');
  nacSoot.addColorStop(0.55, 'rgba(18, 20, 24, 0.25)');
  nacSoot.addColorStop(1, 'rgba(14, 16, 20, 0.42)');
  nctx.fillStyle = nacSoot;
  nctx.fillRect(0, 0, 512, 230);
  nctx.strokeStyle = 'rgba(18, 24, 32, 0.04)';
  nctx.lineWidth = 1;
  for (let y = 96; y < 512; y += 96) {
    nctx.beginPath();
    nctx.moveTo(0, y);
    nctx.lineTo(512, y);
    nctx.stroke();
  }
  const nacelleMap = new THREE.CanvasTexture(nacCanvas);
  nacelleMap.colorSpace = THREE.SRGBColorSpace;
  nacelleMap.anisotropy = anisotropy;

  const nacRoughCanvas = document.createElement('canvas');
  nacRoughCanvas.width = 512;
  nacRoughCanvas.height = 512;
  const nrctx = nacRoughCanvas.getContext('2d')!;
  nrctx.fillStyle = '#ececec';
  nrctx.fillRect(0, 0, 512, 512);
  const nrSoot = nrctx.createLinearGradient(0, 230, 0, 0);
  nrSoot.addColorStop(0, 'rgba(255,255,255,0)');
  nrSoot.addColorStop(1, 'rgba(255,255,255,0.85)');
  nrctx.fillStyle = nrSoot;
  nrctx.fillRect(0, 0, 512, 230);
  const nacelleRoughness = new THREE.CanvasTexture(nacRoughCanvas);
  nacelleRoughness.anisotropy = anisotropy;

  // 6. Soft Additive Halo Glow Texture for Beacons & Navigation Lights
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = 256;
  haloCanvas.height = 256;
  const hctx = haloCanvas.getContext('2d')!;
  const haloGrad = hctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  haloGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  haloGrad.addColorStop(0.14, 'rgba(255, 255, 255, 0.72)');
  haloGrad.addColorStop(0.38, 'rgba(255, 255, 255, 0.22)');
  haloGrad.addColorStop(0.70, 'rgba(255, 255, 255, 0.04)');
  haloGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  hctx.fillStyle = haloGrad;
  hctx.fillRect(0, 0, 256, 256);
  const haloGlowMap = new THREE.CanvasTexture(haloCanvas);
  haloGlowMap.colorSpace = THREE.SRGBColorSpace;

  // 7. Landing floodlight cone gradient texture
  const coneCanvas = document.createElement('canvas');
  coneCanvas.width = 128;
  coneCanvas.height = 256;
  const cctx = coneCanvas.getContext('2d')!;
  const coneGrad = cctx.createLinearGradient(0, 0, 0, 256);
  coneGrad.addColorStop(0, 'rgba(225, 240, 255, 0.48)');
  coneGrad.addColorStop(0.35, 'rgba(195, 222, 255, 0.16)');
  coneGrad.addColorStop(1, 'rgba(160, 200, 255, 0.0)');
  cctx.fillStyle = coneGrad;
  cctx.fillRect(0, 0, 128, 256);
  const lightConeMap = new THREE.CanvasTexture(coneCanvas);
  lightConeMap.colorSpace = THREE.SRGBColorSpace;

  // 8. Sculpted multi-lobed cumulus cloud sprite texture (512x512)
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = 512;
  cloudCanvas.height = 512;
  const clctx = cloudCanvas.getContext('2d')!;
  clctx.clearRect(0, 0, 512, 512);

  // Deterministic pseudo-random helper for repeatable organic cumulus billows
  const pseudoRand = (seed: number) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  // Sculpted cauliflower cumulus cluster: flat broad dark-base silhouette + tall white crown domes
  const puffs = [
    // Broad base lobes
    { x: 162, y: 318, r: 108, a: 0.72, shade: 0.56 },
    { x: 256, y: 312, r: 124, a: 0.80, shade: 0.62 },
    { x: 350, y: 318, r: 108, a: 0.72, shade: 0.56 },
    { x: 108, y: 326, r: 78, a: 0.52, shade: 0.48 },
    { x: 404, y: 326, r: 78, a: 0.52, shade: 0.48 },
    // Mid-level billowing shoulder domes
    { x: 148, y: 248, r: 94, a: 0.76, shade: 0.78 },
    { x: 220, y: 234, r: 112, a: 0.85, shade: 0.86 },
    { x: 296, y: 236, r: 110, a: 0.84, shade: 0.85 },
    { x: 368, y: 252, r: 90, a: 0.74, shade: 0.76 },
    // Upper sunlit/moonlit cumulus crown
    { x: 196, y: 174, r: 86, a: 0.78, shade: 0.94 },
    { x: 258, y: 150, r: 98, a: 0.86, shade: 1.0 },
    { x: 318, y: 176, r: 82, a: 0.76, shade: 0.92 },
    { x: 256, y: 205, r: 96, a: 0.82, shade: 0.95 },
  ];

  // Add subtle secondary perimeter wisps for feathery cloud edges
  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2 + pseudoRand(i + 1) * 0.4;
    const rx = 115 + pseudoRand(i + 20) * 55;
    const ry = 70 + pseudoRand(i + 40) * 35;
    puffs.push({
      x: 256 + Math.cos(angle) * rx,
      y: 254 + Math.sin(angle) * ry * 0.78,
      r: 48 + pseudoRand(i + 60) * 32,
      a: 0.32 + pseudoRand(i + 80) * 0.22,
      shade: angle < 0 ? 0.88 : 0.58,
    });
  }

  for (const puff of puffs) {
    const cg = clctx.createRadialGradient(
      puff.x - puff.r * 0.12,
      puff.y - puff.r * 0.22,
      puff.r * 0.06,
      puff.x,
      puff.y,
      puff.r,
    );
    const coreLum = Math.round(218 + puff.shade * 37);
    const midLum = Math.round(145 + puff.shade * 70);
    const edgeLum = Math.round(95 + puff.shade * 55);
    cg.addColorStop(0.0, `rgba(${coreLum}, ${coreLum}, ${Math.min(255, coreLum + 4)}, ${puff.a})`);
    cg.addColorStop(0.45, `rgba(${midLum}, ${midLum + 4}, ${Math.min(255, midLum + 10)}, ${puff.a * 0.72})`);
    cg.addColorStop(0.78, `rgba(${edgeLum}, ${edgeLum + 6}, ${edgeLum + 16}, ${puff.a * 0.26})`);
    cg.addColorStop(1.0, `rgba(${edgeLum}, ${edgeLum + 6}, ${edgeLum + 16}, 0)`);
    clctx.fillStyle = cg;
    clctx.beginPath();
    clctx.arc(puff.x, puff.y, puff.r, 0, Math.PI * 2);
    clctx.fill();
  }

  const cloudPuffMap = new THREE.CanvasTexture(cloudCanvas);
  cloudPuffMap.colorSpace = THREE.SRGBColorSpace;
  cloudPuffMap.anisotropy = anisotropy;

  // 9. Warm cabin interior glow texture for fuselage side observation windows
  const winCanvas = document.createElement('canvas');
  winCanvas.width = 128;
  winCanvas.height = 128;
  const wctx = winCanvas.getContext('2d')!;
  wctx.fillStyle = '#070b12';
  wctx.fillRect(0, 0, 128, 128);
  const winGlow = wctx.createRadialGradient(64, 46, 6, 64, 58, 62);
  winGlow.addColorStop(0.0, 'rgba(255, 224, 172, 0.92)');
  winGlow.addColorStop(0.45, 'rgba(235, 175, 102, 0.45)');
  winGlow.addColorStop(0.82, 'rgba(92, 118, 152, 0.14)');
  winGlow.addColorStop(1.0, 'rgba(12, 18, 28, 0.0)');
  wctx.fillStyle = winGlow;
  wctx.fillRect(0, 0, 128, 128);
  const cabinWindowGlowMap = new THREE.CanvasTexture(winCanvas);
  cabinWindowGlowMap.colorSpace = THREE.SRGBColorSpace;

  // 10. Cargo Ship Hull Paint & Waterline Texture (v: 0=keel bottom, 1=gunwale top -> canvas y: h bottom -> 0 top)
  const shipHullCanvas = document.createElement('canvas');
  shipHullCanvas.width = 2048;
  shipHullCanvas.height = 1024;
  const shctx = shipHullCanvas.getContext('2d')!;
  const hullVertGrad = shctx.createLinearGradient(0, 0, 0, 1024);
  hullVertGrad.addColorStop(0.0, '#263548');
  hullVertGrad.addColorStop(0.55, '#1b2636');
  hullVertGrad.addColorStop(0.66, '#151e2b');
  shctx.fillStyle = hullVertGrad;
  shctx.fillRect(0, 0, 2048, 1024);

  // Ultra-subtle welded shipyard steel plate tonal variation
  for (let px = 0; px < 2048; px += 64) {
    for (let py = 0; py < 660; py += 48) {
      const hash = ((px * 73856093) ^ (py * 19349663)) & 255;
      const alpha = (hash / 255) * 0.04;
      shctx.fillStyle = hash % 2 === 0 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
      shctx.fillRect(px, py, 64, 48);
    }
  }

  // Fleet accent sheer stripe along upper freeboard
  shctx.fillStyle = '#d97706';
  shctx.fillRect(0, 1024 * 0.13, 2048, 1024 * 0.028);
  shctx.fillStyle = '#e2e8f0';
  shctx.fillRect(0, 1024 * 0.165, 2048, 1024 * 0.011);

  // Crisp white waterline boot-top band (v ~ 0.34 -> canvas y ~ 0.66)
  shctx.fillStyle = '#dbe4ef';
  shctx.fillRect(0, 1024 * 0.642, 2048, 1024 * 0.024);

  // Deep anti-fouling crimson/oxide red lower hull below waterline
  const antifoulGrad = shctx.createLinearGradient(0, 1024 * 0.666, 0, 1024);
  antifoulGrad.addColorStop(0, '#812523');
  antifoulGrad.addColorStop(0.45, '#661b19');
  antifoulGrad.addColorStop(1, '#3f1010');
  shctx.fillStyle = antifoulGrad;
  shctx.fillRect(0, 1024 * 0.666, 2048, 1024 * 0.334);

  // Subtle welded strake seams
  shctx.strokeStyle = 'rgba(8, 12, 18, 0.18)';
  shctx.lineWidth = 1.5;
  for (let x = 0; x < 2048; x += 64) {
    shctx.beginPath();
    shctx.moveTo(x, 0);
    shctx.lineTo(x, 1024);
    shctx.stroke();
  }
  for (let y = 0; y < 1024; y += 48) {
    shctx.beginPath();
    shctx.moveTo(0, y);
    shctx.lineTo(2048, y);
    shctx.stroke();
  }

  // Draft markings & Plimsoll load line symbol
  shctx.fillStyle = 'rgba(235, 242, 250, 0.88)';
  shctx.strokeStyle = 'rgba(235, 242, 250, 0.88)';
  shctx.lineWidth = 3;
  for (const markX of [310, 1024, 1738]) {
    for (let t = 0; t < 6; t++) {
      shctx.fillRect(markX, 1024 * 0.56 + t * 22, 14, 4);
    }
  }
  // Midship Plimsoll ring
  shctx.beginPath();
  shctx.arc(1024, 1024 * 0.55, 16, 0, Math.PI * 2);
  shctx.stroke();
  shctx.fillRect(1000, 1024 * 0.55 - 2, 48, 4);

  // Subtle scupper & mooring chock dark openings along upper sheer + rust drips
  for (let sx = 120; sx < 1940; sx += 180) {
    shctx.fillStyle = '#0c1118';
    shctx.fillRect(sx, 1024 * 0.065, 18, 9);

    const rustGrad = shctx.createLinearGradient(sx, 1024 * 0.074, sx, 1024 * 0.44);
    rustGrad.addColorStop(0.0, 'rgba(138, 62, 28, 0.36)');
    rustGrad.addColorStop(0.35, 'rgba(116, 52, 24, 0.16)');
    rustGrad.addColorStop(1.0, 'rgba(90, 42, 20, 0.0)');
    shctx.fillStyle = rustGrad;
    shctx.fillRect(sx + 2, 1024 * 0.074, 14, 1024 * 0.366);
  }

  // Subtle salt-spray crust & waterline rust-streaking along the boot-top band
  const saltGrad = shctx.createLinearGradient(0, 1024 * 0.56, 0, 1024 * 0.655);
  saltGrad.addColorStop(0.0, 'rgba(205, 220, 236, 0.0)');
  saltGrad.addColorStop(0.65, 'rgba(205, 220, 236, 0.08)');
  saltGrad.addColorStop(1.0, 'rgba(220, 232, 245, 0.22)');
  shctx.fillStyle = saltGrad;
  shctx.fillRect(0, 1024 * 0.56, 2048, 1024 * 0.095);

  for (let rx = 24; rx < 2048; rx += 38) {
    const hHash = ((rx * 2654435761) >>> 0) % 100;
    const streakH = 38 + (hHash / 100) * 95;
    const streakW = 4 + (hHash % 7);
    const rg = shctx.createLinearGradient(rx, 1024 * 0.642 - streakH, rx, 1024 * 0.668);
    rg.addColorStop(0.0, 'rgba(128, 56, 28, 0.0)');
    rg.addColorStop(0.6, `rgba(122, 54, 26, ${0.14 + (hHash % 5) * 0.03})`);
    rg.addColorStop(1.0, 'rgba(92, 34, 20, 0.30)');
    shctx.fillStyle = rg;
    shctx.fillRect(rx, 1024 * 0.642 - streakH, streakW, streakH + 26);
  }

  const shipHullMap = new THREE.CanvasTexture(shipHullCanvas);
  shipHullMap.colorSpace = THREE.SRGBColorSpace;
  shipHullMap.wrapS = THREE.RepeatWrapping;
  shipHullMap.wrapT = THREE.ClampToEdgeWrapping;
  shipHullMap.anisotropy = anisotropy;

  // 11. Cargo Ship Hull Steel Plate Bump Map & Salt/Wet Roughness Map (Linear)
  const shipBumpCanvas = document.createElement('canvas');
  shipBumpCanvas.width = 1024;
  shipBumpCanvas.height = 512;
  const sbctx = shipBumpCanvas.getContext('2d')!;
  sbctx.fillStyle = '#808080';
  sbctx.fillRect(0, 0, 1024, 512);
  sbctx.strokeStyle = '#606060';
  sbctx.lineWidth = 1.5;
  for (let x = 0; x < 1024; x += 32) {
    sbctx.beginPath();
    sbctx.moveTo(x, 0);
    sbctx.lineTo(x, 512);
    sbctx.stroke();
  }
  for (let y = 0; y < 512; y += 24) {
    sbctx.beginPath();
    sbctx.moveTo(0, y);
    sbctx.lineTo(1024, y);
    sbctx.stroke();
  }
  const shipHullBump = new THREE.CanvasTexture(shipBumpCanvas);
  shipHullBump.wrapS = THREE.RepeatWrapping;
  shipHullBump.wrapT = THREE.ClampToEdgeWrapping;
  shipHullBump.anisotropy = anisotropy;

  const shipRoughCanvas = document.createElement('canvas');
  shipRoughCanvas.width = 1024;
  shipRoughCanvas.height = 512;
  const srctx = shipRoughCanvas.getContext('2d')!;
  srctx.fillStyle = 'rgb(112, 112, 112)'; // ~0.44 painted freeboard
  srctx.fillRect(0, 0, 1024, 512);
  // Matte salt & rust zone just above waterline
  const saltRough = srctx.createLinearGradient(0, 512 * 0.56, 0, 512 * 0.65);
  saltRough.addColorStop(0.0, 'rgba(195, 195, 195, 0)');
  saltRough.addColorStop(1.0, 'rgba(198, 198, 198, 0.85)');
  srctx.fillStyle = saltRough;
  srctx.fillRect(0, 512 * 0.56, 1024, 512 * 0.09);
  // Wet glossy wave-wash zone below/at waterline (~0.20)
  srctx.fillStyle = 'rgb(52, 52, 52)';
  srctx.fillRect(0, 512 * 0.65, 1024, 512 * 0.35);
  const shipHullRoughness = new THREE.CanvasTexture(shipRoughCanvas);
  shipHullRoughness.wrapS = THREE.RepeatWrapping;
  shipHullRoughness.wrapT = THREE.ClampToEdgeWrapping;
  shipHullRoughness.anisotropy = anisotropy;

  // 12. Cargo Ship Main Weather Deck Texture
  const shipDeckCanvas = document.createElement('canvas');
  shipDeckCanvas.width = 1024;
  shipDeckCanvas.height = 1024;
  const sdctx = shipDeckCanvas.getContext('2d')!;
  sdctx.fillStyle = '#242e3b';
  sdctx.fillRect(0, 0, 1024, 1024);
  sdctx.strokeStyle = 'rgba(12, 16, 24, 0.25)';
  sdctx.lineWidth = 2;
  for (let x = 0; x < 1024; x += 64) {
    sdctx.beginPath();
    sdctx.moveTo(x, 0);
    sdctx.lineTo(x, 1024);
    sdctx.stroke();
  }
  for (let y = 0; y < 1024; y += 64) {
    sdctx.beginPath();
    sdctx.moveTo(0, y);
    sdctx.lineTo(1024, y);
    sdctx.stroke();
  }
  sdctx.strokeStyle = 'rgba(217, 155, 42, 0.78)';
  sdctx.lineWidth = 10;
  sdctx.strokeRect(42, 42, 940, 940);
  const shipDeckMap = new THREE.CanvasTexture(shipDeckCanvas);
  shipDeckMap.colorSpace = THREE.SRGBColorSpace;
  shipDeckMap.anisotropy = anisotropy;

  // 13. Corrugated Shipping Container Albedo (with seam AO & subtle edge wear), Bump, Normal & Roughness Maps
  const contCanvas = document.createElement('canvas');
  contCanvas.width = 512;
  contCanvas.height = 512;
  const ccctx = contCanvas.getContext('2d')!;
  ccctx.fillStyle = '#f2f4f7';
  ccctx.fillRect(0, 0, 512, 512);
  const ribW = 14;
  for (let x = 26; x < 486; x += ribW) {
    const ribGrad = ccctx.createLinearGradient(x, 0, x + ribW, 0);
    ribGrad.addColorStop(0.0, '#aeb7c4');
    ribGrad.addColorStop(0.30, '#ffffff');
    ribGrad.addColorStop(0.68, '#9aa5b4');
    ribGrad.addColorStop(1.0, '#ced6e0');
    ccctx.fillStyle = ribGrad;
    ccctx.fillRect(x, 24, ribW, 464);
  }
  // Ambient-occlusion darkening along top/bottom rail seams & structural steel rails
  const topAo = ccctx.createLinearGradient(0, 22, 0, 68);
  topAo.addColorStop(0.0, 'rgba(15, 20, 28, 0.34)');
  topAo.addColorStop(1.0, 'rgba(15, 20, 28, 0.0)');
  ccctx.fillStyle = topAo;
  ccctx.fillRect(0, 22, 512, 46);
  const botAo = ccctx.createLinearGradient(0, 444, 0, 490);
  botAo.addColorStop(0.0, 'rgba(15, 20, 28, 0.0)');
  botAo.addColorStop(1.0, 'rgba(15, 20, 28, 0.38)');
  ccctx.fillStyle = botAo;
  ccctx.fillRect(0, 444, 512, 46);

  ccctx.fillStyle = '#aeb8c6';
  ccctx.fillRect(0, 0, 512, 24);
  ccctx.fillRect(0, 488, 512, 24);
  ccctx.fillRect(0, 0, 24, 512);
  ccctx.fillRect(488, 0, 24, 512);
  // Subtle bare-steel edge wear highlights along outer corner posts & rails
  ccctx.strokeStyle = 'rgba(232, 238, 246, 0.48)';
  ccctx.lineWidth = 2;
  ccctx.strokeRect(24, 24, 464, 464);
  ccctx.fillStyle = '#8b97a8';
  ccctx.fillRect(0, 0, 32, 32);
  ccctx.fillRect(480, 0, 32, 32);
  ccctx.fillRect(0, 480, 32, 32);
  ccctx.fillRect(480, 480, 32, 32);
  // Crisp white ISO container serial & weight stencils
  ccctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ccctx.fillRect(40, 44, 96, 16);
  ccctx.fillRect(40, 68, 60, 10);
  ccctx.fillRect(398, 44, 72, 20);
  const containerCorrugatedMap = new THREE.CanvasTexture(contCanvas);
  containerCorrugatedMap.colorSpace = THREE.SRGBColorSpace;
  containerCorrugatedMap.anisotropy = anisotropy;

  const contBumpCanvas = document.createElement('canvas');
  contBumpCanvas.width = 512;
  contBumpCanvas.height = 512;
  const cbctx = contBumpCanvas.getContext('2d')!;
  cbctx.fillStyle = '#808080';
  cbctx.fillRect(0, 0, 512, 512);
  for (let x = 26; x < 486; x += ribW) {
    const bg = cbctx.createLinearGradient(x, 0, x + ribW, 0);
    bg.addColorStop(0.0, '#555555');
    bg.addColorStop(0.45, '#c8c8c8');
    bg.addColorStop(0.85, '#484848');
    bg.addColorStop(1.0, '#808080');
    cbctx.fillStyle = bg;
    cbctx.fillRect(x, 20, ribW, 472);
  }
  const containerCorrugatedBump = new THREE.CanvasTexture(contBumpCanvas);
  containerCorrugatedBump.anisotropy = anisotropy;

  // Corrugated steel normal map (512x512 tangent space)
  const contNormSize = 512;
  const contNormData = new Uint8Array(contNormSize * contNormSize * 4);
  for (let y = 0; y < contNormSize; y++) {
    for (let x = 0; x < contNormSize; x++) {
      const idx = (y * contNormSize + x) * 4;
      let dx = 0;
      let dy = 0;
      if (y > 24 && y < 488 && x > 24 && x < 488) {
        const ribPhase = ((x - 26) / ribW) * Math.PI * 2;
        dx = Math.cos(ribPhase) * 0.72;
        dy = Math.sin(y * 0.25) * 0.04;
      } else {
        // Beveled structural frame ridge
        if (y === 24 || y === 488) dy = y === 24 ? -0.45 : 0.45;
        if (x === 24 || x === 488) dx = x === 24 ? -0.45 : 0.45;
      }
      const len = Math.hypot(dx, dy, 1.0);
      contNormData[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      contNormData[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      contNormData[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
      contNormData[idx + 3] = 255;
    }
  }
  const containerNormalMap = new THREE.DataTexture(contNormData, contNormSize, contNormSize, THREE.RGBAFormat);
  containerNormalMap.colorSpace = THREE.NoColorSpace;
  containerNormalMap.anisotropy = anisotropy;
  containerNormalMap.needsUpdate = true;

  // Corrugated steel roughness map (512x512, base ~0.55 with glossy edge wear & weathered recesses)
  const contRoughCanvas = document.createElement('canvas');
  contRoughCanvas.width = 512;
  contRoughCanvas.height = 512;
  const crctx = contRoughCanvas.getContext('2d')!;
  crctx.fillStyle = 'rgb(255, 255, 255)'; // Multiplies material roughness: 0.55 -> 0.55
  crctx.fillRect(0, 0, 512, 512);
  for (let x = 26; x < 486; x += ribW) {
    const rg = crctx.createLinearGradient(x, 0, x + ribW, 0);
    rg.addColorStop(0.0, 'rgb(218, 218, 218)'); // slightly shinier rib crest wear
    rg.addColorStop(0.5, 'rgb(255, 255, 255)');
    rg.addColorStop(1.0, 'rgb(235, 235, 235)');
    crctx.fillStyle = rg;
    crctx.fillRect(x, 24, ribW, 464);
  }
  // Shinier scraped bare-metal rail edges
  crctx.strokeStyle = 'rgb(165, 165, 165)';
  crctx.lineWidth = 4;
  crctx.strokeRect(24, 24, 464, 464);
  const containerRoughnessMap = new THREE.CanvasTexture(contRoughCanvas);
  containerRoughnessMap.colorSpace = THREE.NoColorSpace;
  containerRoughnessMap.anisotropy = anisotropy;

  // 13b. Dual Seamless Periodic Ocean Wave Normal Maps (512x512) for Crisp Moonlight Facet Glints
  const buildSeamlessOceanNormalMap = (
    waves: { kx: number; ky: number; amp: number; phase: number }[],
    slopeGain: number,
  ): THREE.DataTexture => {
    const size = 512;
    const data = new Uint8Array(size * size * 4);
    const twoPi = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      const v = (y / size) * twoPi;
      for (let x = 0; x < size; x++) {
        const u = (x / size) * twoPi;
        let dhdu = 0;
        let dhdv = 0;
        for (let w = 0; w < waves.length; w++) {
          const wv = waves[w];
          const p = wv.kx * u + wv.ky * v + wv.phase;
          const c = Math.cos(p) * wv.amp;
          const c2 = Math.cos(p * 2.0 + 0.4) * wv.amp * 0.28;
          dhdu += (c + c2 * 2.0) * wv.kx;
          dhdv += (c + c2 * 2.0) * wv.ky;
        }
        const gx = -dhdu * slopeGain;
        const gy = -dhdv * slopeGain;
        const len = Math.hypot(gx, gy, 1.0);
        const idx = (y * size + x) * 4;
        data[idx] = Math.round(((gx / len) * 0.5 + 0.5) * 255);
        data[idx + 1] = Math.round(((gy / len) * 0.5 + 0.5) * 255);
        data[idx + 2] = Math.round(((1.0 / len) * 0.5 + 0.5) * 255);
        data[idx + 3] = 255;
      }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  };

  const oceanNormalMapA = buildSeamlessOceanNormalMap(
    [
      { kx: 2, ky: 3, amp: 0.022, phase: 0.3 },
      { kx: -3, ky: 2, amp: 0.019, phase: 1.4 },
      { kx: 4, ky: -1, amp: 0.014, phase: 2.2 },
      { kx: -1, ky: 5, amp: 0.012, phase: 0.8 },
      { kx: 5, ky: 4, amp: 0.009, phase: 4.1 },
      { kx: -6, ky: 3, amp: 0.008, phase: 2.9 },
      { kx: 3, ky: -7, amp: 0.006, phase: 5.0 },
      { kx: 7, ky: 6, amp: 0.005, phase: 1.7 },
    ],
    0.72,
  );

  const oceanNormalMapB = buildSeamlessOceanNormalMap(
    [
      { kx: 5, ky: 7, amp: 0.011, phase: 0.6 },
      { kx: -8, ky: 5, amp: 0.009, phase: 2.4 },
      { kx: 9, ky: -4, amp: 0.007, phase: 3.7 },
      { kx: -6, ky: -10, amp: 0.006, phase: 1.1 },
      { kx: 12, ky: 7, amp: 0.0045, phase: 4.9 },
      { kx: -11, ky: 13, amp: 0.0038, phase: 0.2 },
      { kx: 15, ky: -9, amp: 0.003, phase: 2.8 },
      { kx: -17, ky: 14, amp: 0.0024, phase: 5.4 },
    ],
    0.78,
  );

  // 13c. Soft Spray / Mist Particle Sprite Texture (128x128)
  const sprayCanvas = document.createElement('canvas');
  sprayCanvas.width = 128;
  sprayCanvas.height = 128;
  const spmCtx = sprayCanvas.getContext('2d')!;
  const sprayGrad = spmCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  sprayGrad.addColorStop(0.0, 'rgba(235, 245, 255, 0.92)');
  sprayGrad.addColorStop(0.35, 'rgba(200, 222, 245, 0.52)');
  sprayGrad.addColorStop(0.75, 'rgba(150, 182, 218, 0.14)');
  sprayGrad.addColorStop(1.0, 'rgba(120, 155, 195, 0.0)');
  spmCtx.fillStyle = sprayGrad;
  spmCtx.fillRect(0, 0, 128, 128);
  const sprayMistMap = new THREE.CanvasTexture(sprayCanvas);
  sprayMistMap.colorSpace = THREE.SRGBColorSpace;

  // 14. Cargo Ship Bridge & Accommodation Window Glow Texture
  const brCanvas = document.createElement('canvas');
  brCanvas.width = 256;
  brCanvas.height = 128;
  const brctx = brCanvas.getContext('2d')!;
  brctx.fillStyle = '#070b12';
  brctx.fillRect(0, 0, 256, 128);
  const brGrad = brctx.createRadialGradient(128, 72, 10, 128, 68, 115);
  brGrad.addColorStop(0.0, 'rgba(255, 226, 174, 0.95)');
  brGrad.addColorStop(0.45, 'rgba(242, 182, 98, 0.48)');
  brGrad.addColorStop(0.80, 'rgba(92, 152, 198, 0.16)');
  brGrad.addColorStop(1.0, 'rgba(10, 16, 26, 0.0)');
  brctx.fillStyle = brGrad;
  brctx.fillRect(0, 0, 256, 128);
  const bridgeWindowGlowMap = new THREE.CanvasTexture(brCanvas);
  bridgeWindowGlowMap.colorSpace = THREE.SRGBColorSpace;

  const liveryCache = new Map<
    string,
    { fuselageMap: THREE.CanvasTexture; wingMap: THREE.CanvasTexture; tailMap: THREE.CanvasTexture }
  >();

  const getLiveryMaps = (spec: LiverySpec) => {
    const cached = liveryCache.get(spec.id);
    if (cached) return cached;
    const entry = {
      fuselageMap: buildFuselageLiveryMap(spec, anisotropy),
      wingMap: buildWingLiveryMap(spec, anisotropy),
      tailMap: buildTailLiveryMap(spec, anisotropy),
    };
    liveryCache.set(spec.id, entry);
    return entry;
  };

  return {
    fuselageBump,
    wingBump,
    wingRoughness,
    wingMetalness,
    spinnerRoughness,
    nacelleMap,
    nacelleRoughness,
    haloGlowMap,
    lightConeMap,
    cloudPuffMap,
    cabinWindowGlowMap,
    shipHullMap,
    shipHullBump,
    shipHullRoughness,
    shipDeckMap,
    containerCorrugatedMap,
    containerCorrugatedBump,
    containerNormalMap,
    containerRoughnessMap,
    oceanNormalMapA,
    oceanNormalMapB,
    sprayMistMap,
    bridgeWindowGlowMap,
    getLiveryMaps,
    dispose: () => {
      fuselageBump.dispose();
      wingBump.dispose();
      wingRoughness.dispose();
      wingMetalness.dispose();
      spinnerRoughness.dispose();
      nacelleMap.dispose();
      nacelleRoughness.dispose();
      haloGlowMap.dispose();
      lightConeMap.dispose();
      cloudPuffMap.dispose();
      cabinWindowGlowMap.dispose();
      shipHullMap.dispose();
      shipHullBump.dispose();
      shipHullRoughness.dispose();
      shipDeckMap.dispose();
      containerCorrugatedMap.dispose();
      containerCorrugatedBump.dispose();
      containerNormalMap.dispose();
      containerRoughnessMap.dispose();
      oceanNormalMapA.dispose();
      oceanNormalMapB.dispose();
      sprayMistMap.dispose();
      bridgeWindowGlowMap.dispose();
      liveryCache.forEach((entry) => {
        entry.fuselageMap.dispose();
        entry.wingMap.dispose();
        entry.tailMap.dispose();
      });
      liveryCache.clear();
    },
  };
}
