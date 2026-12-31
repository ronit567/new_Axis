import { readFileSync } from 'node:fs';

// Changes to the release checklist must explicitly account for removed or new gates.
const expectedIds = new Set([
  'R01', 'R02', 'R03', 'R04', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18', 'R19',
  'R24', 'R25', 'R26', 'R27', 'R28', 'R31', 'R34', 'R35', 'R36', 'R37', 'R38',
]);
const submit = process.argv.includes('--submit');
const ledger = readFileSync(new URL('../docs/STORE_READINESS.md', import.meta.url), 'utf8');
const itemsHeader = '| Id | Source | Owner | Status | Required verification |';
const itemsSeparator = '| --- | --- | --- | --- | --- |';
const headings = new Map();
const rows = new Map();
const verified = new Set();
let failed = false;
let section;
let tableLine = 0;

const fail = (message) => {
  console.log(`FAIL: ${message}`);
  failed = true;
};

const placeholder = /<[^>]+>|\b(?:todo\w*|tbd|pending|placeholder|replace\w*|fill[_ -]?me|xxx)\b/i;
const emptySummary = /^(?:pending|unknown|none|n\/?a|done|verified|passed|proof added|looks good)[.!]?$/i;
function validEvidence(date, reference, summary) {
  const parsed = new Date(date);
  const validDate = !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date
    && date <= new Date().toISOString().slice(0, 10);
  const url = URL.parse(reference);
  const validReference = /^private:[A-Za-z0-9][A-Za-z0-9._/-]{2,}$/.test(reference) ||
    (url?.protocol === 'https:' && url.hostname.includes('.') &&
      !/^(?:www\.)?example\.(?:com|net|org)$/.test(url.hostname) &&
      !url.username && !url.password && url.pathname !== '/');
  return validDate && validReference && !placeholder.test(reference) &&
    !placeholder.test(summary) && !/\b(?:await(?:ing|s)?|not(?: yet)? (?:been )?(?:tested|verified|checked)|needs? verification)\b/i.test(summary) && !emptySummary.test(summary) && /\p{L}.*\s+.*\p{L}/u.test(summary);
}

for (const rawLine of ledger.split(/\r?\n/)) {
  const line = rawLine.trim();
  if (line.startsWith('## ')) {
    section = line.slice(3);
    headings.set(section, (headings.get(section) ?? 0) + 1);
    continue;
  }
  if (section === 'Items' && line.startsWith('|')) {
    tableLine += 1;
    if (tableLine <= 2) {
      if (line !== (tableLine === 1 ? itemsHeader : itemsSeparator)) {
        fail('Malformed release table header or separator');
      }
      continue;
    }

    const fields = line.split('|').map((field) => field.trim());
    const [, id, source, owner, status, detail, end] = fields;
    if (fields.length !== 7 || end || !expectedIds.has(id) || rows.has(id) ||
        !source || !['agent', 'you'].includes(owner) || !['open', 'done'].includes(status) || !detail) {
      fail(`Invalid or duplicate release row: ${line}`);
      continue;
    }
    rows.set(id, { owner, status, detail });
  }

  if (section === 'Evidence' && line.startsWith('-')) {
    const entry = line.match(/^- (R\d{2}) (\d{4}-\d{2}-\d{2}) \| (\S+) \| ([^|]+)$/);
    if (!entry || !expectedIds.has(entry[1]) || !validEvidence(entry[2], entry[3], entry[4])) {
      fail(`Invalid date, reference or summary in verification evidence for ${entry?.[1] ?? 'a release row'}`);
      continue;
    }
    verified.add(entry[1]);
  }
}

for (const heading of ['Items', 'Evidence']) {
  if (headings.get(heading) !== 1) fail(`Expected exactly one ${heading} section`);
}
for (const id of expectedIds) {
  const row = rows.get(id);
  if (!row) {
    fail(`Missing required release row ${id}`);
  } else if (row.status === 'done') {
    if (!verified.has(id)) fail(`${id} is marked done without valid verification evidence`);
  } else if (row.owner === 'agent' || submit) {
    fail(`${id} — ${row.detail}`);
  } else {
    console.log(`NEEDS YOU: ${id} — ${row.detail}`);
  }
}
if (!failed) console.log('PASS: release ledger requirements for this mode');
process.exitCode = failed ? 1 : 0;
