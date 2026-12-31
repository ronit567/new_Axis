// Tests for report-alert's photo copies. Run with email_test.ts.

import { assertEquals } from 'jsr:@std/assert@1';
import { copyEvidence, maintainEvidence, removeExpiredEvidence, type EvidenceClient } from './evidence.ts';

const REPORT = '3f2a9c1d-5b6e-4a7f-8c9d-0e1f2a3b4c5d';

function client(rows: Record<string, unknown>, failing: string[] = []) {
  const calls: string[] = [];
  const fake: EvidenceClient = {
    rpc: (fn) =>
      Promise.resolve(
        rows[fn] ? { data: rows[fn], error: null } : { data: null, error: { message: 'no such function' } },
      ),
    storage: {
      from: (bucket) => ({
        copy: (from, to, { destinationBucket }) => {
          calls.push(`${bucket}/${from} -> ${destinationBucket}/${to}`);
          return Promise.resolve({ data: null, error: failing.includes(from) ? { message: 'not found' } : null });
        },
        remove: (paths) => {
          calls.push(`remove ${bucket}: ${paths.join(' ')}`);
          return Promise.resolve({ data: null, error: null });
        },
      }),
    },
  };
  return { fake, calls };
}

Deno.test('photos are copied into the report\'s own evidence folder', async () => {
  const { fake, calls } = client({
    next_report_photos: [
      { bucket: 'listing-images', path: 'seller/listing/0.jpg', destination: `${REPORT}/listing-0.jpg` },
      { bucket: 'avatars', path: 'seller/17.jpg', destination: `${REPORT}/profile-17.jpg` },
    ],
  });
  assertEquals(await copyEvidence(fake, REPORT), { done: 2, failed: 0 });
  assertEquals(calls, [
    `listing-images/seller/listing/0.jpg -> evidence/${REPORT}/listing-0.jpg`,
    `avatars/seller/17.jpg -> evidence/${REPORT}/profile-17.jpg`,
  ]);
});

Deno.test('one missing photo does not cost the others, and a failure never throws', async () => {
  const { fake } = client(
    { next_report_photos: [{ bucket: 'listing-images', path: 'a/b/0.jpg', destination: 'report/first.jpg' }, { bucket: 'listing-images', path: 'a/b/1.jpg', destination: 'report/second.jpg' }] },
    ['a/b/0.jpg'],
  );
  assertEquals(await copyEvidence(fake, REPORT), { done: 1, failed: 1 });
  assertEquals(await copyEvidence(client({}).fake, REPORT), { done: 0, failed: 1 });
  assertEquals(await removeExpiredEvidence(client({}).fake), { done: 0, failed: 1 });
});

Deno.test('expired copies are removed from the evidence bucket only', async () => {
  const { fake, calls } = client({ expired_report_evidence: [{ path: 'old/listing-0.jpg' }] });
  assertEquals(await removeExpiredEvidence(fake), { done: 1, failed: 0 });
  assertEquals(calls, ['remove evidence: old/listing-0.jpg']);
  const none = client({ expired_report_evidence: [] });
  assertEquals(await removeExpiredEvidence(none.fake), { done: 0, failed: 0 });
  assertEquals(none.calls, []);
});

Deno.test('a later maintenance call copies pending files and removes released originals', async () => {
  const { fake, calls } = client({
    next_report_photos: [{ bucket: 'listing-images', path: 'a/b/0.jpg', destination: 'report/first.jpg' }],
    released_report_photos: [{ bucket: 'listing-images', path: 'a/b/0.jpg' }],
    expired_report_evidence: [{ path: 'old/first.jpg' }],
  });
  assertEquals(await maintainEvidence(fake), {
    copied: { done: 1, failed: 0 },
    originals: { done: 1, failed: 0 },
    expired: { done: 1, failed: 0 },
  });
  assertEquals(calls, [
    'listing-images/a/b/0.jpg -> evidence/report/first.jpg',
    'remove listing-images: a/b/0.jpg',
    'remove evidence: old/first.jpg',
  ]);
});

Deno.test('maintenance reports what failed, apart from having nothing to do', async () => {
  const idle = client({ next_report_photos: [], released_report_photos: [], expired_report_evidence: [] });
  const nothing = { done: 0, failed: 0 };
  assertEquals(await maintainEvidence(idle.fake), { copied: nothing, originals: nothing, expired: nothing });

  const broken = client({ next_report_photos: [], expired_report_evidence: [] });
  assertEquals((await maintainEvidence(broken.fake)).originals, { done: 0, failed: 1 });
});

Deno.test('a photo the database kept is not counted as removed', async () => {
  const { fake } = client({
    next_report_photos: [],
    released_report_photos: [{ bucket: 'listing-images', path: 'a/b/0.jpg' }, { bucket: 'listing-images', path: 'a/b/1.jpg' }],
    expired_report_evidence: [],
  });
  const from = fake.storage.from;
  fake.storage.from = (bucket) => ({
    ...from(bucket),
    remove: () => Promise.resolve({ data: [{ name: 'a/b/1.jpg' }], error: null }),
  });
  assertEquals((await maintainEvidence(fake)).originals, { done: 1, failed: 0 });
});
