import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { createCargoPlane, CargoPlaneHandle } from '../three/createCargoPlane';
import { createCargoShip, CargoShipHandle } from '../three/createCargoShip';
import { createStormEnvironment, StormEnvironmentHandle } from '../three/createStormEnvironment';
import { createProceduralTextures } from '../three/textures';
import { AircraftSceneState, CAMERA_PRESETS, CameraPresetId, SHIP_CAMERA_PRESET } from '../three/types';

const CinematicLensShader = {
  uniforms: {
    tDiffuse: { value: null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    float hash12(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec2 centered = vUv - 0.5;
      float dist = dot(centered, centered);
      float vignette = smoothstep(0.75, 0.12, dist);
      texel.rgb *= mix(0.84, 1.02, vignette);
      texel.rgb += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
      gl_FragColor = texel;
    }
  `,
};

export interface CargoPlaneViewportHandle {
  applyCameraPreset: (presetId: CameraPresetId) => void;
  triggerLightning: () => void;
  exportGLB: () => void;
}

interface CargoPlaneViewportProps {
  sceneState: AircraftSceneState;
  onExportStatus?: (status: string | null) => void;
}

const CYCLE_DURATION = 23.0;

const _portTip = new THREE.Vector3();
const _stbdTip = new THREE.Vector3();
const _flashDir = new THREE.Vector3();
const _moonDir = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3(...CAMERA_PRESETS.chase.position);
const _targetOrbitPos = new THREE.Vector3(...CAMERA_PRESETS.chase.target);
const _seqCamPos = new THREE.Vector3();
const _seqOrbitPos = new THREE.Vector3();

function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function createTwilightEnvironmentRT(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const envGeo = new THREE.SphereGeometry(24, 48, 32);
  const envMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float y = d.y;

        vec3 zenith = vec3(0.03, 0.07, 0.16);
        vec3 midSky = vec3(0.11, 0.22, 0.42);
        vec3 horizonGlow = vec3(0.36, 0.54, 0.80);
        vec3 lowerBounce = vec3(0.04, 0.10, 0.18);
        vec3 nadir = vec3(0.015, 0.035, 0.075);

        vec3 upper = mix(horizonGlow, midSky, smoothstep(0.0, 0.38, max(y, 0.0)));
        upper = mix(upper, zenith, smoothstep(0.30, 0.92, max(y, 0.0)));

        vec3 lower = mix(horizonGlow * 0.42, lowerBounce, smoothstep(0.0, 0.25, max(-y, 0.0)));
        lower = mix(lower, nadir, smoothstep(0.22, 0.85, max(-y, 0.0)));

        vec3 col = mix(lower, upper, smoothstep(-0.08, 0.08, y));

        float horizonBand = exp(-pow((y - 0.04) / 0.13, 2.0));
        col += vec3(0.42, 0.60, 0.86) * horizonBand * 0.65;

        float upperCrown = exp(-pow((y - 0.56) / 0.34, 2.0));
        col += vec3(0.22, 0.36, 0.60) * upperCrown * 0.48;

        float bellySheen = exp(-pow((y + 0.38) / 0.30, 2.0));
        col += vec3(0.06, 0.13, 0.22) * bellySheen * 0.36;

        vec3 moonDir = normalize(vec3(16.0, 22.0, 14.0));
        float moonDot = max(dot(d, moonDir), 0.0);
        col += vec3(0.85, 0.94, 1.08) * (pow(moonDot, 16.0) * 1.25 + pow(moonDot, 3.0) * 0.18);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const envMesh = new THREE.Mesh(envGeo, envMat);
  envScene.add(envMesh);

  const envRT = pmremGenerator.fromScene(envScene, 0.02);
  envGeo.dispose();
  envMat.dispose();
  pmremGenerator.dispose();
  return envRT;
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export const CargoPlaneViewport = forwardRef<CargoPlaneViewportHandle, CargoPlaneViewportProps>(
  ({ sceneState, onExportStatus }, ref) => {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const stateRef = useRef<AircraftSceneState>(sceneState);
    const planeRef = useRef<CargoPlaneHandle | null>(null);
    const shipRef = useRef<CargoShipHandle | null>(null);
    const stormRef = useRef<StormEnvironmentHandle | null>(null);
    const cameraTransitionRef = useRef<boolean>(false);
    const [contextLost, setContextLost] = useState(false);

    useEffect(() => {
      stateRef.current = sceneState;
      planeRef.current?.setLivery(sceneState.livery);
    }, [sceneState]);

    useImperativeHandle(ref, () => ({
      applyCameraPreset: (presetId: CameraPresetId) => {
        const preset = CAMERA_PRESETS[presetId];
        _targetCamPos.set(...preset.position);
        _targetOrbitPos.set(...preset.target);
        cameraTransitionRef.current = true;
      },
      triggerLightning: () => {
        stormRef.current?.triggerLightning();
      },
      exportGLB: () => {
        const plane = planeRef.current;
        if (!plane) return;
        onExportStatus?.('Preparing GLB...');
        const exporter = new GLTFExporter();
        exporter.parse(
          plane.exportGroup,
          (result) => {
            if (result instanceof ArrayBuffer) {
              const blob = new Blob([result], { type: 'model/gltf-binary' });
              const url = URL.createObjectURL(blob);
              const link = document.createElement('a');
              link.href = url;
              link.download = `atlas-c40-cargo-plane-${stateRef.current.livery}.glb`;
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
              URL.revokeObjectURL(url);
              onExportStatus?.('Exported GLB');
              window.setTimeout(() => onExportStatus?.(null), 2200);
            }
          },
          () => {
            onExportStatus?.('Export failed');
            window.setTimeout(() => onExportStatus?.(null), 2400);
          },
          { binary: true },
        );
      },
    }));

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const scene = new THREE.Scene();

      const camera = new THREE.PerspectiveCamera(44, width / height, 0.25, 14000);
      camera.position.set(...CAMERA_PRESETS.chase.position);

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.25));
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      container.appendChild(renderer.domElement);

      // Procedural twilight sky-and-horizon PMREM environment map for silky fuselage & hull reflections
      const envRT = createTwilightEnvironmentRT(renderer);
      scene.environment = envRT.texture;
      scene.environmentIntensity = 0.95;

      // Procedural PBR textures
      const textures = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());

      // Cloudy Night Environment
      const storm = createStormEnvironment(textures, scene);
      scene.add(storm.group);
      stormRef.current = storm;

      // Three-Point Twilight & Moonlight Rig
      const hemiLight = new THREE.HemisphereLight(0x527ab5, 0x241c17, 0.85);
      scene.add(hemiLight);

      const moonKeyLight = new THREE.DirectionalLight(0xc2dcff, 1.75);
      moonKeyLight.position.set(16, 22, 14);
      moonKeyLight.castShadow = !isSoftwareGl;
      moonKeyLight.shadow.mapSize.width = 1024;
      moonKeyLight.shadow.mapSize.height = 1024;
      moonKeyLight.shadow.camera.near = 2;
      moonKeyLight.shadow.camera.far = 55;
      moonKeyLight.shadow.camera.left = -16;
      moonKeyLight.shadow.camera.right = 16;
      moonKeyLight.shadow.camera.top = 16;
      moonKeyLight.shadow.camera.bottom = -16;
      moonKeyLight.shadow.radius = 2.5;
      moonKeyLight.shadow.bias = -0.0004;
      moonKeyLight.shadow.normalBias = 0.015;
      scene.add(moonKeyLight);

      // Gentle warm rim light outlining the silhouette
      const warmTailRim = new THREE.DirectionalLight(0xf6aa54, 0.78);
      warmTailRim.position.set(-10, 9, -18);
      scene.add(warmTailRim);

      const underFillLight = new THREE.DirectionalLight(0x2a4a75, 0.38);
      underFillLight.position.set(-4, -12, 10);
      scene.add(underFillLight);

      // Build Hero 3D Cargo Plane inside a flight choreography group
      const planeActorGroup = new THREE.Group();
      scene.add(planeActorGroup);
      const plane = createCargoPlane(textures, isSoftwareGl);
      plane.setLivery(stateRef.current.livery);
      planeActorGroup.add(plane.group);
      planeRef.current = plane;

      // Build Hero 3D Cargo Ship & Gerstner Night Ocean (revealed after plane departure)
      const ship = createCargoShip(textures, isSoftwareGl);
      scene.add(ship.group);
      shipRef.current = ship;

      // OrbitControls
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.set(...CAMERA_PRESETS.chase.target);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.06;
      controls.minDistance = 7;
      controls.maxDistance = 46;
      controls.maxPolarAngle = Math.PI * 0.88;
      controls.minPolarAngle = 0.1;
      controls.update();

      let userDragging = false;
      let lastInteractionAt = -9999;

      const onControlStart = () => {
        cameraTransitionRef.current = false;
        userDragging = true;
      };
      const onControlEnd = () => {
        userDragging = false;
        lastInteractionAt = performance.now();
      };
      controls.addEventListener('start', onControlStart);
      controls.addEventListener('end', onControlEnd);

      // Pre-warm all aircraft, cargo ship, mist veil, and trail shaders so transitions have zero hitch
      if (!isSoftwareGl) {
        storm.setStageMode('sky', 0.0105, 0.5, true);
        renderer.compile(scene, camera);
        storm.setStageMode('sky', 0.0105, 0, true);
      }
      ship.group.visible = false;

      // GPU Post-Processing Pipeline (Half-res Bloom + subtle lens vignette + ACES OutputPass)
      let composer: EffectComposer | null = null;
      let bloomPass: UnrealBloomPass | null = null;
      let lensPass: ShaderPass | null = null;
      let outputPass: OutputPass | null = null;

      if (!isSoftwareGl) {
        composer = new EffectComposer(renderer);
        composer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
        composer.setSize(width, height);
        composer.addPass(new RenderPass(scene, camera));

        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(Math.max(1, Math.floor(width * 0.5)), Math.max(1, Math.floor(height * 0.5))),
          0.26,
          0.55,
          0.86,
        );
        composer.addPass(bloomPass);

        lensPass = new ShaderPass(CinematicLensShader);
        composer.addPass(lensPass);

        outputPass = new OutputPass();
        composer.addPass(outputPass);
      }

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const handleResize = () => {
        if (!container) return;
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        if (composer) {
          composer.setSize(w, h);
        }
        if (bloomPass) {
          bloomPass.resolution.set(Math.max(1, Math.floor(w * 0.5)), Math.max(1, Math.floor(h * 0.5)));
        }
      };
      window.addEventListener('resize', handleResize);

      const clock = new THREE.Clock();
      let frameId = 0;
      let disposed = false;
      let sequenceTime = 0;
      let prevStage: 'sky' | 'sea' = 'sky';
      let slowFrameStreak = 0;

      function afterDraw(cb: () => void) {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      }

      function tick() {
        if (disposed) return;

        const delta = clock.getDelta();
        const dt = Math.min(delta, 0.05);
        const elapsed = clock.getElapsedTime();
        const current = stateRef.current;

        if (!isSoftwareGl && bloomPass && bloomPass.enabled && elapsed > 1.5) {
          if (delta > 0.038) {
            slowFrameStreak++;
            if (slowFrameStreak > 24) {
              bloomPass.enabled = false;
            }
          } else {
            slowFrameStreak = 0;
          }
        }

        const nowMs = performance.now();
        const userIdle = !userDragging && nowMs - lastInteractionAt > 2000;
        if (!userDragging && !reducedMotion) {
          sequenceTime = (sequenceTime + dt) % CYCLE_DURATION;
        }
        const t = sequenceTime;

        // =====================================================================
        // Choreographed Sequence:
        //   0.0 - 5.2s : Cargo Plane cruises smoothly above white-topped clouds
        //   5.2 - 8.2s : Plane banks & surges forward into the night clouds
        //   7.4 - 10.6s: Camera descends through volumetric cloud mist to sea
        //   8.95s      : Crossfade behind mist veil -> reveal 3D Cargo Ship
        //  10.6 - 20.5s: Cargo Ship steams through 3D Gerstner night swells
        //  20.5 - 23.0s: Ship steams ahead, camera ascends back through clouds
        // =====================================================================
        const isSeaStage = t >= 8.95 && t < 21.85;
        const stage: 'sky' | 'sea' = isSeaStage ? 'sea' : 'sky';

        // Cloud mist veil intensity during the descent (7.4 -> 10.6s) and ascent (20.4 -> 23.0s)
        const diveMist =
          t >= 7.4 && t < 10.6
            ? Math.sin(smootherstep(7.4, 10.6, t) * Math.PI)
            : t >= 20.4
              ? Math.sin(smootherstep(20.4, 23.0, t) * Math.PI)
              : 0;

        const fogDensity = THREE.MathUtils.lerp(0.0105, 0.036, diveMist);

        // Plane flight path: cruise -> departure climb -> reentry swoop
        if (!isSeaStage) {
          planeActorGroup.visible = true;
          ship.group.visible = false;

          if (t >= 5.2 && t < 8.95) {
            const u = smootherstep(5.2, 8.6, t);
            planeActorGroup.position.set(
              -Math.pow(u, 1.5) * 4.8,
              Math.pow(u, 1.35) * 5.2,
              Math.pow(u, 1.85) * 58.0,
            );
            planeActorGroup.rotation.set(
              -u * 0.16,
              -u * 0.14,
              -Math.sin(u * Math.PI * 0.8) * 0.36,
            );
          } else if (t >= 21.85) {
            const uIn = smootherstep(21.85, 23.0, t);
            const rem = 1.0 - uIn;
            planeActorGroup.position.set(
              rem * 3.5,
              rem * 2.2,
              -rem * 26.0,
            );
            planeActorGroup.rotation.set(
              rem * 0.08,
              rem * 0.06,
              rem * 0.18,
            );
          } else {
            planeActorGroup.position.set(0, 0, 0);
            planeActorGroup.rotation.set(0, 0, 0);
          }

          plane.update(elapsed, dt, current);
        } else {
          planeActorGroup.visible = false;
          ship.group.visible = true;

          // Cargo ship steams steadily forward; surges ahead cleanly at end of sea showcase
          if (t >= 20.5) {
            const uOut = smootherstep(20.5, 21.85, t);
            ship.group.position.set(0, 0, Math.pow(uOut, 1.65) * 28.0);
          } else if (t < 10.3) {
            const uArrive = smootherstep(8.95, 10.3, t);
            ship.group.position.set(0, 0, -(1.0 - uArrive) * 8.0);
          } else {
            ship.group.position.set(0, 0, 0);
          }
        }

        // Smooth camera framing during transition windows (respecting manual OrbitControls)
        if (stage !== prevStage && userIdle) {
          if (stage === 'sea') {
            camera.position.set(22.5, 9.8, 25.5);
            controls.target.set(0, 1.2, -0.5);
          } else {
            camera.position.set(17.5, 7.6, 20.5);
            controls.target.set(0, 0.8, 0.0);
          }
        }
        prevStage = stage;

        if (userIdle && !cameraTransitionRef.current) {
          if (stage === 'sky' && (t < 0.8 || t >= 21.85 || (t >= 7.2 && t < 8.95))) {
            if (t >= 7.2 && t < 8.95) {
              const diveU = smootherstep(7.2, 8.95, t);
              _seqCamPos.set(
                THREE.MathUtils.lerp(CAMERA_PRESETS.chase.position[0], 19.0, diveU),
                THREE.MathUtils.lerp(CAMERA_PRESETS.chase.position[1], -1.8, diveU),
                THREE.MathUtils.lerp(CAMERA_PRESETS.chase.position[2], 22.0, diveU),
              );
              _seqOrbitPos.set(0, THREE.MathUtils.lerp(0.6, -2.5, diveU), 0.4);
            } else {
              _seqCamPos.set(...CAMERA_PRESETS.chase.position);
              _seqOrbitPos.set(...CAMERA_PRESETS.chase.target);
            }
            camera.position.x = THREE.MathUtils.damp(camera.position.x, _seqCamPos.x, 3.2, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, _seqCamPos.y, 3.2, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, _seqCamPos.z, 3.2, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, _seqOrbitPos.x, 3.2, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, _seqOrbitPos.y, 3.2, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, _seqOrbitPos.z, 3.2, dt);
          } else if (stage === 'sea' && (t < 11.4 || t >= 20.6)) {
            if (t >= 20.6) {
              const riseU = smootherstep(20.6, 21.85, t);
              _seqCamPos.set(
                THREE.MathUtils.lerp(SHIP_CAMERA_PRESET.position[0], 20.0, riseU),
                THREE.MathUtils.lerp(SHIP_CAMERA_PRESET.position[1], 11.5, riseU),
                THREE.MathUtils.lerp(SHIP_CAMERA_PRESET.position[2], 22.0, riseU),
              );
              _seqOrbitPos.set(0, THREE.MathUtils.lerp(SHIP_CAMERA_PRESET.target[1], 4.5, riseU), -0.4);
            } else {
              _seqCamPos.set(...SHIP_CAMERA_PRESET.position);
              _seqOrbitPos.set(...SHIP_CAMERA_PRESET.target);
            }
            camera.position.x = THREE.MathUtils.damp(camera.position.x, _seqCamPos.x, 3.2, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, _seqCamPos.y, 3.2, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, _seqCamPos.z, 3.2, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, _seqOrbitPos.x, 3.2, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, _seqOrbitPos.y, 3.2, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, _seqOrbitPos.z, 3.2, dt);
          }
        }

        // Explicit preset camera damping
        if (cameraTransitionRef.current) {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetCamPos.x, 5.5, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetCamPos.y, 5.5, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetCamPos.z, 5.5, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetOrbitPos.x, 5.5, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetOrbitPos.y, 5.5, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetOrbitPos.z, 5.5, dt);

          if (
            camera.position.distanceToSquared(_targetCamPos) < 0.004 &&
            controls.target.distanceToSquared(_targetOrbitPos) < 0.004
          ) {
            cameraTransitionRef.current = false;
          }
        }

        controls.update();

        // Update storm environment & sync lightning/moonlight into ocean & cargo ship
        const trailsVisible = !isSeaStage && t < 8.4;
        storm.setStageMode(stage, fogDensity, diveMist, trailsVisible);
        plane.getWingtipWorldPositions(_portTip, _stbdTip);
        storm.update(
          elapsed,
          delta,
          _portTip,
          _stbdTip,
          camera.position,
          reducedMotion,
          !isSeaStage && current.landingLights,
        );

        if (isSeaStage) {
          const lightningFlicker = storm.getLightningState(_flashDir, _moonDir);
          ship.setOceanOpacity(1.0);
          ship.update(elapsed, delta, lightningFlicker, _flashDir, _moonDir);
        }

        if (composer && !isSoftwareGl) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = requestAnimationFrame(tick);
        }
      }

      tick();

      return () => {
        disposed = true;
        cancelAnimationFrame(frameId);
        clearTimeout(frameId);
        window.removeEventListener('resize', handleResize);
        controls.removeEventListener('start', onControlStart);
        controls.removeEventListener('end', onControlEnd);
        controls.dispose();
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
        plane.dispose();
        ship.dispose();
        storm.dispose();
        textures.dispose();
        envRT.dispose();
        bloomPass?.dispose();
        lensPass?.dispose();
        outputPass?.dispose();
        composer?.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
      };
    }, []);

    return (
      <div className="relative w-full h-full bg-[#07101f]">
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#07101f] text-slate-300 text-sm">
            Graphics context interrupted. Restoring viewport...
          </div>
        )}
      </div>
    );
  },
);

CargoPlaneViewport.displayName = 'CargoPlaneViewport';
