import { buildDesignSnapshot, type DesignShareSource } from './design-share-source.ts';
import {
  SnapshotWebPublishService,
  type SnapshotPublishTargetSpec,
  type SnapshotWebPublishDeps,
} from './motion-web-publish.ts';

const DESIGN_SPEC: SnapshotPublishTargetSpec<DesignShareSource> = {
  kind: 'design',
  studio: 'design',
  label: 'Design',
  ownerScoped: true,
  publicationKey: (_auth, id) => id.toLowerCase(),
  publicWorkId: storedKey => storedKey,
  entryPath: source => source.entryPath || 'index.html',
  workType: source => source.workType,
  buildSnapshot: buildDesignSnapshot,
};

export class DesignWebPublishService extends SnapshotWebPublishService<DesignShareSource> {
  constructor(options: SnapshotWebPublishDeps<DesignShareSource> & { origin: string }) {
    super(DESIGN_SPEC, options);
  }
}
