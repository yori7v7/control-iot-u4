import {
  ACESFilmicToneMapping, Box3, DirectionalLight, GridHelper, HemisphereLight, Mesh,
  OrthographicCamera, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator,
  Scene, ShadowMaterial, Spherical, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const inspectionDirections = {
  front: [0, 0, 1], rear: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0],
  top: [0, 1, 0], bottom: [0, -1, 0],
};
const orbitHome = Object.freeze(new Vector3(1.1, 0.57, 0.86).normalize().toArray());
const up = new Vector3(0, 1, 0);
const fitOrbit = aspect => Math.min(0.65, Math.max(0.235, 0.247 / aspect));

function createEnvironment(renderer) {
  const generator = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = generator.fromScene(room, 0.04, 0.1, 100, { size: 128 });
  room.dispose();
  generator.dispose();
  return environment;
}

function createStudio(model, gridSpan) {
  const scene = new Scene();
  scene.add(model);
  scene.environmentIntensity = 0.7;
  scene.add(new HemisphereLight(0xf9ecff, 0xada0b4, 1.0));

  const key = new DirectionalLight(0xfff0d9, 2.4);
  key.position.set(0.075, 0.135, 0.095);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -0.105, right: 0.105, top: 0.10, bottom: -0.10, near: 0.015, far: 0.40 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.00021;
  key.shadow.radius = 2;
  scene.add(key, key.target);
  const rim = new DirectionalLight(0xcad5ff, 1.4);
  rim.position.set(-0.1, 0.085, -0.075);
  scene.add(rim);
  const fill = new DirectionalLight(0xf2e7ff, 0.48);
  fill.position.set(-0.04, -0.09, 0.06);
  scene.add(fill);

  const span = Math.max(1.4, gridSpan);
  const ground = new Mesh(new PlaneGeometry(span, span), new ShadowMaterial({ opacity: 0.44 }));
  ground.name = 'ground';
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.00007;
  ground.receiveShadow = true;
  scene.add(ground);
  const grid = new GridHelper(gridSpan, Math.round(gridSpan * 100), 0x9b7c8b, 0x9b7c8b);
  grid.material.transparent = true;
  grid.material.opacity = 0.16;
  grid.material.depthWrite = false;
  grid.position.y = -0.000065;
  scene.add(grid);
  return { scene, ground, grid, key };
}

