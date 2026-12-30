import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { t } from './i18n.js?v=20261230k';

// 8 ducted propeller fans symmetrically placed in corners of the spherical Int-Ball2 chassis.
// Coordinates are in Three.js Y-up local frame:
//   +Z = front camera face, +Y = top, +X = right
const FAN_DEFS = [
  { id: 1, label: 'F1 前上右', pos: [ 0.56,  0.56,  0.46], dir: [ 0.56,  0.56,  0.46] },
  { id: 2, label: 'F2 前上左', pos: [-0.56,  0.56,  0.46], dir: [-0.56,  0.56,  0.46] },
  { id: 3, label: 'F3 前下右', pos: [ 0.56, -0.56,  0.46], dir: [ 0.56, -0.56,  0.46] },
  { id: 4, label: 'F4 前下左', pos: [-0.56, -0.56,  0.46], dir: [-0.56, -0.56,  0.46] },
  { id: 5, label: 'F5 後上右', pos: [ 0.56,  0.56, -0.46], dir: [ 0.56,  0.56, -0.46] },
  { id: 6, label: 'F6 後上左', pos: [-0.56,  0.56, -0.46], dir: [-0.56,  0.56, -0.46] },
  { id: 7, label: 'F7 後下右', pos: [ 0.56, -0.56, -0.46], dir: [ 0.56, -0.56, -0.46] },
  { id: 8, label: 'F8 後下左', pos: [-0.56, -0.56, -0.46], dir: [-0.56, -0.56, -0.46] },
];

// Active fan throttle (0..1) per 6-DOF command (Newton's 3rd law: jet shoots opposite to motion!)
const MANEUVERS = {
  hover: {
    label: '微重力待機懸停',
    desc: '在 Kibo 太空站微重力（0g）環境下，不需要抵抗地心引力！風扇只需靜音待機即可原地漂浮。',
    fans: [0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06],
    arrow: null,
    rot: [0, 0, 0],
    shift: [0, 0, 0],
  },
  fwd: {
    label: '前進 (+Z 相機方向)',
    desc: '後方 4 顆風扇（F5–F8）加速向後吹出空氣，反作用力把 Int-Ball2 往前推進！',
    fans: [0.05, 0.05, 0.05, 0.05, 0.92, 0.92, 0.92, 0.92],
    arrow: [0, 0, 1],
    rot: [0, 0, 0],
    shift: [0, 0, 0.14],
  },
  back: {
    label: '後退 (-Z)',
    desc: '前方 4 顆風扇（F1–F4）向前吹氣煞車或倒退，就像在空氣中輕輕推牆一樣。',
    fans: [0.92, 0.92, 0.92, 0.92, 0.05, 0.05, 0.05, 0.05],
    arrow: [0, 0, -1],
    rot: [0, 0, 0],
    shift: [0, 0, -0.14],
  },
  up: {
    label: '上升 (+Y)',
    desc: '下方 4 顆風扇（F3, F4, F7, F8）向下排氣，產生向上升力。在 0g 中只要一小股推力就會持續上升！',
    fans: [0.05, 0.05, 0.92, 0.92, 0.05, 0.05, 0.92, 0.92],
    arrow: [0, 1, 0],
    rot: [0, 0, 0],
    shift: [0, 0.14, 0],
  },
  down: {
    label: '下降 (-Y)',
    desc: '上方 4 顆風扇（F1, F2, F5, F6）向上排氣，反作用力使 Int-Ball2 優雅下降。',
    fans: [0.92, 0.92, 0.05, 0.05, 0.92, 0.92, 0.05, 0.05],
    arrow: [0, -1, 0],
    rot: [0, 0, 0],
    shift: [0, -0.14, 0],
  },
  left: {
    label: '左移 (-X)',
    desc: '右側 4 顆風扇（F1, F3, F5, F7）向右吹氣，把球體推向左側掃描 AR 標記。',
    fans: [0.92, 0.05, 0.92, 0.05, 0.92, 0.05, 0.92, 0.05],
    arrow: [-1, 0, 0],
    rot: [0, 0, 0],
    shift: [-0.14, 0, 0],
  },
  right: {
    label: '右移 (+X)',
    desc: '左側 4 顆風扇（F2, F4, F6, F8）向左吹氣，使球體平穩向右平移。',
    fans: [0.05, 0.92, 0.05, 0.92, 0.05, 0.92, 0.05, 0.92],
    arrow: [1, 0, 0],
    rot: [0, 0, 0],
    shift: [0.14, 0, 0],
  },
  yawL: {
    label: '偏航左轉 (Yaw ↺)',
    desc: '對角風扇組（F1, F3 + F6, F8）差動吹氣，產生純旋轉力矩讓相機原地轉向左邊！',
    fans: [0.92, 0.05, 0.92, 0.05, 0.05, 0.92, 0.05, 0.92],
    arrow: null,
    rot: [0, 0.36, 0],
    shift: [0, 0, 0],
  },
  yawR: {
    label: '偏航右轉 (Yaw ↻)',
    desc: '相反對角風扇組（F2, F4 + F5, F7）加速，讓 Int-Ball2 原地轉向右側對準目標。',
    fans: [0.05, 0.92, 0.05, 0.92, 0.92, 0.05, 0.92, 0.05],
    arrow: null,
    rot: [0, -0.36, 0],
    shift: [0, 0, 0],
  },
  pitch: {
    label: '俯仰抬頭 (Pitch ↑)',
    desc: '前下（F3, F4）與後上（F5, F6）同時吹氣，讓相機鏡頭穩穩抬起掃描天花板 AR 標記（#8, #10）。',
    fans: [0.05, 0.05, 0.92, 0.92, 0.92, 0.92, 0.05, 0.05],
    arrow: null,
    rot: [-0.32, 0, 0],
    shift: [0, 0, 0],
  },
  roll: {
    label: '滾轉 (Roll ↷)',
    desc: '右上/左下對角風扇配對（F2, F6 + F3, F7），展示太空微重力下無死角的 6-DOF 姿態控制！',
    fans: [0.05, 0.92, 0.92, 0.05, 0.05, 0.92, 0.92, 0.05],
    arrow: null,
    rot: [0, 0, -0.35],
    shift: [0, 0, 0],
  },
};

