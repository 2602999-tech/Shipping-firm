import { CargoPlaneViewport } from './components/CargoPlaneViewport';
import { AircraftSceneState } from './three/types';

const DEFAULT_SCENE_STATE: AircraftSceneState = {
  livery: 'storm-slate',
  gearDown: false,
  rampOpen: false,
  landingLights: true,
  enginePower: 1.0,
};

export default function App() {
  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#060a12]">
      <CargoPlaneViewport sceneState={DEFAULT_SCENE_STATE} />
    </main>
  );
}
