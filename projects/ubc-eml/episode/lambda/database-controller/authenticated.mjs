import {
  ApiError,
  execute,
  getClaims,
  handleError,
  labelValueList,
  methodOf,
  ok,
  parseBody,
  parseDateTime,
  pathParameter,
  records,
  requireInteger,
  requireInstructorRole,
  requireLabelValueList,
  requireString,
  requireUuid,
  transaction,
  uuid,
} from './shared.mjs'

export async function handler(event) {
  try {
    const claims = getClaims(event)
    const roles = requireInstructorRole(claims)
    const instructorId = await getRegisteredInstructor(claims)
    const method = methodOf(event)
    const path = event.rawPath ?? event.requestContext?.http?.path ?? ''
    const id = pathParameter(event, 'id')
    const recordId = pathParameter(event, 'recordId')
    const medicationTypeId = pathParameter(event, 'medicationTypeId')
    const orderId = pathParameter(event, 'orderId')

    if (method === 'GET' && path.endsWith('/instructor/scenarios')) return await listScenarios(instructorId)
    if (method === 'POST' && path.endsWith('/instructor/scenarios')) return await createScenario(instructorId, parseBody(event))
    if (method === 'GET' && id && path.endsWith('/patient') && path.includes('/instructor/scenarios/')) return await getScenarioPatient(instructorId, id)
    if (method === 'PATCH' && id && path.endsWith('/patient') && path.includes('/instructor/scenarios/')) return await updateScenarioPatient(instructorId, id, parseBody(event))
    if (method === 'GET' && id && path.includes('/instructor/scenarios/') && path.endsWith('/mar-records')) return await listMarRecords(instructorId, id)
    if (method === 'POST' && id && path.includes('/instructor/scenarios/') && path.endsWith('/mar-records')) return await createMarRecord(instructorId, id, parseBody(event))
    if (method === 'PATCH' && id && recordId && path.includes('/mar-records/')) return await updateMarRecord(instructorId, id, recordId, parseBody(event))
    if (method === 'DELETE' && id && recordId && path.includes('/mar-records/')) return await deleteMarRecord(instructorId, id, recordId)
    if (method === 'GET' && id && path.endsWith(`/instructor/scenarios/${id}`)) return await getScenario(instructorId, id)
    if (method === 'PATCH' && id && path.endsWith(`/instructor/scenarios/${id}`)) return await updateScenario(instructorId, id, parseBody(event))
    if (method === 'GET' && path.endsWith('/instructor/scenario-links')) return await listScenarioLinks(instructorId)
    if (method === 'POST' && path.endsWith('/instructor/scenario-links')) return await createScenarioLink(instructorId, parseBody(event))
    if (method === 'GET' && path.endsWith('/instructor/scenario-links/analytics')) return await linkAnalyticsBatch(event, instructorId, roles.isAdmin)
    if (method === 'POST' && id && path.endsWith('/revoke')) return await revokeLink(instructorId, id)
    if (method === 'GET' && id && path.endsWith('/analytics') && path.includes('/scenario-links/')) return await linkAnalytics(instructorId, id, roles.isAdmin)
    if (method === 'GET' && id && path.endsWith('/analytics') && path.includes('/scenarios/')) return await scenarioAnalytics(instructorId, id, roles.isAdmin)
    if (method === 'GET' && path.endsWith('/instructor/me')) {
      return ok({ instructorId, subject: claims.sub, email: claims.username ?? null })
    }
    if (method === 'POST' && id && path.includes('/instructor/scenarios/') && path.endsWith('/medication-orders')) return await createMedicationOrder(instructorId, id, parseBody(event))
    if (method === 'PATCH' && id && orderId && path.includes('/medication-orders/')) return await updateMedicationOrder(instructorId, id, orderId, parseBody(event))
    if (method === 'DELETE' && id && orderId && path.includes('/medication-orders/')) return await deleteMedicationOrder(instructorId, id, orderId)
    if (method === 'GET' && id && path.includes('/instructor/scenarios/') && path.endsWith('/medication-types')) return await listMedicationTypes(instructorId, id)
    if (method === 'POST' && id && path.includes('/instructor/scenarios/') && path.endsWith('/medication-types')) return await createMedicationType(instructorId, id, parseBody(event))
    if (method === 'PATCH' && id && medicationTypeId && path.includes('/medication-types/')) return await updateMedicationType(instructorId, id, medicationTypeId, parseBody(event))
    if (method === 'DELETE' && id && medicationTypeId && path.includes('/medication-types/')) return await deleteMedicationType(instructorId, id, medicationTypeId)
    throw new ApiError(404, 'NOT_FOUND', 'The requested resource was not found.')
  } catch (error) {
    return handleError(error)
  }
}

async function getRegisteredInstructor(claims) {
  const id = requireUuid(claims.sub, 'subject')
  const instructor = records(await execute(
    'SELECT id FROM instructor WHERE id = :id',
    [['id', id]],
  ))[0]
  if (!instructor) {
    throw new ApiError(403, 'INSTRUCTOR_NOT_REGISTERED', 'This Cognito user is not registered as an instructor.')
  }
  return instructor.id
}

async function listScenarios(instructorId) {
  const rows = records(await execute(`
    SELECT s.id, s.patient_id, s.title, s.emotive_state, p.name,
      s.created_at, s.updated_at, s.private
    FROM scenario s
    JOIN patient p on s.patient_id = p.id
    WHERE s.created_by = :instructor_id ORDER BY s.updated_at DESC
  `, [['instructor_id', instructorId]]))
  return ok({ scenarios: rows.map(formatScenarioSummary) })
}

async function listScenarioLinks(instructorId) {
  const rows = records(await execute(`
    SELECT sl.id, sl.scenario_id, sl.instructor_id, sl.slug,
      sl.audience_name, s.private, sl.created_at, sl.expires_at,
      sl.revoked_at, sl.completion_count, s.title AS scenario_title
    FROM scenario_link sl
    JOIN scenario s ON s.id = sl.scenario_id
    WHERE sl.instructor_id = :instructor_id
    ORDER BY sl.created_at DESC
  `, [['instructor_id', instructorId]]))
  return ok({ links: rows.map((row) => ({ ...formatLink(row), scenarioTitle: row.scenario_title })) })
}

