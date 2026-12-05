import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  Camera,
  Eye,
  Layers,
  Lightbulb,
  Maximize2,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { StudioSlider } from './StudioSlider';
import type { AssetItem } from '../types';

interface StudioViewport3DProps {
  activeTextureUrl: string;
  availableProofs: AssetItem[];
  onSelectTexture: (url: string, name: string) => void;
  onUploadMaster: (file: File) => Promise<void>;
  moduleWidthMm: number;
  moduleHeightMm: number;
  moduleCount: number;
  panelWidthsMm: number[];
  onWallConfigChange: (cfg: {
    moduleWidthMm: number;
    moduleHeightMm: number;
    moduleCount: number;
  }) => void;
}

type LensPreset = '35mm' | '50mm' | '85mm' | 'orbit';
type WardrobeKey = 'white_vest' | 'cream_blazer' | 'black_dress' | 'navy_suit';

const WARDROBES: Record<
  WardrobeKey,
  { label: string; hex: string; lum: number; contrastNote: string }
> = {
  white_vest: {
    label: 'Vest Trắng',
    hex: '#ECE7DF',
    lum: 0.81,
    contrastNote: 'Tách sáng rõ trên nền đá Travertine Warm Taupe (Delta-L cao)',
  },
  cream_blazer: {
    label: 'Blazer Kem',
    hex: '#D6C6B2',
    lum: 0.58,
    contrastNote: 'Hòa sắc sang trọng, viền rim 2700K tách vai MC sắc nét',
  },
  black_dress: {
    label: 'Đầm Đen',
    hex: '#19191B',
    lum: 0.012,
    contrastNote: 'Tương phản cực rõ với vùng đá sáng trung tâm 1,280 mm',
  },
  navy_suit: {
    label: 'Suit Navy',
    hex: '#1F2C40',
    lum: 0.028,
    contrastNote: 'Tông lạnh bổ trợ ánh sáng ấm 2700K–3000K chuẩn truyền hình',
  },
};

function kelvinToHex(kelvin: number): number {
  const temp = Math.max(1800, Math.min(7500, kelvin)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = Math.min(255, Math.max(0, 99.4708025861 * Math.log(temp) - 161.1195681661));
    b =
      temp <= 19
        ? 0
        : Math.min(255, Math.max(0, 138.5177312231 * Math.log(temp - 10) - 305.0447927307));
  } else {
    r = Math.min(255, Math.max(0, 329.698727446 * Math.pow(temp - 60, -0.1332047592)));
    g = Math.min(255, Math.max(0, 288.1221695283 * Math.pow(temp - 60, -0.0755148492)));
    b = 255;
  }

  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}

function focalLengthToVerticalFov(focalMm: number): number {
  // Full-frame 35mm sensor height = 24 mm
  return (2 * Math.atan(24 / (2 * focalMm)) * 180) / Math.PI;
}

