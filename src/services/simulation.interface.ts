import { CelestialBody, Satellite, SimulationConfig, Vector3D } from '@/types/orbital';
import { IOrbitalMechanicsService } from './orbital-mechanics.interface';

export interface ISimulationService {
  /**
   * Initialize the simulation with celestial bodies and satellites
   */
  initialize(
    centralBody: CelestialBody,
    satellites: Satellite[],
    config: SimulationConfig
  ): void;
  
  /**
   * Step the simulation forward by one time step
   */
  step(): void;
  
  /**
   * Get current simulation state
   */
  getCurrentState(): {
    centralBody: CelestialBody;
    satellites: Satellite[];
    time: number;
  };
  
  /**
   * Pause/resume simulation
   */
  setPaused(paused: boolean): void;
  
  /**
   * Set simulation speed multiplier
   */
  setTimeScale(timeScale: number): void;
  /** Set user thrust acceleration (inertial frame), in m/s^2 */
  setUserAcceleration(accel: Vector3D): void;
  
  /**
   * Reset simulation to initial state
   */
  reset(): void;
}
