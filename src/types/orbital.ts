export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface OrbitalState {
  position: Vector3D;
  velocity: Vector3D;
  timestamp: number;
}

export interface CelestialBody {
  id: string;
  name: string;
  mass: number;
  radius: number;
  position: Vector3D;
  velocity: Vector3D;
  rotationPeriod: number; // in seconds
  currentRotation: number; // current rotation angle in radians
}

export interface Satellite {
  id: string;
  name: string;
  mass: number;
  orbitalState: OrbitalState;
  size: number; // visual size for rendering
}

export interface OrbitalParameters {
  semiMajorAxis: number;
  eccentricity: number;
  inclination: number;
  longitudeOfAscendingNode: number;
  argumentOfPeriapsis: number;
  trueAnomaly: number;
}

export interface SimulationConfig {
  timeStep: number; // seconds per simulation step
  gravitationalConstant: number;
  maxIterations: number;
}
