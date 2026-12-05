import * as THREE from './three.module.min.js';

function studioEnvironment() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  const sky = context.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#bba8e1');
  sky.addColorStop(0.38, '#716189');
  sky.addColorStop(0.54, '#322747');
  sky.addColorStop(1, '#181222');
  context.fillStyle = sky;
  context.fillRect(0, 0, 512, 256);
  context.fillStyle = '#eae4ff';
  context.fillRect(64, 44, 92, 42);
  context.fillStyle = '#b08cff';
  context.fillRect(312, 66, 36, 77);
  context.fillStyle = '#c0b0dd';
  context.fillRect(408, 51, 74, 26);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.mapping = THREE.EquirectangularReflectionMapping;
  return texture;
}

function helmetGeometry() {
  const geometry = new THREE.SphereGeometry(1, 64, 40);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    position.setXY(i, Math.sign(x) * Math.abs(x) ** 0.88, Math.sign(y) * Math.abs(y) ** 0.92);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function createDoctorHead() {
  const renderer = new THREE.WebGLRenderer({alpha: true, antialias: true, powerPreference: 'low-power'});
  renderer.setClearColor(0, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.28;

  const scene = new THREE.Scene();
  scene.environment = studioEnvironment();
  scene.environmentIntensity = 0.7;
  const camera = new THREE.OrthographicCamera(-1.45, 1.45, 1.16, -1.16, 0.1, 30);
  camera.position.set(0, 0, 6.5);
  scene.add(new THREE.HemisphereLight('#eee2ff', '#37214e', 1.9));
  for (const [color, intensity, x, y, z] of [
    ['#f9ecff', 2.15, -3, 5, 5], ['#af86ff', 2.6, 4, 2, -3], ['#bea8ff', 0.85, 1, -2, 3],
  ]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(x, y, z);
    scene.add(light);
  }

  const head = new THREE.Group();
  head.rotation.order = 'YXZ';
  scene.add(head);
  const dome = helmetGeometry();
  const pearl = new THREE.MeshPhysicalMaterial({color:'#aaa2cd', metalness:0.36, roughness:0.3, clearcoat:0.65});
  const rim = new THREE.MeshStandardMaterial({color:'#4a3a63', metalness:0.65, roughness:0.3});
  const inset = new THREE.MeshStandardMaterial({color:'#2c263d', metalness:0.45, roughness:0.38});
  const blackGlass = new THREE.MeshPhysicalMaterial({
    color:'#080611', metalness:0.08, roughness:0.17, clearcoat:1, clearcoatRoughness:0.11,
    envMapIntensity:0.72,
  });
  const violetRing = new THREE.MeshStandardMaterial({
    color:'#9e7aec', emissive:'#8c57dd', emissiveIntensity:0.7, metalness:0.45, roughness:0.32,
  });
  const led = new THREE.MeshBasicMaterial({color:'#e2bdff', toneMapped:false});

  function part(parent, geometry, material, x, y, z, sx = 1, sy = 1, sz = 1) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    parent.add(mesh);
    return mesh;
  }

  part(scene, new THREE.CylinderGeometry(0.39, 0.43, 0.37, 32), inset, 0, -0.93, -0.1);
  part(head, dome, pearl, 0, 0.025, -0.085, 1.085, 0.94, 0.91);
  part(head, dome, rim, 0, -0.045, 0.465, 0.992, 0.685, 0.415);
  part(head, dome, blackGlass, 0, -0.036, 0.493, 0.95, 0.647, 0.409);
  const ears = new THREE.CylinderGeometry(0.36, 0.36, 0.19, 48);
  const rings = new THREE.TorusGeometry(0.282, 0.029, 12, 48);
  for (const side of [-1, 1]) {
    const ear = part(head, ears, inset, side * 1.071, -0.085, -0.115, 0.98, 1, 0.94);
    ear.rotation.z = Math.PI / 2;
    const outer = part(head, ears, pearl, side * 1.17, -0.085, -0.115, 0.83, 0.75, 0.8);
    outer.rotation.z = Math.PI / 2;
    const circle = part(head, rings, violetRing, side * 1.251, -0.085, -0.115, 1, 0.88, 1);
    circle.rotation.y = side * Math.PI / 2;
  }
  const eye = new THREE.CapsuleGeometry(0.06, 0.19, 8, 20);
  const eyes = [-0.355, 0.355].map(x => part(head, eye, led, x, -0.057, 0.898));
  const crownSeam = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.64, 0.69, 0.29),
    new THREE.Vector3(-0.50, 0.73, 0.45),
    new THREE.Vector3(0, 0.76, 0.48),
    new THREE.Vector3(0.50, 0.73, 0.45),
    new THREE.Vector3(0.64, 0.69, 0.29),
  ]);
  part(head, new THREE.TubeGeometry(crownSeam, 40, 0.012, 8, false), rim, 0, 0, 0);

  let mount;
  let frame = 0;
  let xGoal = 0;
  let yGoal = 0;
  let gazeX = 0;
  let gazeY = 0;
  let contextLost = false;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function paint() {
    head.rotation.set(gazeY * 0.37, gazeX * 0.95, -gazeX * 0.075);
    for (const [index, light] of eyes.entries()) {
      light.position.x = (index === 0 ? -0.355 : 0.355) + gazeX * 0.065;
      light.position.y = -0.057 - gazeY * 0.045;
    }
    renderer.render(scene, camera);
  }

  function resize() {
    if (!mount?.isConnected || contextLost) return;
    const {width, height} = mount.getBoundingClientRect();
    if (!width || !height) return;
    const halfWidth = 1.16 * width / height;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    paint();
  }

  const observer = new ResizeObserver(resize);
  function step() {
    frame = 0;
    if (!mount?.isConnected || contextLost) return;
    gazeX += (xGoal - gazeX) * 0.24;
    gazeY += (yGoal - gazeY) * 0.24;
    paint();
    if (Math.abs(xGoal - gazeX) + Math.abs(yGoal - gazeY) > 0.003) {
      frame = requestAnimationFrame(step);
    }
  }

  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    contextLost = true;
    const hero = mount?.closest('.diagnostics-hero');
    if (hero) hero.dataset.headMode = 'image';
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    resize();
    const hero = mount?.closest('.diagnostics-hero');
    if (hero?.isConnected) hero.dataset.headMode = '3d';
  });

  return {
    turn(container, x, y) {
      if (!container || contextLost) return false;
      if (mount !== container) {
        observer.disconnect();
        mount = container;
        mount.append(renderer.domElement);
        observer.observe(mount);
        resize();
      }
      xGoal = x;
      yGoal = y;
      if (reducedMotion.matches) {
        gazeX = x;
        gazeY = y;
        paint();
      } else if (!frame) {
        frame = requestAnimationFrame(step);
      }
      return true;
    },
  };
}
