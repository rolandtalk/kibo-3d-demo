import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { initPropulsionLab } from './propulsion-lab.js?v=20261230m';
import { initI18n, t } from './i18n.js?v=20261231b';

// Illustrative flight routes mapped onto the official Kibo-RPC 7th AR marker coordinates.
// Durations and checkpoint counts match the Yung Ching Senior High School poster findings.
const RUNS = {
  run253: {
    id: 'run253',
    name: '第 253 場',
    duration: 139,
    targetCount: 10,
    note: '雖然比第 61 場多花 12 秒，但 10 個檢查點全部通過，整體任務分數最高。',
    checkpoints: [1, 7, 6, 9, 2, 3, 4, 8, 5, 10],
    color: 0x14b8a6,
  },
  run61: {
    id: 'run61',
    name: '第 61 場',
    duration: 127,
    targetCount: 10,
    note: '飛行時間較短（127 秒），但僅通過 4 / 10 個檢查點。因此「飛得快」不等於高分。',
    checkpoints: [1, 2, 3, 4],
    color: 0xf59e0b,
  },
  run301: {
    id: 'run301',
    name: '第 301 場',
    duration: 141,
    targetCount: 10,
    note: '海報新情境測試：實際約 141 秒，KNN 預測誤差在 5 秒以內（優於線性迴歸）。',
    checkpoints: [7, 1, 6, 2, 9, 3, 4, 5, 8, 10],
    color: 0x38bdf8,
  },
  run308: {
    id: 'run308',
    name: '第 308 場',
    duration: 97,
    targetCount: 10,
    note: '海報新情境測試：實際約 97 秒，KNN 預測誤差同樣在 5 秒以內。',
    checkpoints: [1, 2, 3, 4, 8, 10],
    color: 0xa78bfa,
  },
};

const START_POS = new THREE.Vector3(0.55, 0.0, 0.85);
const CAMERA_PRESETS = {
  // Looking from the open cutaway side (-Z in Three.js = +Y in ROS) into the back wall
  // holding AR markers 1,2,3,4,5,7. Target shifted slightly in X so cabin clears the right panel.
  overview: { pos: new THREE.Vector3(1.6, 2.35, -8.8), target: new THREE.Vector3(-0.75, 0.0, 0.0) },
  side:     { pos: new THREE.Vector3(-0.75, 0.15, -9.6), target: new THREE.Vector3(-0.75, 0.0, 0.0) },
  airlock:  { pos: new THREE.Vector3(-4.2, 1.35, -3.5), target: new THREE.Vector3(1.6, 0.05, 0.0) },
};

const state = {
  playing: true,
  speed: 4,
  elapsed: 0,
  currentRunKey: 'run253',
  cameraMode: 'overview',
  areaConfig: null,
  markers: new Map(), // id -> { cfg, group, mesh, bands, labelEl, viewPoint }
  cabinLabels: [],
  route: null,        // { curve, stops, totalLen, passedSet }
  trailLine: null,
  fullRouteLine: null,
  robot: null,
  ledMat: null,
  scanBeam: null,
  safeBox: null,
  bandsGroup: new THREE.Group(),
};

const container = document.getElementById('scene-container');
const labelsLayer = document.getElementById('labels-layer');

// Renderer
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
container.appendChild(renderer.domElement);

// Scene & Camera
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 80);
camera.position.copy(CAMERA_PRESETS.overview.pos);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enableRotate = true;
controls.enablePan = true;
controls.screenSpacePanning = true;
controls.enableZoom = true;
controls.touches = {
  ONE: THREE.TOUCH.ROTATE,
  TWO: THREE.TOUCH.DOLLY_PAN,
};
controls.minDistance = 1.2;
controls.maxDistance = 30;
controls.target.copy(CAMERA_PRESETS.overview.target);

// Lighting
scene.add(new THREE.AmbientLight(0xdbeafe, 0.65));
const hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.55);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
keyLight.position.set(3, 6, -8);
keyLight.castShadow = true;
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0x5eead4, 0.65);
fillLight.position.set(-5, -1, 6);
scene.add(fillLight);

// Subtle starfield backdrop
{
  const starCount = 450;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const r = 18 + Math.random() * 24;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.sin(phi) * Math.sin(theta);
    starPos[i * 3 + 2] = r * Math.cos(phi);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({ color: 0xcbd5e1, size: 0.07, transparent: true, opacity: 0.7 });
  scene.add(new THREE.Points(starGeo, starMat));
}

// Root group in OFFICIAL ROS Z-up coordinate system!
// Mapping: ROS +X -> Three +X (Bay0 0m -> Airlock 7.2m)
//          ROS +Z -> Three +Y (Floor -0.2m -> Ceiling 1.88m)
//          ROS +Y -> Three -Z (right-handed)
const rosRoot = new THREE.Group();
rosRoot.rotation.x = -Math.PI / 2;
rosRoot.position.set(-3.6, -0.84, 0.0);
scene.add(rosRoot);

function addCabinLabel(text, rosPos) {
  const el = document.createElement('div');
  el.className = 'marker-label cabin';
  el.textContent = text;
  labelsLayer.appendChild(el);
  state.cabinLabels.push({ el, pos: new THREE.Vector3(...rosPos) });
}

