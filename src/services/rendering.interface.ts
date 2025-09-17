import { CelestialBody, Satellite, Vector3D } from '@/types/orbital';

export interface IRenderingService {
  /**
   * Initialize the 3D scene
   */
  initialize(container: HTMLElement): void;
  
  /**
   * Update the scene with current simulation state
   */
  updateScene(centralBody: CelestialBody, satellites: Satellite[], simulationTimeSeconds: number): void;
  
  /**
   * Start the render loop
   */
  startRenderLoop(): void;
  
  /**
   * Stop the render loop
   */
  stopRenderLoop(): void;
  
  /**
   * Set camera position and orientation
   */
  setCameraPosition(x: number, y: number, z: number): void;
  
  /**
   * Set camera target (what the camera looks at)
   */
  setCameraTarget(x: number, y: number, z: number): void;
  
  /**
   * Clean up resources
   */
  dispose(): void;
  
  /**
   * Clear all trail lines
   */
  clearTrails(): void;
  /**
   * Reset the scene to initial state
   */
  reset(): void;
}
