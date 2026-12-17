import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { ColorId } from '../engine/types';
import { assetLibrary } from './AssetLibrary';
import { setupStudioLighting } from './EnvironmentBuilder';
import { CANDY_PALETTE } from './palette3d';

type CameraPreset = 'hero' | 'cars' | 'cars_side' | 'units';

/**
 * Dedicated Component-Isolated Asset Preview & Evaluation Environment (`/?preview=assets`).
 * Uses the EXACT gameplay renderer (`NoToneMapping` + `setupStudioLighting`) so isolated
 * Car, Bus, and Unit renders match live gameplay 1-to-1 for side-by-side reference evaluation.
 */
export const AssetPreviewScene: React.FC = () => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [preset, setPreset] = useState<CameraPreset>('hero');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [stats, setStats] = useState<{ calls: number; triangles: number }>({ calls: 0, triangles: 0 });
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  useEffect(() => {
    const cam = cameraRef.current;
    if (!cam) return;
    if (preset === 'hero') {
      cam.fov = 32;
      cam.position.set(0.0, 7.2, 11.2);
      cam.lookAt(0.0, 0.35, 0.2);
    } else if (preset === 'cars') {
      // Exact ~50.5° gameplay camera pitch over the separated car/bus lot cluster!
      cam.fov = 30;
      cam.position.set(-14.0, 8.8, 7.2);
      cam.lookAt(-14.0, 0.25, -0.45);
    } else if (preset === 'cars_side') {
      // Crisp 3/4 macro closeup of isolated Car, Bus, and Mystery Bus!
      cam.fov = 26;
      cam.position.set(-16.1, 2.35, 5.2);
      cam.lookAt(-13.8, 0.42, 0.75);
    } else {
      // Gameplay-angle + close-up over the isolated Units / Passengers crowd stage!
      cam.fov = 29;
      cam.position.set(14.0, 5.1, 4.4);
      cam.lookAt(14.0, 0.28, -0.15);
    }
    cam.updateProjectionMatrix();
  }, [preset]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let disposed = false;
    let rafId = 0;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xcfd8e6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    el.appendChild(renderer.domElement);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.14;

    const camera = new THREE.PerspectiveCamera(32, 1, 0.5, 90);
    camera.position.set(0.0, 7.2, 11.2);
    camera.lookAt(0.0, 0.35, 0.2);
    cameraRef.current = camera;

    setupStudioLighting(scene);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(64, 32),
      new THREE.MeshStandardMaterial({ color: 0xd0daea, roughness: 0.92, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const resize = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    assetLibrary
      .preloadAll()
      .then(() => {
        if (disposed) return;

        // ============================================================
        // STAGE 1 (Center, x ~ 0): Spaced Hero Lineup of All Assets
        // ============================================================
        const heroVehicles: Array<{
          kind: 'car' | 'van' | 'bus';
          color: ColorId;
          mystery?: boolean;
          x: number;
          z: number;
          yaw: number;
        }> = [
          { kind: 'car', color: 'blue', x: -3.6, z: -1.2, yaw: -2.45 },
          { kind: 'car', color: 'yellow', x: -1.8, z: -1.2, yaw: 2.35 },
          { kind: 'bus', color: 'red', mystery: true, x: 0.3, z: -1.2, yaw: -2.45 },
          { kind: 'bus', color: 'cyan', x: 2.8, z: -1.2, yaw: -2.45 },
        ];
        for (const item of heroVehicles) {
          const v = assetLibrary.createVehicleInstance({
            id: `hero-${item.kind}-${item.color}`,
            kind: item.kind,
            color: item.color,
            mysteryHidden: Boolean(item.mystery),
            showArrow: true,
            directionYaw: item.yaw,
          });
          v.position.set(item.x, 0, item.z);
          v.rotation.y = item.yaw;
          scene.add(v);
        }

        const garage = assetLibrary.createGarageInstance('S', 2, 1.0);
        garage.position.set(-0.9, 0, 1.4);
        scene.add(garage);
        const wall = assetLibrary.createWallInstance(1.0);
        wall.position.set(0.55, 0, 1.4);
        scene.add(wall);
        const planter = assetLibrary.createPlanterInstance();
        planter.position.set(1.85, 0, 1.4);
        scene.add(planter);
        const lamp = assetLibrary.createStreetlampInstance(false);
        lamp.position.set(3.1, 0, 1.4);
        scene.add(lamp);

        // ============================================================
        // STAGE 2 (Left, x ~ -14): Isolated Cars & Buses Component Eval
        // Matches gameplay orientations (N, S, E, W, diagonal) & macro 3/4!
        // ============================================================
        const carStageItems: Array<{
          kind: 'car' | 'bus';
          color: ColorId;
          mystery?: boolean;
          x: number;
          z: number;
          yaw: number;
          scale?: number;
        }> = [
          // Front row (macro closeup targets for `cars_side` — cleanly spaced!)
          { kind: 'car', color: 'yellow', x: -15.4, z: 1.0, yaw: -2.35, scale: 0.78 },
          { kind: 'bus', color: 'red', x: -13.5, z: 0.7, yaw: -2.35, scale: 0.78 },
          { kind: 'bus', color: 'cyan', mystery: true, x: -11.4, z: 0.4, yaw: -2.35, scale: 0.78 },
          // Gameplay orthogonal lot cluster behind them (for `cars`)
          { kind: 'car', color: 'green', x: -15.6, z: -0.95, yaw: Math.PI / 2, scale: 0.68 },
          { kind: 'car', color: 'pink', x: -14.1, z: -0.95, yaw: -Math.PI / 2, scale: 0.68 },
          { kind: 'car', color: 'blue', x: -12.7, z: -0.95, yaw: 0, scale: 0.68 },
          { kind: 'car', color: 'orange', x: -11.7, z: -0.95, yaw: Math.PI, scale: 0.68 },
          { kind: 'bus', color: 'purple', x: -15.1, z: -2.15, yaw: Math.PI / 2, scale: 0.68 },
          { kind: 'bus', color: 'cyan', x: -12.6, z: -2.15, yaw: -Math.PI / 2, scale: 0.68 },
          { kind: 'bus', color: 'blue', x: -16.4, z: -0.7, yaw: 0, scale: 0.68 },
          { kind: 'bus', color: 'yellow', x: -10.8, z: -1.2, yaw: Math.PI, scale: 0.68 },
        ];
        for (const item of carStageItems) {
          const v = assetLibrary.createVehicleInstance({
            id: `carstage-${item.kind}-${item.color}-${item.x}`,
            kind: item.kind,
            color: item.color,
            mysteryHidden: Boolean(item.mystery),
            showArrow: true,
            directionYaw: item.yaw,
          });
          v.position.set(item.x, 0, item.z);
          v.rotation.y = item.yaw;
          const s = item.scale ?? 0.68;
          v.scale.setScalar(s);
          scene.add(v);
        }

        // ============================================================
        // STAGE 3 (Right, x ~ +14.0): Isolated Units / Passengers Eval
        // Uses EXACT InstancedMesh + createPassengerMaterial() (with vertex AO!)
        // on a dark asphalt track pad + slate apron strip for 1:1 ref comparison!
        // ============================================================
        const trackPad = new THREE.Mesh(
          new THREE.BoxGeometry(4.6, 0.08, 2.2),
          new THREE.MeshStandardMaterial({ color: 0x677288, roughness: 0.88 }),
        );
        trackPad.position.set(14.0, 0.04, -0.75);
        trackPad.receiveShadow = true;
        scene.add(trackPad);

        const apronPad = new THREE.Mesh(
          new THREE.BoxGeometry(4.6, 0.08, 1.5),
          new THREE.MeshStandardMaterial({ color: 0x7c8299, roughness: 0.85 }),
        );
        apronPad.position.set(14.0, 0.04, 1.15);
        apronPad.receiveShadow = true;
        scene.add(apronPad);

        const pawnGeo = assetLibrary.getPassengerGeometry();
        const pawnMat = assetLibrary.createPassengerMaterial();
        const inst = new THREE.InstancedMesh(pawnGeo, pawnMat, 64);
        inst.castShadow = true;
        inst.receiveShadow = false;
        const dummy = new THREE.Object3D();
        const col = new THREE.Color();
        let idx = 0;

        // Hero row 4 figurines at x = -3.4..-2.0, z = 1.4
        const heroColors: ColorId[] = ['pink', 'cyan', 'orange', 'purple'];
        heroColors.forEach((c, i) => {
          dummy.position.set(-3.4 + i * 0.44, 0.02, 1.45);
          dummy.rotation.set(0, 0.25, 0);
          dummy.scale.setScalar(1.06);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
          col.setHex(CANDY_PALETTE[c].num);
          inst.setColorAt(idx, col);
          idx++;
        });

        // Tight 4-wide x 10-row packed crowd block on dark track pad (exact 0.36 x 0.375 spacing!)
        const squadColors: ColorId[] = ['pink', 'pink', 'cyan', 'cyan', 'yellow', 'yellow', 'green', 'green', 'red', 'red', 'blue', 'blue'];
        for (let r = 0; r < 10; r++) {
          const c = squadColors[r % squadColors.length];
          col.setHex(CANDY_PALETTE[c].num);
          for (let lane = 0; lane < 4; lane++) {
            const x = 12.25 + r * 0.385;
            const z = -1.29 + lane * 0.36;
            dummy.position.set(x, 0.08, z);
            dummy.rotation.set(0, Math.PI / 2, 0);
            dummy.scale.setScalar(1.06);
            dummy.updateMatrix();
            inst.setMatrixAt(idx, dummy.matrix);
            inst.setColorAt(idx, col);
            idx++;
          }
        }

        // Individual running units on the slate apron pad
        const runners: Array<{ c: ColorId; x: number; z: number; yaw: number }> = [
          { c: 'green', x: 12.8, z: 0.95, yaw: 0.15 },
          { c: 'green', x: 13.25, z: 1.25, yaw: -0.2 },
          { c: 'red', x: 13.9, z: 0.95, yaw: 0.05 },
          { c: 'red', x: 14.35, z: 1.25, yaw: -0.15 },
          { c: 'orange', x: 15.0, z: 1.05, yaw: 0.25 },
          { c: 'purple', x: 15.55, z: 1.05, yaw: -0.3 },
        ];
        for (const r of runners) {
          dummy.position.set(r.x, 0.08, r.z);
          dummy.rotation.set(0, r.yaw, 0);
          dummy.scale.setScalar(1.08);
          dummy.updateMatrix();
          inst.setMatrixAt(idx, dummy.matrix);
          col.setHex(CANDY_PALETTE[r.c].num);
          inst.setColorAt(idx, col);
          idx++;
        }

        inst.count = idx;
        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        scene.add(inst);

        setStatus('ready');
        (window as unknown as Record<string, unknown>).__assetPreview = {
          ready: true,
          setPreset: (next: CameraPreset) => setPreset(next),
        };

        const renderFrame = () => {
          if (disposed) return;
          rafId = requestAnimationFrame(renderFrame);
          renderer.render(scene, camera);
        };
        renderer.render(scene, camera);
        setStats({
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
        });
        renderFrame();
      })
      .catch((err) => {
        console.error('AssetPreviewScene failed:', err);
        setStatus('error');
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) {
        el.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div style={{ position: 'relative', width: '100vw', height: '100vh', overflow: 'hidden' }}>
      <div ref={hostRef} style={{ width: '100%', height: '100%' }} />
      <div
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          display: 'flex',
          gap: 8,
          alignItems: 'center',
          background: 'rgba(255,255,255,0.92)',
          padding: '8px 12px',
          borderRadius: 14,
          fontWeight: 800,
          fontSize: 13,
          boxShadow: '0 6px 18px rgba(15,23,42,0.14)',
        }}
      >
        <span>GLB Asset Preview ({status})</span>
        <span>• {stats.calls} calls • {stats.triangles.toLocaleString()} tris</span>
        {(['hero', 'cars', 'cars_side', 'units'] as CameraPreset[]).map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPreset(p)}
            style={{
              padding: '4px 10px',
              borderRadius: 8,
              border: 'none',
              cursor: 'pointer',
              fontWeight: 800,
              background: preset === p ? '#1d6ee8' : '#e2e8f0',
              color: preset === p ? '#fff' : '#1e293b',
            }}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
};
