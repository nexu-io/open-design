import { use, type ReactElement } from 'react';
import { cloudEnabled } from '@/api/cloud';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiFolderAddLine from 'open-design-ui/icons/folder-add-line';
import RiKanbanView from 'open-design-ui/icons/kanban-view';
import { PortalContainer } from '../../productRoot';
import { isCloudWorkspaceReadOnly, useAppStore } from '../../store/useAppStore';
import { useTvProjects } from '../../store/useTvProjects';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import {
  Dropdown,
  DropdownContent,
  DropdownGroup,
  DropdownGroupLabel,
  DropdownItem,
  DropdownSeparator,
  DropdownTrigger,
} from 'open-design-ui/dropdown';

export interface SwitcherProps {
  trigger: ReactElement;
  creating: boolean;
  handleQuickNew: () => Promise<void>;
  navigateToProject: (id: string) => void;
  defaultOpen?: boolean;
}

export function ProjectSwitcher({ trigger, creating, handleQuickNew, navigateToProject, defaultOpen }: SwitcherProps) {
  const t = useI18n();
  const projects = useTvProjects();
  const workspaceReadOnly = useAppStore(s => isCloudWorkspaceReadOnly(s.accountStatus));
  const openModal = useAppStore(s => s.openModal);
  return (
    <Dropdown
      defaultOpen={defaultOpen}
      onOpenChange={(open) => {
        if (open) trackUiClick('project_tab_bar', 'open_project_switcher');
      }}
    >
      <DropdownTrigger render={trigger} />
      <DropdownContent
        container={use(PortalContainer)}
        placement="bottom-end"
        positionerClassName="otv-od-positioner"
        style={{ width: 240 }}
      >
        <DropdownItem
          data-testid="tab-add-project-btn"
          disabled={creating || workspaceReadOnly}
          icon={<RiAddLine size={14} aria-hidden="true" />}
          onClick={() => {
            trackUiClick('project_create', 'create_blank', { trigger: 'project_switcher' });
            void handleQuickNew();
          }}
        >
          {t.app.newProject}
        </DropdownItem>
        {cloudEnabled('LocalFileSystem') && (
          <DropdownItem
            icon={<RiFolderAddLine size={14} aria-hidden="true" />}
            onClick={() => {
              trackUiClick('project_import', 'link_folder', { trigger: 'project_switcher' });
              openModal('link-folder');
            }}
          >
            {t.home.linkFolder}
          </DropdownItem>
        )}
        {projects.length > 0 && (
          <>
            <DropdownSeparator />
            <DropdownGroup>
              <DropdownGroupLabel>{t.home.recentProjects}</DropdownGroupLabel>
              {projects.slice(0, 8).map((p) => (
                <DropdownItem
                  key={p.id}
                  icon={<RiKanbanView size={13} aria-hidden="true" />}
                  onClick={() => {
                    trackUiClick('project_tab_bar', 'switch_project_tab', {
                      work_id: p.id,
                      trigger: 'project_switcher',
                    });
                    navigateToProject(p.id);
                  }}
                >
                  <span className="otv-tab-label">{p.name}</span>
                </DropdownItem>
              ))}
            </DropdownGroup>
          </>
        )}
      </DropdownContent>
    </Dropdown>
  );
}
