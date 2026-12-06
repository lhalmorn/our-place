// Shared-database settings. Leave SYNC null to run with no database (each phone saves locally; partners exchange a link).
// When a database is wired in, set SYNC = { kind: 'firestore', ... } and the app will sync votes automatically.
window.SYNC = null;
