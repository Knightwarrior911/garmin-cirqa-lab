import * as THREE from "./three.module.min.js";

const REDUCED_MOTION =
  typeof window !== "undefined" &&
  window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const instances = new WeakMap();

function disposeObject(obj) {
  obj.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      if (Array.isArray(child.material)) {
        child.material.forEach((m) => m.dispose());
      } else {
        child.material.dispose();
      }
    }
  });
}

export function unmount(container) {
  if (!container) return;
  const prev = instances.get(container);
  if (!prev) return;
  prev.destroy();
  instances.delete(container);
}

function createStage(container, cameraPos = [0, 0.35, 5.2], fov = 36) {
  unmount(container);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
  } catch {
    return null;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  const width = Math.max(200, container.clientWidth || 320);
  const height = Math.max(180, container.clientHeight || 260);
  renderer.setSize(width, height, false);

  const camera = new THREE.PerspectiveCamera(fov, width / height, 0.1, 100);
  camera.position.set(...cameraPos);
  camera.lookAt(0, 0, 0);

  // Daylight Ceramic Studio Lighting
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.35);
  hemi.position.set(0, 8, 0);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xffffff, 1.45);
  key.position.set(4.5, 6.5, 6.0);
  scene.add(key);

  const fill = new THREE.DirectionalLight(0xe0f2fe, 0.75);
  fill.position.set(-5.0, 2.5, 4.0);
  scene.add(fill);

  const rim = new THREE.DirectionalLight(0xd1fae5, 0.55);
  rim.position.set(0, -4.0, -5.0);
  scene.add(rim);

  // Clear existing canvas elements only
  container.querySelectorAll("canvas").forEach((c) => c.remove());
  container.prepend(renderer.domElement);

  const resizeObserver = new ResizeObserver(() => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (w > 20 && h > 20) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
  });
  resizeObserver.observe(container);

  return { renderer, scene, camera, resizeObserver };
}

function addArcRing(parent, { radius, tube, fraction, color, trackColor = 0xe2e8f0, zOffset = 0 }) {
  const group = new THREE.Group();
  group.position.z = zOffset;

  // Translucent porcelain track torus
  const trackGeo = new THREE.TorusGeometry(radius, tube * 0.72, 20, 80);
  const trackMat = new THREE.MeshPhysicalMaterial({
    color: trackColor,
    roughness: 0.42,
    metalness: 0.04,
    transparent: true,
    opacity: 0.72,
  });
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  group.add(trackMesh);

  const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  if (clamped > 0.01) {
    const arcLen = Math.max(0.08, clamped * Math.PI * 2);
    const arcGeo = new THREE.TorusGeometry(radius, tube, 28, Math.max(24, Math.round(clamped * 84)), arcLen);
    const arcMat = new THREE.MeshPhysicalMaterial({
      color,
      roughness: 0.18,
      metalness: 0.08,
      clearcoat: 0.92,
      clearcoatRoughness: 0.14,
    });
    const arcMesh = new THREE.Mesh(arcGeo, arcMat);
    // Start at 12 o'clock and sweep clockwise
    arcMesh.rotation.z = Math.PI / 2;
    arcMesh.scale.x = -1;
    group.add(arcMesh);

    // Rounded end caps for Apple-hardware precision finish
    const capGeo = new THREE.SphereGeometry(tube, 20, 20);
    const startCap = new THREE.Mesh(capGeo, arcMat);
    startCap.position.set(0, radius, 0);
    group.add(startCap);

    const endAngle = Math.PI / 2 - arcLen;
    const endCap = new THREE.Mesh(capGeo, arcMat);
    endCap.position.set(Math.cos(endAngle) * radius, Math.sin(endAngle) * radius, 0);
    group.add(endCap);
  }

  parent.add(group);
  return group;
}

/**
 * 1. Overview Hero: 3D Concentric Biometric Vitality Rings
 */
