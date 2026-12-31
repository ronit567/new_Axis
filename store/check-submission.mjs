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

const connectLabels = new Map([
  ['EmailAddress', 'Contact Info → Email Address'],
  ['Name', 'Contact Info → Name'],
  ['UserID', 'Identifiers → User ID'],
  ['PhotosorVideos', 'User Content → Photos or Videos'],
  ['EmailsOrTextMessages', 'User Content → Emails or Text Messages'],
  ['OtherUserContent', 'User Content → Other User Content'],
  ['ProductInteraction', 'Usage Data → Product Interaction'],
  ['CrashData', 'Diagnostics → Crash Data'],
  ['OtherDiagnosticData', 'Diagnostics → Other Diagnostic Data'],
  ['DeviceID', 'Identifiers → Device ID'],
  ['SearchHistory', 'Search History'],
]);
const expectedPurpose = 'App Functionality';
const worksheet = read('APP_STORE_CONNECT_ANSWERS.md');
const privacySections = worksheet.split(/^## App Privacy[ \t]*\r?$/m);
if (privacySections.length !== 2) problems.push('Expected exactly one App Privacy section');

const privacySection = privacySections[1]?.split(/^## /m)[0] ?? '';
const privacyLines = privacySection.split(/\r?\n/).map((line) => line.trimEnd());
const tableStart = privacyLines.findIndex((line) => line.includes('|'));
if (privacyLines.some((line) => /^\s*(?:```|~~~)/.test(line))) {
  problems.push('The App Privacy worksheet must be a Markdown table outside code fences');
}
const header = '| App Store Connect data type | Manifest suffix | Linked | Tracking | Purpose | Source |';
if (tableStart === -1 || privacyLines[tableStart] !== header ||
    privacyLines[tableStart + 1] !== '| --- | --- | --- | --- | --- | --- |') {
  problems.push('Malformed App Privacy table header or separator');
}
const table = [];
let insideTable = true;
for (const line of privacyLines.slice(tableStart + 2)) {
  if (!line) {
    insideTable = false;
  } else if (insideTable) {
    table.push(line);
  } else if (line.includes('|')) {
    problems.push(`App Privacy rows must appear in one contiguous table: ${line}`);
  }
}
const declarations = new Map();
for (const line of table) {
  const row = line.match(/^\| ([^|]+) \| `(\w+)` \| (Yes|No) \| (Yes|No) \| ([^|]+) \| ([^|]+) \|$/);
  if (!row || row.slice(1).some((value) => !value.trim())) {
    problems.push(`Malformed App Privacy data row: ${line}`);
    continue;
  }
  const [, label, type, linked, tracking, purpose] = row;
  if (declarations.has(type)) problems.push(`Duplicate Connect privacy row for ${type}`);
  if (connectLabels.get(type) !== label) problems.push(`Unexpected Connect label for ${type}: ${label}`);
  if (purpose !== expectedPurpose) problems.push(`Unsupported Connect purpose for ${type}: ${purpose}`);
  if (tracking !== 'No') problems.push(`Connect declares tracking for ${type}`);
  declarations.set(type, { linked: linked === 'Yes', tracking: tracking === 'Yes' });
}

const manifestTypes = new Set();
for (const entry of manifest?.NSPrivacyCollectedDataTypes ?? []) {
  const type = entry.NSPrivacyCollectedDataType?.match(/^NSPrivacyCollectedDataType(\w+)$/)?.[1];
  if (!type || !connectLabels.has(type)) {
    problems.push(`Unrecognized manifest privacy type: ${entry.NSPrivacyCollectedDataType}`);
    continue;
  }
  if (manifestTypes.has(type)) problems.push(`Duplicate manifest privacy type ${type}`);
  manifestTypes.add(type);

  const row = declarations.get(type);
  if (!row ||
      row.linked !== entry.NSPrivacyCollectedDataTypeLinked ||
      row.tracking !== entry.NSPrivacyCollectedDataTypeTracking ||
      entry.NSPrivacyCollectedDataTypePurposes?.length !== 1 ||
      entry.NSPrivacyCollectedDataTypePurposes[0] !== 'NSPrivacyCollectedDataTypePurposeAppFunctionality') {
    problems.push(`Connect privacy row does not match the manifest for ${type}`);
  }
}
for (const type of connectLabels.keys()) {
  if (!manifestTypes.has(type)) problems.push(`Missing manifest privacy type ${type}`);
}
if (declarations.get('DeviceID')?.linked !== true) {
  problems.push('Connect must disclose Device ID as linked to the user');
}
if (declarations.get('SearchHistory')?.linked !== true) {
  problems.push('Connect must disclose Search History as linked to the user');
}
if (declarations.get('OtherDiagnosticData')?.linked !== false) {
  problems.push('Connect must disclose Other Diagnostic Data as unlinked');
}

const appleNotesLimit = 4000;
const privateLoginReserve = 200;
const notes = read('REVIEW_NOTES.md');
const divider = /^---[ \t]*\r?$/m.exec(notes);
const reviewNotes = divider && notes.slice(divider.index + divider[0].length).trim();
if (!reviewNotes || /<[^>]+>|\b(?:TODO|REPLACE|TBD|FIXME)(?:_\w+)?\b/i.test(reviewNotes)) {
  problems.push('Review Notes need a paste-ready section without unresolved placeholders');
} else if (Buffer.byteLength(reviewNotes) > appleNotesLimit - privateLoginReserve) {
  problems.push(`Review Notes must reserve ${privateLoginReserve} bytes for the private second demo login`);
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log('Canadian English metadata, review notes and privacy worksheet pass the repository preflight.');
}
