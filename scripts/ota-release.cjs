const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { buildEnvProblems } = require('../app.config');

function httpsOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use an HTTPS Supabase project origin.');
  }
  return url.origin;
}

function isPublicKey(key) {
  if (/^sb_publishable_[\w-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try {
    const claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url'));
    return claims.role === 'anon';
  } catch {
    return false;
  }
}

function run(command, args, environment = process.env) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...environment, EXPO_NO_DOTENV: '1' },
  });
  if (result.error || result.status !== 0) throw new Error(`${command} failed.`);
}

function shellQuote(value) {
  return "'" + value.replace(/'/g, "'\"'\"'") + "'";
}

async function main([target, mode, expectedOrigin, message, ...extra]) {
  const publish = mode === 'publish' || mode === 'publish-from-eas';
  if (!['preview', 'production'].includes(target) || (!publish && mode !== 'dry-run') ||
      !expectedOrigin || (publish ? !message?.trim() : message) || extra.length) {
    throw new Error('Usage: npm run ota -- <preview|production> <dry-run|publish> <approved-supabase-origin> [message]');
  }

  if (mode === 'publish') {
    httpsOrigin(expectedOrigin);
    const environment = { ...process.env };
    delete environment.EXPO_PUBLIC_SUPABASE_URL;
    delete environment.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    const args = [process.execPath, __filename, target, 'publish-from-eas', expectedOrigin, message]
      .map(shellQuote).join(' ');
    // EAS strips a surrounding quote from the command string. Start with
    // exec so it cannot strip a quote belonging to the first argument.
    const command = 'exec ' + args;
    run('eas', ['env:exec', target, command], environment);
    return;
  }

  if (buildEnvProblems(process.env).length) {
    throw new Error('The update requires a hosted Supabase URL and a public Supabase key.');
  }
  const origin = httpsOrigin(process.env.EXPO_PUBLIC_SUPABASE_URL);
  if (origin !== httpsOrigin(expectedOrigin)) throw new Error(`The Supabase URL does not match the approved ${target} project.`);
  const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!isPublicKey(key)) throw new Error('Use a Supabase anon or publishable key for Axis.');

  if (publish) {
    // Verify the exact URL and key we will embed against the deployed RPC.
    const response = await fetch(`${origin}/rest/v1/rpc/get_release_controls`, {
      headers: { apikey: key, ...(!key.startsWith('sb_publishable_') && { Authorization: `Bearer ${key}` }) },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    }).catch(() => null);
    const rows = response?.ok ? await response.json().catch(() => null) : null;
    if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0]?.minimum_version !== 'string') {
      throw new Error(`Could not read Axis release controls for ${target} with the supplied public key.`);
    }
  }

  const bundle = mkdtempSync(join(tmpdir(), 'axis-ota-'));
  try {
    // --skip-bundler below delegates Metro's usual EAS cache clearing to us.
    run('npx', ['--no-install', 'expo', 'export', '--platform', 'ios', '--platform', 'android',
      '--clear', '--dump-assetmap', '--output-dir', bundle], {
      ...process.env,
      EXPO_PUBLIC_SUPABASE_URL: origin,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: key,
    });
    const metadata = JSON.parse(readFileSync(join(bundle, 'metadata.json'), 'utf8'));
    for (const platform of ['ios', 'android']) {
      const output = metadata.fileMetadata?.[platform]?.bundle;
      if (!output) throw new Error(`Expo did not export a ${platform} bundle.`);
      const contents = readFileSync(join(bundle, output));
      if (!contents.includes(origin) || !contents.includes(key)) {
        throw new Error(`The exported ${platform} bundle does not contain the approved Supabase configuration.`);
      }
    }
    if (publish) {
      run('eas', ['update', '--channel', target, '--environment', target, '--platform', 'all',
        '--skip-bundler', '--input-dir', bundle, '--message', message]);
    } else {
      console.log(`Verified iOS and Android exports for ${target}.`);
    }
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
}

main(process.argv.slice(2)).catch(error => {
  console.error(`Axis OTA: ${error.message}`);
  process.exitCode = 1;
});
