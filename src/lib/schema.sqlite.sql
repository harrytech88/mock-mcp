-- Enterprise Mock Suite — database schema (SQLite)
-- AUTO-GENERATED from src/lib/schema.sql by scripts/gen-sqlite-schema.mjs — do not edit by hand.
-- Safe to re-run: drops and recreates all tables.

PRAGMA foreign_keys = OFF;
DROP TABLE IF EXISTS idn_events;
DROP TABLE IF EXISTS idn_app_assignments;
DROP TABLE IF EXISTS idn_apps;
DROP TABLE IF EXISTS idn_group_members;
DROP TABLE IF EXISTS idn_groups;
DROP TABLE IF EXISTS crm_activities;
DROP TABLE IF EXISTS crm_opportunities;
DROP TABLE IF EXISTS crm_leads;
DROP TABLE IF EXISTS crm_contacts;
DROP TABLE IF EXISTS crm_accounts;
DROP TABLE IF EXISTS hr_time_off;
DROP TABLE IF EXISTS itsm_comments;
DROP TABLE IF EXISTS itsm_tickets;
DROP TABLE IF EXISTS itsm_groups;
DROP TABLE IF EXISTS doc_comments;
DROP TABLE IF EXISTS doc_page_versions;
DROP TABLE IF EXISTS doc_pages;
DROP TABLE IF EXISTS doc_spaces;
DROP TABLE IF EXISTS chat_messages;
DROP TABLE IF EXISTS chat_members;
DROP TABLE IF EXISTS chat_channels;
DROP TABLE IF EXISTS cal_chat;
DROP TABLE IF EXISTS cal_attendees;
DROP TABLE IF EXISTS cal_events;
DROP TABLE IF EXISTS sp_shares;
DROP TABLE IF EXISTS sp_versions;
DROP TABLE IF EXISTS sp_items;
DROP TABLE IF EXISTS sp_sites;
DROP TABLE IF EXISTS jira_history;
DROP TABLE IF EXISTS jira_comments;
DROP TABLE IF EXISTS jira_issues;
DROP TABLE IF EXISTS jira_sprints;
DROP TABLE IF EXISTS jira_projects;
DROP TABLE IF EXISTS emails;
DROP TABLE IF EXISTS api_keys;
DROP TABLE IF EXISTS users;


-- ───────────────────────────── Directory ─────────────────────────────
CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  job_title     TEXT NOT NULL DEFAULT '',
  department    TEXT NOT NULL DEFAULT '',
  location      TEXT NOT NULL DEFAULT '',
  timezone      TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  manager_email TEXT,
  employee_id   TEXT,
  phone         TEXT,
  hire_date     TEXT,
  employment_type TEXT NOT NULL DEFAULT 'Full-time',
  status        TEXT NOT NULL DEFAULT 'active',
  avatar_color  TEXT NOT NULL DEFAULT '#0972d3',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────────── API keys (bearer auth) ─────────────────────────────
CREATE TABLE api_keys (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  prefix        TEXT NOT NULL,               -- first characters of the raw key, safe to display
  key_hash      TEXT UNIQUE NOT NULL,        -- sha256(raw key); the raw key is never stored
  owner_email   TEXT NOT NULL,               -- acting user for requests made with this key
  scopes        TEXT NOT NULL DEFAULT '["*"]',
  status        TEXT NOT NULL DEFAULT 'active', -- active | revoked
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at  TEXT,
  expires_at    TEXT,
  revoked_at    TEXT,
  request_count INTEGER NOT NULL DEFAULT 0
);

-- ───────────────────────────── Mail ─────────────────────────────
CREATE TABLE emails (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  mailbox      TEXT NOT NULL,
  folder       TEXT NOT NULL DEFAULT 'inbox', -- inbox | sent | drafts | archive | trash | spam
  from_email   TEXT NOT NULL,
  from_name    TEXT,
  to_emails    TEXT NOT NULL DEFAULT '[]',
  cc_emails    TEXT NOT NULL DEFAULT '[]',
  bcc_emails   TEXT NOT NULL DEFAULT '[]',
  subject      TEXT NOT NULL DEFAULT '(no subject)',
  body         TEXT NOT NULL DEFAULT '',
  importance   TEXT NOT NULL DEFAULT 'normal', -- low | normal | high
  is_read      INTEGER NOT NULL DEFAULT 0,
  is_starred   INTEGER NOT NULL DEFAULT 0,
  thread_id    TEXT NOT NULL,
  in_reply_to  INTEGER REFERENCES emails(id) ON DELETE SET NULL,
  attachments  TEXT NOT NULL DEFAULT '[]',
  received_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at      TEXT
);
CREATE INDEX emails_mailbox_folder_idx ON emails (mailbox, folder, received_at DESC);
CREATE INDEX emails_thread_idx ON emails (thread_id);