function buildKiboCabin() {
  const cabin = new THREE.Group();

  // Floor (Z = -0.22), Ceiling (Z = 1.90), Back wall (Y = -1.03)
  // Front wall (Y = +1.05) is kept translucent cutaway so viewer sees right inside.
  const panelMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.72,
    metalness: 0.12,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.5,
    metalness: 0.45,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x0d9488,
    roughness: 0.4,
    metalness: 0.25,
    emissive: 0x0d9488,
    emissiveIntensity: 0.18,
  });

  // Floor
  const floor = new THREE.Mesh(new THREE.BoxGeometry(7.24, 2.1, 0.06), panelMat);
  floor.position.set(3.6, 0.02, -0.24);
  floor.receiveShadow = true;
  cabin.add(floor);

  // Ceiling (partially visible semi-translucent roof so light strips & #8/#10 markers read clearly)
  const ceiling = new THREE.Mesh(new THREE.BoxGeometry(7.24, 2.1, 0.06), new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.55,
    metalness: 0.25,
    transparent: true,
    opacity: 0.54,
    depthWrite: false,
  }));
  ceiling.position.set(3.6, 0.02, 1.915);
  cabin.add(ceiling);

  // Ceiling light strips
  for (const x of [1.2, 2.6, 4.0, 5.4, 6.4]) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.12, 0.015),
      new THREE.MeshBasicMaterial({ color: 0xf0f9ff })
    );
    strip.position.set(x, 0.0, 1.88);
    cabin.add(strip);
  }

  // Back wall (Port / Y = -1.03) — holds AR markers 1,2,3,4,5,7
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(7.24, 0.06, 2.18), panelMat);
  backWall.position.set(3.6, -1.035, 0.835);
  cabin.add(backWall);

  // Rack vertical ribs on back wall (ISPR bays)
  for (let x = 0.2; x <= 7.0; x += 1.05) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 2.12), darkMat);
    rib.position.set(x, -1.0, 0.835);
    cabin.add(rib);
  }

  // Translucent front wall outline (Starboard / Y = +1.05) for cutaway clarity
  const frontGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(7.24, 2.15),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.05,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  frontGlass.rotation.x = Math.PI / 2;
  frontGlass.position.set(3.6, 1.06, 0.835);
  cabin.add(frontGlass);

  // Bay 0 Closeout Panel (X = 0.0)
  const bay0 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.1, 2.18), new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.6,
    metalness: 0.25,
    transparent: true,
    opacity: 0.55,
  }));
  bay0.position.set(-0.03, 0.02, 0.835);
  cabin.add(bay0);

  // Airlock End Wall (X = 7.21)
  const airlockWall = new THREE.Mesh(new THREE.BoxGeometry(0.06, 2.1, 2.18), panelMat);
  airlockWall.position.set(7.23, 0.02, 0.835);
  cabin.add(airlockWall);

  // Stylized circular Airlock hatch
  const hatchRing = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.05, 16, 48), darkMat);
  hatchRing.rotation.y = Math.PI / 2;
  hatchRing.position.set(7.19, 0.0, 0.78);
  cabin.add(hatchRing);
  const hatchDoor = new THREE.Mesh(
    new THREE.CircleGeometry(0.52, 36),
    new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.5 })
  );
  hatchDoor.rotation.y = -Math.PI / 2;
  hatchDoor.position.set(7.185, 0.0, 0.78);
  cabin.add(hatchDoor);

  // Subtle floor coordinate grid (1m spacing)
  const grid = new THREE.GridHelper(7.2, 7, 0x0d9488, 0x64748b);
  grid.rotation.x = Math.PI / 2;
  grid.scale.set(1, 2.0 / 7.2, 1);
  grid.position.set(3.6, 0.0, -0.205);
  grid.material.transparent = true;
  grid.material.opacity = 0.22;
  cabin.add(grid);

  // Outer structural frame
  const edgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(7.24, 2.12, 2.16));
  const edges = new THREE.LineSegments(edgesGeo, new THREE.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.5 }));
  edges.position.set(3.6, 0.02, 0.835);
  cabin.add(edges);

  // Int-Ball2 Docking Station pad near start
  const dock = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.05, 24), accentMat);
  dock.rotation.x = Math.PI / 2;
  dock.position.set(0.32, 0.0, 0.85);
  dock.rotation.z = Math.PI / 2;
  cabin.add(dock);

  // Handrails along back/floor corners
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.35, metalness: 0.5 });
  for (const z of [0.05, 1.62]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 6.8, 12), railMat);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(3.6, -0.96, z);
    cabin.add(rail);
  }

  addCabinLabel('Bay 0 (起點/停靠站)', [0.1, 0.0, 1.85]);
  addCabinLabel('Airlock (氣閘艙)', [7.15, 0.0, 1.85]);

  rosRoot.add(cabin);
}

function buildSafeArea(safeArea) {
  const min = new THREE.Vector3(...safeArea.min);
  const max = new THREE.Vector3(...safeArea.max);
  const size = max.clone().sub(min);
  const center = min.clone().add(max).multiplyScalar(0.5);

  const boxGeo = new THREE.BoxGeometry(size.x, size.y, size.z);
  const group = new THREE.Group();

  const wire = new THREE.LineSegments(
    new THREE.EdgesGeometry(boxGeo),
    new THREE.LineBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.72 })
  );
  wire.position.copy(center);
  group.add(wire);

  const fill = new THREE.Mesh(
    boxGeo,
    new THREE.MeshBasicMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.03, depthWrite: false })
  );
  fill.position.copy(center);
  group.add(fill);

  state.safeBox = group;
  rosRoot.add(group);
}

