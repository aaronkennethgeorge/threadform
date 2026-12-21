"use client";

import { useEffect, useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import { Color, Mesh, MeshStandardMaterial, type Object3D } from "three";

interface GarmentModelProps {
  /** URL of the GLB file to show. */
  url: string;
  /** Tint applied to materials named "Shell". */
  colourHex: string;
  /** Called once the model is mounted in the scene. */
  onReady: () => void;
}

/** Height of the sample garment's centre. The model is shifted down by this. */
const MODEL_VERTICAL_OFFSET = -0.94;

/**
 * Clone the loaded scene so materials can be edited per viewer instance,
 * and enable shadows.
 */
function cloneScene(scene: Object3D): Object3D {
  const clone = scene.clone(true);
  clone.traverse((child) => {
    if (!(child instanceof Mesh)) return;
    child.castShadow = true;
    child.receiveShadow = true;
    const source = Array.isArray(child.material) ? child.material : [child.material];
    const materials = source.map((material) => material.clone());
    child.material = Array.isArray(child.material) ? materials : (materials[0] ?? child.material);
  });
  return clone;
}

/**
 * Loads the garment GLB. If the file is missing or broken, the loader throws;
 * `GarmentViewer` catches that in an error boundary and shows a clear message.
 */
export function GarmentModel({ url, colourHex, onReady }: GarmentModelProps) {
  const { scene } = useGLTF(url);
  const model = useMemo(() => cloneScene(scene), [scene]);

  // Release the cloned materials when the model is replaced or unmounted.
  // Geometry is shared with the cached glTF scene, so it is not disposed here.
  useEffect(() => {
    return () => {
      model.traverse((child) => {
        if (!(child instanceof Mesh)) return;
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        for (const material of materials) material.dispose();
      });
    };
  }, [model]);

  // Tint the "Shell" material to the chosen colour option.
  useEffect(() => {
    const tint = new Color(colourHex);
    model.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (material instanceof MeshStandardMaterial && material.name === "Shell") {
          material.color.copy(tint);
          material.needsUpdate = true;
        }
      }
    });
  }, [model, colourHex]);

  useEffect(() => {
    onReady();
  }, [onReady]);

  return <primitive object={model} position={[0, MODEL_VERTICAL_OFFSET, 0]} />;
}
