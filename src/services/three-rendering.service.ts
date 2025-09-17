import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { IRenderingService } from './rendering.interface';
import { CelestialBody, Satellite } from '@/types/orbital';

export class ThreeRenderingService implements IRenderingService {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private earthMesh: THREE.Mesh;
  private satelliteMesh: THREE.Mesh;
  private controls: OrbitControls;
  private animationId: number | null = null;
  private earthGroup: THREE.Group;
  private subSatellitePoint: THREE.Mesh;
  private starfield: THREE.Group | null = null;
  private sunMesh: THREE.Mesh | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private sunLightTarget: THREE.Object3D | null = null;
  private readonly sunObliquityRad: number = 23.439281 * Math.PI / 180; // Earth's axial tilt
  private readonly sunAngularSpeed: number = ((2 * Math.PI) / (365.2422*86400)); // rad/s
  private sunBasePhaseRad: number = (280 * Math.PI) / 180; // J2000 phase offset (280°)
  
  // Trail management
  private satelliteTrail: THREE.Mesh;
  private satelliteTrailPoints: { p: THREE.Vector3; t: number }[] = [];
  private groundTrackTrail: THREE.Mesh;
  private groundTrackPoints: { p: THREE.Vector3; t: number }[] = [];
  private groundTrackLL: { lat: number; lon: number; t: number }[] = [];
  private trailDurationSeconds: number = 7200;

  // Exhaust cones (multiple directions visible simultaneously while thrusting)
  private exhaustCones: THREE.Mesh[] = [];
  private activeThrusterDirsScene: THREE.Vector3[] = [];
  private activeThrusterMagnitude: number = 0;

  // Render scaling: physics in meters, render units in Earth radii
  private readonly renderScaleMeters: number = 6378000; // 1 scene unit = 1 Earth radius

