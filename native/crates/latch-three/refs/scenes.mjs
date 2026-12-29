// The scenes of latch-three's tests/render.rs, in three.js: each builds the same scene there
// does through three.c, given THREE (WebGPU's build or WebGL's) and the renderer to set up.
export const W = 320, H = 240;

export const SCENES = {
  box(THREE, renderer) {
    renderer.setClearColor(0x202028, 1);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
    camera.position.set(2, 1.5, 3);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x4488ff })));
    scene.add(new THREE.AmbientLight(0xffffff, 0.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(3, 4, 2);
    scene.add(sun);
    return { scene, camera };
  },

  shadows(THREE, renderer) {
    renderer.setClearColor(0x101018, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 100);
    camera.position.set(4, 3, 5);
    camera.lookAt(0, 0.5, 0);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(6, 6), new THREE.MeshStandardMaterial({ color: 0x808080 }));
    floor.rotation.set(-Math.PI / 2, 0, 0);
    floor.receiveShadow = true;
    scene.add(floor);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.6, 32, 16), new THREE.MeshStandardMaterial({ color: 0xff6040, roughness: 0.3, metalness: 0.2 }));
    ball.position.set(0, 0.8, 0);
    ball.castShadow = true;
    scene.add(ball);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.18, 16, 48), new THREE.MeshPhysicalMaterial({ color: 0x40c0ff, clearcoat: 1 }));
    ring.position.set(1.4, 0.6, -0.5);
    ring.rotation.set(Math.PI / 3, 0, 0);
    ring.castShadow = true;
    ring.receiveShadow = true;
    scene.add(ring);
    scene.add(new THREE.AmbientLight(0x404050, 0.6));
    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.position.set(3, 5, 2);
    sun.castShadow = true;
    scene.add(sun);
    return { scene, camera };
  },

  things(THREE, renderer) {
    renderer.setClearColor(0x000000, 1);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 100);
    camera.position.set(0, 2, 6);
    camera.lookAt(0, 0, 0);
    // An 8x8 checker as a DataTexture on a plane (nearest, no mipmaps).
    const texels = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < 64; i++) {
      const on = ((i % 8) + Math.floor(i / 8)) % 2 === 1;
      texels.set(on ? [240, 200, 40, 255] : [30, 60, 120, 255], i * 4);
    }
    const checker = new THREE.DataTexture(texels, 8, 8, THREE.RGBAFormat);
    checker.needsUpdate = true;
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ map: checker }));
    board.position.set(-2, 0.5, -1);
    scene.add(board);
    // A spiral of points.
    const pts = new Float32Array(200 * 3);
    for (let i = 0; i < 200; i++) {
      const a = i * 0.25, r = 0.3 + i * 0.008;
      pts.set([Math.fround(1.8 + Math.cos(a) * r), Math.fround(1.2 + i * 0.004), Math.fround(Math.sin(a) * r)], i * 3);
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    scene.add(new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffff00, size: 0.08 })));
    // A sine line.
    const ln = new Float32Array(64 * 3);
    for (let i = 0; i < 64; i++) ln.set([Math.fround(-3 + i * 0.1), Math.fround(-1.2 + Math.sin(i * 0.3) * 0.4), 1], i * 3);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(ln, 3));
    scene.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x00ff88 })));
    // 5x5 boxes, one coloured instance each.
    const colors = [0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff];
    const grid = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshLambertMaterial({ color: 0xffffff }), 25);
    for (let i = 0; i < 25; i++) {
      grid.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0.6 + (i % 5) * 0.45, -0.6, -1 + Math.floor(i / 5) * 0.45));
      grid.setColorAt(i, new THREE.Color(colors[(i * 3) % 5]));
    }
    scene.add(grid);
    scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(-2, 4, 3);
    scene.add(sun);
    return { scene, camera };
  },
};
