import { Suspense, useRef, useState, type ComponentType, type RefObject } from 'react';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import type { ModeLandingProps } from './ModeResourceShowcase';

export type ResourceProps = Omit<ModeLandingProps, 'composer'> & {
  activeFilter: string;
  setActiveFilter: (filter: string) => void;
  gameTitleRef: RefObject<HTMLDivElement | null>;
  opendesignCloudEnabled: boolean;
  showCloudCatalog: boolean;
  catalogToolsHost: HTMLDivElement | null;
  setCatalogToolsHost: (host: HTMLDivElement | null) => void;
};

export type ResourceSlotProps = ResourceProps & { slot: 'header' | 'tabs' | 'ideas' | 'panel' };

// The dock owns a live editor. Only its siblings may suspend while the showcase downloads.
export function ModeLandingLayout({ composer, Resource, ...props }: ModeLandingProps & { Resource: ComponentType<ResourceSlotProps> }) {
  const { mode, motionScenes, modeOptions } = props;
  const [activeFilter, setActiveFilter] = useState('all');
  const gameTitleRef = useRef<HTMLDivElement>(null);
  const [catalogToolsHost, setCatalogToolsHost] = useState<HTMLDivElement | null>(null);
  const cloud = useCloudDisklessMode();
  const opendesignCloudEnabled = useCloudFeatureEnabled('opendesignCloud') && cloud;
  const resources = {
    ...props, activeFilter, setActiveFilter, gameTitleRef, catalogToolsHost, setCatalogToolsHost,
    opendesignCloudEnabled,
    showCloudCatalog: mode.id === 'design' && opendesignCloudEnabled && modeOptions?.designFormat !== 'image',
  };
  return (
    <div
      className="om-sa-mode-showcase"
      data-motion-layout={motionScenes ? 'tabs' : undefined}
      data-design-layout={mode.id === 'design' ? 'tabs' : undefined}
      data-game-layout={mode.id === 'game' ? 'tabs' : undefined}
    >
      <Suspense fallback={null}><Resource slot="header" {...resources} /></Suspense>
      <div className="om-sa-mode-composer-group">
        <Suspense fallback={null}><Resource slot="tabs" {...resources} /></Suspense>
        {composer}
        <Suspense fallback={null}><Resource slot="ideas" {...resources} /></Suspense>
      </div>
      <Suspense fallback={null}><Resource slot="panel" {...resources} /></Suspense>
    </div>
  );
}