function requireDate(value, field) {
  const date = requireString(value, field, { max: 10 })
  const parsed = new Date(`${date}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new ApiError(400, 'VALIDATION_ERROR', `"${field}" must be a valid date in YYYY-MM-DD format.`)
  }
  return date
}

function validatePatient(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'VALIDATION_ERROR', '"patient" must be an object.')
  return {
    qrCode: body.qrCode == null ? null : requireString(body.qrCode, 'patient.qrCode', { max: 256 }),
    name: requireString(body.name, 'patient.name', { max: 256 }),
    dateOfBirth: requireDate(body.dateOfBirth, 'patient.dateOfBirth'),
    gender: body.gender == null ? null : requireString(body.gender, 'patient.gender', { max: 100 }),
    allergies: body.allergies == null ? null : requireString(body.allergies, 'patient.allergies', { max: 10000 }),
  }
}

function validateMedicationTypeInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'VALIDATION_ERROR', 'Each medication type must be an object.')
  return {
    clientKey: requireString(body.clientKey, 'medicationType.clientKey', { max: 64 }),
    name: requireString(body.name, 'medicationType.name', { max: 256 }),
    qrCode: body.qrCode == null ? null : requireString(body.qrCode, 'medicationType.qrCode', { max: 256 }),
  }
}

async function insertPatient(transactionId, id, patient) {
  await execute(`
    INSERT INTO patient (id, qr_code, name, date_of_birth, gender, allergies)
    VALUES (:id, :qr_code, :name, :date_of_birth, :gender, :allergies)
  `, [
    ['id', id], ['qr_code', patient.qrCode], ['name', patient.name],
    ['date_of_birth', patient.dateOfBirth], ['gender', patient.gender], ['allergies', patient.allergies],
  ], transactionId)
}

async function insertMedicationType(transactionId, scenarioId, id, medicationType) {
  await execute(`
    INSERT INTO medication_type (id, scenario_id, name, qr_code)
    VALUES (:id, :scenario_id, :name, :qr_code)
  `, [
    ['id', id], ['scenario_id', scenarioId], ['name', medicationType.name], ['qr_code', medicationType.qrCode],
  ], transactionId)
}

async function insertMedicationOrder(transactionId, scenarioId, order) {
  const id = uuid()
  const medicationTypeId = requireUuid(order.medicationTypeId, 'medicationTypeId')
  const dose = requireString(order.dose, 'dose', { max: 256 })
  const route = requireString(order.route, 'route', { max: 100 })
  const form = requireString(order.form, 'form', { max: 100 })
  const frequency = requireString(order.frequency, 'frequency', { max: 256 })
  const indication = requireString(order.indication, 'indication', { max: 10000 })
  const orderedAtDaysOffset = requireInteger(order.orderedAtDaysOffset, 'orderedAtDaysOffset')
  const status = requireString(order.status, 'status', { max: 32 })
  if (!['active', 'discontinued', 'completed'].includes(status)) throw new ApiError(400, 'VALIDATION_ERROR', '"status" is invalid.')
  if (typeof order.isExpected !== 'boolean') throw new ApiError(400, 'VALIDATION_ERROR', '"isExpected" must be a boolean.')
  await execute(`
    INSERT INTO medication_order (id, scenario_id, medication_type_id, dose, route, form, frequency, indication, ordered_at_days_offset, status, is_expected)
    VALUES (:id, :scenario_id, :medication_type_id, :dose, :route, :form, :frequency, :indication, :ordered_at_days_offset, :status, :is_expected)
  `, [
    ['id', id], ['scenario_id', scenarioId], ['medication_type_id', medicationTypeId], ['dose', dose],
    ['route', route], ['form', form], ['frequency', frequency], ['indication', indication],
    ['ordered_at_days_offset', orderedAtDaysOffset], ['status', status], ['is_expected', order.isExpected],
  ], transactionId)
}

async function insertMarRecord(transactionId, scenarioId, mar) {
  if (!mar || typeof mar !== 'object' || Array.isArray(mar)) throw new ApiError(400, 'VALIDATION_ERROR', 'Each MAR record must be an object.')
  const id = uuid()
  const medicationName = requireString(mar.medicationName, 'medicationName', { max: 256 })
  const dose = requireString(mar.dose, 'dose', { max: 256 })
  const route = requireString(mar.route, 'route', { max: 100 })
  const timeOffsetMinutes = requireInteger(mar.timeOffsetMinutes, 'timeOffsetMinutes')
  const site = mar.site == null ? null : requireString(mar.site, 'site', { max: 256 })
  const initials = mar.initials == null ? null : requireString(mar.initials, 'initials', { max: 20 })
  const notes = mar.notes == null ? null : requireString(mar.notes, 'notes', { max: 10000 })
  await execute(`
    INSERT INTO mar_record (id, scenario_id, medication_name, dose, route, time_offset_minutes, site, initials, notes)
    VALUES (:id, :scenario_id, :medication_name, :dose, :route, :time_offset_minutes, :site, :initials, :notes)
  `, [
    ['id', id], ['scenario_id', scenarioId], ['medication_name', medicationName], ['dose', dose],
    ['route', route], ['time_offset_minutes', timeOffsetMinutes], ['site', site], ['initials', initials], ['notes', notes],
  ], transactionId)
}

async function createScenario(instructorId, body) {
  const title = requireString(body.title, 'title', { max: 256 })
  const patient = validatePatient(body.patient)
  if (typeof body.private !== 'boolean') throw new ApiError(400, 'VALIDATION_ERROR', '"private" must be a boolean.')
  if (!Array.isArray(body.medicationTypes) || body.medicationTypes.length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', '"medicationTypes" must contain at least one type.')
  }
  if (!Array.isArray(body.medicationOrders) || body.medicationOrders.length === 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', '"medicationOrders" must contain at least one order.')
  }
  if (body.marRecords != null && !Array.isArray(body.marRecords)) throw new ApiError(400, 'VALIDATION_ERROR', '"marRecords" must be an array.')
  const appendedPatientInfo = requireLabelValueList(body.appendedPatientInfo, 'appendedPatientInfo')
  const medicationTypes = body.medicationTypes.map(validateMedicationTypeInput)
  const medicationTypeKeys = new Set()
  for (const medicationType of medicationTypes) {
    if (medicationTypeKeys.has(medicationType.clientKey)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Medication type client keys must be unique.')
    }
    medicationTypeKeys.add(medicationType.clientKey)
  }
  const scenarioId = uuid()
  const patientId = uuid()
  const medicationTypeIds = new Map(medicationTypes.map((medicationType) => [medicationType.clientKey, uuid()]))
  const medicationOrders = body.medicationOrders.map((order) => {
    if (!order || typeof order !== 'object' || Array.isArray(order)) throw new ApiError(400, 'VALIDATION_ERROR', 'Each medication order must be an object.')
    const medicationTypeKey = requireString(order?.medicationTypeKey, 'medicationTypeKey', { max: 64 })
    const medicationTypeId = medicationTypeIds.get(medicationTypeKey)
    if (!medicationTypeId) throw new ApiError(400, 'VALIDATION_ERROR', 'Each medication order must reference a medication type in this scenario.')
    return { ...order, medicationTypeId }
  })
  const created = await transaction(async (transactionId) => {
    await insertPatient(transactionId, patientId, patient)
    await execute(`INSERT INTO scenario (id, created_by, title, summary, private, current_issue_name, current_issue, patient_knowledge, teaching_prompts, appended_patient_info, emotive_state, patient_id)
      VALUES (:id, :created_by, :title, :summary, :private, :current_issue_name, :current_issue, :patient_knowledge, :teaching_prompts, :appended_patient_info, :emotive_state, :patient_id)`, [
      ['id', scenarioId], ['created_by', instructorId], ['title', title], ['summary', body.summary ?? null], ['private', body.private],
      ['current_issue_name', body.currentIssueName ?? null], ['current_issue', body.currentIssue ?? null],
      ['patient_knowledge', body.patientKnowledge ?? null], ['teaching_prompts', body.teachingPrompts ?? null],
      ['appended_patient_info', appendedPatientInfo], ['emotive_state', body.emotiveState ?? null], ['patient_id', patientId],
    ], transactionId)
    for (const medicationType of medicationTypes) {
      await insertMedicationType(transactionId, scenarioId, medicationTypeIds.get(medicationType.clientKey), medicationType)
    }
    for (const order of medicationOrders) {
      await insertMedicationOrder(transactionId, scenarioId, order)
    }
    for (const mar of body.marRecords ?? []) {
      await insertMarRecord(transactionId, scenarioId, mar)
    }
    return scenarioId
  })
  const row = records(await execute('SELECT id, created_by, title, summary, private, current_issue_name, current_issue, patient_knowledge, teaching_prompts, appended_patient_info, emotive_state, patient_id, created_at, updated_at FROM scenario WHERE id = :id', [['id', created]]))[0]
  const createdPatient = records(await execute('SELECT id, qr_code, name, date_of_birth, gender, allergies FROM patient WHERE id = :id', [['id', patientId]]))[0]
  const createdMedicationTypes = records(await execute('SELECT id, scenario_id, name, qr_code FROM medication_type WHERE scenario_id = :id ORDER BY name, id', [['id', created]]))
  return ok({ ...formatScenario(row), patient: formatPatient(createdPatient), medicationTypes: createdMedicationTypes.map(formatMedicationType) }, 201)
}

async function updateScenario(instructorId, rawId, body) {
  const id = requireUuid(rawId, 'id')
  const allowed = ['title', 'summary', 'private', 'currentIssueName', 'currentIssue', 'patientKnowledge', 'teachingPrompts', 'appendedPatientInfo', 'emotiveState', 'patientId']
  if (!Object.keys(body).some((key) => allowed.includes(key))) throw new ApiError(400, 'VALIDATION_ERROR', 'At least one update field is required.')
  const owner = records(await execute('SELECT created_by FROM scenario WHERE id = :id', [['id', id]]))[0]
  if (!owner) throw new ApiError(404, 'NOT_FOUND', 'Scenario not found.')
  if (owner.created_by !== instructorId) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to access this resource.')
  const values = [['id', id], ['instructor_id', instructorId]]
  const sets = []
  if ('title' in body) { sets.push('title = :title'); values.push(['title', requireString(body.title, 'title', { max: 256 })]) }
  if ('private' in body) { if (typeof body.private !== 'boolean') throw new ApiError(400, 'VALIDATION_ERROR', '"private" must be a boolean.'); sets.push('private = :private'); values.push(['private', body.private]) }
  if ('summary' in body) { sets.push('summary = :summary'); values.push(['summary', body.summary ?? null]) }
  if ('currentIssueName' in body) { sets.push('current_issue_name = :current_issue_name'); values.push(['current_issue_name', body.currentIssueName ?? null]) }
  if ('currentIssue' in body) { sets.push('current_issue = :current_issue'); values.push(['current_issue', body.currentIssue ?? null]) }
  if ('patientKnowledge' in body) { sets.push('patient_knowledge = :patient_knowledge'); values.push(['patient_knowledge', body.patientKnowledge ?? null]) }
  if ('teachingPrompts' in body) { sets.push('teaching_prompts = :teaching_prompts'); values.push(['teaching_prompts', body.teachingPrompts ?? null]) }
  if ('appendedPatientInfo' in body) { sets.push('appended_patient_info = :appended_patient_info'); values.push(['appended_patient_info', requireLabelValueList(body.appendedPatientInfo, 'appendedPatientInfo')]) }
  if ('emotiveState' in body) { sets.push('emotive_state = :emotive_state'); values.push(['emotive_state', body.emotiveState ?? null]) }
  if ('patientId' in body) {
    const patientId = requireUuid(body.patientId, 'patientId')
    const ownedPatient = records(await execute(`
      SELECT p.id FROM patient p
      WHERE p.id = :patient_id AND EXISTS (
        SELECT 1 FROM scenario s WHERE s.patient_id = p.id AND s.created_by = :instructor_id
      )
    `, [['patient_id', patientId], ['instructor_id', instructorId]]))[0]
    if (!ownedPatient) throw new ApiError(404, 'NOT_FOUND', 'Patient not found.')
    sets.push('patient_id = :patient_id')
    values.push(['patient_id', patientId])
  }
  sets.push('updated_at = now()')
  await execute(`UPDATE scenario SET ${sets.join(', ')} WHERE id = :id AND created_by = :instructor_id`, values)
  return ok(formatScenario(records(await execute('SELECT id, created_by, title, summary, private, current_issue_name, current_issue, patient_knowledge, teaching_prompts, appended_patient_info, emotive_state, patient_id, created_at, updated_at FROM scenario WHERE id = :id', [['id', id]]))[0]))
}

async function getScenarioPatient(instructorId, rawScenarioId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const patient = records(await execute(`
    SELECT p.id, p.qr_code, p.name, p.date_of_birth, p.gender, p.allergies
    FROM patient p JOIN scenario s ON s.patient_id = p.id
    WHERE s.id = :scenario_id AND s.created_by = :instructor_id
  `, [['scenario_id', scenarioId], ['instructor_id', instructorId]]))[0]
  if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient not found.')
  return ok(formatPatient(patient))
}

async function updateScenarioPatient(instructorId, rawScenarioId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const allowed = ['name', 'dateOfBirth', 'gender', 'allergies', 'qrCode']
  if (!Object.keys(body).some((field) => allowed.includes(field))) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'At least one patient update field is required.')
  }

  const patient = await transaction(async (transactionId) => {
    const ownedPatient = records(await execute(`
      SELECT p.id
      FROM patient p JOIN scenario s ON s.patient_id = p.id
      WHERE s.id = :scenario_id AND s.created_by = :instructor_id
      FOR UPDATE OF p
    `, [['scenario_id', scenarioId], ['instructor_id', instructorId]], transactionId))[0]
    if (!ownedPatient) throw new ApiError(404, 'NOT_FOUND', 'Patient not found.')

    const shared = records(await execute(`
      SELECT id FROM scenario
      WHERE patient_id = :patient_id AND created_by <> :instructor_id
      LIMIT 1
    `, [['patient_id', ownedPatient.id], ['instructor_id', instructorId]], transactionId))[0]
    if (shared) throw new ApiError(409, 'PATIENT_SHARED', 'This patient is also used by a scenario owned by another instructor.')

    const values = [['id', ownedPatient.id]]
    const sets = []
    if ('name' in body) { sets.push('name = :name'); values.push(['name', requireString(body.name, 'name', { max: 256 })]) }
    if ('dateOfBirth' in body) { sets.push('date_of_birth = :date_of_birth'); values.push(['date_of_birth', requireDate(body.dateOfBirth, 'dateOfBirth')]) }
    if ('gender' in body) { sets.push('gender = :gender'); values.push(['gender', body.gender == null ? null : requireString(body.gender, 'gender', { max: 100 })]) }
    if ('allergies' in body) { sets.push('allergies = :allergies'); values.push(['allergies', body.allergies == null ? null : requireString(body.allergies, 'allergies', { max: 10000 })]) }
    if ('qrCode' in body) { sets.push('qr_code = :qr_code'); values.push(['qr_code', body.qrCode == null ? null : requireString(body.qrCode, 'qrCode', { max: 256 })]) }
    await execute(`UPDATE patient SET ${sets.join(', ')} WHERE id = :id`, values, transactionId)
    return records(await execute('SELECT id, qr_code, name, date_of_birth, gender, allergies FROM patient WHERE id = :id', [['id', ownedPatient.id]], transactionId))[0]
  })
  return ok(formatPatient(patient))
}

async function createScenarioLink(instructorId, body) {
  const scenarioId = requireUuid(body.scenarioId, 'scenarioId')
  const slug = requireString(body.slug, 'slug', { max: 64 })
  const audienceName = requireString(body.audienceName, 'audienceName', { max: 256 })
  const scenario = records(await execute('SELECT id, created_by, private FROM scenario WHERE id = :id', [['id', scenarioId]]))[0]
  if (!scenario) throw new ApiError(404, 'NOT_FOUND', 'Scenario not found.')
  if (scenario.private && scenario.created_by !== instructorId) throw new ApiError(403, 'FORBIDDEN', 'Only the scenario author can create links for a private scenario.')
  const expiresAt = body.expiresAt === null || body.expiresAt === undefined ? null : parseDateTime(body.expiresAt, 'expiresAt')
  const id = uuid()
  const row = records(await execute(`
    INSERT INTO scenario_link (id, scenario_id, instructor_id, audience_name, slug, expires_at)
    VALUES (:id, :scenario_id, :instructor_id, :audience_name, :slug, :expires_at)
    RETURNING id, scenario_id, instructor_id, audience_name, slug, created_at, expires_at, revoked_at, completion_count
  `, [['id', id], ['scenario_id', scenarioId], ['instructor_id', instructorId], ['audience_name', audienceName], ['slug', slug], ['expires_at', expiresAt]]))[0]
  return ok({ ...formatLink(row), linkUrl: `${process.env.APP_BASE_URL}/s/${slug}` }, 201)
}

async function revokeLink(instructorId, rawId) {
  const id = requireUuid(rawId, 'id')
  const row = records(await execute('SELECT id, scenario_id, instructor_id, audience_name, slug, created_at, expires_at, revoked_at, completion_count FROM scenario_link WHERE id = :id', [['id', id]]))[0]
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Scenario link not found.')
  if (row.instructor_id !== instructorId) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to access this resource.')
  if (row.revoked_at) throw new ApiError(400, 'ALREADY_REVOKED', 'This scenario link has already been revoked.')
  const revoked = records(await execute('UPDATE scenario_link SET revoked_at = now() WHERE id = :id RETURNING id, scenario_id, instructor_id, audience_name, slug, created_at, expires_at, revoked_at, completion_count', [['id', id]]))[0]
  return ok(formatLink(revoked))
}

async function linkAnalytics(instructorId, rawId, isAdmin) {
  const id = requireUuid(rawId, 'id')
  const link = records(await execute('SELECT id, audience_name, instructor_id FROM scenario_link WHERE id = :id', [['id', id]]))[0]
  if (!link) throw new ApiError(404, 'NOT_FOUND', 'Scenario link not found.')
  if (link.instructor_id !== instructorId && !isAdmin) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to access this resource.')
  const metrics = records(await execute('SELECT COUNT(*) AS attempt_count, AVG(score) AS avg_score, STDDEV(score) AS stddev_score, AVG(time_spent_seconds) AS avg_time_seconds FROM attempt WHERE scenario_link_id = :id', [['id', id]]))[0]
  return ok({ scenarioLinkId: id, audienceName: link.audience_name, ...formatAnalytics(metrics) })
}

async function linkAnalyticsBatch(event, instructorId, isAdmin) {
  const rawIds = event.queryStringParameters?.linkIds ?? ''
  const ids = [...new Set(rawIds.split(',').map((value) => value.trim()).filter(Boolean))]
  if (ids.length === 0) throw new ApiError(400, 'VALIDATION_ERROR', 'The "linkIds" query parameter is required.')
  const validatedIds = ids.map((value) => requireUuid(value, 'linkIds'))
  const idParameters = validatedIds.map((value, index) => [`link_id_${index}`, value])
  const rows = records(await execute(`
    SELECT sl.id AS scenario_link_id, sl.audience_name,
      COUNT(a.id) AS attempt_count, AVG(a.score) AS avg_score,
      STDDEV(a.score) AS stddev_score, AVG(a.time_spent_seconds) AS avg_time_seconds
    FROM scenario_link sl
    LEFT JOIN attempt a ON a.scenario_link_id = sl.id
    WHERE sl.id IN (${validatedIds.map((_, index) => `:link_id_${index}`).join(', ')})
      AND (sl.instructor_id = :instructor_id OR :is_admin = TRUE)
    GROUP BY sl.id, sl.audience_name, sl.created_at
    ORDER BY sl.created_at
  `, [...idParameters, ['instructor_id', instructorId], ['is_admin', isAdmin]]))
  return ok({ statistics: rows.map((row) => ({ scenarioLinkId: row.scenario_link_id, audienceName: row.audience_name, ...formatAnalytics(row) })) })
}

async function scenarioAnalytics(instructorId, rawId, isAdmin) {
  const id = requireUuid(rawId, 'id')
  const scenario = records(await execute('SELECT id, created_by FROM scenario WHERE id = :id', [['id', id]]))[0]
  if (!scenario) throw new ApiError(404, 'NOT_FOUND', 'Scenario not found.')
  if (scenario.created_by !== instructorId && !isAdmin) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to access this resource.')
  const rows = records(await execute(`
    SELECT sl.id AS scenario_link_id, sl.audience_name, COUNT(a.id) AS attempt_count,
      AVG(a.score) AS avg_score, STDDEV(a.score) AS stddev_score, AVG(a.time_spent_seconds) AS avg_time_seconds
    FROM scenario_link sl LEFT JOIN attempt a ON a.scenario_link_id = sl.id
    WHERE sl.scenario_id = :id GROUP BY sl.id, sl.audience_name ORDER BY sl.created_at
  `, [['id', id]]))
  const byLink = rows.map((row) => ({ scenarioLinkId: row.scenario_link_id, audienceName: row.audience_name, ...formatAnalytics(row) }))
  const overall = formatAnalytics(records(await execute(`SELECT COUNT(a.id) AS attempt_count, AVG(a.score) AS avg_score, STDDEV(a.score) AS stddev_score, AVG(a.time_spent_seconds) AS avg_time_seconds FROM scenario_link sl LEFT JOIN attempt a ON a.scenario_link_id = sl.id WHERE sl.scenario_id = :id`, [['id', id]]))[0])
  return ok({ scenarioId: id, overall, byLink })
}

async function getScenario(instructorId, rawScenarioId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const scenario = records(await execute(`
    SELECT id, created_by, title, summary, private, current_issue_name, current_issue,
      patient_knowledge, teaching_prompts, appended_patient_info, emotive_state,
      patient_id, created_at, updated_at
    FROM scenario WHERE id = :id AND created_by = :instructor_id
  `, [['id', scenarioId], ['instructor_id', instructorId]]))[0]
  if (!scenario) throw new ApiError(404, 'NOT_FOUND', 'Scenario not found.')

  const patient = records(await execute(`
    SELECT id, qr_code, name, date_of_birth, gender, allergies
    FROM patient WHERE id = :id
  `, [['id', scenario.patient_id]]))[0]
  if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient not found.')

  const medicationTypes = records(await execute(`
    SELECT id, scenario_id, name, qr_code
    FROM medication_type WHERE scenario_id = :id ORDER BY name, id
  `, [['id', scenarioId]]))
  const medicationOrders = records(await execute(`
    SELECT id, scenario_id, medication_type_id, dose, route, form, frequency,
      indication, ordered_at_days_offset, status, is_expected
    FROM medication_order WHERE scenario_id = :id ORDER BY id
  `, [['id', scenarioId]]))
  const marRecords = records(await execute(`
    SELECT id, scenario_id, medication_name, dose, route, time_offset_minutes,
      site, initials, notes
    FROM mar_record WHERE scenario_id = :id ORDER BY time_offset_minutes, id
  `, [['id', scenarioId]]))

  const appendedPatientInfo = labelValueList(scenario.appended_patient_info)
  const relevantHistory = appendedPatientInfo.find((item) => item.label === 'Relevant History')?.value ?? null

  return ok({
    id: scenario.id,
    title: scenario.title,
    summary: scenario.summary,
    private: scenario.private,
    createdAt: scenario.created_at,
    updatedAt: scenario.updated_at,
    currentIssueName: scenario.current_issue_name,
    currentIssue: scenario.current_issue,
    patientKnowledge: scenario.patient_knowledge,
    teachingPrompts: scenario.teaching_prompts,
    emotiveState: scenario.emotive_state,
    appendedPatientInfo,
    expectedPatient: {
      id: patient.id,
      name: patient.name,
      dateOfBirth: patient.date_of_birth,
      qrCode: patient.qr_code,
      gender: patient.gender,
      allergies: patient.allergies,
      relevantHistory,
      currentIssue: scenario.current_issue,
      extraDetails: appendedPatientInfo,
    },
    medicationTypes: medicationTypes.map(formatMedicationType),
    medicationOrders: medicationOrders.map(formatMedicationOrder),
    marRecords: marRecords.map(formatMarRecord),
  })
}

async function requireOwnedScenario(instructorId, rawScenarioId) {
  const scenarioId = requireUuid(rawScenarioId, 'scenarioId')
  const scenario = records(await execute(
    'SELECT id, created_by FROM scenario WHERE id = :id',
    [['id', scenarioId]],
  ))[0]
  if (!scenario) throw new ApiError(404, 'NOT_FOUND', 'Scenario not found.')
  if (scenario.created_by !== instructorId) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to access this resource.')
  }
  return scenarioId
}

function optionalMarString(body, field, column, max, values, sets) {
  if (field in body) {
    const value = body[field] === null ? null : requireString(body[field], field, { max })
    sets.push(`${column} = :${column}`)
    values.push([column, value])
  }
}

async function listMarRecords(instructorId, rawScenarioId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const rows = records(await execute(`
    SELECT id, scenario_id, medication_name, dose, route, time_offset_minutes, site, initials, notes
    FROM mar_record
    WHERE scenario_id = :scenario_id
    ORDER BY time_offset_minutes, id
  `, [['scenario_id', scenarioId]]))
  return ok({ marRecords: rows.map(formatMarRecord) })
}

async function createMarRecord(instructorId, rawScenarioId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const id = uuid()
  const medicationName = requireString(body.medicationName, 'medicationName', { max: 256 })
  const dose = requireString(body.dose, 'dose', { max: 256 })
  const route = requireString(body.route, 'route', { max: 100 })
  const timeOffsetMinutes = requireInteger(body.timeOffsetMinutes, 'timeOffsetMinutes')
  const site = body.site == null ? null : requireString(body.site, 'site', { max: 256 })
  const initials = body.initials == null ? null : requireString(body.initials, 'initials', { max: 20 })
  const notes = body.notes == null ? null : requireString(body.notes, 'notes', { max: 10000 })

  const row = records(await execute(`
    INSERT INTO mar_record (id, scenario_id, medication_name, dose, route, time_offset_minutes, site, initials, notes)
    VALUES (:id, :scenario_id, :medication_name, :dose, :route, :time_offset_minutes, :site, :initials, :notes)
    RETURNING id, scenario_id, medication_name, dose, route, time_offset_minutes, site, initials, notes
  `, [
    ['id', id], ['scenario_id', scenarioId], ['medication_name', medicationName], ['dose', dose],
    ['route', route], ['time_offset_minutes', timeOffsetMinutes], ['site', site], ['initials', initials], ['notes', notes],
  ]))[0]
  return ok(formatMarRecord(row), 201)
}

async function updateMarRecord(instructorId, rawScenarioId, rawRecordId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const recordId = requireUuid(rawRecordId, 'recordId')
  const allowed = ['medicationName', 'dose', 'route', 'timeOffsetMinutes', 'site', 'initials', 'notes']
  if (!Object.keys(body).some((field) => allowed.includes(field))) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'At least one MAR update field is required.')
  }

  const existing = records(await execute(
    'SELECT id FROM mar_record WHERE id = :id AND scenario_id = :scenario_id',
    [['id', recordId], ['scenario_id', scenarioId]],
  ))[0]
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'MAR record not found.')

  const values = [['id', recordId], ['scenario_id', scenarioId]]
  const sets = []
  if ('medicationName' in body) { sets.push('medication_name = :medication_name'); values.push(['medication_name', requireString(body.medicationName, 'medicationName', { max: 256 })]) }
  if ('dose' in body) { sets.push('dose = :dose'); values.push(['dose', requireString(body.dose, 'dose', { max: 256 })]) }
  if ('route' in body) { sets.push('route = :route'); values.push(['route', requireString(body.route, 'route', { max: 100 })]) }
  if ('timeOffsetMinutes' in body) { sets.push('time_offset_minutes = :time_offset_minutes'); values.push(['time_offset_minutes', requireInteger(body.timeOffsetMinutes, 'timeOffsetMinutes')]) }
  optionalMarString(body, 'site', 'site', 256, values, sets)
  optionalMarString(body, 'initials', 'initials', 20, values, sets)
  optionalMarString(body, 'notes', 'notes', 10000, values, sets)

  const row = records(await execute(`
    UPDATE mar_record
    SET ${sets.join(', ')}
    WHERE id = :id AND scenario_id = :scenario_id
    RETURNING id, scenario_id, medication_name, dose, route, time_offset_minutes, site, initials, notes
  `, values))[0]
  return ok(formatMarRecord(row))
}

async function deleteMarRecord(instructorId, rawScenarioId, rawRecordId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const recordId = requireUuid(rawRecordId, 'recordId')
  const existing = records(await execute(
    'SELECT id FROM mar_record WHERE id = :id AND scenario_id = :scenario_id',
    [['id', recordId], ['scenario_id', scenarioId]],
  ))[0]
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'MAR record not found.')
  await execute(
    'DELETE FROM mar_record WHERE id = :id AND scenario_id = :scenario_id',
    [['id', recordId], ['scenario_id', scenarioId]],
  )
  return ok({ id: recordId, deleted: true })
}

async function createMedicationOrder(instructorId, rawScenarioId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const medicationTypeId = requireUuid(body.medicationTypeId, 'medicationTypeId')
  const dose = requireString(body.dose, 'dose', { max: 256 })
  const route = requireString(body.route, 'route', { max: 100 })
  const form = requireString(body.form, 'form', { max: 100 })
  const frequency = requireString(body.frequency, 'frequency', { max: 256 })
  const indication = requireString(body.indication, 'indication', { max: 10000 })
  const orderedAtDaysOffset = requireInteger(body.orderedAtDaysOffset, 'orderedAtDaysOffset')
  const status = requireString(body.status, 'status', { max: 32 })
  if (!['active', 'discontinued', 'completed'].includes(status)) throw new ApiError(400, 'VALIDATION_ERROR', '"status" is invalid.')
  if (typeof body.isExpected !== 'boolean') throw new ApiError(400, 'VALIDATION_ERROR', '"isExpected" must be a boolean.')

  const medicationType = records(await execute(
    'SELECT id FROM medication_type WHERE id = :id AND scenario_id = :scenario_id',
    [['id', medicationTypeId], ['scenario_id', scenarioId]],
  ))[0]
  if (!medicationType) throw new ApiError(400, 'VALIDATION_ERROR', 'The medication order must reference a medication type in this scenario.')

  const id = uuid()
  const row = records(await execute(`
    INSERT INTO medication_order (id, scenario_id, medication_type_id, dose, route, form, frequency, indication, ordered_at_days_offset, status, is_expected)
    VALUES (:id, :scenario_id, :medication_type_id, :dose, :route, :form, :frequency, :indication, :ordered_at_days_offset, :status, :is_expected)
    RETURNING id, scenario_id, medication_type_id, dose, route, form, frequency, indication, ordered_at_days_offset, status, is_expected
  `, [
    ['id', id], ['scenario_id', scenarioId], ['medication_type_id', medicationTypeId], ['dose', dose],
    ['route', route], ['form', form], ['frequency', frequency], ['indication', indication],
    ['ordered_at_days_offset', orderedAtDaysOffset], ['status', status], ['is_expected', body.isExpected],
  ]))[0]
  return ok(formatMedicationOrder(row), 201)
}

async function updateMedicationOrder(instructorId, rawScenarioId, rawOrderId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const orderId = requireUuid(rawOrderId, 'orderId')
  const allowed = ['medicationTypeId', 'dose', 'route', 'form', 'frequency', 'indication', 'orderedAtDaysOffset', 'status', 'isExpected']
  if (!Object.keys(body).some((field) => allowed.includes(field))) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'At least one medication order update field is required.')
  }

  const existing = records(await execute(
    'SELECT id FROM medication_order WHERE id = :id AND scenario_id = :scenario_id',
    [['id', orderId], ['scenario_id', scenarioId]],
  ))[0]
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Medication order not found.')

  const values = [['id', orderId], ['scenario_id', scenarioId]]
  const sets = []
  if ('medicationTypeId' in body) {
    const medicationTypeId = requireUuid(body.medicationTypeId, 'medicationTypeId')
    const medicationType = records(await execute(
      'SELECT id FROM medication_type WHERE id = :id AND scenario_id = :scenario_id',
      [['id', medicationTypeId], ['scenario_id', scenarioId]],
    ))[0]
    if (!medicationType) throw new ApiError(400, 'VALIDATION_ERROR', 'The medication order must reference a medication type in this scenario.')
    sets.push('medication_type_id = :medication_type_id')
    values.push(['medication_type_id', medicationTypeId])
  }
  if ('dose' in body) { sets.push('dose = :dose'); values.push(['dose', requireString(body.dose, 'dose', { max: 256 })]) }
  if ('route' in body) { sets.push('route = :route'); values.push(['route', requireString(body.route, 'route', { max: 100 })]) }
  if ('form' in body) { sets.push('form = :form'); values.push(['form', requireString(body.form, 'form', { max: 100 })]) }
  if ('frequency' in body) { sets.push('frequency = :frequency'); values.push(['frequency', requireString(body.frequency, 'frequency', { max: 256 })]) }
  if ('indication' in body) { sets.push('indication = :indication'); values.push(['indication', requireString(body.indication, 'indication', { max: 10000 })]) }
  if ('orderedAtDaysOffset' in body) { sets.push('ordered_at_days_offset = :ordered_at_days_offset'); values.push(['ordered_at_days_offset', requireInteger(body.orderedAtDaysOffset, 'orderedAtDaysOffset')]) }
  if ('status' in body) {
    const status = requireString(body.status, 'status', { max: 32 })
    if (!['active', 'discontinued', 'completed'].includes(status)) throw new ApiError(400, 'VALIDATION_ERROR', '"status" is invalid.')
    sets.push('status = :status')
    values.push(['status', status])
  }
  if ('isExpected' in body) {
    if (typeof body.isExpected !== 'boolean') throw new ApiError(400, 'VALIDATION_ERROR', '"isExpected" must be a boolean.')
    sets.push('is_expected = :is_expected')
    values.push(['is_expected', body.isExpected])
  }

  const row = records(await execute(`
    UPDATE medication_order
    SET ${sets.join(', ')}
    WHERE id = :id AND scenario_id = :scenario_id
    RETURNING id, scenario_id, medication_type_id, dose, route, form, frequency, indication, ordered_at_days_offset, status, is_expected
  `, values))[0]
  return ok(formatMedicationOrder(row))
}

async function deleteMedicationOrder(instructorId, rawScenarioId, rawOrderId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const orderId = requireUuid(rawOrderId, 'orderId')
  const existing = records(await execute(
    'SELECT id FROM medication_order WHERE id = :id AND scenario_id = :scenario_id',
    [['id', orderId], ['scenario_id', scenarioId]],
  ))[0]
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Medication order not found.')
  await execute(
    'DELETE FROM medication_order WHERE id = :id AND scenario_id = :scenario_id',
    [['id', orderId], ['scenario_id', scenarioId]],
  )
  return ok({ id: orderId, deleted: true })
}

async function listMedicationTypes(instructorId, rawScenarioId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const rows = records(await execute(`
    SELECT id, scenario_id, name, qr_code
    FROM medication_type
    WHERE scenario_id = :scenario_id
    ORDER BY name, id
  `, [['scenario_id', scenarioId]]))
  return ok({ medicationTypes: rows.map(formatMedicationType) })
}

async function createMedicationType(instructorId, rawScenarioId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const name = requireString(body.name, 'name', { max: 256 })
  const qrCode = body.qrCode == null ? null : requireString(body.qrCode, 'qrCode', { max: 256 })
  const id = uuid()

  const row = records(await execute(`
    INSERT INTO medication_type (id, scenario_id, name, qr_code)
    VALUES (:id, :scenario_id, :name, :qr_code)
    RETURNING id, scenario_id, name, qr_code
  `, [['id', id], ['scenario_id', scenarioId], ['name', name], ['qr_code', qrCode]]))[0]
  return ok(formatMedicationType(row), 201)
}

async function updateMedicationType(instructorId, rawScenarioId, rawMedicationTypeId, body) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const medicationTypeId = requireUuid(rawMedicationTypeId, 'medicationTypeId')
  const allowed = ['name', 'qrCode']
  if (!Object.keys(body).some((field) => allowed.includes(field))) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'At least one medication type update field is required.')
  }

  const existing = records(await execute(
    'SELECT id FROM medication_type WHERE id = :id AND scenario_id = :scenario_id',
    [['id', medicationTypeId], ['scenario_id', scenarioId]],
  ))[0]
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Medication type not found.')

  const values = [['id', medicationTypeId], ['scenario_id', scenarioId]]
  const sets = []
  if ('name' in body) {
    sets.push('name = :name')
    values.push(['name', requireString(body.name, 'name', { max: 256 })])
  }
  if ('qrCode' in body) {
    sets.push('qr_code = :qr_code')
    values.push(['qr_code', body.qrCode == null ? null : requireString(body.qrCode, 'qrCode', { max: 256 })])
  }

  const row = records(await execute(`
    UPDATE medication_type
    SET ${sets.join(', ')}
    WHERE id = :id AND scenario_id = :scenario_id
    RETURNING id, scenario_id, name, qr_code
  `, values))[0]
  return ok(formatMedicationType(row))
}

async function deleteMedicationType(instructorId, rawScenarioId, rawMedicationTypeId) {
  const scenarioId = await requireOwnedScenario(instructorId, rawScenarioId)
  const medicationTypeId = requireUuid(rawMedicationTypeId, 'medicationTypeId')
  const existing = records(await execute(`
    SELECT mt.id
    FROM medication_type mt
    WHERE mt.id = :id AND mt.scenario_id = :scenario_id
  `, [['id', medicationTypeId], ['scenario_id', scenarioId]]))[0]
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Medication type not found.')

  const referenced = records(await execute(`
    SELECT id
    FROM medication_order
    WHERE medication_type_id = :medication_type_id
    LIMIT 1
  `, [['medication_type_id', medicationTypeId]]))[0]
  if (referenced) {
    throw new ApiError(409, 'MEDICATION_TYPE_IN_USE', 'This medication type is used by a medication order.')
  }

  await execute(
    'DELETE FROM medication_type WHERE id = :id AND scenario_id = :scenario_id',
    [['id', medicationTypeId], ['scenario_id', scenarioId]],
  )
  return ok({ id: medicationTypeId, deleted: true })
}

function formatScenarioSummary(row) {
  return {
    id: row.id,
    title: row.title,
    private: row.private,
    patientId: row.patient_id,
    patientName: row.name,
    emotiveState: row.emotive_state,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function formatScenario(row) {
  return {
    id: row.id,
    createdBy: row.created_by,
    title: row.title,
    summary: row.summary,
    private: row.private,
    currentIssueName: row.current_issue_name,
    currentIssue: row.current_issue,
    patientKnowledge: row.patient_knowledge,
    teachingPrompts: row.teaching_prompts,
    appendedPatientInfo: labelValueList(row.appended_patient_info),
    emotiveState: row.emotive_state,
    patientId: row.patient_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function formatLink(row) {
  return { id: row.id, scenarioId: row.scenario_id, instructorId: row.instructor_id, audienceName: row.audience_name, slug: row.slug, createdAt: row.created_at, expiresAt: row.expires_at, revokedAt: row.revoked_at, completionCount: Number(row.completion_count) }
}

function formatAnalytics(row) {
  const count = Number(row?.attempt_count ?? 0)
  return { attemptCount: count, avgScore: row?.avg_score == null ? null : Number(row.avg_score), stddevScore: count < 2 || row?.stddev_score == null ? null : Number(row.stddev_score), avgTimeSeconds: count === 0 || row?.avg_time_seconds == null ? null : Number(row.avg_time_seconds) }
}

function formatMarRecord(row) {
  return {
    id: row.id,
    scenarioId: row.scenario_id,
    medicationName: row.medication_name,
    dose: row.dose,
    route: row.route,
    timeOffsetMinutes: row.time_offset_minutes,
    site: row.site,
    initials: row.initials,
    notes: row.notes,
  }
}

function formatMedicationType(row) {
  return {
    id: row.id,
    scenarioId: row.scenario_id,
    name: row.name,
    qrCode: row.qr_code,
  }
}

function formatMedicationOrder(row) {
  return {
    id: row.id,
    scenarioId: row.scenario_id,
    medicationTypeId: row.medication_type_id,
    dose: row.dose,
    route: row.route,
    form: row.form,
    frequency: row.frequency,
    indication: row.indication,
    orderedAtDaysOffset: row.ordered_at_days_offset,
    status: row.status,
    isExpected: row.is_expected,
  }
}



function formatPatient(row) {
  return {
    id: row.id,
    qrCode: row.qr_code,
    name: row.name,
    dateOfBirth: row.date_of_birth,
    gender: row.gender,
    allergies: row.allergies,
  }
}