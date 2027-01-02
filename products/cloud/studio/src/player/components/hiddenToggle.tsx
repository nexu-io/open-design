import { RiEyeLine, RiEyeOffLine, RiVolumeMuteLine, RiVolumeUpLine } from "open-design-ui/icons";

/** The action a hide toggle offers from the current `hidden` state; on audio `data-hidden` is a mute. */
export function hiddenToggleVerb(asMute: boolean, hidden: boolean): string {
  if (asMute) return hidden ? "Unmute" : "Mute";
  return hidden ? "Show" : "Hide";
}

export function HiddenToggleIcon({
  asMute,
  hidden,
  size,
}: {
  asMute: boolean;
  hidden: boolean;
  size: number;
}) {
  const Icon = asMute ? (hidden ? RiVolumeMuteLine : RiVolumeUpLine) : hidden ? RiEyeOffLine : RiEyeLine;
  return <Icon size={size} aria-hidden="true" />;
}
