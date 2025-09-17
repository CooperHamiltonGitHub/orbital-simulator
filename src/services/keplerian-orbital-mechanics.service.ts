import { IOrbitalMechanicsService } from './orbital-mechanics.interface';
import { Vector3D, OrbitalState, CelestialBody, Satellite, OrbitalParameters } from '@/types/orbital';

export class KeplerianOrbitalMechanicsService implements IOrbitalMechanicsService {
  private readonly G = 6.67430e-11; // m^3 kg^-1 s^-2 (SI)

  calculateGravitationalForce(body1: CelestialBody, body2: CelestialBody): Vector3D {
    const dx = body2.position.x - body1.position.x;
    const dy = body2.position.y - body1.position.y;
    const dz = body2.position.z - body1.position.z;
    
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const distanceCubed = distance * distance * distance;
    
    if (distanceCubed === 0) return { x: 0, y: 0, z: 0 };
    
    const forceMagnitude = (this.G * body1.mass * body2.mass) / distanceCubed;
    
    return {
      x: forceMagnitude * dx,
      y: forceMagnitude * dy,
      z: forceMagnitude * dz
    };
  }

  updateOrbitalState(
    satellite: Satellite,
    centralBody: CelestialBody,
    timeStep: number
  ): OrbitalState {
    // For Keplerian orbits, we use analytical solutions where valid.
    const currentState = satellite.orbitalState;
    const params = this.stateToOrbitalParameters(currentState, centralBody);

    // Calculate orbital period and mean motion (not defined for hyperbolic/escape)
    const orbitalPeriod = this.calculateOrbitalPeriod(satellite, centralBody);
    const isPeriodValid = Number.isFinite(orbitalPeriod) && orbitalPeriod > 0;

    // If orbit is invalid for Keplerian propagation (e >= 1, a <= 0, or bad period),
    // fall back to a stable Newtonian integrator to avoid NaNs/undefined states.
    if (!isPeriodValid || !Number.isFinite(params.semiMajorAxis) || params.semiMajorAxis <= 0 || (Number.isFinite(params.eccentricity) && params.eccentricity >= 1)) {
      return this.integrateNewtonianFallback(currentState, centralBody, timeStep);
    }

    const meanMotion = (2 * Math.PI) / orbitalPeriod; // radians per second

    // Clamp time step to prevent numerical instability
    // Loosened for higher time rates - allow up to half orbital period
    const maxTimeStep = orbitalPeriod / 2;
    const clampedTimeStep = Math.min(timeStep, maxTimeStep);

    // For elliptical orbits, we need to use Kepler's equation to properly advance time
    const e = params.eccentricity;

    // Calculate current mean anomaly with a robust formula
    const currentMeanAnomaly = this.trueAnomalyToMeanAnomaly(params.trueAnomaly, e);

    // Advance mean anomaly by mean motion * time
    let newMeanAnomaly = currentMeanAnomaly + meanMotion * clampedTimeStep;
    newMeanAnomaly = this.normalizeAngle(newMeanAnomaly);

    // Convert back to true anomaly using Kepler's equation
    const newTrueAnomaly = this.meanAnomalyToTrueAnomaly(newMeanAnomaly, e);

    params.trueAnomaly = this.normalizeAngle(newTrueAnomaly);

    // Convert back to Cartesian coordinates
    return this.orbitalParametersToState(params, centralBody);
  }

  // Fallback integrator for high-energy or invalid Keplerian regimes (e >= 1, a <= 0, etc.)
  // Semi-implicit (symplectic) Euler for stability: v_{t+dt} = v_t + a*dt; x_{t+dt} = x_t + v_{t+dt}*dt
  private integrateNewtonianFallback(current: OrbitalState, centralBody: CelestialBody, timeStep: number): OrbitalState {
    const rx = current.position.x - centralBody.position.x;
    const ry = current.position.y - centralBody.position.y;
    const rz = current.position.z - centralBody.position.z;
    let r = Math.hypot(rx, ry, rz);
    if (!Number.isFinite(r) || r <= 0) {
      // If invalid radius, return current to avoid corrupting state
      return current;
    }

    const mu = this.G * centralBody.mass;
    const invR3 = 1 / (r * r * r);
    const ax = -mu * rx * invR3;
    const ay = -mu * ry * invR3;
    const az = -mu * rz * invR3;

    // Update velocity (gravitational only; user thrust is applied separately in SimulationService)
    const vx = current.velocity.x + ax * timeStep;
    const vy = current.velocity.y + ay * timeStep;
    const vz = current.velocity.z + az * timeStep;

    // Update position using the updated velocity
    const x = current.position.x + vx * timeStep;
    const y = current.position.y + vy * timeStep;
    const z = current.position.z + vz * timeStep;

    return {
      position: { x, y, z },
      velocity: { x: vx, y: vy, z: vz },
      timestamp: Date.now(),
    };
  }

