import { useEffect } from "react";
import { StudioToastViewport } from "../../../studio/src/components/StudioToastViewport";
import { useToast } from "../../../studio/src/hooks/useToast";

export default function GameHomeFeedback({ message }: { message: string }) {
  const { showToast, ...viewport } = useToast();
  useEffect(() => {
    showToast(message, "error", "feedback");
  }, [message, showToast]);
  return <StudioToastViewport {...viewport} />;
}
