// "Check for updates": screen/behaviour changes arrive over the air (expo-updates); new app
// versions (native changes) are GitHub releases, which ArkStore installs. The OTA check runs
// first; if the latest GitHub release is newer than this app, the user is pointed to it.
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

const RELEASES = 'https://api.github.com/repos/ShadyArc/Dealz/releases/latest';

export type UpdateResult =
  | { kind: 'reloading' }                                   // an OTA update was downloaded; app restarts
  | { kind: 'new-version'; version: string; url: string }   // install the new release (ArkStore / GitHub)
  | { kind: 'up-to-date' }
  | { kind: 'error'; message: string };

export const appVersion = Constants.expoConfig?.version ?? '?';

/** "1.10.0" > "1.9.2" */
export function newer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, '').split('.').map(Number);
  const pb = b.replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

export async function checkForUpdates(): Promise<UpdateResult> {
  try {
    if (Updates.isEnabled) {
      const ota = await Updates.checkForUpdateAsync();
      if (ota.isAvailable) {
        await Updates.fetchUpdateAsync();
        setTimeout(() => { Updates.reloadAsync().catch(() => {}); }, 600);
        return { kind: 'reloading' };
      }
    }
    const res = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } });
    if (res.ok) {
      const rel = await res.json() as { tag_name?: string; html_url?: string };
      if (rel.tag_name && newer(rel.tag_name, appVersion)) {
        return { kind: 'new-version', version: rel.tag_name.replace(/^v/, ''), url: rel.html_url ?? 'https://github.com/ShadyArc/Dealz/releases' };
      }
    }
    return { kind: 'up-to-date' };
  } catch (e) {
    return { kind: 'error', message: (e as Error).message };
  }
}