  orbitalParametersToState(
    params: OrbitalParameters,
    centralBody: CelestialBody
  ): OrbitalState {
    // Convert Keplerian elements to Cartesian coordinates
    const a = params.semiMajorAxis;
    const e = params.eccentricity;
    const i = params.inclination;
    const Ω = params.longitudeOfAscendingNode;
    const ω = params.argumentOfPeriapsis;
    const ν = params.trueAnomaly;
    
    // Calculate position in orbital plane
    const r = a * (1 - e * e) / (1 + e * Math.cos(ν));
    const xOrbital = r * Math.cos(ν);
    const yOrbital = r * Math.sin(ν);
    
    // Apply rotations to get to inertial frame
    // 1. Rotate by argument of periapsis (ω)
    const x1 = xOrbital * Math.cos(ω) - yOrbital * Math.sin(ω);
    const y1 = xOrbital * Math.sin(ω) + yOrbital * Math.cos(ω);
    const z1 = 0;
    
    // 2. Rotate by inclination (i)
    const x2 = x1;
    const y2 = y1 * Math.cos(i) - z1 * Math.sin(i);
    const z2 = y1 * Math.sin(i) + z1 * Math.cos(i);
    
    // 3. Rotate by longitude of ascending node (Ω)
    const x = x2 * Math.cos(Ω) - y2 * Math.sin(Ω);
    const y = x2 * Math.sin(Ω) + y2 * Math.cos(Ω);
    const z = z2;
    
    // Add central body position
    const position: Vector3D = {
      x: centralBody.position.x + x,
      y: centralBody.position.y + y,
      z: centralBody.position.z + z
    };
    
    // Calculate velocity using orbital mechanics
    const μ = this.G * centralBody.mass; // Standard gravitational parameter
    const p = a * (1 - e * e); // Semi-latus rectum
    
    // Velocity in orbital plane
    const vOrbitalX = -Math.sqrt(μ / p) * Math.sin(ν);
    const vOrbitalY = Math.sqrt(μ / p) * (e + Math.cos(ν));
    
    // Apply the same rotations to velocity
    // 1. Rotate by argument of periapsis (ω)
    const v1x = vOrbitalX * Math.cos(ω) - vOrbitalY * Math.sin(ω);
    const v1y = vOrbitalX * Math.sin(ω) + vOrbitalY * Math.cos(ω);
    const v1z = 0;
    
    // 2. Rotate by inclination (i)
    const v2x = v1x;
    const v2y = v1y * Math.cos(i) - v1z * Math.sin(i);
    const v2z = v1y * Math.sin(i) + v1z * Math.cos(i);
    
    // 3. Rotate by longitude of ascending node (Ω)
    const velocity: Vector3D = {
      x: v2x * Math.cos(Ω) - v2y * Math.sin(Ω),
      y: v2x * Math.sin(Ω) + v2y * Math.cos(Ω),
      z: v2z
    };
    
    return {
      position,
      velocity,
      timestamp: Date.now()
    };
  }

