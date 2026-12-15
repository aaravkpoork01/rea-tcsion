import { clean, cleanAll, count as countDocs, deleteOne, find, findOne, insertOne, updateOne } from "../mongo.mjs";

const boolInt = (value) => (value ? 1 : 0);

export const findById = async (id) => clean(await findOne("assessments", { id }));

export const findFirstForOrg = async (orgId) => clean(await findOne("assessments", { org_id: orgId }, {
  sort: { created_at: 1 },
}));

export const listWithCounts = async () => {
  const rows = await find("assessments", {}, { projection: { _id: 0 }, sort: { created_at: -1 } });
  const ids = rows.map((row) => row.id);
  const [questions, attempts, groups] = await Promise.all([
    ids.length ? find("questions", { assessment_id: { $in: ids } }, { projection: { _id: 0, assessment_id: 1 } }) : [],
    ids.length ? find("attempts", { assessment_id: { $in: ids } }, { projection: { _id: 0, assessment_id: 1 } }) : [],
    ids.length ? find("groups", { assessment_id: { $in: ids } }, { projection: { _id: 0, assessment_id: 1 } }) : [],
  ]);
  const tally = (list) => {
    const map = new Map();
    for (const row of list) map.set(row.assessment_id, (map.get(row.assessment_id) || 0) + 1);
    return map;
  };
  const questionCount = tally(questions);
  const attemptCount = tally(attempts);
  const groupCount = tally(groups);
  return rows.map((row) => ({
    ...row,
    questions: questionCount.get(row.id) || 0,
    attempts: attemptCount.get(row.id) || 0,
    groups: groupCount.get(row.id) || 0,
  }));
};

export const listBrief = async () => cleanAll(await find("assessments", {}, {
  projection: { _id: 0, id: 1, org_id: 1, name: 1, base_path: 1, total_marks: 1, duration_min: 1, status: 1, subject_id: 1 },
  sort: { created_at: 1 },
}));

/** Active assessments shown in the candidate sign-in assessment picker. */
export const listActiveBrief = async () => {
  const rows = await find("assessments", { status: "active" }, {
    projection: { _id: 0, id: 1, org_id: 1, name: 1 },
    sort: { created_at: 1, id: 1 },
  });
  const groups = await find("groups", {}, { projection: { _id: 0, id: 1, assessment_id: 1, name: 1, seq: 1 } });
  const first = new Map();
  for (const group of groups) {
    const current = first.get(group.assessment_id);
    if (!current
      || Number(group.seq) < Number(current.seq)
      || (Number(group.seq) === Number(current.seq) && Number(group.id) < Number(current.id))) {
      first.set(group.assessment_id, group);
    }
  }
  return rows.map((row) => ({ ...row, group_name: first.get(row.id)?.name ?? null }));
};

/** Active assessments with their subject and question count, for the candidate dashboard. */
export const listActiveCatalog = async () => {
  const rows = await find("assessments", { status: "active" }, { projection: { _id: 0 } });
  const subjects = await find("subjects", {}, { projection: { _id: 0 } });
  const subjectMap = new Map(subjects.map((subject) => [subject.id, subject]));
  const ids = rows.map((row) => row.id);
  const questions = ids.length
    ? await find("questions", { assessment_id: { $in: ids } }, { projection: { _id: 0, assessment_id: 1 } })
    : [];
  const questionCount = new Map();
  for (const question of questions) {
    questionCount.set(question.assessment_id, (questionCount.get(question.assessment_id) || 0) + 1);
  }

  const catalog = rows.map((row) => {
    const subject = subjectMap.get(row.subject_id) || null;
    return {
      id: row.id,
      org_id: row.org_id,
      name: row.name,
      description: row.description,
      duration_min: row.duration_min,
      total_marks: row.total_marks,
      max_attempts: row.max_attempts,
      subject_id: row.subject_id,
      subject_name: subject?.name ?? null,
      subject_description: subject?.description ?? null,
      subject_color: subject?.color ?? null,
      subject_sort: subject?.sort_order ?? null,
      questions: questionCount.get(row.id) || 0,
      created_at: row.created_at,
    };
  });

  const compare = (a, b) => String(a ?? "").localeCompare(String(b ?? ""));
  return catalog.sort((a, b) => {
    const left = a.subject_sort === null || a.subject_sort === undefined ? 2147483647 : Number(a.subject_sort);
    const right = b.subject_sort === null || b.subject_sort === undefined ? 2147483647 : Number(b.subject_sort);
    if (left !== right) return left - right;
    const nameA = compare(String(a.subject_name ?? "").toLowerCase(), String(b.subject_name ?? "").toLowerCase());
    if (nameA) return nameA;
    const created = compare(a.created_at, b.created_at);
    if (created) return created;
    return compare(a.id, b.id);
  });
};

