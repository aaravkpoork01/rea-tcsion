// Database schema — one DDL per dialect.
//
// `SCHEMA_SQL` resolves to whichever backend this process is using:
// Postgres DDL below when DATABASE_URL is set, SQLite DDL otherwise.
// Applied once at startup by `seed.mjs` (`ensureSchema`).
import { usePostgres } from "./dialect.mjs";
import { SQLITE_SCHEMA_SQL } from "./schema.sqlite.mjs";

export const PG_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assessments (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  subject_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'mock',
  base_path TEXT NOT NULL DEFAULT '',
  duration_min INTEGER NOT NULL DEFAULT 60,
  total_marks REAL NOT NULL DEFAULT 0,
  start_at TEXT,
  end_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  show_feedback INTEGER NOT NULL DEFAULT 1,
  use_default_feedback INTEGER NOT NULL DEFAULT 1,
  store_response INTEGER NOT NULL DEFAULT 0,
  enable_fullscreen INTEGER NOT NULL DEFAULT 0,
  require_fullscreen INTEGER NOT NULL DEFAULT 0,
  track_fullscreen INTEGER NOT NULL DEFAULT 1,
  max_attempts INTEGER NOT NULL DEFAULT 1,
  open_to_all INTEGER NOT NULL DEFAULT 1,
  quiz_xml TEXT,
  conf_xml TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assessment_languages (
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  lang_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  seq INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (assessment_id, lang_id)
);

CREATE TABLE IF NOT EXISTS groups (
  id SERIAL PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  ext_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  instruction TEXT NOT NULL DEFAULT '',
  instruction_time_sec INTEGER NOT NULL DEFAULT 0,
  max_duration_sec INTEGER NOT NULL DEFAULT 0,
  total_marks REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sections (
  id SERIAL PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  ext_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  instruction TEXT NOT NULL DEFAULT '',
  section_type TEXT NOT NULL DEFAULT 'ONLINE',
  total_marks REAL NOT NULL DEFAULT 0,
  max_questions INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS questions (
  id SERIAL PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  section_id INTEGER REFERENCES sections(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 0,
  ext_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'MCQ',
  comprehension_id TEXT NOT NULL DEFAULT '',
  laq_id TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  hint TEXT NOT NULL DEFAULT '',
  marks REAL NOT NULL DEFAULT 1,
  negative_marks REAL NOT NULL DEFAULT 0,
  mandatory INTEGER NOT NULL DEFAULT 0,
  max_time INTEGER NOT NULL DEFAULT 0,
  replays INTEGER NOT NULL DEFAULT 0,
  meta TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS question_languages (
  id SERIAL PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  lang_id INTEGER NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  hint TEXT NOT NULL DEFAULT '',
  UNIQUE (question_id, lang_id)
);

CREATE TABLE IF NOT EXISTS options (
  id SERIAL PRIMARY KEY,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  ext_id TEXT NOT NULL DEFAULT '',
  seq INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL DEFAULT '',
  correct INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS option_languages (
  id SERIAL PRIMARY KEY,
  option_id INTEGER NOT NULL REFERENCES options(id) ON DELETE CASCADE,
  lang_id INTEGER NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  UNIQUE (option_id, lang_id)
);

CREATE TABLE IF NOT EXISTS comprehensions (
  id SERIAL PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  ext_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'comprehension',
  body TEXT NOT NULL DEFAULT '',
  meta TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL DEFAULT '',
  login TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  system_name TEXT NOT NULL DEFAULT '',
  group_id TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  registration_source TEXT NOT NULL DEFAULT 'admin',
  reviewed_at TEXT,
  reviewed_by TEXT NOT NULL DEFAULT '',
  rejection_reason TEXT NOT NULL DEFAULT '',
  terms_accepted_at TEXT NOT NULL DEFAULT '',
  terms_version TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status);

CREATE TABLE IF NOT EXISTS candidate_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS candidate_group_members (
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES candidate_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (candidate_id, group_id)
);

CREATE TABLE IF NOT EXISTS assessment_candidate_groups (
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL,
  PRIMARY KEY (assessment_id, group_id)
);

CREATE TABLE IF NOT EXISTS attempts (
  id SERIAL PRIMARY KEY,
  assessment_id TEXT NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'in_progress',
  started_at TEXT NOT NULL,
  last_seen_at TEXT,
  submitted_at TEXT,
  current_group INTEGER NOT NULL DEFAULT 0,
  current_section INTEGER NOT NULL DEFAULT 0,
  current_question INTEGER NOT NULL DEFAULT 0,
  answered INTEGER NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  score REAL NOT NULL DEFAULT 0,
  max_score REAL NOT NULL DEFAULT 0,
  percentage REAL NOT NULL DEFAULT 0,
  client_score REAL,
  fullscreen_seconds INTEGER NOT NULL DEFAULT 0,
  fullscreen_toggle_count INTEGER NOT NULL DEFAULT 0,
  state_json TEXT,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS responses (
  id SERIAL PRIMARY KEY,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  ext_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'notanswered',
  selected TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL DEFAULT '',
  marks REAL,
  time_spent INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  attempt_id INTEGER,
  candidate_id TEXT,
  event TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id SERIAL PRIMARY KEY,
  attempt_id INTEGER REFERENCES attempts(id) ON DELETE CASCADE,
  candidate_id TEXT,
  payload TEXT NOT NULL DEFAULT '{}',
  rating REAL,
  submitted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS support_requests (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  login TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT 'general',
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',
  ip TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_support_requests_created ON support_requests(created_at);

CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'admin',
  status TEXT NOT NULL DEFAULT 'active',
  permissions TEXT,
  created_by INTEGER,
  last_login_at TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  absolute_expires_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

-- Downloadable desktop/mobile apps. Installers are uploaded from the admin
-- panel in 2 MB chunks (base64). Chunks are keyed by upload id so a new upload
-- never breaks downloads of the current release until it is finalised.
CREATE TABLE IF NOT EXISTS app_downloads (
  platform TEXT PRIMARY KEY,
  file_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  upload_id TEXT NOT NULL DEFAULT '',
  external_url TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_download_chunks (
  platform TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (platform, upload_id, chunk_index)
);

-- Smart Material: the global book/PDF library candidates read from their
-- dashboard. The file is stored in 2 MB base64 chunks so it survives
-- serverless deployments and is never exposed as a static file. The cover
-- column is a small JPEG/PNG data URL: a custom upload or the first PDF page.
CREATE TABLE IF NOT EXISTS smart_materials (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  size_bytes BIGINT NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  cover TEXT NOT NULL DEFAULT '',
  price_paise INTEGER NOT NULL DEFAULT 0,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS smart_material_chunks (
  material_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (material_id, chunk_index)
);

-- Smart Material sales: a candidate submits a UPI reference, an administrator
-- approves it, and the purchase row below grants permanent access. Prices and
-- discounts are snapshotted on the order so later edits never change a sale.
CREATE TABLE IF NOT EXISTS smart_material_orders (
  id TEXT PRIMARY KEY,
  material_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  list_price_paise INTEGER NOT NULL DEFAULT 0,
  discount_percent INTEGER NOT NULL DEFAULT 0,
  amount_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  payment_reference TEXT NOT NULL DEFAULT '',
  payment_note TEXT NOT NULL DEFAULT '',
  rejection_reason TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS smart_material_purchases (
  material_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  order_id TEXT NOT NULL DEFAULT '',
  granted_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (material_id, candidate_id)
);

-- Answer Key Calculator: admin-managed exams/keys, candidate submissions and
-- the temporary merit list. Answer keys and per-question responses are stored
-- as JSON text so the calculator can evolve without a wide relational schema.
CREATE TABLE IF NOT EXISTS answer_key_exams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  exam_code TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'auto',
  positive_marks REAL NOT NULL DEFAULT 1,
  negative_marks REAL NOT NULL DEFAULT 0.25,
  total_questions INTEGER NOT NULL DEFAULT 0,
  max_marks REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  merit_published INTEGER NOT NULL DEFAULT 0,
  merit_note TEXT NOT NULL DEFAULT '',
  answer_key_url TEXT NOT NULL DEFAULT '',
  sections_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS answer_key_submissions (
  id SERIAL PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES answer_key_exams(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL DEFAULT '',
  candidate_name TEXT NOT NULL DEFAULT '',
  roll_no TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  reservation TEXT NOT NULL DEFAULT '',
  response_url TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  score REAL NOT NULL DEFAULT 0,
  max_marks REAL NOT NULL DEFAULT 0,
  percentage REAL NOT NULL DEFAULT 0,
  total_questions INTEGER NOT NULL DEFAULT 0,
  right_count INTEGER NOT NULL DEFAULT 0,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  not_attempted INTEGER NOT NULL DEFAULT 0,
  bonus_count INTEGER NOT NULL DEFAULT 0,
  exam_info_json TEXT NOT NULL DEFAULT '{}',
  sections_json TEXT NOT NULL DEFAULT '[]',
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  submitted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_answer_key_exams_status ON answer_key_exams(status, created_at);
CREATE INDEX IF NOT EXISTS idx_answer_key_submissions_exam ON answer_key_submissions(exam_id);
CREATE INDEX IF NOT EXISTS idx_answer_key_submissions_roll ON answer_key_submissions(exam_id, roll_no);
CREATE INDEX IF NOT EXISTS idx_app_download_chunks_created ON app_download_chunks(created_at);
CREATE INDEX IF NOT EXISTS idx_smart_materials_sort ON smart_materials(sort_order, created_at);
CREATE INDEX IF NOT EXISTS idx_smart_material_chunks_created ON smart_material_chunks(created_at);
CREATE INDEX IF NOT EXISTS idx_smart_material_orders_candidate ON smart_material_orders(candidate_id, created_at);
CREATE INDEX IF NOT EXISTS idx_smart_material_orders_material ON smart_material_orders(material_id, created_at);
CREATE INDEX IF NOT EXISTS idx_smart_material_orders_status ON smart_material_orders(status, created_at);
CREATE INDEX IF NOT EXISTS idx_smart_material_purchases_candidate ON smart_material_purchases(candidate_id);

CREATE INDEX IF NOT EXISTS idx_questions_assessment ON questions(assessment_id);
CREATE INDEX IF NOT EXISTS idx_questions_section ON questions(section_id);
CREATE INDEX IF NOT EXISTS idx_question_languages_question ON question_languages(question_id);
CREATE INDEX IF NOT EXISTS idx_option_languages_option ON option_languages(option_id);
CREATE INDEX IF NOT EXISTS idx_assessment_languages_assessment ON assessment_languages(assessment_id);
CREATE INDEX IF NOT EXISTS idx_candidate_group_members_group ON candidate_group_members(group_id);
CREATE INDEX IF NOT EXISTS idx_responses_attempt ON responses(attempt_id);
CREATE INDEX IF NOT EXISTS idx_attempts_assessment ON attempts(assessment_id);
CREATE INDEX IF NOT EXISTS idx_attempts_candidate ON attempts(candidate_id);
CREATE INDEX IF NOT EXISTS idx_audit_attempt ON audit_log(attempt_id);
CREATE INDEX IF NOT EXISTS idx_feedback_attempt ON feedback(attempt_id);
`;

/** Resolved for the active backend; callers only ever import `SCHEMA_SQL`. */
export const SCHEMA_SQL = usePostgres ? PG_SCHEMA_SQL : SQLITE_SCHEMA_SQL;
