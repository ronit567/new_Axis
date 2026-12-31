import { releaseControlsFrom } from '../lib/releaseControls';
import { supabase } from '../lib/supabase';

export async function fetchReleaseControls(signal: AbortSignal) {
  try {
    const { data, error } = await supabase.rpc('get_release_controls').abortSignal(signal).single();
    return error ? null : releaseControlsFrom(data);
  } catch {
    return null;
  }
}