export function mountVitalityRings(container, data) {
  if (!container) return false;
  const stage = createStage(container, [0, 0.2, 5.1], 36);
  if (!stage) return false;
  const { renderer, scene, camera, resizeObserver } = stage;

  const root = new THREE.Group();
  root.rotation.x = 0.22;
  root.rotation.y = -0.26;
  scene.add(root);

  const rings = data.rings || [];
  const specs = [
    { radius: 1.44, tube: 0.115, zOffset: 0.08 },
    { radius: 1.09, tube: 0.105, zOffset: 0.0 },
    { radius: 0.76, tube: 0.095, zOffset: -0.08 },
  ];

  const ringGroups = specs.map((spec, i) => {
    const r = rings[i] || { fraction: 0, color: "#059669" };
    return addArcRing(root, {
      ...spec,
      fraction: r.fraction,
      color: new THREE.Color(r.color || "#059669"),
    });
  });

  // Subtle ceramic halo ring behind
  const haloGeo = new THREE.RingGeometry(1.66, 1.7, 72);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0xcbd5e1,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.55,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.position.z = -0.18;
  root.add(halo);

  // Center Vitality Core Orb
  const coreColor = new THREE.Color(data.coreColor || "#059669");
  const coreGeo = new THREE.SphereGeometry(0.36, 36, 36);
  const coreMat = new THREE.MeshPhysicalMaterial({
    color: coreColor,
    roughness: 0.14,
    metalness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    emissive: coreColor,
    emissiveIntensity: 0.12,
  });
  const core = new THREE.Mesh(coreGeo, coreMat);
  root.add(core);

  // Outer glass shell around core
  const shellGeo = new THREE.SphereGeometry(0.45, 32, 32);
  const shellMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.08,
    metalness: 0.0,
    transparent: true,
    opacity: 0.24,
    clearcoat: 1.0,
  });
  const shell = new THREE.Mesh(shellGeo, shellMat);
  root.add(shell);

  // Interactive drag orbit
  let dragging = false,
    lastX = 0,
    lastY = 0;
  let targetRotY = -0.24,
    targetRotX = 0.2;
  let rotY = targetRotY,
    rotX = targetRotX;

  const onDown = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    container.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    targetRotY += dx * 0.011;
    targetRotX = Math.max(-0.95, Math.min(0.95, targetRotX + dy * 0.01));
  };
  const onUp = () => {
    dragging = false;
  };

  container.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);

  let raf = 0;
  let alive = true;
  const clock = new THREE.Clock();

  const animate = () => {
    if (!alive) return;
    if (!document.body.contains(container)) {
      destroy();
      return;
    }
    raf = requestAnimationFrame(animate);
    if (document.hidden) return;

    const t = clock.getElapsedTime();
    if (!dragging && !REDUCED_MOTION) {
      targetRotY = -0.22 + Math.sin(t * 0.55) * 0.28;
      targetRotX = 0.2 + Math.cos(t * 0.42) * 0.1;
    }
    rotY += (targetRotY - rotY) * 0.09;
    rotX += (targetRotX - rotX) * 0.09;
    root.rotation.y = rotY;
    root.rotation.x = rotX;

    if (!REDUCED_MOTION) {
      const pulse = 1 + Math.sin(t * 2.0) * 0.035;
      core.scale.setScalar(pulse);
      ringGroups.forEach((rg, idx) => {
        rg.position.z = specs[idx].zOffset + Math.sin(t * 1.1 + idx * 1.2) * 0.025;
      });
    }

    renderer.render(scene, camera);
  };

  const destroy = () => {
    alive = false;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    container.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    disposeObject(scene);
    renderer.dispose();
    renderer.domElement.remove();
  };

  instances.set(container, { destroy });
  renderer.render(scene, camera);
  raf = requestAnimationFrame(animate);
  return true;
}

/**
 * 2. Metric Deep-Dive: 3D Precision Dial Gauge
 */