export const StudioViewport3D: React.FC<StudioViewport3DProps> = ({
  activeTextureUrl,
  availableProofs,
  onSelectTexture,
  onUploadMaster,
  moduleWidthMm,
  moduleHeightMm,
  moduleCount,
  panelWidthsMm,
  onWallConfigChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [lens, setLens] = useState<LensPreset>('50mm');
  const [kelvin, setKelvin] = useState<number>(2850);
  const [studioKeyIntensity, setStudioKeyIntensity] = useState<number>(2.1);
  const [reflectancePct, setReflectancePct] = useState<number>(2.2); // Velvet Matte < 3%
  const [wardrobe, setWardrobe] = useState<WardrobeKey>('navy_suit');
  const [showMC, setShowMC] = useState<boolean>(true);
  const [mcDistanceM, setMcDistanceM] = useState<number>(1.65);
  const [showSeamOverlay, setShowSeamOverlay] = useState<boolean>(true);
  const [showSafeZone, setShowSafeZone] = useState<boolean>(true);
  const [showBroadcastFrame, setShowBroadcastFrame] = useState<boolean>(true);
  const [showGlbReference, setShowGlbReference] = useState<boolean>(false);
  const [uploading, setUploading] = useState<boolean>(false);

  // Refs to Three.js scene objects for reactive updates without rebuilding WebGL context
  const sceneObjectsRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    wallMesh: THREE.Mesh;
    wallMaterial: THREE.MeshPhysicalMaterial;
    mcGroup: THREE.Group;
    mcOutfitMat: THREE.MeshStandardMaterial;
    overlayGroup: THREE.Group;
    coveLight: THREE.PointLight;
    keyLight: THREE.SpotLight;
    rimLight: THREE.DirectionalLight;
    glbGroup: THREE.Group;
  } | null>(null);

  const totalWidthM = (moduleWidthMm * moduleCount) / 1000;
  const totalHeightM = moduleHeightMm / 1000;

  // Compute approximate broadcast contrast ratio between MC wardrobe and warm travertine center (rel lum ~0.22)
  const contrastMetrics = useMemo(() => {
    const wallLum = 0.22;
    const w = WARDROBES[wardrobe];
    const lighter = Math.max(wallLum, w.lum);
    const darker = Math.min(wallLum, w.lum);
    const ratio = (lighter + 0.05) / (darker + 0.05);
    const glareRisk = reflectancePct <= 3.0 ? 'SAFE (<3% Velvet Matte)' : reflectancePct <= 6.5 ? 'MODERATE' : 'HIGH GLARE RISK';
    return { ratio: ratio.toFixed(1), glareRisk, note: w.contrastNote };
  }, [wardrobe, reflectancePct]);

  // Initialize Three.js Studio Scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090807');
    scene.fog = new THREE.Fog('#090807', 12, 32);

    const camera = new THREE.PerspectiveCamera(
      focalLengthToVerticalFov(50),
      container.clientWidth / Math.max(1, container.clientHeight),
      0.1,
      80
    );
    camera.position.set(0, 1.42, 4.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.target.set(0, 1.25, 0);
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.minDistance = 1.4;
    controls.maxDistance = 20;

    // Architectural Studio Floor (matte dark concrete/basalt)
    const floorGeo = new THREE.PlaneGeometry(34, 22);
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#161412',
      roughness: 0.88,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0;
    floor.receiveShadow = true;
    scene.add(floor);

    // Subtle architectural floor scale grid (1m intervals)
    const grid = new THREE.GridHelper(24, 24, 0x3b332b, 0x1e1a16);
    grid.position.y = 0.002;
    scene.add(grid);

    // Wall Backdrop Mesh (Velvet Matte MeshPhysicalMaterial)
    const wallGeo = new THREE.PlaneGeometry(16.8, 2.5);
    const wallMaterial = new THREE.MeshPhysicalMaterial({
      color: '#ffffff',
      roughness: 0.94,
      metalness: 0.02,
      reflectivity: 0.08,
      specularIntensity: 0.08,
      clearcoat: 0.0,
    });
    const wallMesh = new THREE.Mesh(wallGeo, wallMaterial);
    wallMesh.position.set(0, 1.25, 0);
    wallMesh.receiveShadow = true;
    scene.add(wallMesh);

    // Wall backing plinth / depth frame so orbiting behind/side shows solid architecture
    const backGeo = new THREE.BoxGeometry(16.84, 2.54, 0.14);
    const backMat = new THREE.MeshStandardMaterial({ color: '#110f0d', roughness: 0.9 });
    const backBox = new THREE.Mesh(backGeo, backMat);
    backBox.position.set(0, 1.27, -0.08);
    backBox.name = 'wall-backing';
    scene.add(backBox);

    // Overlay group for 3D Seam Cuts & MC Safe Zone
    const overlayGroup = new THREE.Group();
    scene.add(overlayGroup);

    // Optional GLB reference container
    const glbGroup = new THREE.Group();
    glbGroup.visible = false;
    scene.add(glbGroup);

    const loader = new GLTFLoader();
    loader.load(
      '/deka-assets/3d/WALL_MODEL.glb',
      (gltf) => {
        const model = gltf.scene;
        model.position.set(0, 0, 0.04);
        model.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.material = new THREE.MeshStandardMaterial({
              color: '#c6a46a',
              wireframe: true,
              transparent: true,
              opacity: 0.35,
            });
          }
        });
        glbGroup.add(model);
      },
      undefined,
      () => {
        // Silent fallback if GLB unavailable
      }
    );

    // MC Presenter + Studio Desk on Central Axis
    const mcGroup = new THREE.Group();
    mcGroup.position.set(0, 0, 1.65);

    const deskMat = new THREE.MeshStandardMaterial({
      color: '#201c18',
      roughness: 0.65,
      metalness: 0.15,
    });
    const bronzeTrimMat = new THREE.MeshStandardMaterial({
      color: '#c6a46a',
      roughness: 0.35,
      metalness: 0.8,
    });
    // Desk top & front modesty panel
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.055, 0.72), deskMat);
    deskTop.position.set(0, 0.75, 0.38);
    deskTop.castShadow = true;
    deskTop.receiveShadow = true;
    mcGroup.add(deskTop);

    const deskFront = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.72, 0.05), deskMat);
    deskFront.position.set(0, 0.36, 0.71);
    deskFront.castShadow = true;
    mcGroup.add(deskFront);

    const deskTrim = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.015, 0.06), bronzeTrimMat);
    deskTrim.position.set(0, 0.66, 0.72);
    mcGroup.add(deskTrim);

    // Stylized Broadcast MC Figure (seated/standing behind desk on optical center axis)
    const mcOutfitMat = new THREE.MeshStandardMaterial({
      color: WARDROBES.navy_suit.hex,
      roughness: 0.82,
      metalness: 0.04,
    });
    const skinMat = new THREE.MeshStandardMaterial({ color: '#d4a686', roughness: 0.65 });

    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.56, 24), mcOutfitMat);
    torso.position.set(0, 1.04, 0.0);
    torso.castShadow = true;
    mcGroup.add(torso);

    const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.28, 12, 18), mcOutfitMat);
    shoulders.rotation.z = Math.PI / 2;
    shoulders.position.set(0, 1.24, 0.0);
    shoulders.castShadow = true;
    mcGroup.add(shoulders);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.1, 16), skinMat);
    neck.position.set(0, 1.35, 0.0);
    mcGroup.add(neck);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 24, 24), skinMat);
    head.scale.set(0.92, 1.12, 0.96);
    head.position.set(0, 1.5, 0.0);
    head.castShadow = true;
    mcGroup.add(head);

    // Studio mic stand on desk
    const micBase = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.015, 16), bronzeTrimMat);
    micBase.position.set(0.32, 0.785, 0.32);
    mcGroup.add(micBase);
    const micArm = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.28, 12), deskMat);
    micArm.position.set(0.32, 0.92, 0.32);
    mcGroup.add(micArm);

    scene.add(mcGroup);

    // Studio Lighting Rig
    const ambient = new THREE.AmbientLight('#f5eadc', 0.45);
    scene.add(ambient);

    // Warm Architectural Wall Cove Wash (2700K–3000K)
    const coveLight = new THREE.PointLight(kelvinToHex(2850), 6.5, 16, 1.5);
    coveLight.position.set(0, 2.38, 0.85);
    scene.add(coveLight);

    // Main Broadcast Softbox Key Light (casts specular test glare on wall if reflectance > 3%)
    const keyLight = new THREE.SpotLight(kelvinToHex(3000), 28, 22, Math.PI / 3.4, 0.55, 1.4);
    keyLight.position.set(2.4, 2.75, 4.2);
    keyLight.target.position.set(0, 1.25, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);
    scene.add(keyLight.target);

    // Back Rim Light separating MC shoulders from wall
    const rimLight = new THREE.DirectionalLight(kelvinToHex(2850), 1.1);
    rimLight.position.set(-2.2, 2.6, 2.0);
    scene.add(rimLight);

    sceneObjectsRef.current = {
      scene,
      camera,
      renderer,
      controls,
      wallMesh,
      wallMaterial,
      mcGroup,
      mcOutfitMat,
      overlayGroup,
      coveLight,
      keyLight,
      rimLight,
      glbGroup,
    };

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneObjectsRef.current = null;
    };
  }, []);

  // Reactive update: Wall Geometry, Texture & Repeat Count
  useEffect(() => {
    const objs = sceneObjectsRef.current;
    if (!objs) return;

    objs.wallMesh.geometry.dispose();
    objs.wallMesh.geometry = new THREE.PlaneGeometry(totalWidthM, totalHeightM);
    objs.wallMesh.position.set(0, totalHeightM / 2, 0);

    const backing = objs.scene.getObjectByName('wall-backing') as THREE.Mesh | undefined;
    if (backing) {
      backing.geometry.dispose();
      backing.geometry = new THREE.BoxGeometry(totalWidthM + 0.04, totalHeightM + 0.04, 0.14);
      backing.position.set(0, totalHeightM / 2, -0.08);
    }

    const texLoader = new THREE.TextureLoader();
    texLoader.load(activeTextureUrl, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.repeat.set(moduleCount, 1);
      tex.anisotropy = objs.renderer.capabilities.getMaxAnisotropy();
      if (objs.wallMaterial.map) objs.wallMaterial.map.dispose();
      objs.wallMaterial.map = tex;
      objs.wallMaterial.needsUpdate = true;
    });
  }, [activeTextureUrl, totalWidthM, totalHeightM, moduleCount]);

  // Reactive update: Velvet Matte Surface Reflectance & Studio Kelvin Lighting
  useEffect(() => {
    const objs = sceneObjectsRef.current;
    if (!objs) return;

    const hexColor = kelvinToHex(kelvin);
    objs.coveLight.color.setHex(hexColor);
    objs.coveLight.intensity = 4.2 + studioKeyIntensity * 1.4;
    objs.keyLight.color.setHex(kelvinToHex(Math.min(5600, kelvin + 250)));
    objs.keyLight.intensity = studioKeyIntensity * 14;
    objs.rimLight.color.setHex(hexColor);

    // Map Reflectance (%) -> Physical Roughness + SpecularIntensity + Clearcoat
    // <3% = Velvet Matte (roughness ~0.95, specular ~0.06); >8% = Satin/Glossy PVC (visible hotspot!)
    const norm = Math.min(1, Math.max(0, (reflectancePct - 1) / 14));
    objs.wallMaterial.roughness = 0.98 - norm * 0.72;
    objs.wallMaterial.specularIntensity = 0.05 + norm * 0.95;
    objs.wallMaterial.clearcoat = norm > 0.25 ? (norm - 0.25) * 0.95 : 0;
    objs.wallMaterial.clearcoatRoughness = 0.18;
    objs.wallMaterial.needsUpdate = true;
  }, [kelvin, studioKeyIntensity, reflectancePct]);

  // Align MC, Camera, Cove Light & Safe Zone to the center of the hero Honed Travertine Sanctuary bay
  const heroCenterX = moduleCount % 2 === 0 ? -(moduleWidthMm / 1000) / 2 : 0;

  // Reactive update: MC Visibility, Position, Wardrobe & GLB Reference
  useEffect(() => {
    const objs = sceneObjectsRef.current;
    if (!objs) return;
    objs.mcGroup.visible = showMC;
    objs.mcGroup.position.set(heroCenterX, 0, mcDistanceM);
    objs.coveLight.position.set(heroCenterX, totalHeightM - 0.12, 0.85);
    objs.keyLight.position.set(heroCenterX + 2.4, 2.75, 4.2);
    objs.keyLight.target.position.set(heroCenterX, totalHeightM / 2, 0);
    objs.mcOutfitMat.color.set(WARDROBES[wardrobe].hex);
    objs.glbGroup.visible = showGlbReference;
  }, [showMC, mcDistanceM, wardrobe, showGlbReference, heroCenterX, totalHeightM]);

  // Reactive update: Camera Lens Presets (35mm, 50mm, 85mm, Free Orbit)
  useEffect(() => {
    const objs = sceneObjectsRef.current;
    if (!objs || lens === 'orbit') return;

    const focalMap: Record<Exclude<LensPreset, 'orbit'>, { mm: number; z: number; y: number }> = {
      '35mm': { mm: 35, z: 5.8, y: 1.38 },
      '50mm': { mm: 50, z: 4.5, y: 1.42 },
      '85mm': { mm: 85, z: 3.9, y: 1.46 },
    };
    const preset = focalMap[lens];
    objs.camera.fov = focalLengthToVerticalFov(preset.mm);
    objs.camera.position.set(heroCenterX, preset.y, preset.z);
    objs.controls.target.set(heroCenterX, 1.32, 0.25);
    objs.camera.updateProjectionMatrix();
    objs.controls.update();
  }, [lens, heroCenterX]);

  // Reactive update: 3D Seam Cut Lines (900 | 1200 | 1200 | 900 mm) & MC 1,280 mm Safe Zone
  useEffect(() => {
    const objs = sceneObjectsRef.current;
    if (!objs) return;

    while (objs.overlayGroup.children.length > 0) {
      const child = objs.overlayGroup.children[0];
      objs.overlayGroup.remove(child);
    }

    const startX = -totalWidthM / 2;
    const modWidthM = moduleWidthMm / 1000;

    if (showSeamOverlay) {
      const seamMat = new THREE.LineBasicMaterial({ color: 0x58b8cc, transparent: true, opacity: 0.75 });
      const modMat = new THREE.LineBasicMaterial({ color: 0xc6a46a, transparent: true, opacity: 0.9 });

      for (let m = 0; m < moduleCount; m++) {
        const modOrigin = startX + m * modWidthM;
        if (m > 0) {
          const pts = [new THREE.Vector3(modOrigin, 0, 0.014), new THREE.Vector3(modOrigin, totalHeightM, 0.014)];
          objs.overlayGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), modMat));
        }

        let cursorMm = 0;
        for (let p = 0; p < panelWidthsMm.length - 1; p++) {
          cursorMm += panelWidthsMm[p];
          const x = modOrigin + cursorMm / 1000;
          const pts = [new THREE.Vector3(x, 0, 0.012), new THREE.Vector3(x, totalHeightM, 0.012)];
          objs.overlayGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), seamMat));
        }
      }
    }

    if (showSafeZone) {
      // Highlight hero bay MC 1,280 mm Safe Zone around Honed Travertine Sanctuary center
      const safeW = Math.min(1.28, modWidthM);
      const safeH = Math.max(0.5, totalHeightM - 0.32);
      const safeGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(safeW, safeH));
      const safeMat = new THREE.LineBasicMaterial({ color: 0xe0bf84, transparent: true, opacity: 0.9 });
      const safeFrame = new THREE.LineSegments(safeGeo, safeMat);
      safeFrame.position.set(heroCenterX, totalHeightM / 2 - 0.06, 0.016);
      objs.overlayGroup.add(safeFrame);
    }
  }, [showSeamOverlay, showSafeZone, totalWidthM, totalHeightM, moduleCount, moduleWidthMm, panelWidthsMm, heroCenterX]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      await onUploadMaster(file);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="viewport-grid">
      {/* 3D WebGL Studio Stage */}
      <div className="canvas-stage" ref={containerRef}>
        {showBroadcastFrame && (
          <>
            <div className="broadcast-safe-frame" />
            <div className="broadcast-center-cross" />
          </>
        )}

        {/* Top-Left Live Optical HUD */}
        <div className="hud-overlay-tl">
          <div className="hud-pill">
            <Camera size={14} color="#c6a46a" />
            <span>
              LENS: <strong>{lens.toUpperCase()}</strong>
            </span>
            <span style={{ color: 'var(--text-muted)' }}>|</span>
            <span>
              WALL: <strong>{(moduleWidthMm * moduleCount).toLocaleString()} × {moduleHeightMm.toLocaleString()} mm</strong>
            </span>
            <span style={{ color: 'var(--text-muted)' }}>|</span>
            <span>
              LIGHT: <strong>{kelvin}K</strong>
            </span>
          </div>
          <div className="hud-pill">
            <ShieldCheck size={14} color={reflectancePct <= 3.0 ? '#34a876' : '#d9913b'} />
            <span>
              SURFACE: <strong>{reflectancePct.toFixed(1)}%</strong> ({contrastMetrics.glareRisk})
            </span>
            <span style={{ color: 'var(--text-muted)' }}>|</span>
            <span>
              MC CONTRAST: <strong>{contrastMetrics.ratio}:1</strong>
            </span>
          </div>
        </div>

        {/* Bottom Floating Bar: Quick Camera Lens Switcher + Hint */}
        <div className="hud-overlay-bl">
          <div className="hud-pill" style={{ gap: 6 }}>
            {(['35mm', '50mm', '85mm', 'orbit'] as LensPreset[]).map((preset) => (
              <button
                key={preset}
                type="button"
                className={`seg-btn ${lens === preset ? 'active' : ''}`}
                onClick={() => setLens(preset)}
              >
                {preset === 'orbit' ? 'FREE ORBIT' : preset}
              </button>
            ))}
          </div>
          <div className="hud-pill" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            Kéo chuột trái để xoay góc liếc kiểm tra lóa đèn • Cuộn để zoom
          </div>
        </div>
      </div>

      {/* Right Studio Inspector Panel */}
      <aside className="inspector-panel studio-scroll" aria-label="3D Studio Camera Check Controls">
        {/* Wall Dimensions & Asset Loader */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Maximize2 size={14} /> Kích Thước Vách Thực Tế
            </h2>
            <span className="mono-value">{moduleCount}× Mod</span>
          </div>

          <div className="seg-group" role="group" aria-label="Wall Module Presets">
            <button
              type="button"
              className={`seg-btn ${moduleCount === 4 ? 'active' : ''}`}
              onClick={() =>
                onWallConfigChange({ moduleWidthMm: 4200, moduleHeightMm: 2500, moduleCount: 4 })
              }
            >
              Full 16.8m (4×A)
            </button>
            <button
              type="button"
              className={`seg-btn ${moduleCount === 2 ? 'active' : ''}`}
              onClick={() =>
                onWallConfigChange({ moduleWidthMm: 4200, moduleHeightMm: 2500, moduleCount: 2 })
              }
            >
              Double 8.4m
            </button>
            <button
              type="button"
              className={`seg-btn ${moduleCount === 1 ? 'active' : ''}`}
              onClick={() =>
                onWallConfigChange({ moduleWidthMm: 4200, moduleHeightMm: 2500, moduleCount: 1 })
              }
            >
              Single 4.2m
            </button>
          </div>

          <div className="field-grid-2">
            <div className="field-group">
              <label htmlFor="wall-mod-w" className="field-label">
                Rộng 1 Module (mm)
              </label>
              <input
                id="wall-mod-w"
                type="number"
                className="studio-input mono"
                value={moduleWidthMm}
                min={1200}
                max={8000}
                step={100}
                onChange={(e) =>
                  onWallConfigChange({
                    moduleWidthMm: Math.max(1200, Number(e.target.value) || 4200),
                    moduleHeightMm,
                    moduleCount,
                  })
                }
              />
            </div>
            <div className="field-group">
              <label htmlFor="wall-mod-h" className="field-label">
                Cao Vách (mm)
              </label>
              <input
                id="wall-mod-h"
                type="number"
                className="studio-input mono"
                value={moduleHeightMm}
                min={1500}
                max={5000}
                step={50}
                onChange={(e) =>
                  onWallConfigChange({
                    moduleWidthMm,
                    moduleHeightMm: Math.max(1500, Number(e.target.value) || 2500),
                    moduleCount,
                  })
                }
              />
            </div>
          </div>

          <div className="field-group">
            <label htmlFor="wall-texture-select" className="field-label">
              File Thiết Kế Vách (DEKA sig_v01 / Upload)
            </label>
            <select
              id="wall-texture-select"
              className="studio-select"
              value={activeTextureUrl}
              onChange={(e) => {
                const chosen = availableProofs.find((p) => p.url === e.target.value);
                if (chosen) onSelectTexture(chosen.url, chosen.name);
              }}
            >
              {availableProofs.map((item) => (
                <option key={item.url} value={item.url}>
                  {item.name} ({item.size_kb} KB)
                </option>
              ))}
            </select>
          </div>

          <label className="btn btn-secondary btn-sm" style={{ width: '100%' }}>
            <Upload size={14} />
            <span>{uploading ? 'Đang tải file master...' : 'Nạp File Master Riêng (PNG/JPG)'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={handleFileChange}
              disabled={uploading}
            />
          </label>
        </section>

        {/* Velvet Matte Glare & Studio Lighting */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Lightbulb size={14} /> Ánh Sáng & Velvet Matte
            </h2>
            <span className={`badge ${reflectancePct <= 3 ? 'safe' : reflectancePct <= 6.5 ? 'warning' : 'collision'}`}>
              {reflectancePct <= 3 ? 'Velvet <3%' : `${reflectancePct.toFixed(1)}% Glare`}
            </span>
          </div>

          <StudioSlider
            id="slider-reflectance"
            label="Độ Phản Xạ Bề Mặt Decal"
            value={reflectancePct}
            min={1.0}
            max={15.0}
            step={0.2}
            formatValue={(v) => `${v.toFixed(1)}%`}
            onChange={setReflectancePct}
          />
          <p className="muted-note">
            Kéo lên &gt;8% để thấy đèn studio gây lóa bóng như decal thường; giữ &lt;3% cho chuẩn DEKA Velvet Matte.
          </p>

          <StudioSlider
            id="slider-kelvin"
            label="Nhiệt Độ Màu Đèn Studio"
            value={kelvin}
            min={2400}
            max={5600}
            step={50}
            formatValue={(v) => `${v}K`}
            onChange={setKelvin}
          />

          <StudioSlider
            id="slider-keylight"
            label="Cường Độ Đèn Key Studio"
            value={studioKeyIntensity}
            min={0.5}
            max={4.0}
            step={0.1}
            formatValue={(v) => `${v.toFixed(1)}×`}
            onChange={setStudioKeyIntensity}
          />
        </section>

        {/* MC Axis & 4-Wardrobe Broadcast Contrast Check */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Eye size={14} /> Kiểm Tra Chủ Thể MC & Trang Phục
            </h2>
          </div>

          <label className="toggle-row">
            <span>Hiển thị MC & Bàn Trục Chính</span>
            <input type="checkbox" checked={showMC} onChange={(e) => setShowMC(e.target.checked)} />
          </label>

          <StudioSlider
            id="slider-mc-dist"
            label="Khoảng Cách MC → Vách"
            value={mcDistanceM}
            min={0.9}
            max={2.8}
            step={0.05}
            formatValue={(v) => `${v.toFixed(2)} m`}
            onChange={setMcDistanceM}
          />

          <div className="field-group">
            <span className="field-label">Test 4 Trang Phục MC Chuẩn Truyền Hình</span>
            <div className="field-grid-2">
              {(Object.keys(WARDROBES) as WardrobeKey[]).map((key) => {
                const w = WARDROBES[key];
                return (
                  <button
                    key={key}
                    type="button"
                    className={`btn btn-sm ${wardrobe === key ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setWardrobe(key)}
                    style={{ justifyContent: 'flex-start' }}
                  >
                    <span
                      style={{
                        width: 11,
                        height: 11,
                        borderRadius: '50%',
                        background: w.hex,
                        border: '1px solid rgba(255,255,255,0.35)',
                        flexShrink: 0,
                      }}
                    />
                    <span>{w.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="muted-note" style={{ marginTop: 4 }}>
              <Sparkles size={11} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              {contrastMetrics.note}
            </p>
          </div>
        </section>

        {/* Technical Architectural Overlays */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Layers size={14} /> Lớp Kiểm Soát Hình Học 3D
            </h2>
          </div>

          <label className="toggle-row">
            <span>Đường cắt khổ in ({panelWidthsMm.join(' | ')} mm)</span>
            <input
              type="checkbox"
              checked={showSeamOverlay}
              onChange={(e) => setShowSeamOverlay(e.target.checked)}
            />
          </label>

          <label className="toggle-row">
            <span>Khung an toàn MC (1,280 mm)</span>
            <input
              type="checkbox"
              checked={showSafeZone}
              onChange={(e) => setShowSafeZone(e.target.checked)}
            />
          </label>

          <label className="toggle-row">
            <span>Khung hình Broadcast 16:9 Safe</span>
            <input
              type="checkbox"
              checked={showBroadcastFrame}
              onChange={(e) => setShowBroadcastFrame(e.target.checked)}
            />
          </label>

          <label className="toggle-row">
            <span>Nạp lưới tham chiếu WALL_MODEL.glb</span>
            <input
              type="checkbox"
              checked={showGlbReference}
              onChange={(e) => setShowGlbReference(e.target.checked)}
            />
          </label>
        </section>
      </aside>
    </div>
  );
};
