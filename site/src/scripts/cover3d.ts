/**
 * Cover star: the app's sample pot as voxels, turning and swaying in steps at
 * 12 fps like a sprite animation. Without WebGL the static SVG stays in place.
 */
import * as THREE from "three";
import { pixels, POT_SHINE, SPROUT_SHINE, SWAY, FRAME_MS, POT_TOP } from "../data/sprite";

const STEP_MS = 1000 / 12;

export function mountCover(host: HTMLElement) {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "low-power" });
  } catch {
    return;
  }
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.setAttribute("aria-hidden", "true");
  renderer.domElement.className = "absolute inset-0 size-full";
  host.appendChild(renderer.domElement);
  host.dataset.webgl = "on";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8170, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(14, 20, 24);
  scene.add(sun);

  const box = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshLambertMaterial();
  const sprite = new THREE.Group();
  scene.add(sprite);

  // Pot: 3 voxels deep. Sprout: 1 voxel, so its flat leaves read as pixel art when it turns.
  const cells = pixels(0);
  const potCells = cells.filter(([, y]) => y >= POT_TOP);
  const sproutCells = cells.filter(([, y]) => y < POT_TOP);
  const voxels = (list: [number, number, string][], depth: number) => {
    const mesh = new THREE.InstancedMesh(box, material, list.length * depth);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    let i = 0;
    for (const [x, y, color] of list) {
      for (let z = 0; z < depth; z++) {
        m.makeTranslation(x - 7.5, 7.5 - y, z - (depth - 1) / 2);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i++, c.set(color));
      }
    }
    return mesh;
  };
  // Sub-pixel highlights: half-size voxels on the front face.
  const shine = (at: [number, number][], color: string, front: number) => {
    const g = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color });
    for (const [x, y] of at) {
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
      v.position.set(x - 7.75, 7.75 - y, front);
      g.add(v);
    }
    return g;
  };
  const pot = voxels(potCells, 3);
  const sprout = new THREE.Group();
  sprout.add(voxels(sproutCells, 1));
  sprout.add(shine([SPROUT_SHINE.at], SPROUT_SHINE.color, 0.5));
  sprite.add(pot, shine(POT_SHINE.at, POT_SHINE.color, 1.5), sprout);

  const fit = () => {
    const { width, height } = host.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fitR = camera.aspect > 1.2 ? 10 : 8.5;
    const dist = Math.max(fitR / half, fitR / (half * camera.aspect));
    // On wide covers the price tag sits top-right, so the star leans down-left.
    const lean = camera.aspect > 1.2 ? 3 : 0;
    camera.position.set(lean, 3, dist);
    camera.lookAt(lean, lean ? 1.5 : -0.5, 0);
    camera.updateProjectionMatrix();
    draw();
  };

  // Ping-pong over the tag's four frames, like the app's preview.
  const order = [0, 1, 2, 3, 2, 1];
  let tick = 0;
  const draw = () => {
    const swing = reduce ? -0.45 : Math.sin((tick / 48) * Math.PI * 2) * 0.6;
    sprite.rotation.y = Math.round(swing * 24) / 24;
    sprite.rotation.x = 0.12;
    const frame = reduce ? 0 : order[Math.floor((tick * STEP_MS) / FRAME_MS) % order.length];
    sprout.position.x = SWAY[frame];
    renderer.render(scene, camera);
  };

  new ResizeObserver(fit).observe(host);
  fit();
  if (reduce) return;

  let visible = true;
  new IntersectionObserver(([e]) => (visible = e.isIntersecting)).observe(host);
  let last = 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (!visible || document.hidden || now - last < STEP_MS) return;
    last = now;
    tick++;
    draw();
  };
  requestAnimationFrame(loop);
}
