-- Enterprise Mock Suite — database schema (SQLite)
-- AUTO-GENERATED from src/lib/schema.sql by scripts/gen-sqlite-schema.mjs — do not edit by hand.
-- Safe to re-run: drops and recreates all tables.

PRAGMA foreign_keys = OFF;
DROP TABLE IF EXISTS tg_chat_actions;
DROP TABLE IF EXISTS tg_updates;
DROP TABLE IF EXISTS tg_messages;
DROP TABLE IF EXISTS tg_chat_members;
DROP TABLE IF EXISTS tg_chats;
DROP TABLE IF EXISTS tg_bots;
DROP TABLE IF EXISTS dev_ticket_events;
DROP TABLE IF EXISTS dev_ticket_assets;
DROP TABLE IF EXISTS dev_ticket_items;
DROP TABLE IF EXISTS dev_tickets;
DROP TABLE IF EXISTS dev_assets;
DROP TABLE IF EXISTS cp_assessment_items;
DROP TABLE IF EXISTS cp_assessments;
DROP TABLE IF EXISTS cp_competencies;
DROP TABLE IF EXISTS rm_bookings;
DROP TABLE IF EXISTS rm_rooms;
DROP TABLE IF EXISTS trn_exam_results;
DROP TABLE IF EXISTS trn_enrollments;
DROP TABLE IF EXISTS trn_classes;
DROP TABLE IF EXISTS trn_exams;
DROP TABLE IF EXISTS trn_courses;
DROP TABLE IF EXISTS trn_trainers;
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
DROP TABLE IF EXISTS chat_reads;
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
  client_msg_id TEXT,
  edited_at   TEXT,
  deleted_at  TEXT,
  deleted_by  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX chat_messages_channel_idx ON chat_messages (channel_id, created_at);

CREATE TABLE chat_reads (
  channel_id INTEGER NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  last_read_message_id INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (channel_id, email)
);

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