function buildMarkers(markersCfg) {
  const texLoader = new THREE.TextureLoader();
  const planeGeo = new THREE.PlaneGeometry(0.15, 0.15); // Official 15cm x 15cm from ARmarker*.dae

  rosRoot.add(state.bandsGroup);

  for (const cfg of markersCfg) {
    const group = new THREE.Group();
    group.position.set(...cfg.position);
    group.quaternion.set(...cfg.quaternion);

    const tex = texLoader.load(`./assets/textures/${cfg.visualName}.png`);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(0.175, 0.175, 0.012),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 })
    );
    frame.position.z = -0.007;
    group.add(frame);

    const mesh = new THREE.Mesh(
      planeGeo,
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05 })
    );
    mesh.position.z = 0.001;
    group.add(mesh);

    rosRoot.add(group);

    // Score band rings (radius 0.1, 0.2, 0.3m from area_config.json)
    const bandGroup = new THREE.Group();
    bandGroup.position.copy(group.position);
    bandGroup.quaternion.copy(group.quaternion);
    const bandColors = { 3: 0x22c55e, 2: 0xf59e0b, 1: 0x38bdf8 };
    for (const band of cfg.score_bands) {
      const ringGeo = new THREE.RingGeometry(band.radius - 0.007, band.radius, 40);
      const ringMat = new THREE.MeshBasicMaterial({
        color: bandColors[band.level] || 0x14b8a6,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.z = 0.004;
      bandGroup.add(ring);
    }
    state.bandsGroup.add(bandGroup);

    // Compute a safe hover viewpoint 0.58m in front of the marker (clamped to SafeArea)
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(group.quaternion).normalize();
    const viewPoint = group.position.clone().addScaledVector(normal, 0.58);
    if (state.areaConfig?.SafeArea) {
      const { min, max } = state.areaConfig.SafeArea;
      viewPoint.x = THREE.MathUtils.clamp(viewPoint.x, min[0] + 0.15, max[0] - 0.15);
      viewPoint.y = THREE.MathUtils.clamp(viewPoint.y, min[1] + 0.1, max[1] - 0.1);
      viewPoint.z = THREE.MathUtils.clamp(viewPoint.z, min[2] + 0.15, max[2] - 0.15);
    }

    // Floating HTML label
    const labelEl = document.createElement('div');
    labelEl.className = 'marker-label';
    labelEl.textContent = `#${cfg.id} ${cfg.comment}`;
    labelsLayer.appendChild(labelEl);

    state.markers.set(cfg.id, { cfg, group, mesh, bandGroup, labelEl, viewPoint, normal });
  }
}

