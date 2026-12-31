// Axis — report-alert photo copies.
//
// Deleting a listing deletes its photos, so when a report arrives they are
// copied to the private `evidence` bucket, into a folder named after the report.
// 0059 decides which files belong to a report and which copies have outlived
// theirs; this file only moves them. The client is passed in, so
// evidence_test.ts can run it without a network.

type Result<T> = { data: T | null; error: { message: string } | null };

export type EvidenceClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<Result<unknown>>;
  storage: {
    from: (bucket: string) => {
      copy: (
        from: string,
        to: string,
        options: { destinationBucket: string },
      ) => Promise<Result<unknown>>;
      remove: (paths: string[]) => Promise<Result<unknown>>;
    };
  };
};

const BUCKET = 'evidence';

// Copies each photo on its own, so one missing file does not cost the others.
// Returns how many were copied. Never throws.
export async function copyEvidence(client: EvidenceClient, reportId?: string): Promise<number> {
  try {
    const { data, error } = await client.rpc('next_report_photos', { p_report_id: reportId ?? null });
    if (error) throw new Error(error.message);

    const photos = (data ?? []) as { bucket: string; path: string; destination: string }[];
    const copied = await Promise.all(
      photos.map(async ({ bucket, path, destination }) => {
        const result = await client.storage
          .from(bucket)
          .copy(path, destination, { destinationBucket: BUCKET });
        if (result.error) {
          console.error(`report-alert: photo not copied for ${destination}:`, result.error.message);
        }
        return !result.error;
      }),
    );
    return copied.filter(Boolean).length;
  } catch (e) {
    console.error(`report-alert: photos not copied for ${reportId ?? 'maintenance'}:`, e instanceof Error ? e.message : e);
    return 0;
  }
}

// Removes copies whose report has passed its retention. Through the Storage API,
// because deleting the database row alone leaves the file behind. Never throws.
export async function removeExpiredEvidence(client: EvidenceClient): Promise<number> {
  try {
    const { data, error } = await client.rpc('expired_report_evidence');
    if (error) throw new Error(error.message);

    const paths = ((data ?? []) as { path: string }[]).map((row) => row.path);
    if (paths.length === 0) return 0;
    const result = await client.storage.from(BUCKET).remove(paths);
    if (result.error) throw new Error(result.error.message);
    return paths.length;
  } catch (e) {
    console.error('report-alert: expired photo copies not removed:', e instanceof Error ? e.message : e);
    return 0;
  }
}

// A listing or account may have gone away while the worker was copying.
// The server releases its source files only after every requested copy exists.
export async function maintainEvidence(client: EvidenceClient): Promise<void> {
  await copyEvidence(client);
  try {
    const { data, error } = await client.rpc('released_report_photos');
    if (error) throw new Error(error.message);
    const files = (data ?? []) as { bucket: string; path: string }[];
    for (const bucket of ['listing-images', 'avatars']) {
      const paths = files.filter((f) => f.bucket === bucket).map((f) => f.path);
      if (!paths.length) continue;
      const result = await client.storage.from(bucket).remove(paths);
      if (result.error) console.error('report-alert: source cleanup deferred:', result.error.message);
    }
  } catch (e) {
    console.error('report-alert: source cleanup deferred:', e instanceof Error ? e.message : e);
  }
  await removeExpiredEvidence(client);
}