  // Init guard
  private isInitialized = false;

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);

    this.earthMesh = new THREE.Mesh();
    this.satelliteMesh = new THREE.Mesh();
    this.earthGroup = new THREE.Group();
    this.subSatellitePoint = new THREE.Mesh();
    this.satelliteTrail = new THREE.Mesh();
    this.groundTrackTrail = new THREE.Mesh();
  }

  initialize(container: HTMLElement): void {
    if (this.isInitialized) return;

    // Renderer
    // Size canvas to its container instead of full window
    const rect = container.getBoundingClientRect();
    this.renderer.setSize(rect.width, rect.height);
    this.renderer.setPixelRatio(Math.max(1, Math.min(2, window.devicePixelRatio || 1)));
    this.renderer.setClearColor(0x000011);
    container.appendChild(this.renderer.domElement);
    // Ensure canvas sits behind overlays inside the relative container
    const canvasEl = this.renderer.domElement as HTMLCanvasElement;
    canvasEl.style.position = 'absolute';
    canvasEl.style.top = '0';
    canvasEl.style.left = '0';
    canvasEl.style.width = '100%';
    canvasEl.style.height = '100%';
    canvasEl.style.zIndex = '0';

    // Camera positioned away from Earth in vernal equinox direction (positive X-axis)
    this.camera.position.set(10, 5, -10);
    // Ensure camera aspect matches container from the start
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();

    // Controls
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.enableZoom = true;
    this.controls.enableRotate = true;
    this.controls.enablePan = true; // right-click pan
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.zoomSpeed = 1.5;
    this.controls.rotateSpeed = 0.6;
    this.controls.panSpeed = 0.8;
    this.controls.screenSpacePanning = true;
    this.controls.target.set(0, 0, 0);
    this.controls.minAzimuthAngle = -Infinity;
    this.controls.maxAzimuthAngle = Infinity;
    this.controls.minPolarAngle = 0.0001;
    this.controls.maxPolarAngle = Math.PI - 0.0001;
    this.controls.minDistance = 0.6;
    this.controls.maxDistance = 50;

    // Lights
    this.scene.add(new THREE.AmbientLight(0x404040, 0.2));
    // Sun directional light (direction will be updated per-frame)
    this.sunLight = new THREE.DirectionalLight(0xffffff, 0.9);
    this.sunLightTarget = new THREE.Object3D();
    this.scene.add(this.sunLightTarget);
    this.sunLight.target = this.sunLightTarget;
    this.scene.add(this.sunLight);

    // Camera‑anchored starfield background
    this.createStarfieldBackground();
    this.createSun();

    // Earth + grid
    this.createEarth();

    // Satellite (small box)
    const satelliteGeometry = new THREE.BoxGeometry(0.05, 0.05, 0.05);
    const satelliteMaterial = new THREE.MeshPhongMaterial({ color: 0x0b5394, emissive: 0x5cb2ff, emissiveIntensity: 0.5 });
    this.satelliteMesh = new THREE.Mesh(satelliteGeometry, satelliteMaterial);
    this.scene.add(this.satelliteMesh);

    // Sub-satellite point (red dot)
    const sspGeom = new THREE.SphereGeometry(0.02, 100, 100);
    const sspMat = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    this.subSatellitePoint = new THREE.Mesh(sspGeom, sspMat);
    this.subSatellitePoint.position.set(0, 0, 0);
    this.scene.add(this.subSatellitePoint);

    // Trails
    this.createSatelliteTrail();
    this.createGroundTrackTrail();
    this.createExhaustCones();

    // Removed DOM-injected slider; trail duration is now controlled by React UI

    window.addEventListener('resize', this.onWindowResize.bind(this));
    // Ensure sun has a valid initial position before the first render
    try { this.updateSun(0); } catch {}
    this.isInitialized = true;
  }
  private createSun(): void {
    // Bright emissive sphere to represent the sun, anchored relative to camera each frame
    const geo = new THREE.SphereGeometry(30, 32, 32);
    const mat = new THREE.MeshBasicMaterial({ color: 0xfcee83 });
    const sun = new THREE.Mesh(geo, mat);
    sun.frustumCulled = false;
    this.sunMesh = sun;
    this.scene.add(sun);
    // Set base phase to align with J2000: 280°/360° = 0.7778 through annual cycle  
    // This places the sun just past winter solstice in its ecliptic motion
    this.sunBasePhaseRad = (280 * Math.PI) / 180; // 280° in radians
  }

  public getTrailDurationSeconds(): number {
    return this.trailDurationSeconds;
  }

  public setTrailDurationSeconds(seconds: number): void {
    const clamped = Math.max(0, Math.min(86400, Math.floor(seconds)));
    this.trailDurationSeconds = clamped;
  }

  private createEarth(): void {
    const earthGeometry = new THREE.SphereGeometry(1, 128, 128);
    const earthMaterial = new THREE.MeshPhongMaterial({ color: 0x0bb04b, shininess: 10 });
    this.earthMesh = new THREE.Mesh(earthGeometry, earthMaterial);
    this.earthGroup.add(this.earthMesh);

    // Lat/lon grid as world-scaled tubes
    this.addLatitudeLongitudeGridTubes({ latStepDeg: 10, lonStepDeg: 15, tubeRadius: 0.002, opacity: 0.5 });
    this.addEquatorAndPrimeMeridianTubes({ tubeRadius: 0.005, opacity: 1.0 });

    this.scene.add(this.earthGroup);
  }

  private addLatitudeLongitudeGridTubes(opts: { latStepDeg: number; lonStepDeg: number; tubeRadius?: number; opacity?: number; }): void {
    const { latStepDeg, lonStepDeg, tubeRadius = 0.002, opacity = 0.5 } = opts;
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity });

    // Latitudes
    for (let lat = -90 + latStepDeg; lat <= 90 - latStepDeg; lat += latStepDeg) {
      if (Math.abs(lat) < 1e-6) continue; // equator separate
      const y = Math.sin(THREE.MathUtils.degToRad(lat));
      const r = Math.cos(THREE.MathUtils.degToRad(lat));
      const pts: THREE.Vector3[] = [];
      for (let deg = 0; deg <= 360; deg += 1) {
        const t = THREE.MathUtils.degToRad(deg);
        pts.push(new THREE.Vector3(r * Math.cos(t), y, r * Math.sin(t)));
      }
      this.earthGroup.add(this.makeTubeFromPoints(pts, tubeRadius, mat, true, 0));
    }

    // Longitudes
    for (let lon = 0; lon < 360; lon += lonStepDeg) {
      if (lon % 360 === 0) continue; // prime meridian separate
      const λ = THREE.MathUtils.degToRad(lon);
      const pts: THREE.Vector3[] = [];
      for (let deg = -90; deg <= 90; deg += 1) {
        const φ = THREE.MathUtils.degToRad(deg);
        const x = Math.cos(φ) * Math.cos(λ);
        const y = Math.sin(φ);
        const z = Math.cos(φ) * Math.sin(λ);
        pts.push(new THREE.Vector3(x, y, z));
      }
      this.earthGroup.add(this.makeTubeFromPoints(pts, 0.002, mat, false, 0));
    }
  }

  private addEquatorAndPrimeMeridianTubes(opts: { tubeRadius?: number; opacity?: number; }): void {
    const { tubeRadius = 0.005, opacity = 1.0 } = opts;
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity });

    // Equator
    {
      const pts: THREE.Vector3[] = [];
      for (let deg = 0; deg <= 360; deg += 1) {
        const t = THREE.MathUtils.degToRad(deg);
        pts.push(new THREE.Vector3(Math.cos(t), 0, Math.sin(t)));
      }
      this.earthGroup.add(this.makeTubeFromPoints(pts, tubeRadius, mat, true, 0));
    }

    // Prime meridian
    {
      const pts: THREE.Vector3[] = [];
      for (let deg = -90; deg <= 90; deg += 1) {
        const φ = THREE.MathUtils.degToRad(deg);
        pts.push(new THREE.Vector3(Math.cos(φ), Math.sin(φ), 0));
      }
      this.earthGroup.add(this.makeTubeFromPoints(pts, tubeRadius, mat, false, 0));
    }
  }

  private makeTubeFromPoints(points: THREE.Vector3[], radius: number, material: THREE.Material, closed: boolean, renderOrder: number = 0): THREE.Mesh {
    const curve = new THREE.CatmullRomCurve3(points, closed, 'catmullrom', 0.0);
    const tubularSegments = Math.max(16, points.length * 2);
    const radialSegments = 8;
    const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, closed);
    const mesh = new THREE.Mesh(geo, material);
    mesh.renderOrder = renderOrder;
    return mesh;
  }

  // ————————————— Trail fading helpers ——————————————————————
  private createFadingTubeMaterial(colorHex: number, baseOpacity: number): THREE.MeshBasicMaterial {
    const material = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: baseOpacity,
      depthWrite: false,
    });

    material.onBeforeCompile = (shader: any) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute float trailT;\nvarying float vTrailT;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvTrailT = trailT;`);

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vTrailT;`)
        .replace('#include <dithering_fragment>', `gl_FragColor.a *= vTrailT;\n#include <dithering_fragment>`);
    };

    return material;
  }

  private setTrailTAttribute(geometry: THREE.TubeGeometry, tubularSegments: number, radialSegments: number): void {
    const rings = tubularSegments + 1;
    const vertsPerRing = radialSegments + 1;
    const data = new Float32Array(rings * vertsPerRing);
    for (let i = 0; i < rings; i++) {
      const t = tubularSegments === 0 ? 1 : i / tubularSegments; // 0 (oldest) → 1 (newest)
      for (let j = 0; j < vertsPerRing; j++) {
        data[i * vertsPerRing + j] = t;
      }
    }
    geometry.setAttribute('trailT', new THREE.BufferAttribute(data, 1));
  }

