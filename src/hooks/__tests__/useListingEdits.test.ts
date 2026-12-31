// photosChanged: the pure order/local-photo/count diff EditListingScreen uses to
// decide whether the photo set goes into the save. Importing the module pulls in
// ../../lib/supabase, so it's mocked to a no-op stub.

jest.mock('../../lib/supabase', () => ({
  supabase: {},
}));

import { StorageRepository } from '../../repositories/StorageRepository';
import { photosChanged, resolveListingPhotos, type EditablePhoto } from '../useListingEdits';

function photo(uri: string, isLocal = false): EditablePhoto {
  return { uri, mimeType: null, isLocal };
}

describe('photosChanged', () => {
  it('returns false when the URLs are the same, in the same order', () => {
    const original = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'];
    const photos = original.map((uri) => photo(uri));

    expect(photosChanged(photos, original)).toBe(false);
  });

  it('returns true when a photo was removed (different length)', () => {
    const original = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'];
    const photos = [photo(original[0])];

    expect(photosChanged(photos, original)).toBe(true);
  });

  it('returns true when any entry is a newly-picked local photo', () => {
    const original = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'];
    const photos = [photo(original[0]), photo('file:///tmp/new.jpg', true)];

    expect(photosChanged(photos, original)).toBe(true);
  });

  it('returns true when the same set of URLs is in a different order', () => {
    const original = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'];
    const photos = [photo(original[1]), photo(original[0])];

    expect(photosChanged(photos, original)).toBe(true);
  });
});

describe('rollbackRejected', () => {
  const uploaded = ['me/l1/new.jpg', 'me/l1/new_thumb.jpg'];
  let remove: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(StorageRepository, 'uploadListingImageAdditions').mockResolvedValue({
      urls: ['https://cdn.test/new.jpg'], thumbUrls: ['https://cdn.test/new_thumb.jpg'], paths: uploaded,
    });
    remove = jest.spyOn(StorageRepository, 'deleteListingImages').mockResolvedValue();
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['23514', '42501', 'P0001', 'P0002'])('removes the new photos when nothing was saved (%s)', async (code) => {
    const { rollbackRejected } = await resolveListingPhotos('me', 'l1', [photo('file:///new.jpg', true)]);
    await rollbackRejected({ code });
    expect(remove).toHaveBeenCalledWith(uploaded);
  });

  it('keeps them when the answer was lost, because the edit may have been saved', async () => {
    const { rollbackRejected } = await resolveListingPhotos('me', 'l1', [photo('file:///new.jpg', true)]);
    await rollbackRejected(new Error('Network request failed'));
    expect(remove).not.toHaveBeenCalled();
  });
});
