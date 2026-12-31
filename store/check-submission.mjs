import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const problems = [];
const metadata = new Map();
const limits = {
  name: 30,
  subtitle: 30,
  promotional_text: 170,
  keywords: 100,
  description: 4000,
  release_notes: 4000,
};

for (const field of Object.keys(limits)) {
  try {
    metadata.set(field, read(`metadata/en-CA/${field}.txt`).trim());
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    problems.push(`Missing en-CA/${field}.txt`);
  }
}

for (const [field, value] of metadata) {
  const length = field === 'keywords' ? Buffer.byteLength(value) : [...value].length;
  if (!length || length > limits[field]) {
    problems.push(`en-CA/${field}.txt must contain 1–${limits[field]} ${field === 'keywords' ? 'bytes' : 'characters'}`);
  }
  if (/\btickets?\b/i.test(value)) {
    problems.push(`en-CA/${field}.txt advertises Tickets, which are hidden for 1.1`);
  }
}

const urls = {
  marketing_url: 'https://dataaxis.org',
  privacy_url: 'https://dataaxis.org/privacy',
  support_url: 'https://dataaxis.org/support',
};
for (const [field, url] of Object.entries(urls)) {
  if (read(`metadata/en-CA/${field}.txt`).trim() !== url) {
    problems.push(`en-CA/${field}.txt must point to ${url}`);
  }
}

const app = JSON.parse(read('../app.json')).expo;
const manifest = app.ios?.privacyManifests;
if (manifest?.NSPrivacyTracking !== false || manifest?.NSPrivacyTrackingDomains?.length !== 0) {
  problems.push('The privacy manifest must declare no tracking or tracking domains');
}

const declarations = new Map();
for (const line of read('APP_STORE_CONNECT_ANSWERS.md').split('\n')) {
  const row = line.match(/^\| (.+?) \| `(\w+)` \| (Yes|No) \| (Yes|No) \| (App Functionality) \|/);
  if (!row) continue;
  const [, label, type, linked, tracking, purpose] = row;
  if (declarations.has(type)) problems.push(`Duplicate Connect privacy row for ${type}`);
  declarations.set(type, { label, linked: linked === 'Yes', tracking: tracking === 'Yes', purpose });
}

const deviceId = declarations.get('DeviceID');
if (deviceId?.label !== 'Identifiers → Device ID' || !deviceId.linked || deviceId.tracking) {
  problems.push('Connect must disclose Device ID as linked to the user and unused for tracking');
}

const manifestTypes = new Set();
for (const entry of manifest?.NSPrivacyCollectedDataTypes ?? []) {
  const type = entry.NSPrivacyCollectedDataType.replace(/^NSPrivacyCollectedDataType/, '');
  if (manifestTypes.has(type)) problems.push(`Duplicate manifest privacy type ${type}`);
  manifestTypes.add(type);

  const row = declarations.get(type);
  if (!row ||
      row.linked !== entry.NSPrivacyCollectedDataTypeLinked ||
      row.tracking !== entry.NSPrivacyCollectedDataTypeTracking ||
      row.purpose !== 'App Functionality' ||
      entry.NSPrivacyCollectedDataTypePurposes.join(',') !== 'NSPrivacyCollectedDataTypePurposeAppFunctionality') {
    problems.push(`Connect privacy row does not match the manifest for ${type}`);
  }
}
for (const type of declarations.keys()) {
  if (!manifestTypes.has(type)) problems.push(`Connect lists ${type}, which is absent from the manifest`);
}

const reviewNotes = read('REVIEW_NOTES.md').split(/^---\r?$/m)[1]?.trim();
if (!reviewNotes || /<[^>]+>|\b(?:TODO|REPLACE)\b/.test(reviewNotes)) {
  problems.push('Review Notes need a paste-ready section without unresolved placeholders');
} else if (Buffer.byteLength(reviewNotes) >= 4000) {
  problems.push('Review Notes must leave room for the private second demo login within Apple’s 4000-byte limit');
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log('Canadian English metadata, review notes and privacy worksheet pass the repository preflight.');
}