export function createTwinRenderer(host, model, { onContextChange, onFrame, gridSpan = 0.68, descriptionId } = {}) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.13;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Modelo tridimensional del montacargas HJ2025-1D');
  if (descriptionId) canvas.setAttribute('aria-describedby', descriptionId);
  host.append(canvas);

  const { scene, ground, grid, key } = createStudio(model, gridSpan);
  let environment = createEnvironment(renderer);
  scene.environment = environment.texture;
  const orbit = new PerspectiveCamera(31, 1, 0.003, 4);
  const inspection = new OrthographicCamera(-1, 1, 1, -1, 0.003, 4);
  const bounds = new Box3().setFromObject(model, true);
  const center = bounds.getCenter(new Vector3());
  const modelCenter = model.worldToLocal(center.clone());
  const size = bounds.getSize(new Vector3());
  const carriage = model.getObjectByName('fork-carriage');
  let liftHeight = carriage?.position.y;
  const followedPosition = model.position.clone();
  const movement = new Vector3();
  const cameraShift = new Vector3();
  const homeHeading = model.rotation.y;
  let followedHeading = homeHeading;
  const controls = new OrbitControls(orbit, canvas);
  controls.target.copy(center);
  controls.enablePan = false;
  controls.enableDamping = false;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 0.080;
  controls.maxDistance = 0.9;

  let view = 'orbit';
  let aspect = 1;
  let inspectionZoom = 1;
  let orbitFit = 0;
  let frame = null;
  let contextLost = false;

  function invalidate() {
    if (frame !== null || contextLost) return;
    frame = requestAnimationFrame(timestamp => {
      const animating = onFrame?.(timestamp);
      followModel();
      if (liftHeight !== carriage?.position.y) {
        liftHeight = carriage.position.y;
        renderer.shadowMap.needsUpdate = true;
      }
      const camera = view === 'orbit' ? orbit : inspection;
      ground.visible = grid.visible = camera.position.y > 0.012 && view === 'orbit';
      renderer.render(scene, camera);
      frame = null;
      if (animating) invalidate();
    });
  }

  function followModel() {
    const translated = !followedPosition.equals(model.position);
    const rotated = followedHeading !== model.rotation.y;
    if (!translated && !rotated) return;
    if (translated) {
      movement.subVectors(model.position, followedPosition);
      followedPosition.copy(model.position);
      key.position.add(movement);
      key.target.position.add(movement);
    }
    followedHeading = model.rotation.y;
    cameraShift.copy(modelCenter);
    model.localToWorld(cameraShift).sub(center);
    center.add(cameraShift);
    orbit.position.add(cameraShift);
    controls.target.add(cameraShift);
    if (view !== 'orbit' && rotated) frameInspection();
    else inspection.position.add(cameraShift);
    renderer.shadowMap.needsUpdate = true;
    controls.update();
  }

  function frameInspection() {
    const horizontal = view === 'front' || view === 'rear' || view === 'top' || view === 'bottom';
    const vertical = view === 'top' || view === 'bottom';
    const sin = Math.abs(Math.sin(model.rotation.y));
    const cos = Math.abs(Math.cos(model.rotation.y));
    const widthAcross = size.x * cos + size.z * sin;
    const depthAcross = size.x * sin + size.z * cos;
    const width = horizontal ? widthAcross : depthAcross;
    const height = vertical ? depthAcross : size.y;
    const halfHeight = Math.max(height * 0.69, width * 0.68 / aspect) / inspectionZoom;
    inspection.left = -halfHeight * aspect;
    inspection.right = halfHeight * aspect;
    inspection.top = halfHeight;
    inspection.bottom = -halfHeight;
    inspection.updateProjectionMatrix();
    inspection.position.copy(center).addScaledVector(new Vector3(...inspectionDirections[view]), 0.28);
    inspection.up.set(0, vertical ? 0 : 1, vertical ? 1 : 0);
    inspection.lookAt(center);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    aspect = width / height;
    followModel();
    const fit = fitOrbit(aspect);
    if (orbitFit) {
      const direction = orbit.position.clone().sub(controls.target).multiplyScalar(fit / orbitFit);
      direction.clampLength(controls.minDistance, controls.maxDistance);
      orbit.position.copy(controls.target).add(direction);
    }
    const firstFit = !orbitFit;
    orbitFit = fit;
    orbit.aspect = aspect;
    orbit.updateProjectionMatrix();
    if (firstFit && view === 'orbit') resetView();
    else controls.update();
    if (view !== 'orbit') frameInspection();
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height, false);
    invalidate();
  }

  function resetView() {
    followModel();
    view = 'orbit';
    controls.enabled = true;
    inspectionZoom = 1;
    controls.target0.copy(center);
    controls.position0.fromArray(orbitHome).applyAxisAngle(up, followedHeading - homeHeading)
      .multiplyScalar(orbitFit || fitOrbit(aspect)).add(center);
    controls.zoom0 = 1;
    controls.reset();
    invalidate();
  }

  function setView(next) {
    if (next !== 'orbit' && !Object.hasOwn(inspectionDirections, next)) throw new RangeError('Vista desconocida');
    if (next === 'orbit') { resetView(); return; }
    view = next;
    controls.enabled = false;
    inspectionZoom = 1;
    frameInspection();
    invalidate();
  }

  function zoom(factor) {
    if (view === 'orbit') {
      const direction = orbit.position.clone().sub(controls.target).multiplyScalar(1 / factor);
      orbit.position.copy(controls.target).add(direction.clampLength(controls.minDistance, controls.maxDistance));
      controls.update();
    } else {
      inspectionZoom = Math.max(0.65, Math.min(2.5, inspectionZoom * factor));
      frameInspection();
    }
    invalidate();
  }

  function onKey(event) {
    if (view !== 'orbit') return;
    const axes = { ArrowLeft: [0.14, 0], ArrowRight: [-0.14, 0], ArrowUp: [0, 0.14], ArrowDown: [0, -0.14] };
    if (!Object.hasOwn(axes, event.key)) return;
    event.preventDefault();
    const [theta, phi] = axes[event.key];
    const position = new Spherical().setFromVector3(orbit.position.clone().sub(controls.target));
    position.theta += theta;
    position.phi += phi;
    orbit.position.setFromSpherical(position.makeSafe()).add(controls.target);
    controls.update();
    invalidate();
  }

  function lost(event) {
    event.preventDefault();
    contextLost = true;
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    onContextChange?.(false);
  }

  function restored() {
    contextLost = false;
    environment.dispose();
    environment = createEnvironment(renderer);
    scene.environment = environment.texture;
    renderer.shadowMap.needsUpdate = true;
    onContextChange?.(true);
    invalidate();
  }

  controls.addEventListener('change', invalidate);
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', restored);
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  // The calling application retains ownership of model geometry and materials.
  return { setView, resetView, zoom, invalidate, dispose() {
    observer.disconnect();
    controls.dispose();
    canvas.removeEventListener('keydown', onKey);
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', restored);
    if (frame !== null) cancelAnimationFrame(frame);
    environment.dispose();
    key.shadow.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
    grid.dispose();
    renderer.dispose();
    canvas.remove();
  } };
}
