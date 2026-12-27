-- Enterprise Mock Suite — database schema (PostgreSQL)
-- Safe to re-run: drops and recreates all tables.

DROP TABLE IF EXISTS
  tg_chat_actions, tg_updates, tg_messages, tg_chat_members, tg_chats, tg_bots,
  dev_ticket_events, dev_ticket_assets, dev_ticket_items, dev_tickets, dev_assets,
  cp_assessment_items, cp_assessments, cp_competencies,
  rm_bookings, rm_rooms,
  trn_exam_results, trn_enrollments, trn_classes, trn_exams, trn_courses, trn_trainers,
  idn_events, idn_app_assignments, idn_apps, idn_group_members, idn_groups,
  crm_activities, crm_opportunities, crm_leads, crm_contacts, crm_accounts,
  hr_time_off,
  itsm_comments, itsm_tickets, itsm_groups,
  doc_comments, doc_page_versions, doc_pages, doc_spaces,
  chat_reads, chat_messages, chat_members, chat_channels,
  cal_chat, cal_attendees, cal_events,
  sp_shares, sp_versions, sp_items, sp_sites,
  jira_history, jira_comments, jira_issues, jira_sprints, jira_projects,
  emails, api_keys, users
CASCADE;

-- ───────────────────────────── Directory ─────────────────────────────
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  job_title     TEXT NOT NULL DEFAULT '',
  department    TEXT NOT NULL DEFAULT '',
  location      TEXT NOT NULL DEFAULT '',
  timezone      TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  manager_email TEXT,
  employee_id   TEXT,
  phone         TEXT,
  hire_date     DATE,
  employment_type TEXT NOT NULL DEFAULT 'Full-time',
  status        TEXT NOT NULL DEFAULT 'active',
  avatar_color  TEXT NOT NULL DEFAULT '#0972d3',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── API keys (bearer auth) ─────────────────────────────
CREATE TABLE api_keys (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  prefix        TEXT NOT NULL,               -- first characters of the raw key, safe to display
  key_hash      TEXT UNIQUE NOT NULL,        -- sha256(raw key); the raw key is never stored
  owner_email   TEXT NOT NULL,               -- acting user for requests made with this key
  scopes        JSONB NOT NULL DEFAULT '["*"]'::jsonb,
  status        TEXT NOT NULL DEFAULT 'active', -- active | revoked
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  expires_at    TIMESTAMPTZ,
  revoked_at    TIMESTAMPTZ,
  request_count INT NOT NULL DEFAULT 0
);

-- ───────────────────────────── Mail ─────────────────────────────
CREATE TABLE emails (
  id           SERIAL PRIMARY KEY,
  mailbox      TEXT NOT NULL,
  folder       TEXT NOT NULL DEFAULT 'inbox', -- inbox | sent | drafts | archive | trash | spam
  from_email   TEXT NOT NULL,
  from_name    TEXT,
  to_emails    JSONB NOT NULL DEFAULT '[]',
  cc_emails    JSONB NOT NULL DEFAULT '[]',
  bcc_emails   JSONB NOT NULL DEFAULT '[]',
  subject      TEXT NOT NULL DEFAULT '(no subject)',
  body         TEXT NOT NULL DEFAULT '',
  importance   TEXT NOT NULL DEFAULT 'normal', -- low | normal | high
  is_read      BOOLEAN NOT NULL DEFAULT false,
  is_starred   BOOLEAN NOT NULL DEFAULT false,
  thread_id    TEXT NOT NULL,
  in_reply_to  BIGINT REFERENCES emails(id) ON DELETE SET NULL,
  attachments  JSONB NOT NULL DEFAULT '[]',
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ
);
CREATE INDEX emails_mailbox_folder_idx ON emails (mailbox, folder, received_at DESC);
CREATE INDEX emails_thread_idx ON emails (thread_id);

