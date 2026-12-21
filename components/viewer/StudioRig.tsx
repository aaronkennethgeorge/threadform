"use client";

import { useEffect, useRef, type ComponentRef } from "react";
import { useFrame } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Vector3 } from "three";
import { useStudioStore, type ViewAngle } from "@/lib/store";

type Controls = ComponentRef<typeof OrbitControls>;
type PresetAngle = Exclude<ViewAngle, "free">;

/** Camera positions for the preset views. The model is centred on the origin. */
export const VIEW_PRESETS: Record<PresetAngle, { position: readonly [number, number, number]; target: readonly [number, number, number] }> = {
  front: { position: [0, 0.14, 4.7], target: [0, 0.02, 0] },
  "three-quarter": { position: [3.05, 0.4, 3.4], target: [0, 0.02, 0] },
  side: { position: [4.7, 0.14, 0], target: [0, 0.02, 0] },
  back: { position: [0, 0.22, -4.7], target: [0, 0.02, 0] },
  detail: { position: [1.65, 0.6, 2.5], target: [0, 0.28, 0] },
};

export const INITIAL_CAMERA_POSITION: [number, number, number] = [0, 0.14, 4.7];
export const INITIAL_CAMERA_TARGET: [number, number, number] = [0, 0.02, 0];

const MIN_DISTANCE = 1.8;
const MAX_DISTANCE = 8;

interface CameraRigProps {
  interactive: boolean;
  reducedMotion: boolean;
}

/**
 * Connects OrbitControls to the shared studio store:
 *   - pointer / touch orbit, zoom (studio only) and damping
 *   - animated jumps to preset angles
 *   - zoom in / out requests from the control bar
 * When the visitor drags, the view becomes "free".
 */
function CameraRig({ interactive, reducedMotion }: CameraRigProps) {
  const controlsRef = useRef<Controls>(null);
  const viewNonce = useStudioStore((state) => state.viewNonce);
  const zoomNonce = useStudioStore((state) => state.zoomNonce);
  const autoRotate = useStudioStore((state) => state.autoRotate);

  const desiredPosition = useRef(new Vector3(...INITIAL_CAMERA_POSITION));
  const desiredTarget = useRef(new Vector3(...INITIAL_CAMERA_TARGET));
  const animating = useRef(false);
  const lastViewNonce = useRef(viewNonce);
  const lastZoomNonce = useRef(zoomNonce);

  const snapNow = () => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.object.position.copy(desiredPosition.current);
    controls.target.copy(desiredTarget.current);
    controls.update();
    animating.current = false;
  };

  // Preset angle or reset requested from the control bar.
  useEffect(() => {
    if (viewNonce === lastViewNonce.current) return;
    lastViewNonce.current = viewNonce;

    const { angle } = useStudioStore.getState();
    if (angle === "free") return;
    const preset = VIEW_PRESETS[angle];
    desiredPosition.current.set(...preset.position);
    desiredTarget.current.set(...preset.target);
    animating.current = true;
    if (reducedMotion) snapNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewNonce, reducedMotion]);

  // Zoom button pressed in the control bar.
  useEffect(() => {
    if (zoomNonce === lastZoomNonce.current) return;
    lastZoomNonce.current = zoomNonce;

    const controls = controlsRef.current;
    if (!controls) return;
    const { zoomDirection } = useStudioStore.getState();
    const offset = controls.object.position.clone().sub(controls.target);
    const distance = offset.length();
    const factor = zoomDirection === "in" ? 0.86 : 1.16;
    const nextDistance = Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, distance * factor));
    offset.setLength(nextDistance);
    desiredTarget.current.copy(controls.target);
    desiredPosition.current.copy(controls.target).add(offset);
    animating.current = true;
    if (reducedMotion) snapNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomNonce, reducedMotion]);

  useFrame((_, delta) => {
    if (!animating.current) return;
    const controls = controlsRef.current;
    if (!controls) return;

    const t = reducedMotion ? 1 : 1 - Math.exp(-7 * Math.min(delta, 0.05));
    controls.object.position.lerp(desiredPosition.current, t);
    controls.target.lerp(desiredTarget.current, t);

    const reachedPosition = controls.object.position.distanceTo(desiredPosition.current) < 0.012;
    const reachedTarget = controls.target.distanceTo(desiredTarget.current) < 0.012;
    if (reachedPosition && reachedTarget) {
      controls.object.position.copy(desiredPosition.current);
      controls.target.copy(desiredTarget.current);
      animating.current = false;
    }
    controls.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      target={[...INITIAL_CAMERA_TARGET]}
      enablePan={false}
      enableZoom={interactive}
      enableRotate
      enableDamping
      dampingFactor={0.08}
      rotateSpeed={0.7}
      zoomSpeed={0.7}
      autoRotate={autoRotate && !reducedMotion}
      autoRotateSpeed={0.85}
      minDistance={MIN_DISTANCE}
      maxDistance={MAX_DISTANCE}
      minPolarAngle={0.4}
      maxPolarAngle={Math.PI - 0.55}
      onStart={() => {
        animating.current = false;
        const store = useStudioStore.getState();
        if (store.angle !== "free") {
          store.setAngle("free");
          store.setAutoRotate(false);
        }
      }}
    />
  );
}

interface StudioRigProps {
  interactive: boolean;
  reducedMotion: boolean;
}

/**
 * Studio lighting, a neutral light-former environment, a soft contact shadow
 * and the camera rig. No external HDR file is downloaded.
 */
export function StudioRig({ interactive, reducedMotion }: StudioRigProps) {
  return (
    <>
      <ambientLight intensity={0.22} />
      <spotLight
        position={[3.4, 4.8, 3.8]}
        angle={0.5}
        penumbra={1}
        intensity={120}
        color="#fff3e0"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0005}
      />
      <spotLight position={[-4, 2.6, -2.8]} angle={0.7} penumbra={1} intensity={55} color="#dfe6ff" />
      <directionalLight position={[0, 2.5, 4]} intensity={0.65} color="#fff7ec" />

      <Environment resolution={256} frames={1} environmentIntensity={0.55}>
        <Lightformer form="rect" intensity={2.6} position={[0, 4, 2]} scale={[6, 4, 1]} color="#fff4e2" />
        <Lightformer
          form="rect"
          intensity={1.4}
          position={[-4, 1.5, 1]}
          rotation-y={Math.PI / 2}
          scale={[5, 5, 1]}
          color="#e8ecff"
        />
        <Lightformer
          form="rect"
          intensity={1.2}
          position={[4, 1.5, -1]}
          rotation-y={-Math.PI / 2}
          scale={[5, 5, 1]}
          color="#ffd9b0"
        />
        <Lightformer form="ring" intensity={1} position={[0, 2, -4]} scale={4} color="#ffffff" />
      </Environment>

      {/* Quiet floor marks: two thin rings that frame the garment. */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.872, 0]}>
        <ringGeometry args={[1.12, 1.135, 96]} />
        <meshBasicMaterial color="#ece7dd" transparent opacity={0.22} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.872, 0]}>
        <ringGeometry args={[1.62, 1.63, 96]} />
        <meshBasicMaterial color="#ece7dd" transparent opacity={0.08} />
      </mesh>

      <ContactShadows
        position={[0, -0.87, 0]}
        opacity={0.55}
        scale={5}
        blur={2.6}
        far={2.5}
        resolution={512}
        color="#000000"
      />

      <CameraRig interactive={interactive} reducedMotion={reducedMotion} />
    </>
  );
}
