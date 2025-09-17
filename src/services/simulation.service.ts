import { ISimulationService } from './simulation.interface';
import { IOrbitalMechanicsService } from './orbital-mechanics.interface';
import { CelestialBody, Satellite, SimulationConfig, Vector3D } from '@/types/orbital';

export class SimulationService implements ISimulationService {
  private centralBody: CelestialBody | null = null;
  private satellites: Satellite[] = [];
  private config: SimulationConfig | null = null;
  private time: number = 0;
  private paused: boolean = false;
  private timeScale: number = 1.0;
  private initialStates: { centralBody: CelestialBody; satellites: Satellite[] } | null = null;
  private userAcceleration: Vector3D = { x: 0, y: 0, z: 0 }; // m/s^2 applied in inertial frame

  constructor(private orbitalMechanicsService: IOrbitalMechanicsService) {}

  initialize(
    centralBody: CelestialBody,
    satellites: Satellite[],
    config: SimulationConfig
  ): void {
    this.centralBody = { ...centralBody };
    this.satellites = satellites.map(sat => ({ ...sat }));
    this.config = config;
    this.time = 0;
    
    // Store initial states for reset functionality
    this.initialStates = {
      centralBody: { ...centralBody },
      satellites: satellites.map(sat => ({ ...sat }))
    };
  }

  step(): void {
    if (this.paused || !this.centralBody || !this.config) return;

    const deltaTime = this.config.timeStep * this.timeScale;
    this.time += deltaTime;

    // Update Earth rotation
    if (this.centralBody.rotationPeriod > 0) {
      const rotationRate = (2 * Math.PI) / this.centralBody.rotationPeriod;
      this.centralBody.currentRotation += rotationRate * deltaTime;
      
      // Keep rotation angle between 0 and 2π
      this.centralBody.currentRotation = this.centralBody.currentRotation % (2 * Math.PI);
    }

    // Update satellite positions (unforced Keplerian propagation)
    this.satellites = this.satellites.map(satellite => {
      const newOrbitalState = this.orbitalMechanicsService.updateOrbitalState(
        satellite,
        this.centralBody!,
        deltaTime
      );

      // Apply user thrust acceleration as a velocity change over this step
      const dvx = this.userAcceleration.x * deltaTime;
      const dvy = this.userAcceleration.y * deltaTime;
      const dvz = this.userAcceleration.z * deltaTime;
      const boostedState = {
        ...newOrbitalState,
        velocity: {
          x: newOrbitalState.velocity.x + dvx,
          y: newOrbitalState.velocity.y + dvy,
          z: newOrbitalState.velocity.z + dvz,
        }
      };

      return {
        ...satellite,
        orbitalState: boostedState
      };
    });
  }

  getCurrentState(): { centralBody: CelestialBody; satellites: Satellite[]; time: number } {
    if (!this.centralBody) {
      throw new Error('Simulation not initialized');
    }
    
    return {
      centralBody: this.centralBody,
      satellites: this.satellites,
      time: this.time
    };
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setTimeScale(timeScale: number): void {
    // Clamp time scale to reasonable bounds to prevent simulation instability
    // Too small: simulation becomes too slow, too large: numerical errors
    this.timeScale = Math.max(0.01, Math.min(1000.0, timeScale));
  }

  setUserAcceleration(accel: Vector3D): void {
    // Limit to a safe magnitude to avoid numerical instability
    const maxAccel = 100; // m/s^2 hard cap
    const mag = Math.hypot(accel.x, accel.y, accel.z);
    if (mag > maxAccel) {
      const s = maxAccel / mag;
      this.userAcceleration = { x: accel.x * s, y: accel.y * s, z: accel.z * s };
    } else {
      this.userAcceleration = accel;
    }
  }

  reset(): void {
    if (!this.initialStates) return;
    
    this.centralBody = { ...this.initialStates.centralBody };
    this.satellites = this.initialStates.satellites.map(sat => ({ ...sat }));
    this.time = 0;
    this.userAcceleration = { x: 0, y: 0, z: 0 };
  }
}