  stateToOrbitalParameters(
    state: OrbitalState,
    centralBody: CelestialBody
  ): OrbitalParameters {
    // Convert Cartesian coordinates to Keplerian elements
    const rx = state.position.x - centralBody.position.x;
    const ry = state.position.y - centralBody.position.y;
    const rz = state.position.z - centralBody.position.z;
    const vx = state.velocity.x;
    const vy = state.velocity.y;
    const vz = state.velocity.z;

    const rVec = { x: rx, y: ry, z: rz };
    const vVec = { x: vx, y: vy, z: vz };

    const r = Math.hypot(rx, ry, rz);
    const v2 = vx * vx + vy * vy + vz * vz;

    const μ = this.G * centralBody.mass;

    // Specific angular momentum h = r x v
    const hx = ry * vz - rz * vy;
    const hy = rz * vx - rx * vz;
    const hz = rx * vy - ry * vx;
    const h = Math.hypot(hx, hy, hz);

    // Node vector n = k x h = (-hy, hx, 0)
    const nx = -hy;
    const ny = hx;
    const n = Math.hypot(nx, ny);

    // Eccentricity vector e = (v x h)/μ - r̂
    const cx = vy * hz - vz * hy; // v x h
    const cy = vz * hx - vx * hz;
    const cz = vx * hy - vy * hx;
    const ex = cx / μ - rx / r;
    const ey = cy / μ - ry / r;
    const ez = cz / μ - rz / r;
    const eVecMag = Math.hypot(ex, ey, ez);

    // Semi-major axis a = 1 / (2/r - v^2/μ)
    const energyTerm = 2 / r - v2 / μ;
    const a = 1 / energyTerm;

    // Inclination
    const i = Math.acos(Math.min(1, Math.max(-1, hz / h)));

    // Longitude of ascending node Ω
    const Ω = n > 1e-12 ? Math.atan2(ny, nx) : 0;

    // Unit vectors
    const hHat = { x: hx / h, y: hy / h, z: hz / h };
    const eHat = eVecMag > 1e-12 ? { x: ex / eVecMag, y: ey / eVecMag, z: ez / eVecMag } : { x: 1, y: 0, z: 0 };
    const nHat = n > 1e-12 ? { x: nx / n, y: ny / n, z: 0 } : { x: 1, y: 0, z: 0 };
    const rHat = { x: rx / r, y: ry / r, z: rz / r };

    // Argument of periapsis ω
    let ω = 0;
    if (eVecMag > 1e-8 && n > 1e-8) {
      const kCrossN = { x: 0 * nHat.z - 1 * nHat.y, y: 1 * nHat.x - 0 * nHat.z, z: 0 }; // k x nHat = ( -n_y, n_x, 0 ) but we use cross(hat) below
      // Use general formulation: cosω = n̂·ê, sinω = (ĥ×n̂)·ê
      const cosw = nHat.x * eHat.x + nHat.y * eHat.y + 0 * eHat.z;
      const crossHxN = { x: hHat.y * nHat.z - hHat.z * nHat.y, y: hHat.z * nHat.x - hHat.x * nHat.z, z: hHat.x * nHat.y - hHat.y * nHat.x };
      const sinw = crossHxN.x * eHat.x + crossHxN.y * eHat.y + crossHxN.z * eHat.z;
      ω = Math.atan2(sinw, cosw);
    } else if (eVecMag > 1e-8) {
      // Equatorial but eccentric: measure from x-axis in plane
      ω = Math.atan2(eHat.y, eHat.x);
    } else {
      ω = 0;
    }

    // True anomaly ν via cosν = ê·r̂, sinν = (ĥ×ê)·r̂
    const hxE = { x: hHat.y * eHat.z - hHat.z * eHat.y, y: hHat.z * eHat.x - hHat.x * eHat.z, z: hHat.x * eHat.y - hHat.y * eHat.x };
    const cosν = eVecMag > 1e-12 ? (eHat.x * rHat.x + eHat.y * rHat.y + eHat.z * rHat.z) : (n > 1e-12 ? (nHat.x * rHat.x + nHat.y * rHat.y) : rHat.x);
    const sinν = hxE.x * rHat.x + hxE.y * rHat.y + hxE.z * rHat.z;
    const ν = Math.atan2(sinν, cosν);

    return {
      semiMajorAxis: a,
      eccentricity: eVecMag,
      inclination: i,
      longitudeOfAscendingNode: this.normalizeAngle(Ω),
      argumentOfPeriapsis: this.normalizeAngle(ω),
      trueAnomaly: this.normalizeAngle(ν)
    };
  }

  calculateOrbitalPeriod(satellite: Satellite, centralBody: CelestialBody): number {
    const a = this.stateToOrbitalParameters(satellite.orbitalState, centralBody).semiMajorAxis;
    // T = 2π * sqrt(a³ / (G * M))
    return 2 * Math.PI * Math.sqrt((a * a * a) / (this.G * centralBody.mass));
  }

  // Helper method to create initial orbital state from Keplerian elements
  createInitialStateFromElements(
    params: OrbitalParameters,
    centralBody: CelestialBody
  ): OrbitalState {
    return this.orbitalParametersToState(params, centralBody);
  }

  // Helper method to convert true anomaly to mean anomaly
  private trueAnomalyToMeanAnomaly(trueAnomaly: number, eccentricity: number): number {
    const e = Math.max(0, Math.min(0.9999999999, eccentricity));
    const cosν = Math.cos(trueAnomaly);
    const sinν = Math.sin(trueAnomaly);
    const E = Math.atan2(Math.sqrt(1 - e * e) * sinν, e + cosν);
    const M = E - e * Math.sin(E);
    return this.normalizeAngle(M);
  }

  // Helper method to convert mean anomaly to true anomaly using Newton's method
  private meanAnomalyToTrueAnomaly(meanAnomaly: number, eccentricity: number): number {
    const e = Math.max(0, Math.min(0.9999999999, eccentricity));
    let M = this.normalizeAngle(meanAnomaly);

    // Initial guess
    let E = e < 0.8 ? M : Math.PI;
    const tolerance = 1e-10;
    const maxIterations = 15;

    for (let i = 0; i < maxIterations; i++) {
      const f = E - e * Math.sin(E) - M;
      const fPrime = 1 - e * Math.cos(E);
      const deltaE = -f / fPrime;
      E += deltaE;
      if (Math.abs(deltaE) < tolerance) break;
    }

    // Convert eccentric anomaly to true anomaly
    const cosTrue = (Math.cos(E) - e) / (1 - e * Math.cos(E));
    const sinTrue = (Math.sqrt(1 - e * e) * Math.sin(E)) / (1 - e * Math.cos(E));
    return Math.atan2(sinTrue, cosTrue);
  }

  private normalizeAngle(angle: number): number {
    let a = angle % (2 * Math.PI);
    if (a < 0) a += 2 * Math.PI;
    return a;
  }
}
