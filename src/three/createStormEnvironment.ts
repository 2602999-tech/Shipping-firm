import * as THREE from 'three';
import { ProceduralTextureSet } from './textures';

export interface StormEnvironmentHandle {
  group: THREE.Group;
  triggerLightning: () => void;
  setStageMode: (
    stage: 'sky' | 'sea',
    fogDensity: number,
    mistAlpha: number,
    trailsVisible: boolean,
  ) => void;
  getLightningState: (outFlashDir: THREE.Vector3, outMoonDir: THREE.Vector3) => number;
  update: (
    elapsed: number,
    delta: number,
    portTip: THREE.Vector3,
    starboardTip: THREE.Vector3,
    cameraPos: THREE.Vector3,
    reducedMotion: boolean,
    landingLights?: boolean,
  ) => void;
  dispose: () => void;
}

const _dummy = new THREE.Object3D();
const _trailDir = new THREE.Vector3();
const _toCam = new THREE.Vector3();
const _side = new THREE.Vector3();
const _curPt = new THREE.Vector3();
const _nextPt = new THREE.Vector3();

export function createStormEnvironment(
  textures: ProceduralTextureSet,
  scene: THREE.Scene,
): StormEnvironmentHandle {
  const group = new THREE.Group();
  group.name = 'CloudyNightEnvironment';

  // Horizon-matched deep nocturnal fog (#07101f) for seamless ocean dissolve
  const fogColor = new THREE.Color(0x07101f);
  scene.background = fogColor.clone();
  scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0105);

  const moonDirection = new THREE.Vector3(0.42, 0.56, -0.71).normalize();

  // =========================================================================
  // 1. MULTI-LAYERED NIGHT SKY DOME SHADER (Domain-Warped Clouds, Moon & Stars)
  // =========================================================================
  const skyUniforms = {
    uTime: { value: 0 },
    uLightning: { value: 0 },
    uFlashDir: { value: new THREE.Vector3(-0.6, 0.35, -0.7).normalize() },
    uMoonDir: { value: moonDirection },
    uFogColor: { value: fogColor.clone() },
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldDir;
      uniform float uTime;
      uniform float uLightning;
      uniform vec3 uFlashDir;
      uniform vec3 uMoonDir;
      uniform vec3 uFogColor;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.54;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          v += a * noise(p);
          p = rot * p * 2.05 + vec2(13.1, 7.7);
          a *= 0.48;
        }
        return v;
      }

      float starLayer(vec3 dir, float scale, float threshold) {
        vec2 uv = dir.xz / (abs(dir.y) + 0.45) * scale;
        vec2 id = floor(uv);
        vec2 gv = fract(uv) - 0.5;
        float r = hash(id);
        if (r < threshold) return 0.0;
        vec2 offset = vec2(hash(id + 17.3), hash(id + 43.9)) - 0.5;
        float d = length(gv - offset * 0.65);
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.8 + r * 4.0) + r * 62.8);
        return smoothstep(0.09, 0.0, d) * twinkle * smoothstep(threshold, 1.0, r);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);

        vec3 abyssColor = vec3(0.008, 0.015, 0.030);
        vec3 horizonColor = vec3(0.042, 0.072, 0.132);
        vec3 zenithColor = vec3(0.007, 0.014, 0.032);

        vec3 col = mix(abyssColor, horizonColor, smoothstep(0.16, 0.50, h));
        col = mix(col, zenithColor, smoothstep(0.50, 0.94, h));

        // Atmospheric twilight glow band rising softly just above the #07101f horizon
        float horizonGlow = exp(-pow((dir.y - 0.08) / 0.12, 2.0)) * smoothstep(-0.01, 0.08, dir.y);
        col += vec3(0.036, 0.065, 0.125) * horizonGlow;

        // Domain-warped high & mid-altitude night cloud strata
        vec2 skyUv = dir.xz / (abs(dir.y) + 0.28);
        float wNoise = fbm(skyUv * 0.85 + vec2(uTime * 0.016, uTime * 0.022));
        vec2 warp = vec2(wNoise, wNoise * 0.78 + 0.2);
        float cloudBase = fbm(skyUv * 1.25 + warp * 0.52 + vec2(uTime * 0.024, uTime * 0.042));
        float cloudDetail = fbm(skyUv * 2.6 - warp * 0.32 + vec2(uTime * 0.038, uTime * 0.060));
        float cloudDensity = smoothstep(0.32, 0.78, mix(cloudBase, cloudDetail, 0.35));
        float horizonAtten = smoothstep(0.01, 0.18, max(dir.y, 0.0));

        // Faint stars peeking through thin upper cloud breaks
        if (dir.y > 0.03) {
          float starClear = (1.0 - smoothstep(0.15, 0.52, cloudDensity)) * smoothstep(0.03, 0.28, dir.y);
          float stars = starLayer(dir, 52.0, 0.945) * 0.75 + starLayer(dir, 94.0, 0.968) * 0.45;
          col += vec3(0.75, 0.86, 1.0) * stars * starClear;
        }

        // Soft moon disc + silver lunar corona piercing upper cloud strata
        float moonDot = max(dot(dir, uMoonDir), 0.0);
        float moonDisc = smoothstep(0.9988, 0.9994, moonDot) * (1.0 - cloudDensity * 0.82);
        float moonCorona = pow(moonDot, 28.0) * 0.42 + pow(moonDot, 5.0) * 0.11;
        float silverRim = pow(moonDot, 6.0) * smoothstep(0.25, 0.65, cloudDensity) * (1.0 - cloudDensity * 0.65);

        col += vec3(0.92, 0.96, 1.05) * moonDisc * 1.5;
        col += vec3(0.38, 0.56, 0.85) * moonCorona * (1.0 - cloudDensity * 0.45);
        col += vec3(0.28, 0.42, 0.65) * silverRim * 0.35;

        // Cloud layer albedo + edge ridges
        vec3 cloudBodyCol = mix(vec3(0.015, 0.026, 0.048), vec3(0.055, 0.088, 0.145), cloudDetail);
        col = mix(col, cloudBodyCol, cloudDensity * 0.62 * horizonAtten);

        // Subsurface sheet lightning illumination inside cloud banks
        float flashAlign = max(dot(dir, uFlashDir), 0.0);
        float cloudScatter = 0.28 + 1.15 * pow(cloudDensity, 1.3) * (1.15 - cloudBase * 0.4);
        float sheetFlash = (pow(flashAlign, 3.2) * 1.35 + pow(flashAlign, 1.2) * 0.28) * cloudScatter;
        col += vec3(0.55, 0.75, 1.05) * sheetFlash * uLightning * 1.45 * horizonAtten;

        // Dissolve seamlessly into exact FogExp2 #07101f at the horizon seam
        float horizonDissolve = smoothstep(0.11, -0.01, dir.y);
        col = mix(col, uFogColor, horizonDissolve);

        // Subtle anti-banding dither for silky dark twilight sky gradients
        col += (hash(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) / 255.0;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  // Render after opaque ocean/ship/plane (depthWrite=false, depthTest=true) so early-Z skips occluded sky pixels
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(5600, 48, 32), skyMat);
  skyDome.renderOrder = 10;
  group.add(skyDome);

  // =========================================================================
  // 2. 3D VERTEX-DISPLACED STORM CLOUD BLANKET (Well Below Aircraft)
  // =========================================================================
  const blanketUniforms = {
    uTime: { value: 0 },
    uLightning: { value: 0 },
    uLandingLights: { value: 1.0 },
    uFlashDir: { value: skyUniforms.uFlashDir.value },
    uMoonDir: { value: moonDirection },
    uFogColor: { value: fogColor.clone() },
    uFogDensity: { value: 0.0105 },
  };

  const blanketGeo = new THREE.PlaneGeometry(280, 280, 76, 76);
  blanketGeo.rotateX(-Math.PI / 2);

  const blanketMat = new THREE.ShaderMaterial({
    uniforms: blanketUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      uniform float uTime;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalDir;
      varying float vCrestHeight;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float billowFbm(vec2 p) {
        float v = 0.0;
        float a = 0.58;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 3; i++) {
          float n = noise(p);
          // C2-smooth rounded cloud domes with zero V-creases
          float dome = sin(n * 3.14159265);
          v += a * dome * dome;
          p = rot * p * 2.02 + vec2(7.3, 11.9);
          a *= 0.48;
        }
        return v;
      }

      float evalHeight(vec2 xz) {
        vec2 flow = xz * 0.036 + vec2(0.0, uTime * 0.25);
        float broadDomes = billowFbm(flow);
        float subPuffs = billowFbm(flow * 2.05 + vec2(3.1, uTime * 0.13));
        return broadDomes * 4.3 + subPuffs * 1.25;
      }

      void main() {
        vUv = uv;
        vec3 pos = position;

        // Displace vertices upward into silky 3D cloud domes (stays well below plane)
        vec4 worldBase = modelMatrix * vec4(pos, 1.0);
        float h = evalHeight(worldBase.xz);
        float eps = 2.0;
        float hx = evalHeight(worldBase.xz + vec2(eps, 0.0));
        float hz = evalHeight(worldBase.xz + vec2(0.0, eps));

        pos.y += h;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vCrestHeight = clamp(h / 5.3, 0.0, 1.0);
        vNormalDir = normalize(vec3(h - hx, eps * 0.92, h - hz));

        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uLightning;
      uniform float uLandingLights;
      uniform vec3 uFlashDir;
      uniform vec3 uMoonDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vNormalDir;
      varying float vCrestHeight;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float puffFbm(vec2 p) {
        float v = 0.0;
        float a = 0.64;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 2; i++) {
          float n = noise(p);
          float dome = sin(n * 3.14159265);
          v += a * dome;
          p = rot * p * 2.12 + vec2(5.7, 9.3);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec2 centered = vUv - 0.5;
        float radial = length(centered) * 2.0;
        float edgeFade = smoothstep(0.98, 0.42, radial);
        if (edgeFade < 0.005) discard;

        vec2 detailUv = vWorldPos.xz * 0.070 + vec2(0.0, uTime * 0.25 * 1.944);
        float puffDetail = puffFbm(detailUv);
        float microTuft = puffFbm(detailUv * 2.3 - vec2(uTime * 0.07, 0.0));

        vec3 N = normalize(vNormalDir);
        float moonDiff = clamp(dot(N, normalize(uMoonDir)) * 0.55 + 0.45, 0.0, 1.0);
        float upFacing = clamp(N.y * 0.6 + 0.4, 0.0, 1.0);

        // Smooth velvety gradient from dark storm valleys to bright moonlit white cloud ridges
        float topMask = smoothstep(0.22, 0.84, vCrestHeight * 0.72 + puffDetail * 0.34 + microTuft * 0.14);
        float sunlitTop = smoothstep(0.30, 0.94, topMask * (0.55 + moonDiff * 0.45) * upFacing);

        vec3 stormValley = vec3(0.018, 0.029, 0.056);
        vec3 stormBody = vec3(0.095, 0.135, 0.205);
        vec3 moonlitWhite = vec3(0.61, 0.68, 0.77);

        vec3 col = mix(stormValley, stormBody, smoothstep(0.06, 0.56, topMask));
        col = mix(col, moonlitWhite, sunlitTop * 0.88);

        // Subtle cool floodlight scatter beneath the aircraft nose when active
        float noseDist = length(vWorldPos.xz - vec2(0.0, 6.5));
        float floodGlow = exp(-noseDist * 0.075) * uLandingLights;
        col += vec3(0.22, 0.28, 0.36) * floodGlow * (0.35 + 0.65 * topMask);

        // Directional lightning illumination across the 3D cloud domes
        float flashAlign = clamp(dot(N, normalize(uFlashDir)) * 0.5 + 0.5, 0.0, 1.0);
        col += vec3(0.50, 0.68, 0.96) * uLightning * (0.18 + flashAlign * 0.75) * (0.35 + 0.65 * topMask);

        // Match scene FogExp2 into deep night horizon
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor * 0.92, 0.0, 1.0));

        col += (hash(gl_FragCoord.xy + fract(uTime) * 19.0) - 0.5) / 255.0;

        float alpha = clamp((0.86 + vCrestHeight * 0.12) * edgeFade, 0.0, 0.96);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const blanketMesh = new THREE.Mesh(blanketGeo, blanketMat);
  blanketMesh.position.set(0, -14.2, 0);
  blanketMesh.renderOrder = -4;
  blanketMesh.frustumCulled = false;
  group.add(blanketMesh);

  // =========================================================================
  // 3. MEDIUM-DENSITY CUMULUS CLOUD CLUSTERS (Bright White Tops / Dark Bases)
  // =========================================================================
  const lowerClusterCount = 26;
  const puffsPerCluster = 4;
  const lowerCloudCount = lowerClusterCount * puffsPerCluster; // 104 sculpted cumulus puffs
  const highCloudCount = 12; // Subtle sparse high-altitude night veil
  const cloudCount = lowerCloudCount + highCloudCount;
  const cloudGeo = new THREE.PlaneGeometry(1, 1);

  const cloudSeeds = new Float32Array(cloudCount);
  const cloudLayers = new Float32Array(cloudCount);

  interface CloudParticle {
    x: number;
    y: number;
    z: number;
    scaleX: number;
    scaleY: number;
    rot: number;
    speed: number;
    seed: number;
    isHigh: boolean;
  }

  const clouds: CloudParticle[] = [];

  // Build overlapping cumulus clusters distributed cleanly across the under-plane sky
  for (let cIdx = 0; cIdx < lowerClusterCount; cIdx++) {
    // Stratified grid jitter so coverage is continuous without barren gaps
    const gx = (cIdx % 7) / 6 - 0.5;
    const gz = Math.floor(cIdx / 7) / 3 - 0.5;
    const clusterX = gx * 145 + (Math.random() - 0.5) * 20;
    const clusterZ = gz * 210 + (Math.random() - 0.5) * 26;
    const clusterY = -10.8 - Math.random() * 4.2; // Strictly well below plane (-10.8 to -15.0 center)
    const clusterSpeed = 9.5 + Math.random() * 4.5;

    for (let p = 0; p < puffsPerCluster; p++) {
      const idx = cIdx * puffsPerCluster + p;
      const isCrown = p === 0;
      const ox = (Math.random() - 0.5) * 14.0;
      const oz = (Math.random() - 0.5) * 14.0;
      const oy = isCrown ? 1.4 + Math.random() * 1.2 : (Math.random() - 0.5) * 2.2;
      const scaleX = isCrown ? 25 + Math.random() * 10 : 21 + Math.random() * 14;
      const scaleY = scaleX * (0.56 + Math.random() * 0.18);
      const seed = Math.random() * 100.0;

      cloudSeeds[idx] = seed;
      cloudLayers[idx] = isCrown ? 0.25 : 0.0;

      clouds.push({
        x: clusterX + ox,
        y: Math.min(-8.4, clusterY + oy),
        z: clusterZ + oz,
        scaleX,
        scaleY,
        rot: (Math.random() - 0.5) * 0.22,
        speed: clusterSpeed,
        seed,
        isHigh: false,
      });
    }
  }

  // Sparse upper-troposphere night wisps well above the aircraft
  for (let i = 0; i < highCloudCount; i++) {
    const idx = lowerCloudCount + i;
    const seed = Math.random() * 100.0;
    const scaleX = 28 + Math.random() * 24;
    cloudSeeds[idx] = seed;
    cloudLayers[idx] = 1.0;

    clouds.push({
      x: (Math.random() - 0.5) * 165,
      y: 18 + Math.random() * 16,
      z: (Math.random() - 0.5) * 165,
      scaleX,
      scaleY: scaleX * (0.40 + Math.random() * 0.16),
      rot: (Math.random() - 0.5) * 0.28,
      speed: 8 + Math.random() * 4,
      seed,
      isHigh: true,
    });
  }

  cloudGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(cloudSeeds, 1));
  cloudGeo.setAttribute('aLayer', new THREE.InstancedBufferAttribute(cloudLayers, 1));

  const cloudUniforms = {
    uMap: { value: textures.cloudPuffMap },
    uTime: { value: 0 },
    uLightning: { value: 0 },
    uLandingLights: { value: 1.0 },
    uFlashDir: { value: skyUniforms.uFlashDir.value },
    uMoonDir: { value: moonDirection },
    uFogColor: { value: fogColor.clone() },
    uFogDensity: { value: 0.0105 },
  };

  const cloudMat = new THREE.ShaderMaterial({
    uniforms: cloudUniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute float aSeed;
      attribute float aLayer;

      varying vec2 vUv;
      varying float vSeed;
      varying float vLayer;
      varying vec3 vWorldPos;
      varying float vDistFade;
      varying float vCamDist;

      void main() {
        vUv = uv;
        vSeed = aSeed;
        vLayer = aLayer;

        // View-aligned billboarding for volumetric cumulus depth from every orbit angle
        vec4 instOriginWorld = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        float sy = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));

        vec4 mvCenter = viewMatrix * instOriginWorld;
        float c = cos(aSeed * 0.05) * 0.10;
        vec2 localOff = position.xy * vec2(sx, sy);
        vec2 tilted = vec2(localOff.x - localOff.y * c, localOff.y + localOff.x * c);
        mvCenter.xy += tilted;

        vWorldPos = instOriginWorld.xyz;
        float dist = length(mvCenter.xyz);
        vCamDist = dist;
        float wrapFade = smoothstep(115.0, 74.0, abs(vWorldPos.z)) * smoothstep(115.0, 74.0, abs(vWorldPos.x));
        vDistFade = smoothstep(138.0, 48.0, dist) * smoothstep(5.5, 13.0, dist) * wrapFade;

        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uTime;
      uniform float uLightning;
      uniform float uLandingLights;
      uniform vec3 uFlashDir;
      uniform vec3 uMoonDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vSeed;
      varying float vLayer;
      varying vec3 vWorldPos;
      varying float vDistFade;
      varying float vCamDist;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec4 puff = texture2D(uMap, vUv);
        if (puff.a < 0.02) discard;

        // Soft wispy cumulus silhouette breakup (single noise lookup for crisp fillrate)
        vec2 nUv = vUv * 3.8 + vec2(vSeed * 1.7, uTime * 0.035);
        float wisp = noise(nUv);
        float sculptedAlpha = puff.a * smoothstep(0.10, 0.62, puff.a * 0.92 + wisp * 0.24);

        float layerOpacity = vLayer > 0.75 ? 0.34 : 0.78;
        float alpha = sculptedAlpha * vDistFade * layerOpacity;
        if (alpha < 0.006) discard;

        // Dark storm-cloud base transitioning up to bright moonlit white cumulus tops
        float topGradient = smoothstep(0.22, 0.78, vUv.y);
        float lobeHighlight = clamp(puff.r * 0.75 + topGradient * 0.45, 0.0, 1.0);
        float whiteMask = smoothstep(0.30, 0.88, topGradient * 0.74 + lobeHighlight * 0.32 + wisp * 0.08);

        vec3 stormUnder = vec3(0.020, 0.034, 0.064);
        vec3 cloudMid = vec3(0.145, 0.195, 0.285);
        vec3 brightMoonTop = vec3(0.65, 0.72, 0.81);

        vec3 col = mix(stormUnder, cloudMid, smoothstep(0.06, 0.56, topGradient + wisp * 0.14));
        float moonScatter = pow(max(dot(normalize(vec3(vWorldPos.x * 0.35, 1.0, vWorldPos.z * 0.35)), uMoonDir), 0.0), 1.4);
        col = mix(col, brightMoonTop * (0.88 + 0.16 * moonScatter), whiteMask);

        if (vLayer > 0.75) {
          // High-altitude wisps stay moody and subtle
          col = mix(vec3(0.035, 0.055, 0.095), vec3(0.24, 0.32, 0.45), whiteMask * 0.65);
        } else {
          // Subtle aircraft nose floodlight scatter on close under-plane cumulus tops
          float noseDist = length(vWorldPos.xz - vec2(0.0, 6.5));
          float floodScatter = exp(-noseDist * 0.075) * uLandingLights;
          col += vec3(0.20, 0.26, 0.34) * floodScatter * whiteMask;
        }

        // Lightning flash illumination on cumulus crowns and edges
        float flashProximity = pow(max(dot(normalize(vWorldPos), uFlashDir), 0.0), 1.6);
        float edgeScatter = (1.0 - smoothstep(0.18, 0.72, puff.a)) * 0.45 + 0.55;
        col += vec3(0.52, 0.72, 1.02) * uLightning * (0.20 + flashProximity * 1.15) * edgeScatter * (0.35 + 0.65 * whiteMask);

        // Distance fog blend matching scene FogExp2
        float fogFactor = 1.0 - exp(-pow(vCamDist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor * 0.90, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = -2;
  group.add(cloudMesh);

  // Volumetric transition cloud-veil sprites for smooth descent/ascent through clouds
  const diveVeilGroup = new THREE.Group();
  diveVeilGroup.visible = false;
  group.add(diveVeilGroup);
  const diveVeilSprites: { sprite: THREE.Sprite; mat: THREE.SpriteMaterial; baseOffset: THREE.Vector3; driftSpeed: number }[] = [];
  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2;
    const dist = 5.5 + (i % 3) * 3.8;
    const mat = new THREE.SpriteMaterial({
      map: textures.cloudPuffMap,
      color: i % 2 === 0 ? 0x627796 : 0x455875,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(22 + (i % 4) * 5, 14 + (i % 3) * 3, 1);
    sprite.renderOrder = 8;
    diveVeilGroup.add(sprite);
    diveVeilSprites.push({
      sprite,
      mat,
      baseOffset: new THREE.Vector3(Math.cos(angle) * dist * 0.85, ((i % 5) - 2) * 2.2, Math.sin(angle) * dist * 0.85),
      driftSpeed: 0.7 + (i % 3) * 0.35,
    });
  }

  // =========================================================================
  // 3. AERODYNAMIC WINGTIP VORTEX RIBBONS (Custom GLSL Shader + Tapered Quad Strip)
  // =========================================================================
  const trailSegments = 40;
  const createVortexRibbon = () => {
    const vertCount = trailSegments * 2;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const spine = new Float32Array(trailSegments * 3);
    const indices: number[] = [];

    for (let i = 0; i < trailSegments; i++) {
      const age = i / (trailSegments - 1);
      uvs[i * 4] = age;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = age;
      uvs[i * 4 + 3] = 1;

      if (i < trailSegments - 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uLightning: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uTime;
        uniform float uLightning;

        void main() {
          float age = vUv.x;
          float across = vUv.y * 2.0 - 1.0;

          // Smooth Gaussian radial falloff across vortex ribbon
          float core = exp(-across * across * 5.2);
          // Subtle spiraling airflow turbulence along the wake
          float swirl = 0.78 + 0.22 * sin(age * 28.0 - uTime * 16.0 + across * 3.5);
          float fade = smoothstep(0.0, 0.06, age) * pow(1.0 - age, 2.1);

          vec3 col = mix(vec3(0.42, 0.66, 0.96), vec3(0.76, 0.88, 1.05), core);
          col += vec3(0.30, 0.45, 0.75) * uLightning * 0.6;

          float alpha = core * swirl * fade * 0.34;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    return { mesh, geo, mat, positions, spine, initialized: false };
  };

  const portTrail = createVortexRibbon();
  const stbdTrail = createVortexRibbon();
  group.add(portTrail.mesh);
  group.add(stbdTrail.mesh);

  // =========================================================================
  // 4. FORKED BRANCHING LIGHTNING RIBBONS & FLASH LIGHT RIG
  // =========================================================================
  const mainSegments = 22;
  const branchSegments = 10;
  const totalBoltQuads = mainSegments - 1 + (branchSegments - 1) * 2;
  const boltPos = new Float32Array(totalBoltQuads * 4 * 3);
  const boltUv = new Float32Array(totalBoltQuads * 4 * 2);
  const boltIndices: number[] = [];

  for (let q = 0; q < totalBoltQuads; q++) {
    const base = q * 4;
    boltUv[base * 2] = 0;
    boltUv[base * 2 + 1] = 0;
    boltUv[(base + 1) * 2] = 0;
    boltUv[(base + 1) * 2 + 1] = 1;
    boltUv[(base + 2) * 2] = 1;
    boltUv[(base + 2) * 2 + 1] = 0;
    boltUv[(base + 3) * 2] = 1;
    boltUv[(base + 3) * 2 + 1] = 1;
    boltIndices.push(base, base + 1, base + 2);
    boltIndices.push(base + 1, base + 3, base + 2);
  }

  const boltGeo = new THREE.BufferGeometry();
  boltGeo.setAttribute('position', new THREE.BufferAttribute(boltPos, 3));
  boltGeo.setAttribute('uv', new THREE.BufferAttribute(boltUv, 2));
  boltGeo.setIndex(boltIndices);

  const boltMat = new THREE.ShaderMaterial({
    uniforms: {
      uOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uOpacity;
      void main() {
        float dist = abs(vUv.y * 2.0 - 1.0);
        float core = exp(-dist * dist * 18.0);
        float halo = exp(-dist * dist * 3.2);
        vec3 col = mix(vec3(0.45, 0.72, 1.0), vec3(1.0, 0.99, 1.0), core);
        float alpha = (core * 1.15 + halo * 0.55) * uOpacity;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const boltMesh = new THREE.Mesh(boltGeo, boltMat);
  boltMesh.frustumCulled = false;
  boltMesh.renderOrder = -1;
  group.add(boltMesh);

  const lightningLight = new THREE.DirectionalLight(0xa3cbff, 0);
  lightningLight.position.set(-28, 22, -32);
  group.add(lightningLight);

  let flashEnergy = 0;
  let nextAutoFlash = 2.4;

  const mainPath: THREE.Vector3[] = Array.from({ length: mainSegments }, () => new THREE.Vector3());
  const branchA: THREE.Vector3[] = Array.from({ length: branchSegments }, () => new THREE.Vector3());
  const branchB: THREE.Vector3[] = Array.from({ length: branchSegments }, () => new THREE.Vector3());

  const writeRibbonSegments = (pts: THREE.Vector3[], baseWidth: number, startQuad: number): number => {
    let q = startQuad;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const taper = 1.0 - (i / pts.length) * 0.55;
      const w = baseWidth * taper;

      _trailDir.subVectors(p1, p0).normalize();
      _side.set(-_trailDir.y, _trailDir.x, 0);
      if (_side.lengthSq() < 0.001) _side.set(1, 0, 0);
      _side.normalize().multiplyScalar(w);

      const b = q * 12;
      boltPos[b] = p0.x - _side.x;
      boltPos[b + 1] = p0.y - _side.y;
      boltPos[b + 2] = p0.z - _side.z;
      boltPos[b + 3] = p0.x + _side.x;
      boltPos[b + 4] = p0.y + _side.y;
      boltPos[b + 5] = p0.z + _side.z;
      boltPos[b + 6] = p1.x - _side.x;
      boltPos[b + 7] = p1.y - _side.y;
      boltPos[b + 8] = p1.z - _side.z;
      boltPos[b + 9] = p1.x + _side.x;
      boltPos[b + 10] = p1.y + _side.y;
      boltPos[b + 11] = p1.z + _side.z;
      q++;
    }
    return q;
  };

  const generateLightningBolt = () => {
    const startX = (Math.random() - 0.5) * 95;
    const startY = 36 + Math.random() * 14;
    const startZ = -62 - Math.random() * 35;

    skyUniforms.uFlashDir.value.set(startX, startY * 0.6, startZ).normalize();
    lightningLight.position.set(startX * 0.7, startY, startZ * 0.6);

    let cx = startX;
    let cy = startY;
    let cz = startZ;

    for (let i = 0; i < mainSegments; i++) {
      mainPath[i].set(cx, cy, cz);
      cx += (Math.random() - 0.5) * 6.8;
      cy -= 2.2 + Math.random() * 1.3;
      cz += (Math.random() - 0.5) * 3.0;
    }

    // Branch A from upper-mid trunk
    const rootA = mainPath[5];
    cx = rootA.x;
    cy = rootA.y;
    cz = rootA.z;
    const dirA = Math.random() > 0.5 ? 1 : -1;
    for (let i = 0; i < branchSegments; i++) {
      branchA[i].set(cx, cy, cz);
      cx += dirA * (1.8 + Math.random() * 2.5);
      cy -= 1.8 + Math.random() * 1.1;
      cz += (Math.random() - 0.5) * 2.0;
    }

    // Branch B from lower-mid trunk
    const rootB = mainPath[11];
    cx = rootB.x;
    cy = rootB.y;
    cz = rootB.z;
    const dirB = -dirA;
    for (let i = 0; i < branchSegments; i++) {
      branchB[i].set(cx, cy, cz);
      cx += dirB * (1.4 + Math.random() * 2.2);
      cy -= 1.7 + Math.random() * 1.0;
      cz += (Math.random() - 0.5) * 2.0;
    }

    let q = writeRibbonSegments(mainPath, 0.95, 0);
    q = writeRibbonSegments(branchA, 0.45, q);
    writeRibbonSegments(branchB, 0.38, q);

    boltGeo.attributes.position.needsUpdate = true;
    flashEnergy = 1.0;
  };

  const triggerLightning = () => {
    generateLightningBolt();
  };

  const updateTrail = (
    trail: ReturnType<typeof createVortexRibbon>,
    tipPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    dt: number,
    elapsed: number,
    lightning: number,
  ) => {
    const spine = trail.spine;
    if (!trail.initialized) {
      for (let i = 0; i < trailSegments; i++) {
        spine[i * 3] = tipPos.x;
        spine[i * 3 + 1] = tipPos.y;
        spine[i * 3 + 2] = tipPos.z - i * 0.55;
      }
      trail.initialized = true;
    } else {
      for (let i = trailSegments - 1; i > 0; i--) {
        const idx = i * 3;
        const prev = (i - 1) * 3;
        spine[idx] = THREE.MathUtils.lerp(spine[idx], spine[prev], Math.min(1, dt * 28));
        spine[idx + 1] = THREE.MathUtils.lerp(spine[idx + 1], spine[prev + 1], Math.min(1, dt * 28));
        spine[idx + 2] = spine[prev + 2] - dt * 24;
      }
      spine[0] = tipPos.x;
      spine[1] = tipPos.y;
      spine[2] = tipPos.z;
    }

    const pos = trail.positions;
    for (let i = 0; i < trailSegments; i++) {
      const idx = i * 3;
      _curPt.set(spine[idx], spine[idx + 1], spine[idx + 2]);
      if (i < trailSegments - 1) {
        _nextPt.set(spine[idx + 3], spine[idx + 4], spine[idx + 5]);
        _trailDir.subVectors(_nextPt, _curPt);
      } else {
        _nextPt.set(spine[idx - 3], spine[idx - 2], spine[idx - 1]);
        _trailDir.subVectors(_curPt, _nextPt);
      }
      if (_trailDir.lengthSq() < 1e-6) _trailDir.set(0, 0, -1);
      _trailDir.normalize();

      _toCam.subVectors(cameraPos, _curPt).normalize();
      _side.crossVectors(_trailDir, _toCam).normalize();
      if (_side.lengthSq() < 1e-4) _side.set(1, 0, 0);

      const age = i / (trailSegments - 1);
      const halfWidth = THREE.MathUtils.lerp(0.032, 0.24, Math.pow(age, 0.72));
      _side.multiplyScalar(halfWidth);

      const vBase = i * 6;
      pos[vBase] = _curPt.x - _side.x;
      pos[vBase + 1] = _curPt.y - _side.y;
      pos[vBase + 2] = _curPt.z - _side.z;
      pos[vBase + 3] = _curPt.x + _side.x;
      pos[vBase + 4] = _curPt.y + _side.y;
      pos[vBase + 5] = _curPt.z + _side.z;
    }

    trail.geo.attributes.position.needsUpdate = true;
    trail.mat.uniforms.uTime.value = elapsed;
    trail.mat.uniforms.uLightning.value = lightning;
  };

  let cloudTime = 0;
  let currentFlicker = 0;

  const setStageMode = (
    stage: 'sky' | 'sea',
    fogDensity: number,
    mistAlpha: number,
    trailsVisible: boolean,
  ) => {
    const fog = scene.fog as THREE.FogExp2 | null;
    if (fog) fog.density = fogDensity;
    blanketUniforms.uFogDensity.value = fogDensity;
    cloudUniforms.uFogDensity.value = fogDensity;

    if (stage === 'sky') {
      blanketMesh.visible = true;
      cloudMesh.position.y = 0;
    } else {
      blanketMesh.visible = false;
      // Lift storm cloud clusters into a dramatic night ceiling above the cargo ship
      cloudMesh.position.y = 33.5;
    }

    portTrail.mesh.visible = trailsVisible;
    stbdTrail.mesh.visible = trailsVisible;
    if (!trailsVisible) {
      portTrail.initialized = false;
      stbdTrail.initialized = false;
    }

    const clampedMist = THREE.MathUtils.clamp(mistAlpha, 0, 1);
    diveVeilGroup.visible = clampedMist > 0.01;
    for (let i = 0; i < diveVeilSprites.length; i++) {
      diveVeilSprites[i].mat.opacity = clampedMist * 0.72;
    }
  };

  const getLightningState = (outFlashDir: THREE.Vector3, outMoonDir: THREE.Vector3): number => {
    outFlashDir.copy(skyUniforms.uFlashDir.value);
    outMoonDir.copy(moonDirection);
    return currentFlicker;
  };

  const update = (
    elapsed: number,
    delta: number,
    portTip: THREE.Vector3,
    starboardTip: THREE.Vector3,
    cameraPos: THREE.Vector3,
    reducedMotion: boolean,
    landingLights = true,
  ) => {
    const dt = Math.min(delta, 0.05);
    const speedFactor = reducedMotion ? 0.12 : 0.92;
    cloudTime += dt * speedFactor;

    skyUniforms.uTime.value = elapsed;
    cloudUniforms.uTime.value = cloudTime;
    blanketUniforms.uTime.value = cloudTime;

    const lightFactor = landingLights ? 1.0 : 0.0;
    blanketUniforms.uLandingLights.value = lightFactor;
    cloudUniforms.uLandingLights.value = lightFactor;

    // Keep cloud-dive veil centered softly around the camera during transitions
    if (diveVeilGroup.visible) {
      diveVeilGroup.position.copy(cameraPos).multiplyScalar(0.65);
      for (let i = 0; i < diveVeilSprites.length; i++) {
        const dv = diveVeilSprites[i];
        dv.sprite.position.set(
          dv.baseOffset.x + Math.sin(elapsed * dv.driftSpeed + i) * 1.4,
          dv.baseOffset.y + Math.cos(elapsed * 0.9 + i) * 0.9,
          dv.baseOffset.z - ((elapsed * 6.5 * dv.driftSpeed) % 10) + 4,
        );
      }
    }

    // 1. Lightning decay & multi-pulse atmospheric flicker
    if (!reducedMotion) {
      nextAutoFlash -= dt;
      if (nextAutoFlash <= 0) {
        generateLightningBolt();
        nextAutoFlash = 3.8 + Math.random() * 5.2;
      }
    }

    let flicker = 0;
    if (flashEnergy > 0.005) {
      flashEnergy = Math.max(0, flashEnergy - dt * 3.2);
      flicker = flashEnergy * (0.62 + 0.38 * Math.sin(elapsed * 62));
      skyUniforms.uLightning.value = flicker;
      cloudUniforms.uLightning.value = flicker;
      blanketUniforms.uLightning.value = flicker;
      lightningLight.intensity = flicker * 7.5;
      boltMat.uniforms.uOpacity.value = Math.min(1.2, flicker * 1.45);
    } else {
      skyUniforms.uLightning.value = 0;
      cloudUniforms.uLightning.value = 0;
      blanketUniforms.uLightning.value = 0;
      lightningLight.intensity = 0;
      boltMat.uniforms.uOpacity.value = 0;
    }
    currentFlicker = flicker;

    // 2. Drift night cloud blanket clusters while preserving cluster cohesion
    for (let i = 0; i < cloudCount; i++) {
      const c = clouds[i];
      c.z -= c.speed * dt * speedFactor;
      if (c.z < -115) {
        c.z += 230;
      }
      _dummy.position.set(c.x, c.y, c.z);
      _dummy.rotation.set(0, 0, c.rot);
      _dummy.scale.set(c.scaleX, c.scaleY, 1);
      _dummy.updateMatrix();
      cloudMesh.setMatrixAt(i, _dummy.matrix);
    }
    cloudMesh.instanceMatrix.needsUpdate = true;

    // 3. Camera-facing aerodynamic wingtip vortex ribbons
    if (portTrail.mesh.visible) {
      updateTrail(portTrail, portTip, cameraPos, dt, elapsed, flicker);
      updateTrail(stbdTrail, starboardTip, cameraPos, dt, elapsed, flicker);
    }
  };

  const dispose = () => {
    skyDome.geometry.dispose();
    skyMat.dispose();
    blanketGeo.dispose();
    blanketMat.dispose();
    cloudGeo.dispose();
    cloudMat.dispose();
    for (const dv of diveVeilSprites) {
      dv.mat.dispose();
    }
    portTrail.geo.dispose();
    portTrail.mat.dispose();
    stbdTrail.geo.dispose();
    stbdTrail.mat.dispose();
    boltGeo.dispose();
    boltMat.dispose();
  };

  return {
    group,
    triggerLightning,
    setStageMode,
    getLightningState,
    update,
    dispose,
  };
}
