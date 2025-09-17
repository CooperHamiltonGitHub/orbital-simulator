# Orbital Simulator

A TypeScript Next.js application that renders a rotating Earth and orbiting satellite using Keplerian 2-body dynamics. Built with clean architecture principles for easy extensibility and higher-fidelity model integration.

## Features

- **3D Visualization**: Real-time 3D rendering using Three.js
- **Keplerian Orbital Mechanics**: Accurate 2-body orbital dynamics
- **Earth Rotation**: Realistic Earth rotation simulation
- **Interactive Controls**: Pause/resume, time scale adjustment, and reset functionality
- **Clean Architecture**: Separation of concerns for easy model swapping

## Architecture

The application follows clean architecture principles with clear separation of concerns:

### Domain Layer (`src/types/`)
- **`orbital.ts`**: Core domain models and interfaces for celestial bodies, satellites, and orbital states

### Service Layer (`src/services/`)
- **`orbital-mechanics.interface.ts`**: Abstract interface for orbital calculations
- **`keplerian-orbital-mechanics.service.ts`**: Keplerian 2-body implementation
- **`simulation.interface.ts`**: Abstract interface for simulation management
- **`simulation.service.ts`**: Main simulation orchestration service
- **`rendering.interface.ts`**: Abstract interface for 3D visualization
- **`three-rendering.service.ts`**: Three.js rendering implementation

### Presentation Layer (`src/components/`)
- **`OrbitalSimulation.tsx`**: Main React component orchestrating the simulation

## Getting Started

### Prerequisites
- Node.js 18+ 
- npm or yarn

### Installation

1. Clone the repository:
```bash
git clone <repository-url>
cd orbital-simulator
```

2. Install dependencies:
```bash
npm install
```

3. Run the development server:
```bash
npm run dev
```

4. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Usage

### Controls
- **Pause/Resume**: Click the pause button to stop/start the simulation
- **Time Scale**: Adjust the simulation speed using the slider (0.1x to 10x)
- **Reset**: Click reset to return to the initial simulation state

### Simulation Parameters

The simulation includes:
- **Earth**: Rotating blue sphere with realistic rotation period (24 hours)
- **Satellite**: Red cube in low Earth orbit
- **Time Step**: 100 seconds per simulation step
- **Gravitational Constant**: Standard G = 6.67430e-11 m³/kg/s²

## Extending the System

### Adding Higher-Fidelity Models

To replace the Keplerian model with more sophisticated orbital mechanics:

1. Implement the `IOrbitalMechanicsService` interface
2. Create a new service class (e.g., `PerturbedOrbitalMechanicsService`)
3. Update the simulation component to use the new service

Example:
```typescript
// In OrbitalSimulation.tsx
const orbitalMechanics = new PerturbedOrbitalMechanicsService(); // Instead of Keplerian
```

### Adding New Celestial Bodies

1. Extend the `CelestialBody` interface if needed
2. Create new body instances in the simulation initialization
3. Update the rendering service to handle new body types

### Custom Rendering

To use a different 3D engine:

1. Implement the `IRenderingService` interface
2. Create a new rendering service (e.g., `BabylonRenderingService`)
3. Update the simulation component to use the new renderer

## Technical Details

### Physics Implementation
- **Keplerian Orbits**: Uses analytical solutions for 2-body problems
- **Earth Rotation**: Angular velocity-based rotation with proper period
- **Time Integration**: Fixed time step integration with configurable scaling

### 3D Rendering
- **Three.js**: WebGL-based 3D graphics
- **Lighting**: Ambient and directional lighting with shadows
- **Performance**: Optimized render loop with proper cleanup

### State Management
- **React Hooks**: Uses `useRef` and `useState` for component state
- **Service Pattern**: Business logic encapsulated in service classes
- **Cleanup**: Proper resource disposal and memory management

## Performance Considerations

- The simulation uses `requestAnimationFrame` for smooth 60fps rendering
- Three.js objects are properly disposed to prevent memory leaks
- Time scaling allows for faster simulation without affecting visual smoothness

## Future Enhancements

- **Higher-Fidelity Models**: J2 perturbations, solar radiation pressure, drag
- **Multiple Satellites**: Support for satellite constellations
- **Real Data**: Integration with TLE data for real satellite orbits
- **Camera Controls**: Interactive 3D camera manipulation
- **Trajectory Visualization**: Orbital path visualization
- **Performance Metrics**: FPS and simulation accuracy monitoring

## Contributing

1. Fork the repository
2. Create a feature branch
3. Implement your changes following the existing architecture
4. Add tests for new functionality
5. Submit a pull request

## License

This project is licensed under the MIT License - see the LICENSE file for details.