export function initPropulsionLab() {
  const modal = document.getElementById('lab-modal');
  const canvasHost = document.getElementById('lab-3d-host');
  const fanBarsHost = document.getElementById('fan-bars');
  const descEl = document.getElementById('lab-maneuver-desc');
  const labelEl = document.getElementById('lab-maneuver-label');
  const gravityEl = document.getElementById('lab-gravity-note');
  const powerReadoutEl = document.getElementById('lab-power-pct');

  let renderer = null;
  let scene = null;
  let camera = null;
  let controls = null;
  let ib2Group = null;
  let shellMat = null;
  let moveArrow = null;
  let fanObjects = []; // { rotor, jetMat, jetMesh, ringMat, curThrottle }
  let activeKey = 'hover';
  let earthGravity = false;
  let xrayMode = true;
  let animId = null;
  let initialized = false;
  let lastNow = performance.now();

  // Build RPM bar UI
  fanBarsHost.innerHTML = '';
  const barEls = FAN_DEFS.map((f) => {
    const row = document.createElement('div');
    row.className = 'fan-bar-row';
    row.innerHTML = `
      <span class="fan-bar-name">${f.label}</span>
      <div class="fan-bar-track"><div class="fan-bar-fill"></div></div>
      <span class="fan-bar-pct">6%</span>
    `;
    fanBarsHost.appendChild(row);
    return {
      nameEl: row.querySelector('.fan-bar-name'),
      fill: row.querySelector('.fan-bar-fill'),
      pct: row.querySelector('.fan-bar-pct'),
    };
  });

  function setupScene() {
    if (initialized) return;
    initialized = true;

    const w = canvasHost.clientWidth || 440;
    const h = canvasHost.clientHeight || 340;

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    canvasHost.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 30);
    camera.position.set(2.35, 1.45, 2.85);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 1.9;
    controls.maxDistance = 6.0;

    scene.add(new THREE.AmbientLight(0xe0f2fe, 0.75));
    const key = new THREE.DirectionalLight(0xffffff, 1.35);
    key.position.set(4, 5, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x14b8a6, 0.75);
    rim.position.set(-4, -2, -3);
    scene.add(rim);

    // Subtle reference axes grid
    const grid = new THREE.GridHelper(3.4, 8, 0x0d9488, 0x334155);
    grid.position.y = -1.25;
    grid.material.transparent = true;
    grid.material.opacity = 0.28;
    scene.add(grid);

    ib2Group = new THREE.Group();
    scene.add(ib2Group);

    // Inner core (battery + flight computer + IMU block)
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.46, 20, 16),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.65 })
    );
    ib2Group.add(core);

    const imuChip = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.14, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x0d9488, emissive: 0x0d9488, emissiveIntensity: 0.35 })
    );
    ib2Group.add(imuChip);

    // Translucent outer spherical shell (X-Ray)
    shellMat = new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      roughness: 0.22,
      metalness: 0.1,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.95, 36, 28), shellMat);
    ib2Group.add(shell);

    // Wireframe shell ribs for crisp X-ray readability
    const wire = new THREE.Mesh(
      new THREE.SphereGeometry(0.955, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x5eead4, wireframe: true, transparent: true, opacity: 0.1 })
    );
    ib2Group.add(wire);

    // Glossy black curved front faceplate matching the real Int-Ball2 photo
    const faceplateMat = new THREE.MeshStandardMaterial({
      color: 0x050911,
      roughness: 0.14,
      metalness: 0.72,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    });
    const faceplate = new THREE.Mesh(
      new THREE.SphereGeometry(0.958, 36, 24, -Math.PI * 0.34, Math.PI * 0.68, Math.PI * 0.27, Math.PI * 0.44),
      faceplateMat
    );
    faceplate.rotation.y = Math.PI / 2;
    ib2Group.add(faceplate);

    // Crown dark notch over top forehead
    const crownTrim = new THREE.Mesh(
      new THREE.SphereGeometry(0.957, 20, 14, -Math.PI * 0.13, Math.PI * 0.26, Math.PI * 0.06, Math.PI * 0.26),
      faceplateMat
    );
    crownTrim.rotation.y = Math.PI / 2;
    ib2Group.add(crownTrim);

    // Iconic TWIN glowing blue LED eye-like camera rings mounted on sphere curvature
    const eyeSocketMat = new THREE.MeshStandardMaterial({ color: 0x02040a, roughness: 0.08, metalness: 0.92 });
    const eyeGlassMat = new THREE.MeshStandardMaterial({ color: 0x0b1630, roughness: 0.04, metalness: 0.95 });
    for (const sx of [-1, 1]) {
      const eyeGroup = new THREE.Group();
      const eyePos = new THREE.Vector3(sx * 0.39, 0.06, 0.87).normalize().multiplyScalar(0.962);
      eyeGroup.position.copy(eyePos);
      eyeGroup.lookAt(eyePos.clone().multiplyScalar(2));

      const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.07, 32), eyeSocketMat);
      socket.rotation.x = Math.PI / 2;
      socket.position.z = -0.02;
      eyeGroup.add(socket);

      const eyeRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.178, 0.032, 16, 40),
        new THREE.MeshBasicMaterial({ color: 0x4f8cff })
      );
      eyeRing.position.z = 0.022;
      eyeGroup.add(eyeRing);

      // Soft outer halo glow
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.18, 0.055, 12, 36),
        new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.28, depthWrite: false })
      );
      halo.position.z = 0.018;
      eyeGroup.add(halo);

      // Dark glossy lens pupil
      const pupil = new THREE.Mesh(new THREE.CircleGeometry(0.138, 28), eyeGlassMat);
      pupil.position.z = 0.024;
      eyeGroup.add(pupil);

      // Tiny bright reflection glint inside lens
      const glint = new THREE.Mesh(
        new THREE.CircleGeometry(0.032, 14),
        new THREE.MeshBasicMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.85 })
      );
      glint.position.set(0.045, 0.05, 0.028);
      eyeGroup.add(glint);

      ib2Group.add(eyeGroup);
    }

    // Center main optical camera lens between the two eyes
    const camBezel = new THREE.Mesh(new THREE.CircleGeometry(0.088, 24), eyeSocketMat);
    camBezel.position.set(0, 0.03, 0.968);
    ib2Group.add(camBezel);
    const camLens = new THREE.Mesh(
      new THREE.CircleGeometry(0.042, 20),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    camLens.position.set(0, 0.03, 0.972);
    ib2Group.add(camLens);

    // Build 8 internal ducted fans
    const bladeGeo = new THREE.BoxGeometry(0.28, 0.036, 0.014);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.4 });

    for (const def of FAN_DEFS) {
      const fanGroup = new THREE.Group();
      const posVec = new THREE.Vector3(...def.pos);
      const outDir = new THREE.Vector3(...def.dir).normalize();
      fanGroup.position.copy(posVec);
      fanGroup.lookAt(posVec.clone().add(outDir));

      // Duct housing
      const duct = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.13, 20, 1, true),
        new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.65, side: THREE.DoubleSide })
      );
      duct.rotation.x = Math.PI / 2;
      fanGroup.add(duct);

      // Glowing status ring
      const ringMat = new THREE.MeshBasicMaterial({ color: 0x14b8a6 });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.016, 10, 24), ringMat);
      ring.position.z = 0.065;
      fanGroup.add(ring);

      // Spinning 3-blade rotor
      const rotor = new THREE.Group();
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, bladeMat);
        blade.rotation.z = (b * Math.PI * 2) / 3;
        rotor.add(blade);
      }
      fanGroup.add(rotor);

      // Airflow exhaust jet cone (points outward along +Z)
      const jetGeo = new THREE.ConeGeometry(0.2, 0.72, 18, 1, true);
      jetGeo.rotateX(-Math.PI / 2);
      jetGeo.translate(0, 0, 0.46);
      const jetMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const jetMesh = new THREE.Mesh(jetGeo, jetMat);
      fanGroup.add(jetMesh);

      ib2Group.add(fanGroup);
      fanObjects.push({ def, rotor, jetMat, jetMesh, ringMat, curThrottle: 0.06 });
    }

    // Resulting motion direction arrow (green/teal)
    moveArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 0), 1.55, 0x22c55e, 0.28, 0.18);
    moveArrow.visible = false;
    scene.add(moveArrow);

    window.addEventListener('resize', handleResize);
    applyManeuver('hover');
  }

  function handleResize() {
    if (!initialized || modal.classList.contains('hidden')) return;
    const w = canvasHost.clientWidth || 440;
    const h = canvasHost.clientHeight || 340;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  function getTargetThrottles() {
    const m = MANEUVERS[activeKey];
    return m.fans.map((base, idx) => {
      if (!earthGravity) return base;
      // Under 1g Earth gravity, lower 4 fans (indices 2,3,6,7) must burn extra power just to fight weight!
      const isLower = idx === 2 || idx === 3 || idx === 6 || idx === 7;
      return Math.min(1, base + (isLower ? 0.58 : 0.05));
    });
  }

  function applyManeuver(key) {
    activeKey = key;
    const m = MANEUVERS[key];
    document.querySelectorAll('.dof-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.dof === key);
    });
    const [mLabel, mDesc] = t('maneuvers')?.[key] || [m.label, m.desc];
    labelEl.textContent = mLabel;
    descEl.textContent = mDesc;

    if (moveArrow) {
      if (m.arrow) {
        moveArrow.visible = true;
        moveArrow.setDirection(new THREE.Vector3(...m.arrow).normalize());
        moveArrow.position.set(0, 0, 0);
      } else {
        moveArrow.visible = false;
      }
    }
  }

  function loop(now) {
    if (modal.classList.contains('hidden')) {
      animId = null;
      return;
    }
    animId = requestAnimationFrame(loop);
    const dt = Math.min((now - lastNow) / 1000, 0.05);
    lastNow = now;

    const m = MANEUVERS[activeKey];
    const targets = getTargetThrottles();
    let totalPower = 0;

    fanObjects.forEach((f, i) => {
      f.curThrottle += (targets[i] - f.curThrottle) * 0.14;
      totalPower += f.curThrottle;

      // Spin blade faster with higher throttle
      f.rotor.rotation.z += dt * (2.5 + f.curThrottle * 28);

      // Show exhaust airflow jet cone
      const active = f.curThrottle > 0.25;
      f.jetMat.opacity = active ? (f.curThrottle - 0.18) * 0.55 : 0;
      f.jetMat.color.setHex(f.curThrottle > 0.7 ? 0xf59e0b : 0x38bdf8);
      f.jetMesh.scale.set(1, 1, 0.65 + f.curThrottle * 0.9);
      f.ringMat.color.setHex(active ? (f.curThrottle > 0.7 ? 0xfbbf24 : 0x38bdf8) : 0x14b8a6);

      // Update RPM bar
      const pct = Math.round(f.curThrottle * 100);
      barEls[i].fill.style.width = `${pct}%`;
      barEls[i].fill.style.background = pct > 70 ? 'linear-gradient(90deg, #f59e0b, #fbbf24)' : 'linear-gradient(90deg, #0d9488, #38bdf8)';
      barEls[i].pct.textContent = `${pct}%`;
    });

    const avgPower = Math.round((totalPower / 8) * 100);
    powerReadoutEl.textContent = `${avgPower}%`;

    // Smooth visual body shift/tilt so students immediately feel the reaction
    const floatY = Math.sin(now * 0.002) * 0.035;
    ib2Group.position.x += (m.shift[0] - ib2Group.position.x) * 0.08;
    ib2Group.position.y += (m.shift[1] + floatY - ib2Group.position.y) * 0.08;
    ib2Group.position.z += (m.shift[2] - ib2Group.position.z) * 0.08;

    ib2Group.rotation.x += (m.rot[0] - ib2Group.rotation.x) * 0.08;
    ib2Group.rotation.y += (m.rot[1] - ib2Group.rotation.y) * 0.08;
    ib2Group.rotation.z += (m.rot[2] - ib2Group.rotation.z) * 0.08;

    if (shellMat) {
      shellMat.opacity += ((xrayMode ? 0.24 : 0.88) - shellMat.opacity) * 0.1;
    }

    controls.update();
    renderer.render(scene, camera);
  }

  function openLab() {
    modal.classList.remove('hidden');
    setupScene();
    handleResize();
    lastNow = performance.now();
    if (!animId) animId = requestAnimationFrame(loop);
  }

  function stopAllVideos() {
    modal.querySelectorAll('iframe').forEach((iframe) => {
      try {
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'mute', args: [] }),
          '*'
        );
        iframe.contentWindow?.postMessage(
          JSON.stringify({ event: 'command', func: 'stopVideo', args: [] }),
          '*'
        );
      } catch {
        // Ignore cross-origin messaging errors
      }
      // Resetting src guarantees playback halts immediately across all browsers
      const src = iframe.getAttribute('src');
      if (src) iframe.setAttribute('src', src);
    });
  }

  function closeLab() {
    stopAllVideos();
    modal.classList.add('hidden');
  }

  // Wire controls
  document.getElementById('btn-lab').addEventListener('click', openLab);
  document.getElementById('btn-lab-close').addEventListener('click', closeLab);
  modal.querySelectorAll('[data-close-lab]').forEach((el) => el.addEventListener('click', closeLab));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeLab();
  });

  document.querySelectorAll('.dof-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyManeuver(btn.dataset.dof));
  });

  document.getElementById('btn-xray-toggle').addEventListener('click', (e) => {
    xrayMode = !xrayMode;
    e.currentTarget.classList.toggle('active', xrayMode);
    e.currentTarget.textContent = xrayMode ? t('shellOpen') : t('shellClosed');
  });

  document.getElementById('btn-grav-0').addEventListener('click', () => {
    earthGravity = false;
    document.getElementById('btn-grav-0').classList.add('active');
    document.getElementById('btn-grav-1').classList.remove('active');
    gravityEl.textContent = t('grav0Note');
  });

  document.getElementById('btn-grav-1').addEventListener('click', () => {
    earthGravity = true;
    document.getElementById('btn-grav-1').classList.add('active');
    document.getElementById('btn-grav-0').classList.remove('active');
    gravityEl.textContent = t('grav1Note');
  });

  window.addEventListener('kibo-lang-change', () => {
    const names = t('fanNames');
    barEls.forEach((b, i) => {
      if (names[i]) b.nameEl.textContent = names[i];
    });
    const xBtn = document.getElementById('btn-xray-toggle');
    xBtn.textContent = xrayMode ? t('shellOpen') : t('shellClosed');
    gravityEl.textContent = earthGravity ? t('grav1Note') : t('grav0Note');
    const [mLabel, mDesc] = t('maneuvers')?.[activeKey] || [];
    if (mLabel) labelEl.textContent = mLabel;
    if (mDesc) descEl.textContent = mDesc;
  });

  // Lab tab switching
  document.querySelectorAll('.lab-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      if (target !== 'videos') stopAllVideos();
      document.querySelectorAll('.lab-tab').forEach((t) => t.classList.toggle('active', t === tab));
      document.querySelectorAll('.lab-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === target));
      if (target === 'xray') {
        handleResize();
      }
    });
  });
}
