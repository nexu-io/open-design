import { createContext, useContext, useState, type ReactNode } from 'react';
import { odiMaterials, type OdiMaterial } from '../../../../packages/design-system/brand/odi-knit/materials';
import { safeLocalStorage } from '../../utils/safeStorage';

const storageKey = 'motion.odi.material';

function readMaterial(): OdiMaterial {
  try {
    const saved = safeLocalStorage()?.getItem(storageKey);
    if (saved && Object.hasOwn(odiMaterials, saved)) return saved as OdiMaterial;
  } catch {
    // fail-open: Storage may be disabled in an embedded view.
  }
  return 'original';
}

const MaterialContext = createContext<{
  material: OdiMaterial;
  select: (next: OdiMaterial) => void;
}>({ material: 'original', select: () => {} });

export function OdiMaterialProvider({ children }: { children: ReactNode }) {
  const [material, setMaterial] = useState(readMaterial);
  function select(next: OdiMaterial) {
    setMaterial(next);
    try {
      if (next === 'original') safeLocalStorage()?.removeItem(storageKey);
      else safeLocalStorage()?.setItem(storageKey, next);
    } catch {
      // fail-open: The selection still lasts for this panel's lifetime.
    }
  }
  return <MaterialContext.Provider value={{ material, select }}>{children}</MaterialContext.Provider>;
}

export function useOdiMaterial() {
  return useContext(MaterialContext);
}
