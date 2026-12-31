import { useEffect, useState } from 'react';
import isMobile from 'ismobilejs';

export function useWorkspaceViewport(setSidebarOpen: (open: boolean) => void, setAppSidebarDrawerOpen: (open: boolean) => void) {
  const [narrow, setNarrow] = useState(() => window.innerWidth < 768);
  const [mobileViewport, setMobileViewport] = useState(() => window.innerWidth < 640);
  const [phone] = useState(() => isMobile(window.navigator).phone);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const mobileQuery = window.matchMedia('(max-width: 639px)');
    const update = () => {
      // Close the desktop list in the same render that enables the modal drawer.
      if (query.matches) {
        setSidebarOpen(false);
      }
      setAppSidebarDrawerOpen(false);
      setNarrow(query.matches);
      setMobileViewport(mobileQuery.matches);
    };
    query.addEventListener('change', update);
    mobileQuery.addEventListener('change', update);
    return () => {
      query.removeEventListener('change', update);
      mobileQuery.removeEventListener('change', update);
    };
  }, [setSidebarOpen, setAppSidebarDrawerOpen]);
  return { narrow, mobileViewport, phone };
}
