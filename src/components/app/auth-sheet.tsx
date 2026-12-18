"use client";

import { Sheet } from "@/components/primitives";
import { AuthForm } from "./auth-form";

/**
 * In-app sign-in prompt. The dedicated page is /login; this sheet remains
 * for prompts that should not lose the current screen.
 */
export function AuthSheet({
  open,
  onClose,
  nextPath = "/app",
}: {
  open: boolean;
  onClose: () => void;
  nextPath?: string;
}) {
  if (!open) return null;
  return (
    <Sheet open onClose={onClose} title="Sign in to Tabsy">
      <AuthForm nextPath={nextPath} onSignedIn={onClose} />
    </Sheet>
  );
}
