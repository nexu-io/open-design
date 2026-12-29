import { Button } from 'open-design-ui/button';
import type { MediaStudio } from '../../../shared/studio-catalog';
import { useI18n } from '../i18n/I18n';
import { modelDestination, sceneDestination, scenesForStudio, supportsScene, type StudioDestination } from './creativeStudios';
import { useMediaCatalog } from './useMediaCatalog';
import speakerStudio from './scene-art/speaker-studio.webp';
import { menuFamilies, withOpenDesignModels } from './imageMenuModels';
import { ModelMenuColumn } from './ImageMegaMenu';
import { sceneExamples } from './sceneShowcase';

export default function MediaChoices({ studio, destination, onNavigate, onSelectModel, catalog }: { destination: StudioDestination | null; onNavigate: (destination: StudioDestination) => void; onSelectModel: (target: StudioDestination) => void; catalog?: ReturnType<typeof useMediaCatalog>['catalog']; studio: MediaStudio }) {
  const { t } = useI18n();
  const kind = studio.primaryModality;
  const scenes = scenesForStudio(studio);
  const pinned = catalog?.models.find(model => model.id === destination?.model);
  const landingDestination = destination?.landing ? destination : null;
  const families = catalog ? menuFamilies(withOpenDesignModels(catalog.models, catalog.status.providers).filter(model => model.modality === kind && scenes.some(scene => supportsScene(model, scene))), catalog.status.providers) : [];
  return <div className="om-media-mega">
    <div className="om-media-menu-grid om-media-mega-entries">
      {scenes.map(scene => {
        const example = sceneExamples[scene.id][0];
        return <Button variant="plain" key={scene.id} className="om-scene-tile" aria-current={destination?.landing && destination.scene.id === scene.id ? 'page' : undefined}
          onClick={() => onNavigate(sceneDestination(scene, landingDestination, pinned && supportsScene(pinned, scene) ? pinned.id : null))}>
          {scene.id === 'text-to-image' ? (
            <span className="om-scene-tile-art om-media-demo om-image-demo" aria-hidden="true">
              <span className="om-media-demo-frame">
                <img src={example.poster} alt="" />
                <span className="om-image-demo-input">
                  <span className="om-image-demo-lines"><i /><i /><i /></span>
                  <span className="om-image-demo-send">↑</span>
                </span>
              </span>
            </span>
          ) : scene.id === 'image-edit' ? (
            <span className="om-scene-tile-art om-media-demo om-edit-demo" aria-hidden="true">
              <span className="om-media-demo-frame">
                <img src={speakerStudio} alt="" />
                <img className="om-edit-demo-result" src={example.poster} alt="" />
              </span>
            </span>
          ) : (
            <span className="om-scene-tile-art"><img src={example.poster} alt="" style={{ objectPosition: example.posterPosition }} /></span>
          )}
          <strong>{t(scene.label)}</strong>
        </Button>;
      })}
    </div>
    <div className="om-media-mega-columns" data-single>
      <ModelMenuColumn families={families}
        onOpen={model => onSelectModel(modelDestination(model, landingDestination))} />
    </div>
  </div>;
}
