import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Normalizes any mix of indexed/non-indexed BufferGeometries so they share the exact
 * same non-indexed `[position, normal, uv]` attribute layout before calling `mergeGeometries`.
 * Disposes intermediate normalized geometries and always returns a valid BufferGeometry.
 */
export function safeMergeGeometries(
  geometries: readonly THREE.BufferGeometry[],
): THREE.BufferGeometry {
  if (geometries.length === 0) {
    return new THREE.BoxGeometry(0.1, 0.1, 0.1).toNonIndexed();
  }

  const normalized: THREE.BufferGeometry[] = [];

  for (let i = 0; i < geometries.length; i++) {
    const src = geometries[i];
    const geo = src.index ? src.toNonIndexed() : src.clone();

    const posAttr = geo.getAttribute('position');
    const vertexCount = posAttr ? posAttr.count : 0;

    if (!geo.getAttribute('normal')) {
      geo.computeVertexNormals();
    }

    if (!geo.getAttribute('uv')) {
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(vertexCount * 2), 2));
    }

    // Strip any extra mismatched attributes (e.g. tangent, color, uv1) so every geometry has
    // the exact same attribute keys: ['position', 'normal', 'uv']
    const attrNames = Object.keys(geo.attributes);
    for (let a = 0; a < attrNames.length; a++) {
      const name = attrNames[a];
      if (name !== 'position' && name !== 'normal' && name !== 'uv') {
        geo.deleteAttribute(name);
      }
    }

    geo.clearGroups();
    normalized.push(geo);
  }

  const merged = mergeGeometries(normalized, false);

  if (merged) {
    for (let i = 0; i < normalized.length; i++) {
      normalized[i].dispose();
    }
    merged.computeVertexNormals();
    return merged;
  }

  // Safe fallback if merge ever fails: keep normalized[0] and dispose the rest
  const fallback = normalized[0];
  for (let i = 1; i < normalized.length; i++) {
    normalized[i].dispose();
  }
  return fallback;
}