export function mountMetricDial(container, opts) {
  if (!container) return false;
  const stage = createStage(container, [0, 0.15, 4.3], 36);
  if (!stage) return false;
  const { renderer, scene, camera, resizeObserver } = stage;

  const root = new THREE.Group();
  root.rotation.x = 0.18;
  scene.add(root);

  const radius = 1.25;
  const tube = 0.115;
  const totalSweep = Math.PI * 1.56; // 280 deg watch gauge
  const startAngle = Math.PI * 1.28; // bottom-left

  // Brushed silver outer watch bezel
  const bezelGeo = new THREE.TorusGeometry(radius + 0.2, 0.028, 16, 80);
  const bezelMat = new THREE.MeshPhysicalMaterial({
    color: 0xcbd5e1,
    roughness: 0.28,
    metalness: 0.45,
    clearcoat: 0.6,
  });
  root.add(new THREE.Mesh(bezelGeo, bezelMat));

  if (opts.segments && opts.segments.length) {
    // Segmented readiness zones (Garmin 5-zone arc)
    opts.segments.forEach(([lo, hi, hex]) => {
      const segStart = startAngle - (lo / 100) * totalSweep;
      const segLen = Math.max(0.05, ((hi - lo) / 100) * totalSweep - 0.055);
      const geo = new THREE.TorusGeometry(radius, tube, 24, 32, segLen);
      const mat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(hex),
        roughness: 0.22,
        metalness: 0.06,
        clearcoat: 0.85,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.z = segStart;
      mesh.scale.x = -1;
      root.add(mesh);
    });
  } else {
    // Single progress track + filled value arc
    const trackGeo = new THREE.TorusGeometry(radius, tube * 0.72, 20, 72, totalSweep);
    const trackMat = new THREE.MeshPhysicalMaterial({
      color: 0xe2e8f0,
      roughness: 0.45,
      metalness: 0.04,
      transparent: true,
      opacity: 0.8,
    });
    const track = new THREE.Mesh(trackGeo, trackMat);
    track.rotation.z = startAngle;
    track.scale.x = -1;
    root.add(track);

    const frac = Math.max(0, Math.min(1, opts.fraction ?? 0));
    if (frac > 0.01) {
      const arcGeo = new THREE.TorusGeometry(radius, tube, 26, Math.max(20, Math.round(frac * 72)), frac * totalSweep);
      const arcMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(opts.color || "#059669"),
        roughness: 0.18,
        metalness: 0.08,
        clearcoat: 0.9,
      });
      const arc = new THREE.Mesh(arcGeo, arcMat);
      arc.rotation.z = startAngle;
      arc.scale.x = -1;
      root.add(arc);
    }
  }

  // Floating precision jewel marker at value position
  if (Number.isFinite(opts.fraction)) {
    const frac = Math.max(0, Math.min(1, opts.fraction));
    const angle = startAngle - frac * totalSweep;
    const jewelGeo = new THREE.SphereGeometry(0.165, 24, 24);
    const jewelMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.12,
      metalness: 0.35,
      clearcoat: 1.0,
    });
    const jewel = new THREE.Mesh(jewelGeo, jewelMat);
    jewel.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0.12);
    root.add(jewel);
  }

  let dragging = false,
    lastX = 0,
    lastY = 0,
    tY = 0,
    tX = 0.16,
    rY = 0,
    rX = 0.16;

  const onDown = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onMove = (e) => {
    if (!dragging) return;
    tY = Math.max(-0.85, Math.min(0.85, tY + (e.clientX - lastX) * 0.01));
    tX = Math.max(-0.6, Math.min(0.7, tX + (e.clientY - lastY) * 0.01));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = () => {
    dragging = false;
  };

  container.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);

  let raf = 0,
    alive = true;
  const clock = new THREE.Clock();

  const animate = () => {
    if (!alive) return;
    if (!document.body.contains(container)) {
      destroy();
      return;
    }
    raf = requestAnimationFrame(animate);
    if (document.hidden) return;
    const t = clock.getElapsedTime();
    if (!dragging && !REDUCED_MOTION) {
      tY = Math.sin(t * 0.6) * 0.18;
      tX = 0.16 + Math.cos(t * 0.45) * 0.06;
    }
    rY += (tY - rY) * 0.1;
    rX += (tX - rX) * 0.1;
    root.rotation.y = rY;
    root.rotation.x = rX;
    renderer.render(scene, camera);
  };

  const destroy = () => {
    alive = false;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    container.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    disposeObject(scene);
    renderer.dispose();
    renderer.domElement.remove();
  };

  instances.set(container, { destroy });
  renderer.render(scene, camera);
  raf = requestAnimationFrame(animate);
  return true;
}

/**
 * 3. Insights Page: Interactive 3D Multi-Day Biometric Studio Terrain
 * Shows up to 28 days × 3 streams (Readiness, Sleep, Exercise Load) as sculpted 3D bars.
 */