// ————————————— Starfield ——————————————————————
private createStarfieldBackground(): void {
  const group = new THREE.Group();

  const makeLayer = (
    count: number,
    radius: number,   // shell radius around camera (scene units)
    jitter: number,   // radial jitter
    sizePx: number,   // point size in pixels
    opacity: number,
    hueBase: number,  // 0..1 HSL hue center
    hueVar: number    // hue variation
  ) => {
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();

    for (let i = 0; i < count; i++) {
      // Random uniform direction on sphere
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);

      const r = radius + (Math.random() * 2 - 1) * jitter;
      const s = Math.sin(phi);
      const x = r * s * Math.cos(theta);
      const y = r * Math.cos(phi);
      const z = r * s * Math.sin(theta);

      const i3 = i * 3;
      positions[i3 + 0] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;

      // Subtle color variation
      const h = THREE.MathUtils.clamp(hueBase + (Math.random() * 2 - 1) * hueVar, 0, 1);
      const sat = 0.15 + Math.random() * 0.25;
      const light = 0.7 + Math.random() * 0.3;
      color.setHSL(h, sat, light);
      colors[i3 + 0] = color.r;
      colors[i3 + 1] = color.g;
      colors[i3 + 2] = color.b;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      size: sizePx,
      sizeAttenuation: false, // keep constant pixel size
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
      depthTest: true,
    });

    const points = new THREE.Points(geom, mat);
    points.frustumCulled = false;
    points.renderOrder = -20; // Render behind everything (background stars)
    group.add(points);
  };

  // Layers: many faint small, some medium, few bright larger
  makeLayer(4000, 200, 10, 0.9, 0.6, 0.58, 0.05); // bluish-white faint field
  makeLayer(1600, 200, 10, 1.5, 0.8, 0.58, 0.07); // medium
  makeLayer(400,  200, 10, 2.7, 1.0, 0.10, 0.10); // some warm-ish bright stars

  group.position.copy(this.camera.position);
  this.starfield = group;
  this.scene.add(group);
}


  private createSatelliteTrail(): void {
    // Create satellite trail mesh (tube so width is in world units)
    const emptyCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.001, 0)
    ]);
    const tubularSegments = 2;
    const radialSegments = 8;
    const trailGeometry = new THREE.TubeGeometry(emptyCurve, tubularSegments, 0.01, radialSegments, false);
    this.setTrailTAttribute(trailGeometry, tubularSegments, radialSegments);
    const trailMaterial = this.createFadingTubeMaterial(0x5cb2ff, 0.95);
    this.satelliteTrail = new THREE.Mesh(trailGeometry, trailMaterial);
    this.satelliteTrail.frustumCulled = false;
    this.satelliteTrail.renderOrder = 10; // Render above ground track and Earth grid
    this.scene.add(this.satelliteTrail);
  }

  private createGroundTrackTrail(): void {
    // Create ground track trail mesh (tube)
    const emptyCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.001, 0)
    ]);
    const tubularSegments = 2;
    const radialSegments = 8;
    const groundTrackGeometry = new THREE.TubeGeometry(emptyCurve, tubularSegments, 0.015, radialSegments, false);
    this.setTrailTAttribute(groundTrackGeometry, tubularSegments, radialSegments);
    const groundTrackMaterial = this.createFadingTubeMaterial(0xff0000, 0.95);
    this.groundTrackTrail = new THREE.Mesh(groundTrackGeometry, groundTrackMaterial);
    this.groundTrackTrail.frustumCulled = false;
    this.groundTrackTrail.renderOrder = 5; // Render above Earth grid lines
    this.scene.add(this.groundTrackTrail);
  }

  private createExhaustCones(): void {
    // Prepare a small pool of cones to cover multiple simultaneous thrusters (e.g., up to 6)
    const poolSize = 6;
    for (let i = 0; i < poolSize; i++) {
      const radius = 0.0001;
      const height = 0.0001;
      const radialSegments = 24;
      const openEnded = true;
      const exhaustGeometry = new THREE.ConeGeometry(radius, height, radialSegments, 1, openEnded);
      const exhaustMaterial = new THREE.MeshBasicMaterial({ color: 0xffa733, transparent: true, opacity: 0.9 });
      (exhaustMaterial as any).blending = THREE.AdditiveBlending;
      exhaustMaterial.depthWrite = false;
      exhaustMaterial.side = THREE.DoubleSide;
      const cone = new THREE.Mesh(exhaustGeometry, exhaustMaterial);
      cone.visible = false;
      cone.frustumCulled = false;
      this.exhaustCones.push(cone);
      this.scene.add(cone);
    }
  }

  // Map simulation coordinates (Z-up) to scene coordinates (Y-up):
  // x' = x, y' = z, z' = -y
  private toScenePositionMeters(pos: { x: number; y: number; z: number }): THREE.Vector3 {
    const sx = pos.x / this.renderScaleMeters;
    const sy = pos.z / this.renderScaleMeters;
    const sz = -pos.y / this.renderScaleMeters;
    return new THREE.Vector3(sx, sy, sz);
  }

  private toSceneDirection(vec: { x: number; y: number; z: number }): THREE.Vector3 {
    // Do not scale; only axis remap
    return new THREE.Vector3(vec.x, vec.z, -vec.y);
  }

  private updateSatelliteTrail(satellite: Satellite, simTime: number): void {
    // Guard against invalid or transient undefined states
    const pos = satellite?.orbitalState?.position as any;
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y) || !isFinite(pos.z)) {
      return;
    }

    const p = this.toScenePositionMeters(pos);

    this.satelliteTrailPoints.push({ p, t: simTime });

    const cutoff = simTime - this.trailDurationSeconds;
    if (this.trailDurationSeconds <= 0) {
      this.satelliteTrailPoints.length = 0;
    } else {
      while (this.satelliteTrailPoints.length && this.satelliteTrailPoints[0].t < cutoff) this.satelliteTrailPoints.shift();
    }

    if (this.satelliteTrailPoints.length > 1) {
      const points = this.satelliteTrailPoints.map(pt => pt.p);
      if (points.length < 2) return;
      const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.0);
      const tubularSegments = Math.max(2, points.length * 2);
      const radius = 0.01; // world-space
      const radialSegments = 8;
      const closed = false;
      const newGeo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, closed);
      this.setTrailTAttribute(newGeo, tubularSegments, radialSegments);
      this.satelliteTrail.geometry.dispose();
      this.satelliteTrail.geometry = newGeo;
    } else {
      // Minimal geometry when insufficient points
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.001, 0)]);
      const tubularSegments = 2;
      const radialSegments = 8;
      const newGeo = new THREE.TubeGeometry(curve, tubularSegments, 0.01, radialSegments, false);
      this.setTrailTAttribute(newGeo, tubularSegments, radialSegments);
      this.satelliteTrail.geometry.dispose();
      this.satelliteTrail.geometry = newGeo;
    }
  }

  private updateGroundTrackTrail(satellite: Satellite, simTime: number, earthRotationRad: number): void {
    // Compute Earth-fixed lat/lon for the sub-satellite point, store as history
    const pos = satellite?.orbitalState?.position as any;
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y) || !isFinite(pos.z)) return;

    // Inertial position relative to Earth center (simulation Z-up): (x,y,z)
    const rx = pos.x; const ry = pos.y; const rz = pos.z;
    const rMag = Math.hypot(rx, ry, rz);
    if (!isFinite(rMag) || rMag <= 0) return;

    // Rotate inertial vector by -earthRotation about Z to get Earth-fixed
    const c = Math.cos(earthRotationRad); const s = Math.sin(earthRotationRad);
    const xe =  c * rx + s * ry;
    const ye = -s * rx + c * ry;
    const ze =  rz;
    const reMag = Math.hypot(xe, ye, ze);
    if (!isFinite(reMag) || reMag <= 0) return;

    const lat = Math.asin(ze / reMag); // [-pi/2, pi/2]
    const lon = Math.atan2(ye, xe);    // (-pi, pi]

    // Unwrap longitude to keep continuity
    const prev = this.groundTrackLL.length ? this.groundTrackLL[this.groundTrackLL.length - 1] : null;
    let lonUnwrapped = lon;
    if (prev) {
      const twoPi = 2 * Math.PI;
      const k = Math.round((prev.lon - lonUnwrapped) / twoPi);
      lonUnwrapped += k * twoPi;
    }
    this.groundTrackLL.push({ lat, lon: lonUnwrapped, t: simTime });

    // Trim history by sliding window
    const cutoff = simTime - this.trailDurationSeconds;
    if (this.trailDurationSeconds <= 0) {
      this.groundTrackLL.length = 0;
    } else {
      while (this.groundTrackLL.length && this.groundTrackLL[0].t < cutoff) this.groundTrackLL.shift();
    }

    // Rebuild geometry from lat/lon using current Earth rotation (so trail stays glued to surface)
    const ll = this.groundTrackLL;
    if (ll.length > 1) {
      const c2 = Math.cos(earthRotationRad); const s2 = Math.sin(earthRotationRad);
      const pts: THREE.Vector3[] = [];
      for (const { lat: φ, lon: λu } of ll) {
        // Wrap lon back to (-pi, pi] for vector creation; cos/sin handle unwrapped fine
        const xE = Math.cos(φ) * Math.cos(λu);
        const yE = Math.cos(φ) * Math.sin(λu);
        const zE = Math.sin(φ);
        // Earth-fixed → inertial: rotate by +earthRotation about Z
        const xI = c2 * xE - s2 * yE;
        const yI = s2 * xE + c2 * yE;
        const zI = zE;
        // Map to scene (Y-up) as direction on unit sphere
        const dir = this.toSceneDirection({ x: xI, y: yI, z: zI });
        pts.push(dir);
      }
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.0);
      const tubularSegments = Math.max(2, pts.length * 2);
      const radius = 0.015; // world-space
      const radialSegments = 8;
      const closed = false;
      const newGeo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, closed);
      this.setTrailTAttribute(newGeo, tubularSegments, radialSegments);
      this.groundTrackTrail.geometry.dispose();
      this.groundTrackTrail.geometry = newGeo;
    } else {
      const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.001, 0)]);
      const tubularSegments = 2;
      const radialSegments = 8;
      const newGeo = new THREE.TubeGeometry(curve, tubularSegments, 0.015, radialSegments, false);
      this.setTrailTAttribute(newGeo, tubularSegments, radialSegments);
      this.groundTrackTrail.geometry.dispose();
      this.groundTrackTrail.geometry = newGeo;
    }
  }

  public clearTrails(): void {
    // Clear all trail points
    this.satelliteTrailPoints = [];
    this.groundTrackPoints = [];
    this.groundTrackLL = [];
    
    // Clear geometries
    
    const emptyCurve1 = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)]);
    const emptyGeo1 = new THREE.TubeGeometry(emptyCurve1, 1, 0.01, 8, false);
    this.satelliteTrail.geometry.dispose();
    this.satelliteTrail.geometry = emptyGeo1;
    
    const emptyCurve2 = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0)]);
    const emptyGeo2 = new THREE.TubeGeometry(emptyCurve2, 1, 0.015, 8, false);
    this.groundTrackTrail.geometry.dispose();
    this.groundTrackTrail.geometry = emptyGeo2;

    if (this.exhaustCones && this.exhaustCones.length) {
      for (const cone of this.exhaustCones) {
        const oldGeo = cone.geometry as THREE.BufferGeometry;
        const tiny = new THREE.ConeGeometry(0.0001, 0.0001, 8, 1, true);
        cone.geometry = tiny;
        oldGeo.dispose?.();
        cone.visible = false;
      }
    }
  }

  public reset(): void {
    this.clearTrails();
    this.satelliteMesh.position.set(0, 0, 0);
    this.subSatellitePoint.position.set(0, 0, 0);
    this.earthGroup.rotation.y = 0;
  }

  // ————————————————————————————————————————————————————————————
  updateScene(centralBody: CelestialBody, satellites: Satellite[], simulationTimeSeconds: number): void {
    // Earth rotation
    this.earthGroup.rotation.y = centralBody.currentRotation;

    if (satellites.length > 0) {
      const sat = satellites[0];

      // Satellite mesh position (guard invalid)
      const pos = sat?.orbitalState?.position as any;
      if (!pos || !isFinite(pos.x) || !isFinite(pos.y) || !isFinite(pos.z)) {
        return;
      }
      const scenePos = this.toScenePositionMeters(pos);
      this.satelliteMesh.position.copy(scenePos);

      // Sub-satellite point (unit sphere)
      const sub = this.toScenePositionMeters(pos).clone().normalize();
      this.subSatellitePoint.position.copy(sub);

      // Trails (time-windowed)
      this.updateSatelliteTrail(sat, simulationTimeSeconds);
      this.updateGroundTrackTrail(sat, simulationTimeSeconds, centralBody.currentRotation);

      // Exhaust (visible only while thrusting)
      this.updateExhaust(this.satelliteMesh.position);
    }

    // Update sun direction and lighting each frame (camera-anchored)
    this.updateSun(simulationTimeSeconds);
  }

  private updateSun(simTime: number): void {
    // Sun direction in inertial (ECI) with fixed obliquity, phase advances at diurnal rate
    const theta = this.sunBasePhaseRad + this.sunAngularSpeed * simTime;
    const cosd = Math.cos(this.sunObliquityRad);
    const sind = Math.sin(this.sunObliquityRad);
    const dirECI = new THREE.Vector3(
      Math.cos(theta),
      Math.cos(this.sunObliquityRad) * Math.sin(theta),
      Math.sin(this.sunObliquityRad) * Math.sin(theta)
    );
    // Map to scene direction
    const dirScene = this.toSceneDirection({ x: dirECI.x, y: dirECI.y, z: dirECI.z }).normalize();

    // Position sun mesh far away in direction, anchored around camera
    const dist = 1000; // scene units (~200 Earth radii)
    const pos = new THREE.Vector3(0,0,0).add(dirScene.clone().multiplyScalar(dist));
    if (this.sunMesh) {
      // Anchor sun relative to world origin to avoid popping during camera teleports
      this.sunMesh.position.copy(pos);
              // Render order and depth setup - closer than stars but behind scene objects
        this.sunMesh.renderOrder = -10;
      (this.sunMesh.material as THREE.Material).depthTest = false;
      (this.sunMesh.material as THREE.Material).depthWrite = false;
    }

    // Directional light: position at far direction, target at Earth
    if (this.sunLight && this.sunLightTarget) {
      this.sunLight.position.copy(dirScene.clone().multiplyScalar(50));
      this.sunLightTarget.position.set(0, 0, 0);
      this.sunLight.target.updateMatrixWorld();
    }
  }

  startRenderLoop(): void {
    const animate = () => {
      this.animationId = requestAnimationFrame(animate);
      this.controls.update();
      // Keep starfield centered on camera so it behaves as distant background
      if (this.starfield) {
        this.starfield.position.copy(this.camera.position);
      }
      this.renderer.render(this.scene, this.camera);
    };
    animate();
  }

  stopRenderLoop(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }

  setCameraPosition(x: number, y: number, z: number): void {
    this.camera.position.set(x, y, z);
  }

  setCameraTarget(x: number, y: number, z: number): void {
    this.controls.target.set(x, y, z);
  }

  dispose(): void {
    this.stopRenderLoop();
    window.removeEventListener('resize', this.onWindowResize.bind(this));

    this.clearTrails();

    // Dispose common object types (Mesh, Points, Line)
    this.scene.traverse((object) => {
      const anyObj = object as any;
      const material = (anyObj.material ?? null) as THREE.Material | THREE.Material[] | null;
      const geometry = (anyObj.geometry ?? null) as THREE.BufferGeometry | null;
      if (geometry && typeof geometry.dispose === 'function') geometry.dispose();
      if (material) {
        if (Array.isArray(material)) material.forEach((m) => m && (m as any).dispose?.());
        else (material as any).dispose?.();
      }
    });

    // Remove and null starfield reference
    if (this.starfield) {
      this.scene.remove(this.starfield);
      this.starfield = null;
    }

    this.renderer.dispose();
    this.controls.dispose();
  }

  private onWindowResize(): void {
    const canvas = this.renderer.domElement as HTMLCanvasElement;
    const parent = canvas.parentElement as HTMLElement | null;
    const rect = parent ? parent.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight } as any;
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(rect.width, rect.height);
    this.renderer.setPixelRatio(Math.max(1, Math.min(2, window.devicePixelRatio || 1)));
  }

  // ————————————————————————————————————————————————————————————
  // Thrust/exhaust helpers (multiple thrusters)
  public setThrusterDirections(directions: { x: number; y: number; z: number }[], magnitude: number): void {
    this.activeThrusterDirsScene = directions
      .filter((d) => d && [d.x, d.y, d.z].every((v) => Number.isFinite(v)))
      .map((d) => this.toSceneDirection(d))
      .map((v) => v.normalize());
    this.activeThrusterMagnitude = Number.isFinite(magnitude) && magnitude > 0 ? magnitude : 0;
  }

  private updateExhaust(satPosWorld: THREE.Vector3): void {
    // Hide all cones initially
    for (const c of this.exhaustCones) c.visible = false;

    if (!this.activeThrusterDirsScene.length || this.activeThrusterMagnitude <= 0) {
      return;
    }

    const up = new THREE.Vector3(0, 1, 0);
    const count = Math.min(this.exhaustCones.length, this.activeThrusterDirsScene.length);
    for (let i = 0; i < count; i++) {
      const dir = this.activeThrusterDirsScene[i]; // thrust direction (scene frame)
      const cone = this.exhaustCones[i];

      // 45° cone: radius = height; scale with thrust magnitude
      const height = Math.max(0.0001, this.activeThrusterMagnitude * 0.5);
      const radius = height;

      // Rebuild geometry
      const radialSegments = 24;
      const openEnded = true;
      const newGeo = new THREE.ConeGeometry(radius, height, radialSegments, 1, openEnded);
      const oldGeo = cone.geometry as THREE.BufferGeometry;
      cone.geometry = newGeo;
      oldGeo.dispose?.();

      // Orient along thrust and position apex at satellite
      const quat = new THREE.Quaternion().setFromUnitVectors(up, dir);
      cone.setRotationFromQuaternion(quat);
      const centerOffset = dir.clone().multiplyScalar(-height * 0.5);
      cone.position.set(
        satPosWorld.x + centerOffset.x,
        satPosWorld.y + centerOffset.y,
        satPosWorld.z + centerOffset.z,
      );

      (cone.material as THREE.MeshBasicMaterial).opacity = 0.5;
      cone.visible = true;
    }
  }
}