function buildIntBall2() {
  const robot = new THREE.Group();
  const r = 0.14;

  // White spherical body shell (JAXA Int-Ball2)
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(r, 36, 28),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.24, metalness: 0.12 })
  );
  body.castShadow = true;
  robot.add(body);

  // Glossy black curved front faceplate wrapping the twin eyes (Spherical patch facing +Z)
  const faceplateMat = new THREE.MeshStandardMaterial({
    color: 0x050911,
    roughness: 0.14,
    metalness: 0.72,
  });
  const faceplate = new THREE.Mesh(
    new THREE.SphereGeometry(r + 0.0025, 32, 24, -Math.PI * 0.34, Math.PI * 0.68, Math.PI * 0.27, Math.PI * 0.44),
    faceplateMat
  );
  faceplate.rotation.y = Math.PI / 2;
  robot.add(faceplate);

  // Crown & chin dark center notch (matches real JAXA Int-Ball2 silhouette)
  const crownTrim = new THREE.Mesh(
    new THREE.SphereGeometry(r + 0.002, 20, 16, -Math.PI * 0.13, Math.PI * 0.26, Math.PI * 0.06, Math.PI * 0.26),
    faceplateMat
  );
  crownTrim.rotation.y = Math.PI / 2;
  robot.add(crownTrim);

  // Subtle horizontal black band wrapping rear shell
  const rearBand = new THREE.Mesh(
    new THREE.TorusGeometry(r - 0.001, 0.009, 10, 40),
    new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.35, metalness: 0.55 })
  );
  rearBand.rotation.x = Math.PI / 2;
  robot.add(rearBand);

  // Iconic TWIN glowing blue LED eye-like camera rings (left & right on +Z face)
  const ledMat = new THREE.MeshBasicMaterial({ color: 0x4f8cff });
  const eyeSocketMat = new THREE.MeshStandardMaterial({ color: 0x02040a, roughness: 0.08, metalness: 0.92 });
  const eyeGlassMat = new THREE.MeshStandardMaterial({ color: 0x0b1630, roughness: 0.05, metalness: 0.95 });

  for (const sx of [-1, 1]) {
    const eyeGroup = new THREE.Group();
    const eyePos = new THREE.Vector3(sx * 0.058, 0.008, 0.128).normalize().multiplyScalar(r + 0.004);
    eyeGroup.position.copy(eyePos);
    eyeGroup.lookAt(eyePos.clone().multiplyScalar(2));

    // Recessed glossy black bezel
    const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.039, 0.012, 28), eyeSocketMat);
    socket.rotation.x = Math.PI / 2;
    socket.position.z = -0.003;
    eyeGroup.add(socket);

    // Outer glowing blue LED halo ring
    const ledRing = new THREE.Mesh(new THREE.TorusGeometry(0.029, 0.0052, 12, 32), ledMat);
    ledRing.position.z = 0.0035;
    eyeGroup.add(ledRing);

    // Inner dark lens pupil
    const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.022, 24), eyeGlassMat);
    pupil.position.z = 0.004;
    eyeGroup.add(pupil);

    // Tiny glossy specular glint inside lens
    const glint = new THREE.Mesh(
      new THREE.CircleGeometry(0.005, 12),
      new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.85 })
    );
    glint.position.set(0.007, 0.008, 0.005);
    eyeGroup.add(glint);

    robot.add(eyeGroup);
  }

  // Subtle central camera lens between the two eyes
  const centerCam = new THREE.Mesh(new THREE.CircleGeometry(0.014, 18), eyeSocketMat);
  centerCam.position.set(0, 0.004, r + 0.004);
  robot.add(centerCam);
  const centerDot = new THREE.Mesh(new THREE.CircleGeometry(0.005, 14), new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  centerDot.position.set(0, 0.004, r + 0.005);
  robot.add(centerDot);

  // Side recessed fan intake grilles (matches real photo side circular vents)
  const grilleOuterMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.5 });
  const grilleRingMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.2 });
  for (const sx of [-1, 1]) {
    const grille = new THREE.Group();
    const gp = new THREE.Vector3(sx * r, -0.022, -0.012).normalize().multiplyScalar(r + 0.001);
    grille.position.copy(gp);
    grille.lookAt(gp.clone().multiplyScalar(2));

    const outer = new THREE.Mesh(new THREE.CircleGeometry(0.052, 24), grilleRingMat);
    grille.add(outer);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(0.044, 24), grilleOuterMat);
    inner.position.z = 0.001;
    grille.add(inner);
    const slitRing = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.004, 8, 20), grilleRingMat);
    slitRing.position.z = 0.002;
    grille.add(slitRing);

    robot.add(grille);
  }

  // Camera scanning beam cone (points along +Z)
  const beamGeo = new THREE.ConeGeometry(0.22, 0.62, 24, 1, true);
  beamGeo.rotateX(-Math.PI / 2);
  beamGeo.translate(0, 0, 0.43);
  const scanBeam = new THREE.Mesh(
    beamGeo,
    new THREE.MeshBasicMaterial({
      color: 0x5eead4,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  robot.add(scanBeam);

  state.robot = robot;
  state.ledMat = ledMat;
  state.scanBeam = scanBeam;
  rosRoot.add(robot);
}

function buildRouteForRun(runKey) {
  const run = RUNS[runKey];
  state.currentRunKey = runKey;

  // Clear previous lines
  if (state.fullRouteLine) rosRoot.remove(state.fullRouteLine);
  if (state.trailLine) rosRoot.remove(state.trailLine);

  const waypoints = [START_POS.clone()];
  const stopIndices = []; // normalized u along curve for each checkpoint
  const stops = [];

  for (const id of run.checkpoints) {
    const m = state.markers.get(id);
    if (!m) continue;
    waypoints.push(m.viewPoint.clone());
    stops.push({ id, cfg: m.cfg, pos: m.viewPoint.clone() });
  }

  // Build smooth Catmull-Rom curve
  const curve = new THREE.CatmullRomCurve3(waypoints, false, 'catmullrom', 0.4);
  const sampleCount = 320;
  const fullPts = curve.getPoints(sampleCount);

  // Build thick 3D TubeGeometry for active flight trail (WebGL LineBasicMaterial ignores linewidth > 1)
  const tubeTubularSegs = 280;
  const tubeRadialSegs = 10;
  const trailGeo = new THREE.TubeGeometry(curve, tubeTubularSegs, 0.026, tubeRadialSegs, false);
  const trailPosAttr = trailGeo.attributes.position;
  const trailColors = new Float32Array(trailPosAttr.count * 3);
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
  trailGeo.setDrawRange(0, 0);

  const trailMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.96,
  });
  const trailLine = new THREE.Mesh(trailGeo, trailMat);
  trailLine.userData = {
    tubularSegs: tubeTubularSegs,
    radialSegs: tubeRadialSegs,
    totalIndices: trailGeo.index ? trailGeo.index.count : trailPosAttr.count,
  };
  state.trailLine = trailLine;
  rosRoot.add(trailLine);

  // Thin faint planned path guide (deep red dashed)
  const fullGeo = new THREE.BufferGeometry().setFromPoints(fullPts);
  const fullMat = new THREE.LineDashedMaterial({
    color: 0xef4444,
    dashSize: 0.14,
    gapSize: 0.09,
    transparent: true,
    opacity: 0.35,
  });
  const fullLine = new THREE.Line(fullGeo, fullMat);
  fullLine.computeLineDistances();
  state.fullRouteLine = fullLine;
  rosRoot.add(fullLine);

  // Estimate normalized curve parameter u for each stop
  for (const stop of stops) {
    let bestU = 0;
    let bestDist = Infinity;
    for (let i = 0; i <= 400; i++) {
      const u = i / 400;
      const d = curve.getPointAt(u).distanceToSquared(stop.pos);
      if (d < bestDist) {
        bestDist = d;
        bestU = u;
      }
    }
    stop.u = bestU;
    stopIndices.push(bestU);
  }

  state.route = {
    run,
    curve,
    stops,
    sampleCount,
    passedSet: new Set(),
  };

  // Update run UI
  document.querySelectorAll('.run-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.run === runKey);
  });
  document.getElementById('run-note').textContent = t(`${runKey}Note`);
  document.getElementById('hud-total').textContent = t('secTargetFmt')(run.duration, run.targetCount);
  const pbDur = document.getElementById('pb-duration');
  if (pbDur) pbDur.textContent = `${run.duration.toFixed(1)}s`;

  renderCheckpointChips();
  state.elapsed = 0;
  updateSimulationAt(0);
}