export function mountInsightsTerrain(container, series, onInspect) {
  if (!container || !Array.isArray(series) || !series.length) return null;
  const slice = series.slice(-28);
  const stage = createStage(container, [0, 5.4, 9.6], 34);
  if (!stage) return null;
  const { renderer, scene, camera, resizeObserver } = stage;

  const world = new THREE.Group();
  scene.add(world);

  const count = slice.length;
  const spanX = Math.min(8.6, Math.max(4.4, count * 0.34));
  const stepX = spanX / Math.max(1, count - 1);
  const barW = Math.min(0.24, (spanX / Math.max(1, count)) * 0.68);
  const barD = 0.34;

  // Frosted porcelain plinth base
  const plinthGeo = new THREE.BoxGeometry(spanX + 1.0, 0.16, 3.2);
  const plinthMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.35,
    metalness: 0.02,
    clearcoat: 0.3,
  });
  const plinth = new THREE.Mesh(plinthGeo, plinthMat);
  plinth.position.y = -0.1;
  world.add(plinth);

  // Subtle plinth edge trim
  const gridHelper = new THREE.GridHelper(Math.ceil(spanX + 1.4), Math.max(8, Math.round(spanX + 2)), 0xcbd5e1, 0xe2e8f0);
  gridHelper.position.y = -0.015;
  gridHelper.scale.z = 3.0 / Math.ceil(spanX + 1.4);
  world.add(gridHelper);

  const maxLoad = Math.max(
    60,
    ...slice.map((d) => (Number.isFinite(d.exercise_load) ? d.exercise_load : 0)),
  );

  const rows = [
    {
      key: "readiness",
      label: "Readiness",
      z: 0.85,
      color: 0x059669,
      norm: (v) => (Number.isFinite(v) ? Math.min(1, v / 100) : null),
      fmt: (v) => `${Math.round(v)}/100`,
    },
    {
      key: "sleep_h",
      label: "Sleep",
      z: 0.0,
      color: 0x6366f1,
      norm: (v) => (Number.isFinite(v) ? Math.min(1, v / 9.5) : null),
      fmt: (v) => `${Math.floor(v)}h ${String(Math.round((v % 1) * 60)).padStart(2, "0")}m`,
    },
    {
      key: "exercise_load",
      label: "Exercise Load",
      z: -0.85,
      color: 0x0284c7,
      norm: (v) => (Number.isFinite(v) ? Math.min(1, v / maxLoad) : null),
      fmt: (v) => `${Math.round(v)} load`,
    },
  ];

  const pickables = [];
  const gapMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.7,
    transparent: true,
    opacity: 0.45,
  });

  rows.forEach((row) => {
    slice.forEach((day, i) => {
      const x = count === 1 ? 0 : -spanX / 2 + i * stepX;
      const val = day[row.key];
      const frac = row.norm(val);
      if (frac === null) {
        const cap = new THREE.Mesh(new THREE.BoxGeometry(barW, 0.03, barD * 0.7), gapMat);
        cap.position.set(x, 0.015, row.z);
        world.add(cap);
        return;
      }
      const h = Math.max(0.14, frac * 2.45);
      const geo = new THREE.BoxGeometry(barW, h, barD);
      const mat = new THREE.MeshPhysicalMaterial({
        color: row.color,
        roughness: 0.24,
        metalness: 0.06,
        clearcoat: 0.75,
        clearcoatRoughness: 0.18,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, h / 2, row.z);
      mesh.userData = {
        date: day.date,
        metric: row.label,
        formatted: row.fmt(val),
        baseColor: row.color,
      };
      world.add(mesh);
      pickables.push(mesh);
    });
  });

  // Spherical orbit camera
  let theta = 0.34,
    phi = 0.96,
    radius = 10.2;
  let targetTheta = theta,
    targetPhi = phi;
  let dragging = false,
    moved = false,
    lastX = 0,
    lastY = 0;

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let highlighted = null;

  const updateHighlight = (clientX, clientY) => {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    if (highlighted) {
      highlighted.material.emissive.setHex(0x000000);
      highlighted = null;
    }
    if (hits.length) {
      highlighted = hits[0].object;
      highlighted.material.emissive.setHex(0x334155);
      highlighted.material.emissiveIntensity = 0.28;
      if (onInspect) onInspect(highlighted.userData);
    }
  };

  const onDown = (e) => {
    dragging = true;
    moved = false;
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onMove = (e) => {
    if (dragging) {
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      lastX = e.clientX;
      lastY = e.clientY;
      targetTheta -= dx * 0.008;
      targetPhi = Math.max(0.32, Math.min(1.42, targetPhi - dy * 0.007));
    } else {
      updateHighlight(e.clientX, e.clientY);
    }
  };
  const onUp = (e) => {
    if (dragging && !moved) updateHighlight(e.clientX, e.clientY);
    dragging = false;
  };

  container.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);

  let raf = 0,
    alive = true;

  const animate = () => {
    if (!alive) return;
    if (!document.body.contains(container)) {
      destroy();
      return;
    }
    raf = requestAnimationFrame(animate);
    if (document.hidden) return;
    theta += (targetTheta - theta) * 0.1;
    phi += (targetPhi - phi) * 0.1;
    camera.position.set(
      Math.sin(theta) * Math.sin(phi) * radius,
      Math.cos(phi) * radius + 0.5,
      Math.cos(theta) * Math.sin(phi) * radius,
    );
    camera.lookAt(0, 0.75, 0);
    renderer.render(scene, camera);
  };

  const setView = (preset) => {
    if (preset === "iso") {
      targetTheta = 0.34;
      targetPhi = 0.96;
    } else if (preset === "front") {
      targetTheta = 0.0;
      targetPhi = 1.24;
    } else if (preset === "top") {
      targetTheta = 0.0;
      targetPhi = 0.38;
    }
  };

  const destroy = () => {
    alive = false;
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    container.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    disposeObject(scene);
    renderer.dispose();
    renderer.domElement.remove();
  };

  const controller = { destroy, setView };
  instances.set(container, controller);
  renderer.render(scene, camera);
  raf = requestAnimationFrame(animate);
  return controller;
}

if (typeof window !== "undefined") {
  window.Cirqa3D = {
    mountVitalityRings,
    mountMetricDial,
    mountInsightsTerrain,
    unmount,
  };
  window.dispatchEvent(new Event("cirqa3d-ready"));
}
