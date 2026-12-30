import { EmptyState } from "./EmptyState";

/** Quiet compact empty-state content shared by side panels and drawers. */
export function PanelEmptyState({ icon, message, description }: {
  icon: string;
  message: string;
  description?: string;
}) {
  return (
    <div className="flex h-full flex-1 items-center justify-center px-4 text-center">
      <EmptyState size="sm" icon={icon} title={message} description={description} />
    </div>
  );
}
