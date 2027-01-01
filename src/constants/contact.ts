// The address users are told to write to — in the three legal screens and both
// Settings support rows. One constant, because it had been typed out seven
// times across four files, and an address that changes in three of those places
// and is missed in the fourth sends someone's safety report to a dead inbox.
//
// This is the published contact Guideline 1.2 requires. Report alerts go to
// whoever REPORT_ALERT_TO names (supabase/functions/report-alert) and fall back
// to this address, which is also where a reply to a report confirmation lands.
export const SUPPORT_EMAIL = 'axis.app@outlook.com';
