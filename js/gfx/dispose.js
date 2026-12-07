// Freeing what an object tree holds on the GPU: geometries, materials and their textures (maps and
// texture uniforms), and shadow maps. Materials and textures that several machines or tools share
// (the paint, steel and glass of every machine, the lamp glow...) are marked with markShared and
// survive a disposeTree(root, true), so a machine or tool can go while the rest still use them.

const isShared = (x) => !!(x && x.userData && x.userData.shared);

export function markShared(...things) {
  for (const x of things) {
    if (!x) continue;
    x.userData.shared = true;
    if (x.isMaterial) for (const k in x) if (x[k] && x[k].isTexture) x[k].userData.shared = true;
  }
  return things[0];
}

export function disposeTree(root, keepShared = false) {
  if (!root) return;
  const texs = new Set();
  const keep = (x) => keepShared && isShared(x);
  const grab = (v) => {
    if (!v) return;
    if (v.isTexture) { if (!keep(v)) texs.add(v); } else if (Array.isArray(v)) for (const x of v) if (x && x.isTexture && !keep(x)) texs.add(x);
  };
  const grabUniforms = (u) => { if (u) for (const k in u) if (u[k]) grab(u[k].value); };
  root.traverse((o) => {
    if (o.geometry && !keep(o.geometry)) o.geometry.dispose();
    if (o.material) {
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (keep(m)) continue;
        for (const k in m) grab(m[k]);
        grabUniforms(m.uniforms);
        if (m.userData) grabUniforms(m.userData.uniforms);
        m.dispose();
      }
    }
    if (o.isLight && o.shadow && o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; }
  });
  if (root.isScene) { grab(root.background); grab(root.environment); }
  for (const t of texs) t.dispose();
}