function renderCheckpointChips() {
  const host = document.getElementById('checkpoint-list');
  host.innerHTML = '';
  for (const stop of state.route.stops) {
    const chip = document.createElement('div');
    chip.className = 'cp-chip';
    chip.dataset.id = stop.id;
    chip.textContent = `#${stop.id}`;
    chip.title = stop.cfg.comment;
    host.appendChild(chip);
  }
}

function updateSimulationAt(timeSec) {
  if (!state.route || !state.robot) return;
  const { run, curve, stops, sampleCount } = state.route;
  const progress = THREE.MathUtils.clamp(timeSec / run.duration, 0, 1);

  const pos = curve.getPointAt(progress);
  state.robot.position.copy(pos);

  // Determine active target marker
  let nextStop = null;
  let scanningStop = null;
  const passedSet = new Set();

  for (const stop of stops) {
    if (progress >= stop.u + 0.015) {
      passedSet.add(stop.id);
    } else if (!nextStop) {
      nextStop = stop;
      if (Math.abs(progress - stop.u) < 0.025) {
        scanningStop = stop;
      }
    }
  }
  state.route.passedSet = passedSet;

  // Orient Int-Ball2: face active marker when close, otherwise look ahead along flight path
  const lookTargetRos = scanningStop
    ? new THREE.Vector3(...scanningStop.cfg.position)
    : nextStop && pos.distanceTo(nextStop.pos) < 0.85
      ? new THREE.Vector3(...nextStop.cfg.position)
      : curve.getPointAt(Math.min(1, progress + 0.03));

  const lookTargetWorld = lookTargetRos.clone().applyMatrix4(rosRoot.matrixWorld);
  // Three.js lookAt aligns local +Z directly toward target!
  state.robot.lookAt(lookTargetWorld);

  // Update LED & scan beam
  const statusPill = document.getElementById('status-pill');
  if (progress >= 0.999) {
    state.ledMat.color.setHex(0x22c55e);
    state.scanBeam.material.opacity = 0.05;
    statusPill.textContent = t('statusDone');
    statusPill.className = 'status-pill done';
  } else if (scanningStop) {
    state.ledMat.color.setHex(0xf59e0b);
    state.scanBeam.material.color.setHex(0xfde68a);
    state.scanBeam.material.opacity = 0.34;
    statusPill.textContent = t('statusScanning');
    statusPill.className = 'status-pill scanning';
  } else {
    state.ledMat.color.setHex(run.color);
    state.scanBeam.material.color.setHex(0x5eead4);
    state.scanBeam.material.opacity = 0.16;
    statusPill.textContent = t('statusFlying');
    statusPill.className = 'status-pill';
  }

  // Update active 3D red tube draw range (grows smoothly with time)
  if (state.trailLine?.userData?.totalIndices) {
    const { tubularSegs, radialSegs, totalIndices } = state.trailLine.userData;
    const segsToDraw = Math.min(tubularSegs, Math.floor(progress * tubularSegs));
    const idxCount = Math.min(totalIndices, segsToDraw * radialSegs * 6);
    state.trailLine.geometry.setDrawRange(0, idxCount);
  }

  // Update HUD text
  document.getElementById('hud-time').textContent = timeSec.toFixed(1);
  const pbCur = document.getElementById('pb-current');
  if (pbCur) pbCur.textContent = `${timeSec.toFixed(1)}s`;
  document.getElementById('hud-cp').textContent = `${passedSet.size}`;
  document.getElementById('hud-pos').textContent = `${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}`;
  const tl = document.getElementById('timeline');
  if (tl) tl.value = Math.round(progress * 1000);

  if (nextStop) {
    const markerPos = new THREE.Vector3(...nextStop.cfg.position);
    const dist = pos.distanceTo(markerPos);
    document.getElementById('hud-target').textContent = `#${nextStop.id} ${nextStop.cfg.comment}`;
    document.getElementById('hud-dist').textContent = `${dist.toFixed(2)} m`;
  } else {
    document.getElementById('hud-target').textContent = passedSet.size === run.targetCount ? t('allDone') : `${t('endedPrefix')}${passedSet.size}/${run.targetCount})`;
    document.getElementById('hud-dist').textContent = '—';
  }

  // Update marker labels & chips
  for (const [id, m] of state.markers.entries()) {
    const isPassed = passedSet.has(id);
    const isTarget = nextStop?.id === id;
    m.labelEl.classList.toggle('passed', isPassed);
    m.labelEl.classList.toggle('target', isTarget && !isPassed);
  }
  document.querySelectorAll('.cp-chip').forEach((chip) => {
    const id = Number(chip.dataset.id);
    chip.classList.toggle('passed', passedSet.has(id));
    chip.classList.toggle('target', nextStop?.id === id && !passedSet.has(id));
  });
}