-- ───────────────────────────── Jira ─────────────────────────────
CREATE TABLE jira_projects (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  key         TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  lead_email  TEXT,
  color       TEXT NOT NULL DEFAULT '#0052cc',
  issue_seq   INTEGER NOT NULL DEFAULT 100,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE jira_sprints (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES jira_projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  goal       TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'future', -- future | active | closed
  start_date TEXT,
  end_date   TEXT
);

CREATE TABLE jira_issues (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  key            TEXT UNIQUE NOT NULL,
  project_id     INTEGER NOT NULL REFERENCES jira_projects(id) ON DELETE CASCADE,
  summary        TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  issue_type     TEXT NOT NULL DEFAULT 'Task', -- Task | Bug | Story | Epic | Incident | Sub-task
  status         TEXT NOT NULL DEFAULT 'To Do', -- To Do | In Progress | In Review | Blocked | Done
  priority       TEXT NOT NULL DEFAULT 'Medium', -- Highest | High | Medium | Low | Lowest
  assignee_email TEXT,
  reporter_email TEXT,
  labels         TEXT NOT NULL DEFAULT '[]',
  sprint_id      INTEGER REFERENCES jira_sprints(id) ON DELETE SET NULL,
  story_points   INTEGER,
  due_date       TEXT,
  resolution     TEXT,
  parent_key     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX jira_issues_project_idx ON jira_issues (project_id);

CREATE TABLE jira_comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_key   TEXT NOT NULL REFERENCES jira_issues(key) ON DELETE CASCADE ON UPDATE CASCADE,
  author_email TEXT,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE jira_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_key   TEXT NOT NULL REFERENCES jira_issues(key) ON DELETE CASCADE ON UPDATE CASCADE,
  actor_email TEXT,
  field       TEXT NOT NULL,
  from_value  TEXT,
  to_value    TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────────── SharePoint ─────────────────────────────
CREATE TABLE sp_sites (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  slug        TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_email TEXT,
  color       TEXT NOT NULL DEFAULT '#03787c',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sp_items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id     INTEGER NOT NULL REFERENCES sp_sites(id) ON DELETE CASCADE,
  parent_id   INTEGER REFERENCES sp_items(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'file', -- file | folder
  mime_type   TEXT,
  encoding    TEXT NOT NULL DEFAULT 'utf8', -- utf8 | base64
  size        INTEGER NOT NULL DEFAULT 0,
  content     TEXT,
  version     INTEGER NOT NULL DEFAULT 1,
  created_by  TEXT,
  modified_by TEXT,
  description TEXT NOT NULL DEFAULT '',
  tags        TEXT NOT NULL DEFAULT '[]',
  is_deleted  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX sp_items_site_idx ON sp_items (site_id, parent_id);

CREATE TABLE sp_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     INTEGER NOT NULL REFERENCES sp_items(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  encoding    TEXT NOT NULL DEFAULT 'utf8',
  size        INTEGER NOT NULL DEFAULT 0,
  content     TEXT,
  modified_by TEXT,
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sp_shares (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER NOT NULL REFERENCES sp_items(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'read', -- read | edit | owner
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (item_id, email)
);

-- ───────────────────────────── Calendar / Teams ─────────────────────────────
CREATE TABLE cal_events (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  location        TEXT NOT NULL DEFAULT '',
  start_at        TEXT NOT NULL,
  end_at          TEXT NOT NULL,
  all_day         INTEGER NOT NULL DEFAULT 0,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  organizer_email TEXT NOT NULL,
  is_online       INTEGER NOT NULL DEFAULT 0,
  meeting_code    TEXT,
  join_url        TEXT,
  dial_in         TEXT,
  status          TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | cancelled
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX cal_events_start_idx ON cal_events (start_at);

CREATE TABLE cal_attendees (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id      INTEGER NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'required', -- organizer | required | optional
  response      TEXT NOT NULL DEFAULT 'needsAction', -- needsAction | accepted | tentative | declined
  responded_at  TEXT,
  UNIQUE (event_id, email)
);

CREATE TABLE cal_chat (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id    INTEGER NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE,
  author_email TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────────── Slack-style chat ─────────────────────────────
CREATE TABLE chat_channels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT UNIQUE NOT NULL,
  topic      TEXT NOT NULL DEFAULT '',
  purpose    TEXT NOT NULL DEFAULT '',
  is_private INTEGER NOT NULL DEFAULT 0,
  is_dm      INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE chat_members (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  PRIMARY KEY (channel_id, email)
);

CREATE TABLE chat_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id  INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  author_email TEXT NOT NULL,
  body        TEXT NOT NULL,
  parent_id   INTEGER REFERENCES chat_messages(id) ON DELETE CASCADE,
  reactions   TEXT NOT NULL DEFAULT '{}',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX chat_messages_channel_idx ON chat_messages (channel_id, created_at);

-- ───────────────────────────── Confluence-style docs ─────────────────────────────
CREATE TABLE doc_spaces (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  key         TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL DEFAULT '#0052cc',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE doc_pages (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  space_id          INTEGER NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  parent_id         INTEGER REFERENCES doc_pages(id) ON DELETE SET NULL,
  title             TEXT NOT NULL,
  body              TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'current', -- current | draft | archived
  version           INTEGER NOT NULL DEFAULT 1,
  author_email      TEXT,
  last_editor_email TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE doc_page_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id     INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  author_email TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE doc_comments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  page_id     INTEGER NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  author_email TEXT,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────────── ServiceNow-style ITSM ─────────────────────────────
CREATE TABLE itsm_groups (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT UNIQUE NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  email         TEXT,
  manager_email TEXT
);

CREATE TABLE itsm_tickets (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  number            TEXT UNIQUE NOT NULL,
  type              TEXT NOT NULL DEFAULT 'incident', -- incident | request | change
  short_description TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  category          TEXT NOT NULL DEFAULT 'General',
  priority          TEXT NOT NULL DEFAULT 'P3', -- P1 | P2 | P3 | P4
  impact            TEXT NOT NULL DEFAULT 'Moderate',
  urgency           TEXT NOT NULL DEFAULT 'Moderate',
  state             TEXT NOT NULL DEFAULT 'New', -- New | In Progress | On Hold | Resolved | Closed | Canceled
  requester_email   TEXT,
  assignee_email    TEXT,
  assignment_group  TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at       TEXT,
  sla_due_at        TEXT,
  resolution_notes  TEXT
);

CREATE TABLE itsm_comments (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_number   TEXT NOT NULL REFERENCES itsm_tickets(number) ON DELETE CASCADE ON UPDATE CASCADE,
  author_email    TEXT,
  body            TEXT NOT NULL,
  is_work_note    INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────────── Workday-style HR ─────────────────────────────
CREATE TABLE hr_time_off (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_email  TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'PTO', -- PTO | Sick | Parental | Unpaid | Training
  start_date      TEXT NOT NULL,
  end_date        TEXT NOT NULL,
  days            REAL NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | cancelled
  approver_email  TEXT,
  reason          TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at      TEXT,
  decision_note   TEXT
);

-- ───────────────────────────── Salesforce-style CRM ─────────────────────────────
CREATE TABLE crm_accounts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  industry       TEXT,
  website        TEXT,
  employees      INTEGER,
  annual_revenue REAL,
  owner_email    TEXT,
  type           TEXT NOT NULL DEFAULT 'Customer',
  billing_country TEXT,
  phone          TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE crm_contacts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER REFERENCES crm_accounts(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  title      TEXT,
  email      TEXT,
  phone      TEXT,
  owner_email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE crm_leads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  company     TEXT,
  title       TEXT,
  email       TEXT,
  phone       TEXT,
  source      TEXT,
  status      TEXT NOT NULL DEFAULT 'New', -- New | Contacted | Qualified | Unqualified | Converted
  rating      TEXT,
  owner_email TEXT,
  notes       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE crm_opportunities (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  account_id   INTEGER REFERENCES crm_accounts(id) ON DELETE CASCADE,
  stage        TEXT NOT NULL DEFAULT 'Prospecting',
  amount       REAL NOT NULL DEFAULT 0,
  close_date   TEXT,
  probability  INTEGER NOT NULL DEFAULT 10,
  owner_email  TEXT,
  lead_source  TEXT,
  next_step    TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE crm_activities (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  subject         TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'Task', -- Task | Call | Meeting | Email
  due_date        TEXT,
  status          TEXT NOT NULL DEFAULT 'Open', -- Open | Completed
  related_to_type TEXT, -- Account | Opportunity | Lead
  related_to_id   INTEGER,
  owner_email     TEXT,
  notes           TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────────────────────── Okta-style Identity ─────────────────────────────
CREATE TABLE idn_groups (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE idn_group_members (
  group_id INTEGER NOT NULL REFERENCES idn_groups(id) ON DELETE CASCADE,
  email    TEXT NOT NULL,
  PRIMARY KEY (group_id, email)
);

CREATE TABLE idn_apps (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  label        TEXT,
  category     TEXT,
  sso_type     TEXT NOT NULL DEFAULT 'SAML 2.0',
  status       TEXT NOT NULL DEFAULT 'ACTIVE',
  sign_on_url  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE idn_app_assignments (
  app_id      INTEGER NOT NULL REFERENCES idn_apps(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL, -- user | group
  target_id   TEXT NOT NULL, -- email for user, group name for group
  PRIMARY KEY (app_id, target_type, target_id)
);

CREATE TABLE idn_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type  TEXT NOT NULL,
  actor_email TEXT,
  target      TEXT,
  outcome     TEXT NOT NULL DEFAULT 'SUCCESS',
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

PRAGMA foreign_keys = ON;
