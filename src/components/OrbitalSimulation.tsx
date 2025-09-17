'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { SimulationService } from '@/services/simulation.service';
import { KeplerianOrbitalMechanicsService } from '@/services/keplerian-orbital-mechanics.service';
import { ThreeRenderingService } from '@/services/three-rendering.service';
import { CelestialBody, Satellite, SimulationConfig, OrbitalParameters } from '@/types/orbital';

// -----------------------------
// Helpers
// -----------------------------
const clamp = (v: number, min: number, max: number) => (v < min ? min : v > max ? max : v);
const radToDeg = (r: number) => (r * 180) / Math.PI;
const fmt = (n: number | null | undefined, digits = 2) =>
  n !== null && n !== undefined && Number.isFinite(n as number) ? (n as number).toFixed(digits) : '—';
const fmtKm = (m: number | null | undefined) =>
  m !== null && m !== undefined && Number.isFinite(m as number) ? ((m as number) / 1000).toFixed(0) : '—';
const fmtDeg = (r: number | null | undefined) =>
  r !== null && r !== undefined && Number.isFinite(r as number) ? radToDeg(r as number).toFixed(2) : '—';
const fmtNumDeg = (d: number | null, digits = 2) => (d !== null && Number.isFinite(d) ? d.toFixed(digits) : '—');

function wrapTo180(deg: number) {
  // Wrap to [-180,180) reliably (avoid JS % quirks)
  let x = deg + 180;
  x = x - 360 * Math.floor(x / 360);
  return x - 180;
}