function projectLabels() {
  const show = document.getElementById('tog-labels').checked;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const temp = new THREE.Vector3();

  for (const m of state.markers.values()) {
    if (!show) {
      m.labelEl.style.opacity = '0';
      continue;
    }
    temp.copy(m.cfg.position ? new THREE.Vector3(...m.cfg.position) : m.group.position);
    temp.z += 0.14;
    temp.applyMatrix4(rosRoot.matrixWorld);
    temp.project(camera);
    const visible = temp.z > -1 && temp.z < 1;
    m.labelEl.style.opacity = visible ? '1' : '0';
    m.labelEl.style.left = `${(temp.x * 0.5 + 0.5) * w}px`;
    m.labelEl.style.top = `${(-temp.y * 0.5 + 0.5) * h}px`;
  }

  for (const cl of state.cabinLabels) {
    if (!show) {
      cl.el.style.opacity = '0';
      continue;
    }
    temp.copy(cl.pos).applyMatrix4(rosRoot.matrixWorld).project(camera);
    cl.el.style.opacity = temp.z > -1 && temp.z < 1 ? '0.9' : '0';
    cl.el.style.left = `${(temp.x * 0.5 + 0.5) * w}px`;
    cl.el.style.top = `${(-temp.y * 0.5 + 0.5) * h}px`;
  }
}

function getOverviewPreset() {
  const isCompact = window.innerWidth <= 900 || window.innerHeight <= 540;
  if (!isCompact) return CAMERA_PRESETS.overview;
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  if (aspect < 1) {
    return { pos: new THREE.Vector3(0.0, 2.2, -17.5), target: new THREE.Vector3(0.0, 0.0, 0.0) };
  }
  // Hero low-angle upward perspective, centered horizontally with equal margins left/right
  return { pos: new THREE.Vector3(2.25, -1.25, -6.2), target: new THREE.Vector3(0.32, 0.24, 0.0) };
}

function setCameraPreset(mode) {
  state.cameraMode = mode;
  document.querySelectorAll('.cam-btn').forEach((b) => b.classList.toggle('active', b.dataset.cam === mode));
  if (mode === 'overview') {
    const p = getOverviewPreset();
    camera.position.copy(p.pos);
    controls.target.copy(p.target);
    controls.update();
  } else if (mode !== 'chase' && CAMERA_PRESETS[mode]) {
    camera.position.copy(CAMERA_PRESETS[mode].pos);
    controls.target.copy(CAMERA_PRESETS[mode].target);
    controls.update();
  }
}