-- ───────────────────────────── Jira ─────────────────────────────
CREATE TABLE jira_projects (
  id          SERIAL PRIMARY KEY,
  key         TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  lead_email  TEXT,
  color       TEXT NOT NULL DEFAULT '#0052cc',
  issue_seq   INT NOT NULL DEFAULT 100,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE jira_sprints (
  id         SERIAL PRIMARY KEY,
  project_id INT NOT NULL REFERENCES jira_projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  goal       TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'future', -- future | active | closed
  start_date DATE,
  end_date   DATE
);

CREATE TABLE jira_issues (
  id             SERIAL PRIMARY KEY,
  key            TEXT UNIQUE NOT NULL,
  project_id     INT NOT NULL REFERENCES jira_projects(id) ON DELETE CASCADE,
  summary        TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  issue_type     TEXT NOT NULL DEFAULT 'Task', -- Task | Bug | Story | Epic | Incident | Sub-task
  status         TEXT NOT NULL DEFAULT 'To Do', -- To Do | In Progress | In Review | Blocked | Done
  priority       TEXT NOT NULL DEFAULT 'Medium', -- Highest | High | Medium | Low | Lowest
  assignee_email TEXT,
  reporter_email TEXT,
  labels         JSONB NOT NULL DEFAULT '[]',
  sprint_id      INT REFERENCES jira_sprints(id) ON DELETE SET NULL,
  story_points   INT,
  due_date       DATE,
  resolution     TEXT,
  parent_key     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX jira_issues_project_idx ON jira_issues (project_id);

CREATE TABLE jira_comments (
  id          SERIAL PRIMARY KEY,
  issue_key   TEXT NOT NULL REFERENCES jira_issues(key) ON DELETE CASCADE ON UPDATE CASCADE,
  author_email TEXT,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE jira_history (
  id          SERIAL PRIMARY KEY,
  issue_key   TEXT NOT NULL REFERENCES jira_issues(key) ON DELETE CASCADE ON UPDATE CASCADE,
  actor_email TEXT,
  field       TEXT NOT NULL,
  from_value  TEXT,
  to_value    TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── SharePoint ─────────────────────────────
CREATE TABLE sp_sites (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  slug        TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_email TEXT,
  color       TEXT NOT NULL DEFAULT '#03787c',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sp_items (
  id          SERIAL PRIMARY KEY,
  site_id     INT NOT NULL REFERENCES sp_sites(id) ON DELETE CASCADE,
  parent_id   INT REFERENCES sp_items(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'file', -- file | folder
  mime_type   TEXT,
  encoding    TEXT NOT NULL DEFAULT 'utf8', -- utf8 | base64
  size        INT NOT NULL DEFAULT 0,
  content     TEXT,
  version     INT NOT NULL DEFAULT 1,
  created_by  TEXT,
  modified_by TEXT,
  description TEXT NOT NULL DEFAULT '',
  tags        JSONB NOT NULL DEFAULT '[]',
  is_deleted  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sp_items_site_idx ON sp_items (site_id, parent_id);

CREATE TABLE sp_versions (
  id          SERIAL PRIMARY KEY,
  item_id     INT NOT NULL REFERENCES sp_items(id) ON DELETE CASCADE,
  version     INT NOT NULL,
  encoding    TEXT NOT NULL DEFAULT 'utf8',
  size        INT NOT NULL DEFAULT 0,
  content     TEXT,
  modified_by TEXT,
  comment     TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sp_shares (
  id         SERIAL PRIMARY KEY,
  item_id    INT NOT NULL REFERENCES sp_items(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'read', -- read | edit | owner
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (item_id, email)
);

-- ───────────────────────────── Calendar / Teams ─────────────────────────────
CREATE TABLE cal_events (
  id              SERIAL PRIMARY KEY,
  title           TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  location        TEXT NOT NULL DEFAULT '',
  start_at        TIMESTAMPTZ NOT NULL,
  end_at          TIMESTAMPTZ NOT NULL,
  all_day         BOOLEAN NOT NULL DEFAULT false,
  timezone        TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',
  organizer_email TEXT NOT NULL,
  is_online       BOOLEAN NOT NULL DEFAULT false,
  meeting_code    TEXT,
  join_url        TEXT,
  dial_in         TEXT,
  status          TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | cancelled
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cal_events_start_idx ON cal_events (start_at);

CREATE TABLE cal_attendees (
  id            SERIAL PRIMARY KEY,
  event_id      INT NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE,
  email         TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'required', -- organizer | required | optional
  response      TEXT NOT NULL DEFAULT 'needsAction', -- needsAction | accepted | tentative | declined
  responded_at  TIMESTAMPTZ,
  UNIQUE (event_id, email)
);

CREATE TABLE cal_chat (
  id          SERIAL PRIMARY KEY,
  event_id    INT NOT NULL REFERENCES cal_events(id) ON DELETE CASCADE,
  author_email TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── Slack-style chat ─────────────────────────────
CREATE TABLE chat_channels (
  id         SERIAL PRIMARY KEY,
  name       TEXT UNIQUE NOT NULL,
  topic      TEXT NOT NULL DEFAULT '',
  purpose    TEXT NOT NULL DEFAULT '',
  is_private BOOLEAN NOT NULL DEFAULT false,
  is_dm      BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE chat_members (
  channel_id INT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  PRIMARY KEY (channel_id, email)
);

CREATE TABLE chat_messages (
  id          SERIAL PRIMARY KEY,
  channel_id  INT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  author_email TEXT NOT NULL,
  body        TEXT NOT NULL,
  parent_id   INT REFERENCES chat_messages(id) ON DELETE CASCADE,
  reactions   JSONB NOT NULL DEFAULT '{}',
  client_msg_id TEXT,
  edited_at   TIMESTAMPTZ,
  deleted_at  TIMESTAMPTZ,
  deleted_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_channel_idx ON chat_messages (channel_id, created_at);

CREATE TABLE chat_reads (
  channel_id INT NOT NULL REFERENCES chat_channels(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  last_read_message_id INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, email)
);

-- ───────────────────────────── Confluence-style docs ─────────────────────────────
CREATE TABLE doc_spaces (
  id          SERIAL PRIMARY KEY,
  key         TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL DEFAULT '#0052cc',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE doc_pages (
  id                SERIAL PRIMARY KEY,
  space_id          INT NOT NULL REFERENCES doc_spaces(id) ON DELETE CASCADE,
  parent_id         INT REFERENCES doc_pages(id) ON DELETE SET NULL,
  title             TEXT NOT NULL,
  body              TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'current', -- current | draft | archived
  version           INT NOT NULL DEFAULT 1,
  author_email      TEXT,
  last_editor_email TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE doc_page_versions (
  id          SERIAL PRIMARY KEY,
  page_id     INT NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  version     INT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  author_email TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE doc_comments (
  id          SERIAL PRIMARY KEY,
  page_id     INT NOT NULL REFERENCES doc_pages(id) ON DELETE CASCADE,
  author_email TEXT,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── ServiceNow-style ITSM ─────────────────────────────
CREATE TABLE itsm_groups (
  id            SERIAL PRIMARY KEY,
  name          TEXT UNIQUE NOT NULL,
  description   TEXT NOT NULL DEFAULT '',
  email         TEXT,
  manager_email TEXT
);

CREATE TABLE itsm_tickets (
  id                SERIAL PRIMARY KEY,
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
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at       TIMESTAMPTZ,
  sla_due_at        TIMESTAMPTZ,
  resolution_notes  TEXT
);

CREATE TABLE itsm_comments (
  id              SERIAL PRIMARY KEY,
  ticket_number   TEXT NOT NULL REFERENCES itsm_tickets(number) ON DELETE CASCADE ON UPDATE CASCADE,
  author_email    TEXT,
  body            TEXT NOT NULL,
  is_work_note    BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── Workday-style HR ─────────────────────────────
CREATE TABLE hr_time_off (
  id              SERIAL PRIMARY KEY,
  employee_email  TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'PTO', -- PTO | Sick | Parental | Unpaid | Training
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  days            NUMERIC(5,1) NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | cancelled
  approver_email  TEXT,
  reason          TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at      TIMESTAMPTZ,
  decision_note   TEXT
);

-- ───────────────────────────── Salesforce-style CRM ─────────────────────────────
CREATE TABLE crm_accounts (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  industry       TEXT,
  website        TEXT,
  employees      INT,
  annual_revenue NUMERIC,
  owner_email    TEXT,
  type           TEXT NOT NULL DEFAULT 'Customer',
  billing_country TEXT,
  phone          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crm_contacts (
  id         SERIAL PRIMARY KEY,
  account_id INT REFERENCES crm_accounts(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  title      TEXT,
  email      TEXT,
  phone      TEXT,
  owner_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crm_leads (
  id          SERIAL PRIMARY KEY,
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
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crm_opportunities (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  account_id   INT REFERENCES crm_accounts(id) ON DELETE CASCADE,
  stage        TEXT NOT NULL DEFAULT 'Prospecting',
  amount       NUMERIC NOT NULL DEFAULT 0,
  close_date   DATE,
  probability  INT NOT NULL DEFAULT 10,
  owner_email  TEXT,
  lead_source  TEXT,
  next_step    TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE crm_activities (
  id              SERIAL PRIMARY KEY,
  subject         TEXT NOT NULL,
  type            TEXT NOT NULL DEFAULT 'Task', -- Task | Call | Meeting | Email
  due_date        DATE,
  status          TEXT NOT NULL DEFAULT 'Open', -- Open | Completed
  related_to_type TEXT, -- Account | Opportunity | Lead
  related_to_id   INT,
  owner_email     TEXT,
  notes           TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── Employee competency assessment ─────────────────────────────
CREATE TABLE cp_competencies (
  id           SERIAL PRIMARY KEY,
  code         TEXT UNIQUE NOT NULL,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT 'technical', -- technical | behavioral | leadership | domain
  job_family   TEXT NOT NULL DEFAULT 'all', -- all | engineering | sales | people | finance | product | it | leadership
  description  TEXT NOT NULL DEFAULT '',
  target_level INT NOT NULL DEFAULT 3, -- required level on the 1-5 scale
  weight       NUMERIC(5,1) NOT NULL DEFAULT 1,
  course_codes JSONB NOT NULL DEFAULT '[]', -- training courses recommended when the rating is below target
  status       TEXT NOT NULL DEFAULT 'active', -- active | archived
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cp_assessments (
  id                 SERIAL PRIMARY KEY,
  employee_email     TEXT NOT NULL,
  reviewer_email     TEXT NOT NULL,
  period             TEXT NOT NULL, -- e.g. 2026-H2
  review_type        TEXT NOT NULL DEFAULT 'annual', -- annual | mid_year | probation | ojt_review | quarterly
  status             TEXT NOT NULL DEFAULT 'draft', -- draft | self_submitted | manager_reviewed | finalized
  due_date           DATE,
  overall_score      NUMERIC(4,2),
  overall_level      TEXT,
  strengths          TEXT NOT NULL DEFAULT '',
  gaps               TEXT NOT NULL DEFAULT '',
  development_plan   TEXT NOT NULL DEFAULT '',
  self_comment       TEXT NOT NULL DEFAULT '',
  reviewer_comment   TEXT NOT NULL DEFAULT '',
  self_submitted_at  TIMESTAMPTZ,
  manager_reviewed_at TIMESTAMPTZ,
  finalized_at       TIMESTAMPTZ,
  finalized_by       TEXT,
  created_by         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_email, period)
);

CREATE TABLE cp_assessment_items (
  id               SERIAL PRIMARY KEY,
  assessment_id    INT NOT NULL REFERENCES cp_assessments(id) ON DELETE CASCADE,
  competency_id    INT NOT NULL REFERENCES cp_competencies(id),
  target_level     INT NOT NULL DEFAULT 3, -- snapshot of the competency target when the assessment was created
  weight           NUMERIC(5,1) NOT NULL DEFAULT 1,
  self_rating      INT, -- 1..5
  manager_rating   INT, -- 1..5
  final_rating     INT, -- 1..5 (manager rating, optionally calibrated)
  self_comment     TEXT NOT NULL DEFAULT '',
  manager_comment  TEXT NOT NULL DEFAULT '',
  UNIQUE (assessment_id, competency_id)
);

-- ───────────────────────────── Meeting room booking ─────────────────────────────
CREATE TABLE rm_rooms (
  id          SERIAL PRIMARY KEY,
  name        TEXT UNIQUE NOT NULL,
  location    TEXT NOT NULL DEFAULT '',
  capacity    INT NOT NULL DEFAULT 4, -- max seats
  open_time   TEXT NOT NULL DEFAULT '08:30', -- HH:MM on a 30-minute grid
  close_time  TEXT NOT NULL DEFAULT '17:30', -- HH:MM on a 30-minute grid (end of the last bookable block)
  amenities   JSONB NOT NULL DEFAULT '[]',
  description TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'active', -- active | maintenance | inactive
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rm_bookings (
  id              SERIAL PRIMARY KEY,
  room_id         INT NOT NULL REFERENCES rm_rooms(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  purpose         TEXT NOT NULL DEFAULT '',
  organizer_email TEXT NOT NULL,
  attendees       JSONB NOT NULL DEFAULT '[]',
  booking_date    DATE NOT NULL,
  start_time      TEXT NOT NULL, -- HH:MM on a 30-minute boundary
  end_time        TEXT NOT NULL, -- HH:MM on a 30-minute boundary (exclusive)
  status          TEXT NOT NULL DEFAULT 'confirmed', -- confirmed | cancelled
  cancel_reason   TEXT NOT NULL DEFAULT '',
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX rm_bookings_room_date_idx ON rm_bookings (room_id, booking_date);

-- ───────────────────────────── Training (LMS) ─────────────────────────────
CREATE TABLE trn_trainers (
  email            TEXT PRIMARY KEY,
  trainer_role     TEXT NOT NULL, -- master_trainer | trainer_officer
  specialization   TEXT NOT NULL DEFAULT '',
  years_experience INT NOT NULL DEFAULT 0,
  bio              TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trn_courses (
  id             SERIAL PRIMARY KEY,
  code           TEXT UNIQUE NOT NULL,
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  audience       TEXT NOT NULL DEFAULT 'employee', -- fresher | ojt | employee
  category       TEXT NOT NULL DEFAULT 'General',
  duration_hours INT NOT NULL DEFAULT 0,
  status         TEXT NOT NULL DEFAULT 'active', -- active | draft | archived
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trn_exams (
  id               SERIAL PRIMARY KEY,
  course_id        INT NOT NULL REFERENCES trn_courses(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  kind             TEXT NOT NULL DEFAULT 'quiz', -- quiz | midterm | practical | final
  sequence_no      INT NOT NULL DEFAULT 1,
  weight           NUMERIC(5,1) NOT NULL DEFAULT 0, -- contribution to the course score (%)
  max_score        NUMERIC(5,1) NOT NULL DEFAULT 100,
  pass_score       NUMERIC(5,1) NOT NULL DEFAULT 70,
  duration_minutes INT NOT NULL DEFAULT 60,
  instructions     TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trn_classes (
  id                    SERIAL PRIMARY KEY,
  code                  TEXT UNIQUE NOT NULL,
  name                  TEXT NOT NULL,
  course_id             INT NOT NULL REFERENCES trn_courses(id) ON DELETE CASCADE,
  status                TEXT NOT NULL DEFAULT 'planned', -- planned | ongoing | completed | cancelled
  start_date            DATE NOT NULL,
  end_date              DATE NOT NULL,
  mode                  TEXT NOT NULL DEFAULT 'onsite', -- onsite | online | hybrid
  location              TEXT NOT NULL DEFAULT '',
  max_seats             INT NOT NULL DEFAULT 20,
  master_trainer_email  TEXT NOT NULL REFERENCES trn_trainers(email),
  trainer_officer_email TEXT NOT NULL REFERENCES trn_trainers(email),
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE trn_enrollments (
  id             SERIAL PRIMARY KEY,
  class_id       INT NOT NULL REFERENCES trn_classes(id) ON DELETE CASCADE,
  trainee_email  TEXT NOT NULL,
  trainee_type   TEXT NOT NULL, -- fresher | ojt | employee (must match the course audience)
  status         TEXT NOT NULL DEFAULT 'enrolled', -- enrolled | in_progress | completed | dropped
  enrolled_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at   TIMESTAMPTZ,
  certificate_no TEXT,
  UNIQUE (class_id, trainee_email)
);

CREATE TABLE trn_exam_results (
  id            SERIAL PRIMARY KEY,
  exam_id       INT NOT NULL REFERENCES trn_exams(id) ON DELETE CASCADE,
  class_id      INT NOT NULL REFERENCES trn_classes(id) ON DELETE CASCADE,
  trainee_email TEXT NOT NULL,
  attempt_no    INT NOT NULL DEFAULT 1,
  score         NUMERIC(5,1),
  result        TEXT NOT NULL DEFAULT 'pending', -- passed | failed | absent | pending
  graded_by     TEXT,
  note          TEXT NOT NULL DEFAULT '',
  recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (exam_id, class_id, trainee_email, attempt_no)
);

-- ───────────────────────────── Okta-style Identity ─────────────────────────────
CREATE TABLE idn_groups (
  id          SERIAL PRIMARY KEY,
  name        TEXT UNIQUE NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE idn_group_members (
  group_id INT NOT NULL REFERENCES idn_groups(id) ON DELETE CASCADE,
  email    TEXT NOT NULL,
  PRIMARY KEY (group_id, email)
);

CREATE TABLE idn_apps (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  label        TEXT,
  category     TEXT,
  sso_type     TEXT NOT NULL DEFAULT 'SAML 2.0',
  status       TEXT NOT NULL DEFAULT 'ACTIVE',
  sign_on_url  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE idn_app_assignments (
  app_id      INT NOT NULL REFERENCES idn_apps(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL, -- user | group
  target_id   TEXT NOT NULL, -- email for user, group name for group
  PRIMARY KEY (app_id, target_type, target_id)
);

CREATE TABLE idn_events (
  id          SERIAL PRIMARY KEY,
  event_type  TEXT NOT NULL,
  actor_email TEXT,
  target      TEXT,
  outcome     TEXT NOT NULL DEFAULT 'SUCCESS',
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ───────────────────────────── Device registry & provisioning ─────────────────────────────
CREATE TABLE dev_assets (
  id             SERIAL PRIMARY KEY,
  asset_code     TEXT UNIQUE NOT NULL,       -- e.g. ACME-PC-0001, ACME-LT-0001, ACME-MN-0001, ACME-TC-0001
  device_type    TEXT NOT NULL,              -- case_pc | laptop | monitor | thinclient
  brand          TEXT NOT NULL DEFAULT '',
  model          TEXT NOT NULL DEFAULT '',
  serial_number  TEXT UNIQUE NOT NULL,
  status         TEXT NOT NULL DEFAULT 'in_stock', -- in_stock | reserved | assigned | maintenance | retired
  holder_email   TEXT,                       -- employee account holding or awaiting the device
  location       TEXT NOT NULL DEFAULT '',
  purchase_date  DATE,
  warranty_until DATE,
  notes          TEXT NOT NULL DEFAULT '',
  assigned_at    TIMESTAMPTZ,                -- when the asset code was assigned to the employee account
  provisioned_at TIMESTAMPTZ,                -- when the device was handed over to the employee
  retired_at     TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX dev_assets_holder_idx ON dev_assets (holder_email, status);
CREATE INDEX dev_assets_type_status_idx ON dev_assets (device_type, status);

CREATE TABLE dev_tickets (
  id               SERIAL PRIMARY KEY,
  ticket_no        TEXT UNIQUE NOT NULL,      -- PRV-YYYY-NNNN
  employee_email   TEXT NOT NULL,
  requested_by     TEXT NOT NULL,
  reason           TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'created', -- created | checked | approved | assigned | provisioned | closed | cancelled
  check_result     JSONB,
  checked_by       TEXT,
  checked_at       TIMESTAMPTZ,
  approved_by      TEXT,
  approved_at      TIMESTAMPTZ,
  approval_note    TEXT NOT NULL DEFAULT '',
  assigned_by      TEXT,
  assigned_at      TIMESTAMPTZ,
  provisioned_by   TEXT,
  provisioned_at   TIMESTAMPTZ,
  closed_by        TEXT,
  closed_at        TIMESTAMPTZ,
  cancelled_by     TEXT,
  cancelled_at     TIMESTAMPTZ,
  cancel_reason    TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX dev_tickets_employee_idx ON dev_tickets (employee_email, status);

CREATE TABLE dev_ticket_items (
  id           SERIAL PRIMARY KEY,
  ticket_id    INT NOT NULL REFERENCES dev_tickets(id) ON DELETE CASCADE,
  device_type  TEXT NOT NULL,
  quantity     INT NOT NULL DEFAULT 1,
  note         TEXT NOT NULL DEFAULT ''
);

CREATE TABLE dev_ticket_assets (
  id           SERIAL PRIMARY KEY,
  ticket_id    INT NOT NULL REFERENCES dev_tickets(id) ON DELETE CASCADE,
  asset_id     INT NOT NULL REFERENCES dev_assets(id),
  device_type  TEXT NOT NULL,
  assigned_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at  TIMESTAMPTZ,
  UNIQUE (ticket_id, asset_id)
);

CREATE TABLE dev_ticket_events (
  id           SERIAL PRIMARY KEY,
  ticket_id    INT NOT NULL REFERENCES dev_tickets(id) ON DELETE CASCADE,
  action       TEXT NOT NULL, -- created | check_failed | checked | approved | assigned | provisioned | closed | cancelled | email_sent
  actor_email  TEXT,
  note         TEXT NOT NULL DEFAULT '',
  details      JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX dev_ticket_events_ticket_idx ON dev_ticket_events (ticket_id, created_at);

-- ───────────────────────────── Telegram mock (bots, chats, updates) ─────────────────────────────
CREATE TABLE tg_bots (
  id                        SERIAL PRIMARY KEY,
  bot_id                    BIGINT UNIQUE NOT NULL,      -- Telegram-style numeric bot user id
  username                  TEXT UNIQUE NOT NULL,        -- without @, e.g. acme_helpdesk_bot
  first_name                TEXT NOT NULL,
  last_name                 TEXT NOT NULL DEFAULT '',
  token                     TEXT UNIQUE NOT NULL,        -- Bot API token: <bot_id>:<secret>
  description               TEXT NOT NULL DEFAULT '',
  owner_email               TEXT,
  status                    TEXT NOT NULL DEFAULT 'active', -- active | disabled
  webhook_url               TEXT,
  last_confirmed_update_id  INT NOT NULL DEFAULT 0,      -- highest update_id confirmed via getUpdates offset
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tg_chats (
  id          SERIAL PRIMARY KEY,
  chat_id     BIGINT UNIQUE NOT NULL,                    -- Telegram chat id (positive private, negative group/supergroup/channel)
  type        TEXT NOT NULL DEFAULT 'private',           -- private | group | supergroup | channel
  title       TEXT NOT NULL DEFAULT '',
  username    TEXT,
  topic       TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tg_chat_members (
  id          SERIAL PRIMARY KEY,
  chat_id     INT NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  member_type TEXT NOT NULL,                             -- user | bot
  user_email  TEXT,
  bot_id      INT REFERENCES tg_bots(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'member',            -- member | admin
  joined_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tg_chat_members_chat_idx ON tg_chat_members (chat_id);

CREATE TABLE tg_messages (
  id                  SERIAL PRIMARY KEY,
  chat_id             INT NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  message_id          INT NOT NULL,                      -- sequential per chat
  from_type           TEXT NOT NULL,                     -- user | bot
  from_user_email     TEXT,
  from_bot_id         INT REFERENCES tg_bots(id) ON DELETE SET NULL,
  text                TEXT NOT NULL DEFAULT '',
  parse_mode          TEXT NOT NULL DEFAULT '',
  reply_to_message_id INT,
  edited_at           TIMESTAMPTZ,
  deleted_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chat_id, message_id)
);
CREATE INDEX tg_messages_chat_idx ON tg_messages (chat_id, message_id);

CREATE TABLE tg_updates (
  update_id       SERIAL PRIMARY KEY,
  bot_id          INT NOT NULL REFERENCES tg_bots(id) ON DELETE CASCADE,
  chat_id         INT NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  message_row_id  INT NOT NULL REFERENCES tg_messages(id) ON DELETE CASCADE,
  update_type     TEXT NOT NULL DEFAULT 'message',       -- message | edited_message | channel_post ...
  payload         JSONB NOT NULL,                        -- Telegram Update payload without update_id (e.g. { "message": {...} })
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tg_updates_bot_idx ON tg_updates (bot_id, update_id);

CREATE TABLE tg_chat_actions (
  id         SERIAL PRIMARY KEY,
  chat_id    INT NOT NULL REFERENCES tg_chats(id) ON DELETE CASCADE,
  bot_id     INT REFERENCES tg_bots(id) ON DELETE CASCADE,
  user_email TEXT,
  action     TEXT NOT NULL,                              -- typing | upload_photo | upload_document ...
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tg_chat_actions_chat_idx ON tg_chat_actions (chat_id, created_at DESC);
