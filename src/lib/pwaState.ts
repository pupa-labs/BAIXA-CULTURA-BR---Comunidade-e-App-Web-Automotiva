import { useEffect, useState } from 'react';

interface PWAUpdateSnapshot {
  needRefresh: boolean;
  offlineReady: boolean;
}

let snapshot: PWAUpdateSnapshot = {
  needRefresh: false,
  offlineReady: false,
};

let applyUpdateHandler: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

export function setPWAUpdateAvailable(
  handler: (reloadPage?: boolean) => Promise<void>,
): void {
  applyUpdateHandler = handler;
  snapshot = { ...snapshot, needRefresh: true };
  notifyListeners();
}

export function setPWAOfflineReady(): void {
  snapshot = { ...snapshot, offlineReady: true };
  notifyListeners();
}

export async function triggerPWAUpdate(): Promise<boolean> {
  if (!applyUpdateHandler) return false;
  await applyUpdateHandler(true);
  return true;
}

export function usePWAUpdateState(): PWAUpdateSnapshot {
  const [state, setState] = useState<PWAUpdateSnapshot>(snapshot);

  useEffect(() => {
    const sync = () => setState({ ...snapshot });
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return state;
}