function wireEvents() {
  document.querySelectorAll('.run-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      buildRouteForRun(btn.dataset.run);
      state.playing = true;
      const btnPlay = document.getElementById('btn-play');
      if (btnPlay) btnPlay.textContent = t('pause');
    });
  });

  const btnPlayEl = document.getElementById('btn-play');
  if (btnPlayEl) {
    btnPlayEl.addEventListener('click', () => {
      state.playing = !state.playing;
      if (state.playing && state.elapsed >= state.route.run.duration) {
        state.elapsed = 0;
      }
      btnPlayEl.textContent = state.playing ? t('pause') : t('play');
    });
  }

  const btnRestart = document.getElementById('btn-restart');
  if (btnRestart) {
    btnRestart.addEventListener('click', () => {
      state.elapsed = 0;
      state.playing = true;
      if (btnPlayEl) btnPlayEl.textContent = t('pause');
      updateSimulationAt(0);
    });
  }

  const timelineEl = document.getElementById('timeline');
  if (timelineEl) {
    timelineEl.addEventListener('input', (e) => {
      const frac = Number(e.target.value) / 1000;
      state.elapsed = frac * state.route.run.duration;
      updateSimulationAt(state.elapsed);
    });
  }

  document.querySelectorAll('.speed-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.speed = Number(btn.dataset.speed);
      document.querySelectorAll('.speed-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('.cam-btn').forEach((btn) => {
    btn.addEventListener('click', () => setCameraPreset(btn.dataset.cam));
  });

  document.getElementById('tog-safe').addEventListener('change', (e) => {
    if (state.safeBox) state.safeBox.visible = e.target.checked;
  });
  document.getElementById('tog-bands').addEventListener('change', (e) => {
    state.bandsGroup.visible = e.target.checked;
  });
  document.getElementById('tog-trail').addEventListener('change', (e) => {
    if (state.trailLine) state.trailLine.visible = e.target.checked;
    if (state.fullRouteLine) state.fullRouteLine.visible = e.target.checked;
  });

  // Retractable right-hand telemetry panel
  const telPanel = document.getElementById('telemetry-panel');
  const telToggle = document.getElementById('btn-panel-toggle');
  const setPanelCollapsed = (collapsed) => {
    telPanel.classList.toggle('collapsed', collapsed);
    telToggle.classList.toggle('collapsed', collapsed);
    document.body.classList.toggle('panel-is-collapsed', collapsed);
    telToggle.setAttribute('aria-expanded', String(!collapsed));
    telToggle.textContent = collapsed ? '‹' : '›';
  };
  telToggle.addEventListener('click', () => {
    setPanelCollapsed(!telPanel.classList.contains('collapsed'));
  });
  // Auto-collapse telemetry drawer on compact/phone viewports and frame cabin to fit aspect ratio
  if (window.innerWidth <= 900 || window.innerHeight <= 540) {
    setPanelCollapsed(true);
    const p = getOverviewPreset();
    camera.position.copy(p.pos);
    controls.target.copy(p.target);
    controls.update();
  }

  // Retractable 視角控制 pad (retracts to left edge vertical tab; shifts Int-Ball2 構造 left)
  const navDock = document.querySelector('.bottom-left-dock');
  const navPad = document.getElementById('nav-pad');
  const navPadToggle = document.getElementById('btn-navpad-toggle');
  const navPadChevron = document.getElementById('navpad-chevron');
  const setNavPadCollapsed = (collapsed) => {
    navPad.classList.toggle('collapsed', collapsed);
    if (navDock) navDock.classList.toggle('pad-collapsed', collapsed);
    navPadToggle.setAttribute('aria-expanded', String(!collapsed));
    navPadChevron.textContent = collapsed ? '›' : '‹';
  };
  navPadToggle.addEventListener('click', () => {
    setNavPadCollapsed(!navPad.classList.contains('collapsed'));
  });
  if (window.innerWidth <= 900 || window.innerHeight <= 540) {
    setNavPadCollapsed(true);
  }

  // On-screen camera move / rotate buttons (works on mouse & touchscreens)
  const applyCamAction = (act) => {
    if (state.cameraMode === 'chase' && act !== 'zoomIn' && act !== 'zoomOut') {
      state.cameraMode = 'overview';
      document.querySelectorAll('.cam-btn').forEach((b) => b.classList.toggle('active', b.dataset.cam === 'overview'));
    }
    const offset = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1).normalize();
    const panStep = 0.45;
    const rotStep = 0.18;

    switch (act) {
      case 'rotL': sph.theta += rotStep; break;
      case 'rotR': sph.theta -= rotStep; break;
      case 'rotU': sph.phi = Math.max(0.18, sph.phi - rotStep); break;
      case 'rotD': sph.phi = Math.min(Math.PI - 0.18, sph.phi + rotStep); break;
      case 'zoomIn': sph.radius = Math.max(controls.minDistance, sph.radius * 0.85); break;
      case 'zoomOut': sph.radius = Math.min(controls.maxDistance, sph.radius * 1.18); break;
      case 'panL': camera.position.addScaledVector(right, -panStep); controls.target.addScaledVector(right, -panStep); controls.update(); return;
      case 'panR': camera.position.addScaledVector(right, panStep); controls.target.addScaledVector(right, panStep); controls.update(); return;
      case 'panU': camera.position.addScaledVector(up, panStep); controls.target.addScaledVector(up, panStep); controls.update(); return;
      case 'panD': camera.position.addScaledVector(up, -panStep); controls.target.addScaledVector(up, -panStep); controls.update(); return;
      case 'reset': setCameraPreset('overview'); return;
    }
    offset.setFromSpherical(sph);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  };

  document.querySelectorAll('[data-cam-act]').forEach((btn) => {
    btn.addEventListener('click', () => applyCamAction(btn.dataset.camAct));
  });

  // Request fullscreen + landscape lock on mobile browsers (first user tap required by browser policy)
  const tryMobileFullscreenAndLandscape = () => {
    const isCompact = window.innerWidth <= 900 || window.innerHeight <= 540;
    if (isCompact) {
      const el = document.documentElement;
      if (!document.fullscreenElement && typeof el.requestFullscreen === 'function') {
        el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      }
    }
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
      screen.orientation.lock('landscape').catch(() => {});
    }
  };
  tryMobileFullscreenAndLandscape();
  window.addEventListener('pointerdown', tryMobileFullscreenAndLandscape, { once: true, passive: true });

  const rotateOverlay = document.getElementById('rotate-overlay');
  const dismissRotate = document.getElementById('btn-dismiss-rotate');
  if (dismissRotate && rotateOverlay) {
    dismissRotate.addEventListener('click', () => {
      rotateOverlay.classList.add('dismissed');
    });
  }

  // Bottom-right refresh / reset button restores default display
  const showResetToast = () => {
    let toast = document.getElementById('reset-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'reset-toast';
      toast.className = 'reset-toast';
      document.body.appendChild(toast);
    }
    toast.textContent = t('resetToast');
    toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.remove('show'), 1600);
  };

  const resetToDefaultDisplay = () => {
    setCameraPreset('overview');
    const isCompact = window.innerWidth <= 900 || window.innerHeight <= 540;
    if (isCompact) {
      setPanelCollapsed(true);
      setNavPadCollapsed(true);
    } else {
      setPanelCollapsed(false);
    }
    document.getElementById('remark-modal')?.classList.add('hidden');
    document.getElementById('lab-modal')?.classList.add('hidden');
    state.elapsed = 0;
    state.playing = true;
    const bp = document.getElementById('btn-play');
    if (bp) bp.textContent = t('pause');
    updateSimulationAt(0);
    showResetToast();
  };

  document.getElementById('btn-reset-default')?.addEventListener('click', resetToDefaultDisplay);

  const btnFs = document.getElementById('btn-fullscreen');
  if (btnFs) {
    const syncFsIcon = () => {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      btnFs.textContent = isFs ? '⤢' : '⛶';
      btnFs.classList.toggle('is-fs', isFs);
    };
    btnFs.addEventListener('click', () => {
      const el = document.documentElement;
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (isFs) {
        (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
      } else {
        (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el)?.catch?.(() => {});
      }
    });
    document.addEventListener('fullscreenchange', syncFsIcon);
    document.addEventListener('webkitfullscreenchange', syncFsIcon);
    syncFsIcon();
  }

  // Remark panel toggle
  const remarkModal = document.getElementById('remark-modal');
  const setRemarkOpen = (open) => {
    remarkModal.classList.toggle('hidden', !open);
  };
  document.getElementById('btn-remark').addEventListener('click', () => setRemarkOpen(true));
  document.getElementById('btn-remark-close').addEventListener('click', () => setRemarkOpen(false));
  remarkModal.querySelectorAll('[data-close-remark]').forEach((el) => {
    el.addEventListener('click', () => setRemarkOpen(false));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !remarkModal.classList.contains('hidden')) {
      setRemarkOpen(false);
    }
  });
  document.getElementById('btn-copy-chat').addEventListener('click', async (e) => {
    const idText = document.getElementById('chat-id-text').textContent.trim();
    const btn = e.currentTarget;
    try {
      await navigator.clipboard.writeText(idText);
      btn.textContent = t('copied');
    } catch {
      btn.textContent = 'Error';
    }
    setTimeout(() => { btn.textContent = t('copy'); }, 1600);
  });

  let lastIsPortrait = window.innerHeight > window.innerWidth;
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);

    const isPortrait = window.innerHeight > window.innerWidth;
    if (isPortrait !== lastIsPortrait) {
      lastIsPortrait = isPortrait;
      if (state.cameraMode === 'overview') {
        const p = getOverviewPreset();
        camera.position.copy(p.pos);
        controls.target.copy(p.target);
        controls.update();
      }
    }
  });
}