// -----------------------------
// Component
// -----------------------------
export default function OrbitalSimulation() {
  const containerRef = useRef<HTMLDivElement>(null);
  const simulationRef = useRef<SimulationService | null>(null);
  const renderingRef = useRef<ThreeRenderingService | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const mechanicsRef = useRef<KeplerianOrbitalMechanicsService | null>(null);

  const [isPaused, setIsPaused] = useState(false);
  const [timeScale, setTimeScale] = useState(10);
  const [simulationTime, setSimulationTime] = useState(0);
  const [trailDuration, setTrailDuration] = useState(7200); // seconds
  const trailDurationRef = useRef(trailDuration);
  useEffect(() => {
    trailDurationRef.current = trailDuration;
  }, [trailDuration]);

  const [thrustAccel, setThrustAccel] = useState(0.1); // m/s^2
  const keysDownRef = useRef<Record<string, boolean>>({});
  const [elements, setElements] = useState<OrbitalParameters | null>(null);

  const groundCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mercatorTrackRef = useRef<{ ll: { lonUnwrapped: number; lat: number }; t: number }[]>([]);
  const [latDeg, setLatDeg] = useState<number | null>(null);
  const [lonDeg, setLonDeg] = useState<number | null>(null);

  // -----------------------------
  // 2D Mercator drawing
  // -----------------------------
  const drawGroundTrack = useCallback(() => {
    const canvas = groundCanvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(1, Math.min(2, (window as any).devicePixelRatio || 1));
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Background (match Earth color)
    ctx.fillStyle = '#092e17';
    ctx.fillRect(0, 0, width, height);

    // Graticule matching 3D Earth: lat step 10°, lon step 15°
    // Equator (thicker)
    {
      const phi0 = 0;
      const y0 = (Math.PI - Math.log(Math.tan(Math.PI / 4 + phi0 / 2))) / (2 * Math.PI) * height;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.lineTo(width, y0);
      ctx.stroke();
    }
    // Prime meridian (thicker) at lon = 0° centered (x = width/2)
    {
      const x0 = width / 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0, height);
      ctx.stroke();
    }
    // Latitude lines every 10°, excluding equator
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1.5;
    for (let lat = -80; lat <= 80; lat += 10) {
      if (Math.abs(lat) < 1e-6) continue;
      const phi = clamp(lat, -85.05113, 85.05113) * (Math.PI / 180);
      const y = (Math.PI - Math.log(Math.tan(Math.PI / 4 + phi / 2))) / (2 * Math.PI) * height;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    // Longitude lines every 15°, excluding 0° (prime meridian), centered
    for (let lon = -180 + 15; lon < 180; lon += 15) {
      if (Math.abs(lon) < 1e-6) continue;
      const x = ((lon + 180) / 360) * width;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    // Draw trail from mercatorTrackRef with time-based alpha within sliding window
    const pts = mercatorTrackRef.current ?? [];
    if (pts.length > 1) {
      const lastTime = pts[pts.length - 1].t;
      const windowStart = lastTime - trailDurationRef.current; // seconds
      const denom = Math.max(1e-6, lastTime - windowStart);

      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgb(255,0,0)'; // alpha via globalAlpha

      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];

        // Skip segments fully outside the window if trimming hasn't run yet
        const t0N = clamp((p0.t - windowStart) / denom, 0, 1);
        const t1N = clamp((p1.t - windowStart) / denom, 0, 1);
        if (t0N <= 0 && t1N <= 0) continue;

        // Project lon/lat to screen with wrapping centered on prime meridian
        const lon0DegWrapped = wrapTo180((p0.ll.lonUnwrapped * 180) / Math.PI);
        const lon1DegWrapped = wrapTo180((p1.ll.lonUnwrapped * 180) / Math.PI);
        // Split if crossing the map edge (antimeridian in wrapped space)
        if (Math.abs(lon1DegWrapped - lon0DegWrapped) > 180) continue;

        const lat0Deg = clamp((p0.ll.lat * 180) / Math.PI, -85.05113, 85.05113);
        const lat1Deg = clamp((p1.ll.lat * 180) / Math.PI, -85.05113, 85.05113);
        const phi0 = (lat0Deg * Math.PI) / 180;
        const phi1 = (lat1Deg * Math.PI) / 180;

        const x0 = ((lon0DegWrapped + 180) / 360) * width;
        const y0 = (Math.PI - Math.log(Math.tan(Math.PI / 4 + phi0 / 2))) / (2 * Math.PI) * height;
        const x1 = ((lon1DegWrapped + 180) / 360) * width;
        const y1 = (Math.PI - Math.log(Math.tan(Math.PI / 4 + phi1 / 2))) / (2 * Math.PI) * height;

        const baseOpacity = 0.95;
        const alpha = baseOpacity * t1N; // newest end of the segment
        if (alpha <= 0.001) continue;

        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    // Current position red dot at newest point
    if (pts.length > 0) {
      const last = pts[pts.length - 1];
      const lonDegWrapped = wrapTo180((last.ll.lonUnwrapped * 180) / Math.PI);
      const latDegClamped = clamp((last.ll.lat * 180) / Math.PI, -85.05113, 85.05113);
      const phi = (latDegClamped * Math.PI) / 180;
      const x = ((lonDegWrapped + 180) / 360) * width;
      const y = (Math.PI - Math.log(Math.tan(Math.PI / 4 + phi / 2))) / (2 * Math.PI) * height;
      ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgb(255,0,0)';
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }, []);

  // -----------------------------
  // Initialize simulation
  // -----------------------------
  const initializeSimulation = useCallback(() => {
    if (!containerRef.current) return;

    const earth: CelestialBody = {
      id: 'earth',
      name: 'Earth',
      mass: 5.972e24,
      radius: 6_378_000,
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      rotationPeriod: 86_400,
      // Initialize to J2000: Prime meridian 280° east of vernal equinox
      currentRotation: (280.4606184 * Math.PI) / 180,
    };

    const orbitalMechanics = new KeplerianOrbitalMechanicsService();
    mechanicsRef.current = orbitalMechanics;

    // Sample orbit (you had e=0.5 and TA=180°; leaving as-is but labeled)
    const elements0 = {
      semiMajorAxis: earth.radius + 10_000_000, // meters
      eccentricity: 0.5,
      inclination: 0,
      longitudeOfAscendingNode: 0,
      argumentOfPeriapsis: 0,
      trueAnomaly: Math.PI, // 180°
    };

    const initialOrbitalState = orbitalMechanics.createInitialStateFromElements(elements0, earth);

    const satellite: Satellite = {
      id: 'Satellite',
      name: 'Satellite',
      mass: 1000,
      orbitalState: initialOrbitalState,
      size: 0.1,
    };

    const config: SimulationConfig = {
      timeStep: 10,
      gravitationalConstant: 1, // uses service's internal units
      maxIterations: 1000,
    };

    const simulation = new SimulationService(orbitalMechanics);
    const rendering = new ThreeRenderingService();

    simulation.initialize(earth, [satellite], config);
    rendering.initialize(containerRef.current);

    simulationRef.current = simulation;
    renderingRef.current = rendering;

    // Prime initial displayed elements
    try {
      const initElems = orbitalMechanics.stateToOrbitalParameters(initialOrbitalState, earth);
      setElements(initElems);
    } catch {}

    rendering.startRenderLoop();
  }, []);

  // -----------------------------
  // Animation loop (physics + 3D + 2D track)
  // -----------------------------
  const animate = useCallback(() => {
    const sim = simulationRef.current;
    const renderer = renderingRef.current;
    if (!sim || !renderer) return;

    sim.step();

    const state = sim.getCurrentState();
    renderer.updateScene(state.centralBody, state.satellites, state.time);
    setSimulationTime(state.time);

    // Elements (keep ν updated)
    try {
      const mech = mechanicsRef.current;
      const sat = state.satellites[0];
      if (mech && sat) {
        const all = mech.stateToOrbitalParameters(sat.orbitalState, state.centralBody);
        setElements((prev) => (prev ? { ...prev, trueAnomaly: all.trueAnomaly } : all));
      }
    } catch {}

    // Latitude/Longitude + ground track update
    try {
      const cb = state.centralBody;
      const sat = state.satellites[0];
      if (sat && cb) {
        const rx = sat.orbitalState.position.x - cb.position.x;
        const ry = sat.orbitalState.position.y - cb.position.y;
        const rz = sat.orbitalState.position.z - cb.position.z;
        const r = Math.hypot(rx, ry, rz) || 1;
        const latRad = Math.asin(rz / r);
        let lonRad = Math.atan2(ry, rx) - cb.currentRotation; // inertial → Earth-fixed
        // Normalize to (-π, π]
        lonRad = Math.atan2(Math.sin(lonRad), Math.cos(lonRad));

        setLatDeg(radToDeg(latRad));
        setLonDeg(radToDeg(lonRad));

        // Mercator track buffer (lon unwrapped)
        const arr = mercatorTrackRef.current;
        const prev = arr.length ? arr[arr.length - 1] : null;
        let lonUnwrapped = lonRad;
        if (prev) {
          const twoPi = 2 * Math.PI;
          const base = prev.ll.lonUnwrapped;
          const k = Math.round((base - lonUnwrapped) / twoPi);
          lonUnwrapped += k * twoPi; // closest to previous
        }
        arr.push({ ll: { lonUnwrapped, lat: latRad }, t: state.time });

        // Trim by sliding window (uses latest duration)
        const cutoff = state.time - trailDurationRef.current;
        while (arr.length && arr[0].t < cutoff) arr.shift();

        // Redraw Mercator trail + dot
        drawGroundTrack();
      }
    } catch {}

    animationFrameRef.current = requestAnimationFrame(animate);
  }, [drawGroundTrack]);

  // Start/stop RAF based on pause
  useEffect(() => {
    if (isPaused) {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
    } else {
      if (!animationFrameRef.current) {
        animationFrameRef.current = requestAnimationFrame(animate);
      }
    }
  }, [isPaused, animate]);

  // Mount/unmount
  useEffect(() => {
    initializeSimulation();
    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      renderingRef.current?.dispose();
    };
  }, [initializeSimulation]);

  // Keep simulation time rate in sync with the slider
  useEffect(() => {
    simulationRef.current?.setTimeScale(timeScale);
  }, [timeScale]);

  // Sync initial trail duration from rendering service once created
  useEffect(() => {
    if (renderingRef.current) {
      try {
        const current = (renderingRef.current as any).getTrailDurationSeconds?.();
        if (typeof current === 'number') setTrailDuration(current);
      } catch {}
    }
  }, []);

  // Keep Mercator trail in sync when the slider changes
  useEffect(() => {
    const arr = mercatorTrackRef.current;
    if (!arr) return;
    if (trailDuration <= 0) {
      mercatorTrackRef.current = [];
      drawGroundTrack();
      return;
    }
    if (arr.length) {
      const lastTime = arr[arr.length - 1].t;
      const cutoff = lastTime - trailDuration;
      while (mercatorTrackRef.current.length && mercatorTrackRef.current[0].t < cutoff)
        mercatorTrackRef.current.shift();
    }
    drawGroundTrack();
  }, [trailDuration, drawGroundTrack]);

  // Redraw ground track on resize
  useEffect(() => {
    const onResize = () => drawGroundTrack();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [drawGroundTrack]);

  // Keyboard controls for thrust directions
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysDownRef.current[e.key.toLowerCase()] = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysDownRef.current[e.key.toLowerCase()] = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // Per-frame thrust application using local orbital frame (r̂, t̂, ĥ)
  useEffect(() => {
    let raf: number | null = null;
    const applyThrust = () => {
      const sim = simulationRef.current;
      if (sim) {
        const { centralBody, satellites } = sim.getCurrentState();
        const sat = satellites[0];
        if (sat) {
          const rx = sat.orbitalState.position.x - centralBody.position.x;
          const ry = sat.orbitalState.position.y - centralBody.position.y;
          const rz = sat.orbitalState.position.z - centralBody.position.z;
          const rMag = Math.hypot(rx, ry, rz) || 1;
          const rHat = { x: rx / rMag, y: ry / rMag, z: rz / rMag };

          const vx = sat.orbitalState.velocity.x;
          const vy = sat.orbitalState.velocity.y;
          const vz = sat.orbitalState.velocity.z;

          // h = r × v (orbital angular momentum direction)
          const hx = ry * vz - rz * vy;
          const hy = rz * vx - rx * vz;
          const hz = rx * vy - ry * vx;
          const hMag = Math.hypot(hx, hy, hz) || 1;
          const hHat = { x: hx / hMag, y: hy / hMag, z: hz / hMag };

          // t̂ ≈ prograde from r̂ and ĥ
          const tx = hHat.y * rHat.z - hHat.z * rHat.y;
          const ty = hHat.z * rHat.x - hHat.x * rHat.z;
          const tz = hHat.x * rHat.y - hHat.y * rHat.x;
          const tMag = Math.hypot(tx, ty, tz) || 1;
          const tHat = { x: tx / tMag, y: ty / tMag, z: tz / tMag };

          // Exact prograde using velocity
          const vMag = Math.hypot(vx, vy, vz) || 0;
          const vHat = vMag > 0 ? { x: vx / vMag, y: vy / vMag, z: vz / vMag } : tHat;

          // Plane normal using requested method: n = v × r
          const nx_ = vy * rz - vz * ry;
          const ny_ = vz * rx - vx * rz;
          const nz_ = vx * ry - vy * rx;
          const nMag = Math.hypot(nx_, ny_, nz_) || 0;
          const nHat = nMag > 0 ? { x: nx_ / nMag, y: ny_ / nMag, z: nz_ / nMag } : hHat;

          // Right vector: right̂ = v̂ × n̂ (in-plane, orthogonal to velocity)
          const rx2 = vHat.y * nHat.z - vHat.z * nHat.y;
          const ry2 = vHat.z * nHat.x - vHat.x * nHat.z;
          const rz2 = vHat.x * nHat.y - vHat.y * nHat.x;
          const r2Mag = Math.hypot(rx2, ry2, rz2) || 1;
          const rightHat = { x: rx2 / r2Mag, y: ry2 / r2Mag, z: rz2 / r2Mag };

          const f = keysDownRef.current['w'] ? 1 : 0; // prograde
          const b = keysDownRef.current['s'] ? 1 : 0; // retrograde
          const left = keysDownRef.current['a'] ? 1 : 0; // left
          const right = keysDownRef.current['d'] ? 1 : 0; // right
          const nUp = keysDownRef.current['q'] ? 1 : 0; // normal +
          const nDn = keysDownRef.current['e'] ? 1 : 0; // normal -

          // Compose unnormalized acceleration from each pressed thruster
          let ax = 0,
            ay = 0,
            az = 0;
          if (f) {
            ax += vHat.x * thrustAccel;
            ay += vHat.y * thrustAccel;
            az += vHat.z * thrustAccel;
          }
          if (b) {
            ax -= vHat.x * thrustAccel;
            ay -= vHat.y * thrustAccel;
            az -= vHat.z * thrustAccel;
          }
          if (left) {
            ax += rightHat.x * thrustAccel;
            ay += rightHat.y * thrustAccel;
            az += rightHat.z * thrustAccel;
          }
          if (right) {
            ax -= rightHat.x * thrustAccel;
            ay -= rightHat.y * thrustAccel;
            az -= rightHat.z * thrustAccel;
          }
          if (nUp) {
            ax += hHat.x * thrustAccel;
            ay += hHat.y * thrustAccel;
            az += hHat.z * thrustAccel;
          }
          if (nDn) {
            ax -= hHat.x * thrustAccel;
            ay -= hHat.y * thrustAccel;
            az -= hHat.z * thrustAccel;
          }

          sim.setUserAcceleration({ x: ax, y: ay, z: az });

          // If any thruster is active, recompute and update all elements
          const isThrusting = f || b || left || right || nUp || nDn;
          if (isThrusting) {
            try {
              const mech = mechanicsRef.current;
              if (mech) {
                const all = mech.stateToOrbitalParameters(sat.orbitalState, centralBody);
                setElements(all);
              }
            } catch {}
          }

          // Send individual thruster directions to renderer for multiple exhaust cones
          const dirs: { x: number; y: number; z: number }[] = [];
          if (f) dirs.push({ x: vHat.x, y: vHat.y, z: vHat.z });
          if (b) dirs.push({ x: -vHat.x, y: -vHat.y, z: -vHat.z });
          if (left) dirs.push({ x: rightHat.x, y: rightHat.y, z: rightHat.z });
          if (right) dirs.push({ x: -rightHat.x, y: -rightHat.y, z: -rightHat.z });
          if (nUp) dirs.push({ x: hHat.x, y: hHat.y, z: hHat.z });
          if (nDn) dirs.push({ x: -hHat.x, y: -hHat.y, z: -hHat.z });
          try {
            (renderingRef.current as any)?.setThrusterDirections?.(dirs, thrustAccel);
          } catch {}
        }
      }
      raf = requestAnimationFrame(applyThrust);
    };
    raf = requestAnimationFrame(applyThrust);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [thrustAccel]);

  // -----------------------------
  // Controls
  // -----------------------------
  const handlePauseToggle = () => {
    const sim = simulationRef.current;
    if (!sim) return;
    const newPaused = !isPaused;
    sim.setPaused(newPaused);
    setIsPaused(newPaused);
  };

  // Exponential scaling for time rate slider (0 to 3)
  const timeScaleToSliderValue = (timeScale: number): number => {
    return Math.log10(timeScale);
  };

  const sliderValueToTimeScale = (sliderValue: number): number => {
    return Math.pow(10, sliderValue);
  };

  const handleTimeScaleChange = (sliderValue: number) => {
    const newTimeScale = sliderValueToTimeScale(sliderValue);
    simulationRef.current?.setTimeScale(newTimeScale);
    setTimeScale(newTimeScale);
  };

  const handleTrailDurationChange = (seconds: number) => {
    setTrailDuration(seconds);
    // forward to rendering service if available
    try {
      (renderingRef.current as any)?.setTrailDurationSeconds?.(seconds);
    } catch {}
  };

  const handleReset = () => {
    simulationRef.current?.reset();
    renderingRef.current?.reset();
    setSimulationTime(0);
    // Clear 2D mercator trail buffer and redraw
    mercatorTrackRef.current = [];
    try {
      drawGroundTrack();
    } catch {}
  };

  // Pretty time
  const formatTime = (totalSeconds: number) => {
    const sign = totalSeconds < 0 ? '-' : '';
    let s = Math.floor(Math.abs(totalSeconds));
    const days = Math.floor(s / 86_400);
    s %= 86_400;
    const hours = Math.floor(s / 3600);
    s %= 3600;
    const minutes = Math.floor(s / 60);
    const seconds = s % 60;
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${sign}${days}d:${pad(hours)}h:${pad(minutes)}m:${pad(seconds)}s`;
  };

  // -----------------------------
  // Render
  // -----------------------------
  return (
    <div className="w-full h-screen flex flex-col">
      {/* Revised Header: monospace, 5 columns */}
      <div className="bg-gray-600 text-white px-6 py-8 grid grid-cols-[auto_1rem_auto_0.5rem_minmax(360px,1fr)_auto] gap-8 items-start font-mono">
        {/* Col 1: Buttons stacked vertically */}
        <div className="flex flex-col gap-3 justify-self-start">
          <button
            onClick={handlePauseToggle}
            className="h-12 px-5 text-lg inline-flex items-center justify-center bg-blue-600 hover:bg-blue-700 rounded"
          >
            {isPaused ? 'Resume' : 'Pause'}
          </button>
          <button
            onClick={handleReset}
            className="h-12 px-5 text-lg inline-flex items-center justify-center bg-gray-600 hover:bg-gray-700 rounded"
          >
            Reset
          </button>
          <div className="text-sm text-gray-200 mt-1 leading-snug">
            <div><span className="font-semibold">Camera:</span> mouse</div>
            <div><span className="font-semibold">Thrust:</span> qweasd</div>
          </div>
        </div>

        {/* Col 2: Narrow spacer */}
        <div className="w-4" />

        {/* Col 3: Sliders stacked vertically, label left of slider */}
        <div className="flex flex-col gap-4 justify-self-center w-full max-w-xs ml-8">
          {/* Time Rate */}
          <label className="grid grid-cols-[auto,1fr] items-center gap-x-3 text-sm">
            <span className="whitespace-nowrap">Time Rate</span>
            <input
              type="range"
              min="-0.3"
              max="3"
              step="0.01"
              value={timeScaleToSliderValue(timeScale)}
              onChange={(e) => handleTimeScaleChange(parseFloat(e.target.value))}
              className="w-full mt-0.5"
            />
          </label>

          {/* Thrust Strength */}
          <label className="grid grid-cols-[auto,1fr] items-center gap-x-3 text-sm">
            <span className="whitespace-nowrap">Thrust</span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.002"
              value={thrustAccel}
              onChange={(e) => setThrustAccel(parseFloat(e.target.value))}
              className="w-full mt-0.5"
            />
          </label>

          {/* Trail Duration */}
          <label className="grid grid-cols-[auto,1fr] items-center gap-x-3 text-sm">
            <span className="whitespace-nowrap">Trail</span>
            <input
              type="range"
              min="0"
              max="86400"
              step="100"
              value={trailDuration}
              onChange={(e) => handleTrailDurationChange(parseInt(e.target.value))}
              className="w-full mt-0.5"
            />
          </label>
        </div>

        {/* Col 4: Narrow spacer between sliders and data */}
        <div className="w-2" />

        {/* Col 5: Data (Timer first) — no "Orbit Data" title */}
        <div className="justify-self-stretch text-base space-y-1">
          <div className="text-2xl font-semibold mb-1">{formatTime(simulationTime)}</div>
          <div>a (km): {fmtKm(elements?.semiMajorAxis)}</div>
          <div>e: {fmt(elements?.eccentricity, 4)}</div>
          <div>i (deg): {fmtDeg(elements?.inclination)}</div>
          <div>Ω (deg): {fmtDeg(elements?.longitudeOfAscendingNode)}</div>
          <div>ω (deg): {fmtDeg(elements?.argumentOfPeriapsis)}</div>
          <div>ν (deg): {fmtDeg(elements?.trueAnomaly)}</div>
          <div>Latitude (deg): {fmtNumDeg(latDeg)}</div>
          <div>Longitude (deg): {fmtNumDeg(lonDeg)}</div>
        </div>

        {/* Col 6: Mercator projection canvas */}
        <div className="justify-self-end bg-gray-900 rounded p-2 w-[420px]">
          <canvas ref={groundCanvasRef} className="w-full h-24" />
        </div>
      </div>

      {/* Three.js container (fills remaining space) */}
      <div ref={containerRef} className="flex-1 bg-black relative overflow-hidden" />
    </div>
  );
}