-- ───────────────────────────── Employee competency assessment ─────────────────────────────
CREATE TABLE cp_competencies (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT UNIQUE NOT NULL,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'technical', -- technical | behavioral | leadership | domain
  job_family   TEXT NOT NULL DEFAULT 'all', -- all | engineering | sales | people | finance | product | it | leadership
  description  TEXT NOT NULL DEFAULT '',
  target_level INTEGER NOT NULL DEFAULT 3, -- required level on the 1-5 scale
  weight       REAL NOT NULL DEFAULT 1,
  course_codes TEXT NOT NULL DEFAULT '[]', -- training courses recommended when the rating is below target
  status       TEXT NOT NULL DEFAULT 'active', -- active | archived
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE cp_assessments (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_email     TEXT NOT NULL,
  reviewer_email     TEXT NOT NULL,
  period             TEXT NOT NULL, -- e.g. 2026-H2
  review_type        TEXT NOT NULL DEFAULT 'annual', -- annual | mid_year | probation | ojt_review | quarterly
  status             TEXT NOT NULL DEFAULT 'draft', -- draft | self_submitted | manager_reviewed | finalized
  due_date           TEXT,
  overall_score      REAL,
  overall_level      TEXT,
  strengths          TEXT NOT NULL DEFAULT '',
  gaps               TEXT NOT NULL DEFAULT '',
  development_plan   TEXT NOT NULL DEFAULT '',
  self_comment       TEXT NOT NULL DEFAULT '',
  reviewer_comment   TEXT NOT NULL DEFAULT '',
  self_submitted_at  TEXT,
  manager_reviewed_at TEXT,
  finalized_at       TEXT,
  finalized_by       TEXT,
  created_by         TEXT,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (employee_email, period)
);

CREATE TABLE cp_assessment_items (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  assessment_id    INTEGER NOT NULL REFERENCES cp_assessments(id) ON DELETE CASCADE,
  competency_id    INTEGER NOT NULL REFERENCES cp_competencies(id),
  target_level     INTEGER NOT NULL DEFAULT 3, -- snapshot of the competency target when the assessment was created
  weight           REAL NOT NULL DEFAULT 1,
  self_rating      INTEGER, -- 1..5
  manager_rating   INTEGER, -- 1..5
  final_rating     INTEGER, -- 1..5 (manager rating, optionally calibrated)
  self_comment     TEXT NOT NULL DEFAULT '',
  manager_comment  TEXT NOT NULL DEFAULT '',
  UNIQUE (assessment_id, competency_id)
);

-- ───────────────────────────── Meeting room booking ─────────────────────────────
CREATE TABLE rm_rooms (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT UNIQUE NOT NULL,
  location    TEXT NOT NULL DEFAULT '',
  capacity    INTEGER NOT NULL DEFAULT 4, -- max seats
  open_time   TEXT NOT NULL DEFAULT '08:30', -- HH:MM on a 30-minute grid
  close_time  TEXT NOT NULL DEFAULT '17:30', -- HH:MM on a 30-minute grid (end of the last bookable block)
  amenities   TEXT NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'active', -- active | maintenance | inactive
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE rm_bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id         INTEGER NOT NULL REFERENCES rm_rooms(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  purpose         TEXT NOT NULL DEFAULT '',
  organizer_email TEXT NOT NULL,
  attendees       TEXT NOT NULL DEFAULT '[]',
  booking_date    TEXT NOT NULL,
  start_time      TEXT NOT NULL, -- HH:MM on a 30-minute boundary
  end_time        TEXT NOT NULL, -- HH:MM on a 30-minute boundary (exclusive)
  status          TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | cancelled
  cancel_reason   TEXT NOT NULL DEFAULT '',
  created_by      TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX rm_bookings_room_date_idx ON rm_bookings (room_id, booking_date);

-- ───────────────────────────── Training (LMS) ─────────────────────────────
CREATE TABLE trn_trainers (
  email            TEXT PRIMARY KEY,
  trainer_role     TEXT NOT NULL, -- master_trainer | trainer_officer
  specialization   TEXT NOT NULL DEFAULT '',
  years_experience INTEGER NOT NULL DEFAULT 0,
  bio              TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE trn_courses (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  code           TEXT UNIQUE NOT NULL,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  audience       TEXT NOT NULL DEFAULT 'employee', -- fresher | ojt | employee
  category       TEXT NOT NULL DEFAULT 'General',
  duration_hours INTEGER NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active', -- active | draft | archived
  created_by     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE trn_exams (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id        INTEGER NOT NULL REFERENCES trn_courses(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  kind             TEXT NOT NULL DEFAULT 'quiz', -- quiz | midterm | practical | final
  sequence_no      INTEGER NOT NULL DEFAULT 1,
  weight           REAL NOT NULL DEFAULT 0, -- contribution to the course score (%)
  max_score        REAL NOT NULL DEFAULT 100,
  pass_score       REAL NOT NULL DEFAULT 70,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  instructions     TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE trn_classes (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  code                  TEXT UNIQUE NOT NULL,
  name                  TEXT NOT NULL,
  course_id             INTEGER NOT NULL REFERENCES trn_courses(id) ON DELETE CASCADE,
  status                TEXT NOT NULL DEFAULT 'planned', -- planned | ongoing | completed | cancelled
  start_date            TEXT NOT NULL,
  end_date              TEXT NOT NULL,
  mode                  TEXT NOT NULL DEFAULT 'onsite', -- onsite | online | hybrid
  location              TEXT NOT NULL DEFAULT '',
  max_seats             INTEGER NOT NULL DEFAULT 20,
  master_trainer_email  TEXT NOT NULL REFERENCES trn_trainers(email),
  trainer_officer_email TEXT NOT NULL REFERENCES trn_trainers(email),
  created_by            TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE trn_enrollments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id       INTEGER NOT NULL REFERENCES trn_classes(id) ON DELETE CASCADE,
  trainee_email  TEXT NOT NULL,
  trainee_type   TEXT NOT NULL, -- fresher | ojt | employee (must match the course audience)
  status         TEXT NOT NULL DEFAULT 'enrolled', -- enrolled | in_progress | completed | dropped
  enrolled_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  completed_at   TEXT,
  certificate_no TEXT,
  UNIQUE (class_id, trainee_email)
);

CREATE TABLE trn_exam_results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  exam_id       INTEGER NOT NULL REFERENCES trn_exams(id) ON DELETE CASCADE,
  class_id      INTEGER NOT NULL REFERENCES trn_classes(id) ON DELETE CASCADE,
  trainee_email TEXT NOT NULL,
  attempt_no    INTEGER NOT NULL DEFAULT 1,
  score         REAL,
  result        TEXT NOT NULL DEFAULT 'pending', -- passed | failed | absent | pending
  graded_by     TEXT,
  note          TEXT NOT NULL DEFAULT '',
  recorded_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (exam_id, class_id, trainee_email, attempt_no)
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

-- ───────────────────────────── Device registry & provisioning ─────────────────────────────
CREATE TABLE dev_assets (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_code     TEXT UNIQUE NOT NULL,       -- e.g. ACME-PC-0001, ACME-LT-0001, ACME-MN-0001, ACME-TC-0001
  device_type    TEXT NOT NULL,              -- case_pc | laptop | monitor | thinclient
  brand          TEXT NOT NULL DEFAULT '',
  model          TEXT NOT NULL DEFAULT '',
  serial_number  TEXT UNIQUE NOT NULL,
  status         TEXT NOT NULL DEFAULT 'in_stock', -- in_stock | reserved | assigned | maintenance | retired
  holder_email   TEXT,                       -- employee account holding or awaiting the device
  location       TEXT NOT NULL DEFAULT '',
  purchase_date  TEXT,
  warranty_until TEXT,
  notes          TEXT NOT NULL DEFAULT '',
  assigned_at    TEXT,                -- when the asset code was assigned to the employee account
  provisioned_at TEXT,                -- when the device was handed over to the employee
  retired_at     TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dev_assets_holder_idx ON dev_assets (holder_email, status);
CREATE INDEX dev_assets_type_status_idx ON dev_assets (device_type, status);

CREATE TABLE dev_tickets (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_no        TEXT UNIQUE NOT NULL,      -- PRV-YYYY-NNNN
  employee_email   TEXT NOT NULL,
  requested_by     TEXT NOT NULL,
  reason           TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'created', -- created | checked | approved | assigned | provisioned | closed | cancelled
  check_result     TEXT,
  checked_by       TEXT,
  checked_at       TEXT,
  approved_by      TEXT,
  approved_at      TEXT,
  approval_note    TEXT NOT NULL DEFAULT '',
  assigned_by      TEXT,
  assigned_at      TEXT,
  provisioned_by   TEXT,
  provisioned_at   TEXT,
  closed_by        TEXT,
  closed_at        TEXT,
  cancelled_by     TEXT,
  cancelled_at     TEXT,
  cancel_reason    TEXT NOT NULL DEFAULT '',
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dev_tickets_employee_idx ON dev_tickets (employee_email, status);

CREATE TABLE dev_ticket_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id    INTEGER NOT NULL REFERENCES dev_tickets(id) ON DELETE CASCADE,
  device_type  TEXT NOT NULL,
  quantity     INTEGER NOT NULL DEFAULT 1,
  note         TEXT NOT NULL DEFAULT ''
);

CREATE TABLE dev_ticket_assets (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id    INTEGER NOT NULL REFERENCES dev_tickets(id) ON DELETE CASCADE,
  asset_id     INTEGER NOT NULL REFERENCES dev_assets(id),
  device_type  TEXT NOT NULL,
  assigned_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  released_at  TEXT,
  UNIQUE (ticket_id, asset_id)
);

CREATE TABLE dev_ticket_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id    INTEGER NOT NULL REFERENCES dev_tickets(id) ON DELETE CASCADE,
  action       TEXT NOT NULL, -- created | check_failed | checked | approved | assigned | provisioned | closed | cancelled | email_sent
  actor_email  TEXT,
  note         TEXT NOT NULL DEFAULT '',
  details      TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dev_ticket_events_ticket_idx ON dev_ticket_events (ticket_id, created_at);

-- ───────────────────────────── Telegram mock (bots, chats, updates) ─────────────────────────────
CREATE TABLE tg_bots (
  id                        INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id                    INTEGER UNIQUE NOT NULL,      -- Telegram-style numeric bot user id
  username                  TEXT UNIQUE NOT NULL,        -- without @, e.g. acme_helpdesk_bot
  first_name                TEXT NOT NULL,
  last_name                 TEXT NOT NULL DEFAULT '',
  token                     TEXT UNIQUE NOT NULL,        -- Bot API token: <bot_id>:<secret>
  description               TEXT NOT NULL DEFAULT '',
  owner_email               TEXT,
  status                    TEXT NOT NULL DEFAULT 'active', -- active | disabled
  webhook_url               TEXT,
  last_confirmed_update_id  INTEGER NOT NULL DEFAULT 0,      -- highest update_id confirmed via getUpdates offset
  created_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at                TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE tg_chats (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     INTEGER UNIQUE NOT NULL,                    -- Telegram chat id (positive private, negative group/supergroup/channel)
  type        TEXT NOT NULL DEFAULT 'private',           -- private | group | supergroup | channel
  title       TEXT NOT NULL DEFAULT '',
  username    TEXT,
  topic       TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE tg_chat_members (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     INTEGER NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  member_type TEXT NOT NULL,                             -- user | bot
  user_email  TEXT,
  bot_id      INTEGER REFERENCES tg_bots(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'member',            -- member | admin
  joined_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX tg_chat_members_chat_idx ON tg_chat_members (chat_id);

CREATE TABLE tg_messages (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id             INTEGER NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  message_id          INTEGER NOT NULL,                      -- sequential per chat
  from_type           TEXT NOT NULL,                     -- user | bot
  from_user_email     TEXT,
  from_bot_id         INTEGER REFERENCES tg_bots(id) ON DELETE SET NULL,
  text                TEXT NOT NULL DEFAULT '',
  parse_mode          TEXT NOT NULL DEFAULT '',
  reply_to_message_id INTEGER,
  edited_at           TEXT,
  deleted_at          TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (chat_id, message_id)
);
CREATE INDEX tg_messages_chat_idx ON tg_messages (chat_id, message_id);

CREATE TABLE tg_updates (
  update_id       INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id          INTEGER NOT NULL REFERENCES tg_bots(id) ON DELETE CASCADE,
  chat_id         INTEGER NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  message_row_id  INTEGER NOT NULL REFERENCES tg_messages(id) ON DELETE CASCADE,
  update_type     TEXT NOT NULL DEFAULT 'message',       -- message | edited_message | channel_post ...
  payload         TEXT NOT NULL,                        -- Telegram Update payload without update_id (e.g. { "message": {...} })
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX tg_updates_bot_idx ON tg_updates (bot_id, update_id);

CREATE TABLE tg_chat_actions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    INTEGER NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  bot_id     INTEGER REFERENCES tg_bots(id) ON DELETE CASCADE,
  user_email TEXT,
  action     TEXT NOT NULL,                              -- typing | upload_photo | upload_document ...
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX tg_chat_actions_chat_idx ON tg_chat_actions (chat_id, created_at DESC);

PRAGMA foreign_keys = ON;