const _tmpVert = new THREE.Vector3();
const _colNear = new THREE.Color(0xff6b6b); // Bright vivid red (close to camera)
const _colMid  = new THREE.Color(0xdc2626); // Rich crimson (mid distance)
const _colFar  = new THREE.Color(0x4a0414); // Deep dark burgundy (far from camera)
const _colTmp  = new THREE.Color();

function updateTrailDepthColors() {
  if (!state.trailLine || !state.trailLine.visible) return;
  const geo = state.trailLine.geometry;
  const posAttr = geo.attributes.position;
  const colAttr = geo.attributes.color;
  if (!posAttr || !colAttr) return;

  const camPos = camera.position;
  const matWorld = state.trailLine.matrixWorld;
  let minD = Infinity;
  let maxD = -Infinity;

  // Quick pass: find distance range across the tube vertices
  const step = Math.max(1, Math.floor(posAttr.count / 180));
  for (let i = 0; i < posAttr.count; i += step) {
    _tmpVert.fromBufferAttribute(posAttr, i).applyMatrix4(matWorld);
    const d = _tmpVert.distanceTo(camPos);
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
  }
  const span = Math.max(0.5, maxD - minD);

  for (let i = 0; i < posAttr.count; i++) {
    _tmpVert.fromBufferAttribute(posAttr, i).applyMatrix4(matWorld);
    const t = THREE.MathUtils.clamp((_tmpVert.distanceTo(camPos) - minD) / span, 0, 1);
    if (t < 0.5) {
      _colTmp.copy(_colNear).lerp(_colMid, t * 2);
    } else {
      _colTmp.copy(_colMid).lerp(_colFar, (t - 0.5) * 2);
    }
    colAttr.setXYZ(i, _colTmp.r, _colTmp.g, _colTmp.b);
  }
  colAttr.needsUpdate = true;
}

let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (state.playing && state.route) {
    state.elapsed += dt * state.speed;
    if (state.elapsed >= state.route.run.duration) {
      state.elapsed = state.route.run.duration;
      state.playing = false;
      const bp = document.getElementById('btn-play');
      if (bp) bp.textContent = t('play');
    }
    updateSimulationAt(state.elapsed);
  }

  if (state.cameraMode === 'chase' && state.robot) {
    const robotWorld = state.robot.position.clone().applyMatrix4(rosRoot.matrixWorld);
    const desiredPos = robotWorld.clone().add(new THREE.Vector3(1.1, 0.72, -1.95));
    camera.position.lerp(desiredPos, 0.06);
    controls.target.lerp(robotWorld, 0.1);
  }

  controls.update();
  updateTrailDepthColors();
  renderer.render(scene, camera);
  projectLabels();
}

async function init() {
  buildKiboCabin();
  const res = await fetch('./assets/area_config.json');
  state.areaConfig = await res.json();

  buildSafeArea(state.areaConfig.SafeArea);
  buildMarkers(state.areaConfig.UrdfMarkers);
  buildIntBall2();
  buildRouteForRun('run253');
  wireEvents();
  initPropulsionLab();
  initI18n();

  window.addEventListener('kibo-lang-change', () => {
    if (state.cabinLabels[0]) state.cabinLabels[0].el.textContent = t('bay0Label');
    if (state.cabinLabels[1]) state.cabinLabels[1].el.textContent = t('airlockLabel');
    const bp = document.getElementById('btn-play');
    if (bp) bp.textContent = state.playing ? t('pause') : t('play');
    if (state.route) {
      document.getElementById('run-note').textContent = t(`${state.currentRunKey}Note`);
      document.getElementById('hud-total').textContent = t('secTargetFmt')(state.route.run.duration, state.route.run.targetCount);
      updateSimulationAt(state.elapsed);
    }
  });

  document.getElementById('loading').classList.add('hidden');
  lastTime = performance.now();
  requestAnimationFrame(animate);
}

init().catch((err) => {
  console.error(err);
  document.getElementById('loading').innerHTML = `<p>載入失敗：${err.message}</p>`;
});
