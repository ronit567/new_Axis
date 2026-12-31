import {
  needsStoreUpdate,
  postingPauseReason,
  releaseControlsFrom,
  type ReleaseControls,
} from '../releaseControls';

const defaults: ReleaseControls = {
  minimum_version: '1.0.0',
  signup_paused: false,
  posting_paused: false,
  messaging_paused: false,
  paused_categories: [],
};

describe('release controls', () => {
  it('compares the native marketing version numerically', () => {
    expect(needsStoreUpdate('1.0.0', defaults.minimum_version)).toBe(false);
    expect(needsStoreUpdate('1.9.9', '1.10.0')).toBe(true);
    expect(needsStoreUpdate('1.10.0', '1.9.9')).toBe(false);
    expect(needsStoreUpdate('2.0.0', '1.99.99')).toBe(false);
    expect(needsStoreUpdate('1.1.0', '1.1.1')).toBe(true);
  });

  it('allows startup when version or controls are unavailable', () => {
    expect(needsStoreUpdate('1.1.0', undefined)).toBe(false);
    expect(needsStoreUpdate(null, '1.2.0')).toBe(false);
    expect(releaseControlsFrom(null)).toBeNull();
    expect(releaseControlsFrom({ ...defaults, minimum_version: 'next' })).toBeNull();
    expect(releaseControlsFrom({ ...defaults, paused_categories: 'electronics' })).toBeNull();
    expect(postingPauseReason(null, 'Electronics')).toBeNull();
  });

  it('preserves published switches and resolves category names', () => {
    const published = {
      ...defaults,
      signup_paused: true,
      messaging_paused: true,
      paused_categories: ['electronics'],
    };
    expect(releaseControlsFrom(published)).toEqual(published);
    expect(postingPauseReason(published, ' Electronics ')).toMatch(/this category/);
    expect(postingPauseReason(published, 'Furniture')).toBeNull();
    expect(postingPauseReason({ ...published, posting_paused: true }, 'Furniture')).toMatch(/^Posting is/);
  });
});
