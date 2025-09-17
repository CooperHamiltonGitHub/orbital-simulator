import { Vector3D, OrbitalState, CelestialBody, Satellite, OrbitalParameters } from '@/types/orbital';

export interface IOrbitalMechanicsService {
  /**
   * Calculate gravitational force between two bodies
   */
  calculateGravitationalForce(body1: CelestialBody, body2: CelestialBody): Vector3D;
  
  /**
   * Update orbital state using Keplerian 2-body dynamics
   */
  updateOrbitalState(
    satellite: Satellite,
    centralBody: CelestialBody,
    timeStep: number
  ): OrbitalState;
  
  /**
   * Convert orbital parameters to Cartesian state
   */
  orbitalParametersToState(
    params: OrbitalParameters,
    centralBody: CelestialBody
  ): OrbitalState;
  
  /**
   * Convert Cartesian state to orbital parameters
   */
  stateToOrbitalParameters(
    state: OrbitalState,
    centralBody: CelestialBody
  ): OrbitalParameters;
  
  /**
   * Calculate orbital period
   */
  calculateOrbitalPeriod(satellite: Satellite, centralBody: CelestialBody): number;
}
