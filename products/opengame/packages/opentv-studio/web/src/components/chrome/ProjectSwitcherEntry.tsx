import { cloneElement, useState, type KeyboardEvent, type ComponentType, type ButtonHTMLAttributes, type ReactElement } from 'react';
import { useAppStore } from '../../store/useAppStore';
import type { SwitcherProps } from './ProjectSwitcher';

// Mounted products only need Base UI's menu and focus machinery on activation.
export function ProjectSwitcher(props: SwitcherProps) {
  const [Menu, setMenu] = useState<ComponentType<SwitcherProps>>();
  const [loading, setLoading] = useState(false);
  if (Menu) return <Menu {...props} defaultOpen />;

  async function open() {
    if (loading) return;
    const { locale, pushToast } = useAppStore.getState();
    setLoading(true);
    try {
      const module = await import('./ProjectSwitcher');
      setMenu(() => module.ProjectSwitcher);
    } catch {
      setLoading(false);
      pushToast(locale === 'zh-CN' ? '项目菜单加载失败，请重试' : 'Could not load projects. Try again.', 'error');
    }
  }

  return cloneElement(props.trigger as ReactElement<ButtonHTMLAttributes<HTMLButtonElement>>, {
    'aria-haspopup': 'menu',
    'aria-expanded': false,
    'aria-busy': loading,
    onClick: open,
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        void open();
      }
    },
  });
}
