/**
 * Cover star: the site's pixel-art fox as voxels, turning in steps at 12 fps
 * like a sprite animation, wagging its tail and blinking now and then.
 * Without WebGL the static SVG stays in place.
 */
import * as THREE from "three";
import { foxPixels, FOX_COLORS, FOX_GLINTS, GLINT, type Part } from "../data/fox";

const STEP_MS = 1000 / 12;

// Voxel depth per part: a chunky head and body, thinner ears and tail.
const DEPTH: Record<Part, number> = { ears: 1, head: 3, body: 3, tail: 2, paws: 2 };
// The tail swings around where it meets the body.
const TAIL_PIVOT = new THREE.Vector3(11 - 7.5, 7.5 - 12, 0);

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
  const sprite = new THREE.Group();
  scene.add(sprite);

  const cells = foxPixels();
  const eyeColor = FOX_COLORS.K;
  const isEye = (x: number, y: number) => FOX_GLINTS.some(([gx, gy]) => gx === x && gy === y);

  const voxels = (list: typeof cells, material: THREE.Material) => {
    const count = list.reduce((n, [, , , p]) => n + DEPTH[p], 0);
    const mesh = new THREE.InstancedMesh(box, material, count);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    let i = 0;
    for (const [x, y, color, p] of list) {
      const depth = DEPTH[p];
      for (let z = 0; z < depth; z++) {
        m.makeTranslation(x - 7.5, 7.5 - y, z - (depth - 1) / 2);
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i++, c.set(color));
      }
    }
    return mesh;
  };

  const shared = new THREE.MeshLambertMaterial();
  const eyeMaterial = new THREE.MeshLambertMaterial({ color: eyeColor });
  const eyeCells = cells.filter(([x, y]) => isEye(x, y)).map(([x, y, , p]) => [x, y, "#ffffff", p] as (typeof cells)[number]);
  const tailCells = cells.filter(([, , , p]) => p === "tail");
  const restCells = cells.filter(([x, y, , p]) => p !== "tail" && !isEye(x, y));

  // Eyes are their own mesh so a blink only recolours them; glints are half-size voxels on the face.
  const eyes = new THREE.Group();
  eyes.add(voxels(eyeCells, eyeMaterial));
  const glintMaterial = new THREE.MeshLambertMaterial({ color: GLINT });
  for (const [x, y] of FOX_GLINTS) {
    const g = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), glintMaterial);
    g.position.set(x - 7.75, 7.75 - y, 1.5);
    eyes.add(g);
  }

  const tail = new THREE.Group();
  tail.position.copy(TAIL_PIVOT);
  const tailMesh = voxels(tailCells, shared);
  tailMesh.position.copy(TAIL_PIVOT).negate();
  tail.add(tailMesh);

  sprite.add(voxels(restCells, shared), eyes, tail);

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

  // Tail frames, played ping-pong like a tag in the app.
  const WAG = [0, 0.12, 0.24, 0.12];
  let tick = 0;
  const draw = () => {
    const swing = reduce ? -0.45 : Math.sin((tick / 48) * Math.PI * 2) * 0.6;
    sprite.rotation.y = Math.round(swing * 24) / 24;
    sprite.rotation.x = 0.12;
    tail.rotation.z = reduce ? 0 : WAG[Math.floor(tick / 2) % WAG.length];
    // Blink for two frames every three seconds.
    const blink = !reduce && tick % 36 >= 34;
    eyeMaterial.color.set(blink ? FOX_COLORS.o : eyeColor);
    glintMaterial.visible = !blink;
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
