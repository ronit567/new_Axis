import type { Database } from '../types/database';

export type ReleaseControls = Database['public']['Functions']['get_release_controls']['Returns'][number];

const versionPattern = /^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/;

export function needsStoreUpdate(installed: string | null, required: string | undefined): boolean {
  if (!installed || !required || !versionPattern.test(installed) || !versionPattern.test(required)) {
    return false;
  }
  const current = installed.split('.').map(Number);
  const minimum = required.split('.').map(Number);
  const firstDifference = current.findIndex((part, index) => part !== minimum[index]);
  return firstDifference !== -1 && current[firstDifference] < minimum[firstDifference];
}

export function releaseControlsFrom(value: unknown): ReleaseControls | null {
  if (!value || typeof value !== 'object') return null;
  const controls = value as Partial<ReleaseControls>;
  if (typeof controls.minimum_version !== 'string' || !versionPattern.test(controls.minimum_version)
      || typeof controls.signup_paused !== 'boolean'
      || typeof controls.posting_paused !== 'boolean'
      || typeof controls.messaging_paused !== 'boolean'
      || !Array.isArray(controls.paused_categories)
      || !controls.paused_categories.every(category => typeof category === 'string')) {
    return null;
  }
  return controls as ReleaseControls;
}

export const SIGNUP_PAUSED_MESSAGE = 'Sign-up is temporarily paused.';
export const MESSAGING_PAUSED_MESSAGE = 'Messaging is temporarily paused.';

export function postingPauseReason(controls: ReleaseControls | null, category: string) {
  if (controls?.posting_paused) return 'Posting is temporarily paused.';
  if (controls?.paused_categories.includes(category.trim().toLowerCase())) {
    return 'Posting in this category is temporarily paused.';
  }
  return null;
}