export const create = async (row) => {
  await insertOne("assessments", {
    id: row.id,
    org_id: row.orgId,
    subject_id: row.subjectId || "",
    name: row.name,
    description: row.description,
    type: row.type,
    base_path: row.basePath,
    duration_min: row.durationMin,
    total_marks: row.totalMarks,
    start_at: row.startAt ?? null,
    end_at: row.endAt ?? null,
    status: row.status,
    show_feedback: row.showFeedback,
    use_default_feedback: row.useDefaultFeedback,
    store_response: row.storeResponse,
    enable_fullscreen: boolInt(row.enableFullscreen),
    require_fullscreen: boolInt(row.requireFullscreen),
    track_fullscreen: boolInt(row.trackFullscreen),
    max_attempts: row.maxAttempts,
    open_to_all: 1,
    quiz_xml: row.quizXml ?? null,
    conf_xml: row.confXml ?? null,
    created_at: row.createdAt,
  });
  return { changes: 1, lastInsertRowid: null };
};

export const update = async (id, fields) => {
  const result = await updateOne("assessments", { id }, {
    $set: {
      subject_id: fields.subjectId || "",
      name: fields.name,
      description: fields.description,
      duration_min: fields.durationMin,
      status: fields.status,
      show_feedback: fields.showFeedback,
      use_default_feedback: fields.useDefaultFeedback,
      store_response: fields.storeResponse,
      enable_fullscreen: boolInt(fields.enableFullscreen),
      require_fullscreen: boolInt(fields.requireFullscreen),
      track_fullscreen: boolInt(fields.trackFullscreen),
      max_attempts: fields.maxAttempts,
      start_at: fields.startAt ?? null,
      end_at: fields.endAt ?? null,
    },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateMeta = async (id, fields) => {
  const set = {
    name: fields.name,
    description: fields.description,
    duration_min: fields.durationMin,
    total_marks: fields.totalMarks,
  };
  if (fields.maxAttempts !== undefined && fields.maxAttempts !== null) set.max_attempts = fields.maxAttempts;
  if (fields.showFeedback !== undefined && fields.showFeedback !== null) set.show_feedback = fields.showFeedback;
  if (fields.useDefaultFeedback !== undefined && fields.useDefaultFeedback !== null) set.use_default_feedback = fields.useDefaultFeedback;
  if (fields.storeResponse !== undefined && fields.storeResponse !== null) set.store_response = fields.storeResponse;
  if (fields.enableFullscreen !== undefined && fields.enableFullscreen !== null) set.enable_fullscreen = boolInt(fields.enableFullscreen);
  if (fields.requireFullscreen !== undefined && fields.requireFullscreen !== null) set.require_fullscreen = boolInt(fields.requireFullscreen);
  if (fields.trackFullscreen !== undefined && fields.trackFullscreen !== null) set.track_fullscreen = boolInt(fields.trackFullscreen);
  const result = await updateOne("assessments", { id }, { $set: set });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateStatus = async (id, status) => {
  const result = await updateOne("assessments", { id }, { $set: { status } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateDuration = async (id, durationMin) => {
  const result = await updateOne("assessments", { id }, { $set: { duration_min: durationMin } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateOpenToAll = async (id, openToAll) => {
  const result = await updateOne("assessments", { id }, { $set: { open_to_all: boolInt(openToAll) } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateBasePath = async (id, basePath) => {
  const result = await updateOne("assessments", { id }, { $set: { base_path: basePath } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updateSubject = async (id, subjectId) => {
  const result = await updateOne("assessments", { id }, { $set: { subject_id: subjectId || "" } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const clearSubject = async (subjectId) => {
  const result = await updateOne("assessments", { subject_id: subjectId }, { $set: { subject_id: "" } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const updatePaperXml = async (id, quizXml, confXml) => {
  const result = await updateOne("assessments", { id }, {
    $set: { quiz_xml: quizXml ?? null, conf_xml: confXml ?? null },
  });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const syncTotalMarks = async (id) => {
  const questions = await find("questions", { assessment_id: id }, { projection: { _id: 0, marks: 1 } });
  const total = questions.reduce((sum, row) => sum + (Number(row.marks) || 0), 0);
  const result = await updateOne("assessments", { id }, { $set: { total_marks: total } });
  return { changes: result.modifiedCount || 0, lastInsertRowid: null };
};

export const remove = async (id) => {
  const result = await deleteOne("assessments", { id });
  return { changes: result.deletedCount || 0, lastInsertRowid: null };
};

export const count = async () => countDocs("assessments");
