"use client";

import { Modal } from "./ui";

/** Paste a menu and import it. Filled in with the AI milestone. */
export default function MenuImport({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Import a menu" onClose={onClose}>
      <div className="note">Coming with the AI milestone.</div>
    </Modal>
  );
}
