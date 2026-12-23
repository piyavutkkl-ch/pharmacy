// ตัวแทน supabase-js แบบจำลองในหน่วยความจำ — ใช้เฉพาะตอนทดสอบหน้าเว็บ (tests/ui/smoke.js)
// ระบบทดสอบส่งไฟล์นี้แทน https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm
// ข้อมูลตั้งต้นมาจาก tests/ui/fixtures.json (สร้างจากโครงสร้างจริงใน supabase/*.sql + tests/ui/seed.sql)
// เลือกผู้ใช้ด้วย ?mockrole=admin|staff|staff3|citizen|citizen2 (ไม่ใส่ = ยังไม่เข้าสู่ระบบ)
// สิ่งที่หน้าเว็บทดสอบอ่านได้: window.__db (ข้อมูล), window.__calls (ทุกคำสั่งที่เรียก), window.__emit(table,row) (จำลอง real-time)
const FIX = await (await fetch('/tests/ui/fixtures.json')).json();
const USERS = { admin: 'admin@hosp.th', staff: 's2@gmail.com', staff3: 's3@gmail.com', citizen: 'c1@gmail.com', citizen2: 'c2@gmail.com' };
const role = new URLSearchParams(location.search).get('mockrole');
const db = (window.__db = structuredClone(FIX));
const ME = role ? db.profiles.find((p) => p.email === USERS[role]) || null : null;
window.__calls = [];
window.__channels = [];
const log = (x) => window.__calls.push(x);
const now = () => new Date().toISOString();
const NUMERIC_ID = new Set(['drug_import_log', 'ddi_pairs', 'drug_fda_labels', 'drug_monographs', 'local_drugs', 'news_topics', 'ai_topic_runs', 'delivery_reports', 'delivery_posts', 'ai_dose_drafts', 'ai_news_checks', 'news_quiz', 'ai_matches', 'unit_messages', 'visit_summaries', 'delivery_posters', 'staff_requests', 'feedback', 'messages', 'news_comments', 'criteria_items', 'item_status', 'dose_drugs', 'audit_log']);
if (!Array.isArray(db.delivery_posts)) {
  db.delivery_posts = (db.delivery_posters || []).map((p, i) => ({
    id: i + 1, title: p.title || 'บริการจัดส่งยาถึงบ้าน', body: '', image_path: p.image_path, gallery: [], links: [],
    sort: p.sort || 0, created_at: p.created_at || now(), updated_at: p.created_at || now(), migrated_poster_id: p.id ?? null,
  }));
}
const err = (message, code) => ({ data: null, error: { message, code } });
/* ---------- บันทึกการเข้าถึงข้อมูลผู้ป่วย (แทน trigger write_audit + log_patient_access) ---------- */
db.audit_log = (db.patients || []).map((pt, i) => ({ id: i + 1, at: pt.created_at, actor_id: pt.created_by, action: 'insert', table_name: 'patients', row_id: pt.id, unit_id: pt.unit_id, patient_id: pt.id, detail: null }));
function audit(action, table, r, detail = null) {
  if (!['patients', 'visits'].includes(table)) return;
  const pid = table === 'patients' ? r.id : r.patient_id;
  db.audit_log.push({ id: newId('audit_log'), at: now(), actor_id: ME?.id, action, table_name: table, row_id: r.id ?? null, unit_id: r.unit_id, patient_id: pid, detail });
}
const fiscalYear = (d) => { const x = new Date(d); return x.getFullYear() + 543 + (x.getMonth() >= 9 ? 1 : 0); };

/* ---------- RLS แบบย่อ (ให้หน้าเว็บเห็นข้อมูลใกล้เคียงของจริง) ---------- */
const isAdmin = () => ME?.role === 'admin';
const isStaff = () => ME?.role === 'staff';
const convOk = (c) => c && (isAdmin() || c.citizen_id === ME?.id || (isStaff() && c.target_unit === ME.unit_id));
function visible(t, r) {
  switch (t) {
    case 'news': return r.status === 'published' || isAdmin() || (ME && r.author_id === ME.id);
    case 'documents': return (r.is_public && r.for_unit == null) || isAdmin() || (isStaff() && (r.for_unit == null || r.for_unit === ME.unit_id));
    case 'conversations': return convOk(r);
    case 'unit_chats': return isAdmin() || (isStaff() && r.unit_id === ME.unit_id);
    case 'unit_messages': return isAdmin() || (isStaff() && r.unit_id === ME.unit_id && (r.staff_id == null || r.staff_id === ME.id));
    case 'staff_threads': return isAdmin() || (ME && r.staff_id === ME.id);
    case 'messages': return convOk(db.conversations.find((c) => c.id === r.conversation_id));
    case 'patients': case 'visits': return isAdmin() || (isStaff() && r.unit_id === ME.unit_id);
    case 'item_status': return isAdmin() || (isStaff() && r.unit_id === ME.unit_id);
    case 'summary_visits': { const v = db.visits.find((x) => x.id === r.visit_id); return !!v && visible('visits', v); }
    case 'achievements': return !r.hidden || isAdmin() || (isStaff() && r.unit_id === ME.unit_id);
    case 'news_quiz': return isAdmin() || db.news.some((n) => n.id === r.news_id && n.status === 'published');
    case 'ai_news_checks': case 'news_sources': return isAdmin();
    case 'ai_matches': return isAdmin() || (ME && r.user_id === ME.id) || (isStaff() && r.unit_id === ME.unit_id);
    case 'feedback': return isAdmin() || (ME && r.author_id === ME.id);
    case 'staff_requests': return isAdmin() || (ME && r.user_id === ME.id);
    case 'staff_roster': return isAdmin() || (ME && r.email === ME.email);
    case 'profiles': return isAdmin() || (ME && r.id === ME.id) || (isStaff() && db.conversations.some((c) => c.citizen_id === r.id && c.target_unit === ME.unit_id));
    case 'dose_drugs': return (r.active && !!r.approved_at) || isAdmin();   // 90: ประชาชน/เจ้าหน้าที่เห็นเฉพาะที่อนุมัติแล้ว
    case 'local_drugs': return r.active || isAdmin();
    default: return true;
  }
}

/* ---------- select: embed เช่น author:profiles!news_author_id_fkey(full_name) ---------- */
function embeds(table, cols) {
  const out = [];
  for (const m of String(cols || '').matchAll(/(\w+):(\w+)(?:!(\w+))?\(([^)]*)\)/g)) {
    const [, alias, target, hint] = m;
    let col = hint ? hint.replace(new RegExp(`^${table}_`), '').replace(/_fkey$/, '') : `${alias}_id`;
    if (!hint && alias === 'author') col = 'author_id';
    out.push({ alias, target, col });
  }
  return out;
}
function withEmbeds(table, rows, cols) {
  const ems = embeds(table, cols);
  if (!ems.length) return rows.map((r) => ({ ...r }));
  return rows.map((r) => {
    const o = { ...r };
    for (const e of ems) {
      const t = db[e.target]?.find((x) => x.id === r[e.col]);
      o[e.alias] = t && visible(e.target, t) ? { ...t } : null;
    }
    return o;
  });
}

/* ---------- ค่าเริ่มต้น/trigger แบบย่อ ---------- */
function newId(table) {
  if (NUMERIC_ID.has(table)) return (db[table] || []).reduce((m, r) => Math.max(m, +r.id || 0), 0) + 1;
  return crypto.randomUUID();
}
function bumpUnitChat(m) {
  const cs = db.unit_chats || (db.unit_chats = []);
  let c = cs.find((x) => x.unit_id === m.unit_id);
  if (!c) { c = { unit_id: m.unit_id, unread_unit: 0, unread_admin: 0 }; cs.push(c); }
  Object.assign(c, { last_message_at: m.created_at, last_message_preview: String(m.body).slice(0, 120) });
  if (m.sender_role === 'admin') c.unread_unit++; else c.unread_admin++;
  if (m.staff_id == null) return;   // ห้องรายคน (staff_threads) — แทน trigger after_unit_message
  const ts = db.staff_threads || (db.staff_threads = []);
  let t = ts.find((x) => x.staff_id === m.staff_id);
  if (!t) { t = { staff_id: m.staff_id, unit_id: m.unit_id, unread_staff: 0, unread_admin: 0 }; ts.push(t); }
  Object.assign(t, { unit_id: m.unit_id, last_message_at: m.created_at, last_message_preview: String(m.body).slice(0, 120) });
  if (m.sender_role === 'admin') t.unread_staff++; else t.unread_admin++;
}
function beforeInsert(table, row) {
  const rows = db[table] || (db[table] = []);
  if (!['news_likes', 'achievement_likes', 'site_stats', 'staff_roster', 'criteria_years'].includes(table) && row.id == null) row.id = newId(table);
  row.created_at ??= now(); row.updated_at ??= now();
  switch (table) {
    case 'news':
      row.author_id = ME.id; row.view_count ??= 0; row.comments_closed ??= false; row.image_path ??= null;
      if (isStaff()) { row.status = 'pending'; row.unit_id = ME.unit_id; } else row.status ??= 'pending';
      if (row.status === 'published') row.published_at = now();
      break;
    case 'achievements': row.author_id = ME.id; row.hidden ??= false; row.item_ids ??= []; row.view_count ??= 0; row.comments_closed ??= false; break;
    case 'item_status': row.submitted_by = ME.id; row.submitted_at = now(); if (isStaff()) row.status = 'submitted'; row.evidence_paths ??= []; break;
    case 'feedback': row.author_id = ME?.id; row.source = isStaff() ? 'staff' : 'public'; row.unit_id = isStaff() ? ME.unit_id : null; break;
    case 'news_comments': case 'achievement_comments': row.author_id = ME.id; row.author_name = ME.full_name; break;
    case 'staff_requests':
      if (ME.role !== 'citizen') return 'new row violates row-level security policy for table "staff_requests"';
      if (rows.some((r) => r.user_id === ME.id && r.status === 'pending')) return 'duplicate key value violates unique constraint "staff_requests_one_pending"';
      Object.assign(row, { user_id: ME.id, email: ME.email, status: 'pending', review_note: null }); break;
    case 'news_likes': row.user_id = ME.id; if (rows.some((l) => l.news_id === row.news_id && l.user_id === ME.id)) return 'duplicate key value violates unique constraint'; break;
    case 'achievement_likes': row.user_id = ME.id; if (rows.some((l) => l.achievement_id === row.achievement_id && l.user_id === ME.id)) return 'duplicate key value violates unique constraint'; break;
    case 'documents': row.created_by = ME.id; row.version ??= 1; break;
    case 'local_drugs': if (row.code != null && rows.some((r) => r.code === row.code)) return 'duplicate key value violates unique constraint "local_drugs_code_key"'; break;   // แทน unique (58)
    case 'patients': row.created_by = ME.id; break;
    case 'visits': row.unit_id = db.patients.find((p) => p.id === row.patient_id)?.unit_id; row.fiscal_year = fiscalYear(row.visit_date); row.created_by = ME.id; break;
    case 'dose_drugs': row.active ??= true; row.concs ??= []; row.sort ??= 0; row.ai_draft ??= false;   // แทน trigger dose_drugs_approve (90): แสดง = อนุมัติโดยผู้บันทึก
      Object.assign(row, row.active && !row.ai_draft ? { approved_at: now(), approved_by: ME?.id } : { approved_at: null, approved_by: null }, { audit_flags: [] }); break;
    case 'visit_summaries': row.author_id = ME.id; row.gallery ??= []; row.created_at ??= now(); row.summary_date ??= now().slice(0, 10); row.patient_count ??= null; summaryPeople(row); break;
    case 'staff_roster':
      row.email = String(row.email).trim().toLowerCase(); row.active ??= true;
      if (rows.some((r) => r.email === row.email)) return 'duplicate key value violates unique constraint "staff_roster_pkey"';
      break;
    case 'conversations':
      if (!ME?.phone) return 'new row violates row-level security policy for table "conversations"';
      row.citizen_id = ME.id; row.unread_staff = 0; row.unread_citizen = 0; row.last_message_at = null;
      if (rows.some((c) => c.citizen_id === ME.id && (c.target_unit ?? null) === (row.target_unit ?? null))) return 'duplicate key value violates unique constraint';
      break;
    case 'unit_messages': {   // แทน trigger before/after_unit_message
      if (!(isAdmin() || (isStaff() && row.unit_id === ME.unit_id))) return 'new row violates row-level security policy for table "unit_messages"';
      if (!String(row.body || '').trim()) return 'new row for relation "unit_messages" violates check constraint';
      Object.assign(row, { sender_id: ME.id, sender_role: isAdmin() ? 'admin' : 'staff', sender_name: ME.full_name });
      if (!isAdmin()) row.staff_id = ME.id;
      else if (row.staff_id != null) { const sp = db.profiles.find((x) => x.id === row.staff_id && x.role === 'staff'); if (!sp) return 'ไม่พบเจ้าหน้าที่คนนี้'; row.unit_id = sp.unit_id; }
      row.staff_id ??= null;
      bumpUnitChat(row);
      break;
    }
    case 'messages': {
      const c = db.conversations.find((x) => x.id === row.conversation_id);
      if (!convOk(c)) return 'new row violates row-level security policy for table "messages"';
      if (c.guest_key && row.image_path) return 'ห้องของผู้ไม่ได้ล็อกอิน ส่งรูปไม่ได้';
      Object.assign(row, { sender_id: ME.id, sender_role: c.citizen_id === ME.id ? 'citizen' : 'staff', sender_name: ME.full_name });
      row.body ??= ''; row.image_path ??= null;
      if (!String(row.body).trim() && !row.image_path) return 'new row for relation "messages" violates check constraint "messages_body_check"';
      Object.assign(c, { last_message_at: row.created_at, last_message_preview: String(row.body).trim() ? String(row.body).slice(0, 120) : 'ส่งรูปภาพ' });
      if (row.sender_role === 'citizen') { c.unread_staff++; c.trashed_at = null; } else c.unread_citizen++;
      break;
    }
  }
  return null;
}
function beforeUpdate(table, row, patch) {
  if (table === 'staff_roster' && row.email === ME?.email && (patch.active === false || (patch.role && patch.role !== 'admin')))
    return 'ไม่สามารถลบ ปิดใช้งาน หรือลดสิทธิ์บัญชีของตัวเองได้ — ให้ผู้ดูแลคนอื่นทำแทน';
  if (table === 'item_status' && isStaff()) delete patch.review_files;   // ไฟล์ของผู้ดูแล เจ้าหน้าที่แก้ไม่ได้
  const prev = row.status, was = table === 'dose_drugs' ? { active: row.active, ai_draft: row.ai_draft, inds: JSON.stringify(row.indications) } : null;
  if (was) { delete patch.approved_at; delete patch.approved_by; delete patch.audit_flags; }   // ผู้อนุมัติ/ธง AI ตรวจย้อนหลัง: ระบบใส่เท่านั้น
  Object.assign(row, patch, { updated_at: now() });
  if (was) {   // แทน trigger dose_drugs_approve (90): แสดงใหม่/แก้ข้อบ่งใช้ของยาที่แสดง = อนุมัติ · ซ่อน = ล้างการอนุมัติ
    if (row.active && !row.ai_draft && (!was.active || was.ai_draft || was.inds !== JSON.stringify(row.indications))) Object.assign(row, { approved_at: now(), approved_by: ME?.id, audit_flags: [] });
    if (!row.active) Object.assign(row, { approved_at: null, approved_by: null });
  }
  if (table === 'news' && isStaff()) row.status = 'pending';
  if (table === 'news' && patch.status === 'published' && !row.published_at) row.published_at = now();
  if (table === 'news' && 'status' in patch) {
    if (['unpublished', 'deleted', 'rejected'].includes(row.status)) { if (prev !== row.status) { row.trashed_at = now(); row.prev_status = prev; } } else row.trashed_at = null;
  }
  if (table === 'item_status' && !isStaff() && prev !== row.status) { row.trashed_at = null; row.trashed_status = null; }   // ผู้ดูแลตรวจข้อนั้น = ออกจากถัง
  if (table === 'item_status' && isStaff()) { row.status = 'submitted'; row.trashed_at = null; row.trashed_status = null; }   // ส่งใหม่ = ออกจากถังขยะ
  if (table === 'visit_summaries') summaryPeople(row);
  if (table === 'staff_roster' && ('full_name' in patch || 'position' in patch)) {   // แทน sync_roster_to_profile (43_roster_name_sync.sql)
    const pr = db.profiles.find((p) => String(p.email || '').toLowerCase() === row.email);
    if (pr && 'full_name' in patch) pr.full_name = row.full_name;
    if (pr) (db.visit_summaries || []).filter((s) => (s.participant_ids || []).includes(pr.id)).forEach(summaryPeople);
  }
  return null;
}
/** แทน trigger before_summary_people: เก็บเฉพาะผู้ดูแล/เจ้าหน้าที่ + เติมชื่อจาก profiles */
function summaryPeople(row) {
  const ps = [...new Set(row.participant_ids || [])].map((id) => db.profiles.find((p) => p.id === id && ['staff', 'admin'].includes(p.role))).filter(Boolean);
  const ro = (p) => db.staff_roster.find((r) => r.email === String(p.email || '').toLowerCase());
  row.participant_ids = ps.map((p) => p.id); row.participant_names = ps.map((p) => ro(p)?.full_name || p.full_name || 'เจ้าหน้าที่');
  row.participant_positions = ps.map((p) => ro(p)?.position || '');
  row.participant_others = (row.participant_others || []).map((x) => String(x).trim().replace(/\s+/g, ' ')).filter(Boolean).map((x) => x.slice(0, 150));
}

/* ---------- query builder ---------- */
function query(table) {
  const st = { table, op: 'select', cols: '*', filters: [], orders: [], limit: null, single: false, maybe: false, head: false, count: false, payload: null, ret: false };
  const f = (fn) => (c, v) => { st.filters.push([c, v, fn]); return api; };
  const api = {
    select(cols = '*', opts = {}) { if (st.op === 'select') st.cols = cols; else st.ret = true; st.retCols = cols; st.head = !!opts.head; st.count = !!opts.count; return api; },
    eq: f((a, b) => (a ?? null) === b), neq: f((a, b) => (a ?? null) !== b), is: f((a, b) => (a ?? null) === b),
    gt: f((a, b) => a > b), gte: f((a, b) => a >= b), lt: f((a, b) => a < b), lte: f((a, b) => a <= b),
    in(c, arr) { st.filters.push([c, arr, (a, b) => b.includes(a)]); return api; },
    ilike: f((a, b) => new RegExp('^' + String(b).replace(/%/g, '.*') + '$', 'i').test(a ?? '')),
    order(c, o = {}) { st.orders.push([c, o.ascending !== false, o.nullsFirst]); return api; },
    limit(n) { st.limit = n; return api; }, range(a, b) { st.range = [a, b]; return api; },
    single() { st.single = true; return api; }, maybeSingle() { st.maybe = true; return api; },
    insert(p) { st.op = 'insert'; st.payload = p; return api; }, upsert(p) { st.op = 'upsert'; st.payload = p; return api; },
    update(p) { st.op = 'update'; st.payload = p; return api; }, delete() { st.op = 'delete'; return api; },
    then(res, rej) { return Promise.resolve().then(() => run(st)).then(res, rej); },
  };
  return api;
}
function finish(st, rows) {
  if (st.single || st.maybe) {
    if (rows.length === 1) return { data: rows[0], error: null };
    if (st.maybe && !rows.length) return { data: null, error: null };
    return err(`JSON object requested, multiple (or no) rows returned`, 'PGRST116');
  }
  return { data: rows, error: null };
}
function run(st) {
  const { table } = st;
  log({ table, op: st.op, payload: st.payload, filters: st.filters.map(([c, v]) => [c, v]), range: st.range });
  const rows = db[table] || (db[table] = []);
  const match = (r) => st.filters.every(([c, v, fn]) => fn(r[c], v));
  if (st.op === 'insert' || st.op === 'upsert') {
    if (!ME) return err('new row violates row-level security policy', '42501');
    const list = (Array.isArray(st.payload) ? st.payload : [st.payload]).map((p) => ({ ...structuredClone(p) }));
    for (const r of list) { const e = beforeInsert(table, r); if (e) return err(e, /duplicate/.test(e) ? '23505' : '42501'); }
    const PK = { site_texts: ['key'], drug_fda_labels: ['key'], delivery_stats: ['fiscal_year', 'unit_id'], rider_stats: ['fiscal_year', 'unit_id'], rider_tambon_stats: ['fiscal_year', 'tambon'], rider_units: ['unit_id'] }[table];
    if (st.op === 'upsert' && PK) for (const r of list) { const i = rows.findIndex((x) => PK.every((k) => x[k] === r[k])); if (i >= 0) rows.splice(i, 1); }
    rows.push(...list);
    list.forEach((r) => audit('insert', table, r));
    return finish(st, st.ret ? withEmbeds(table, list, st.retCols) : []);
  }
  if (st.op === 'update') {
    const hit = rows.filter((r) => match(r) && visible(table, r));
    for (const r of hit) { const e = beforeUpdate(table, r, structuredClone(st.payload)); if (e) return err(e, 'P0001'); audit('update', table, r, Object.keys(st.payload).sort().join(',')); }
    return finish(st, st.ret ? withEmbeds(table, hit, st.retCols) : []);
  }
  if (st.op === 'delete') {
    if (table === 'staff_roster' && rows.some((r) => match(r) && r.email === ME?.email)) return err('ไม่สามารถลบบัญชีของตัวเองได้', 'P0001');
    const delRows = rows.filter((r) => match(r) && visible(table, r));
    delRows.forEach((r) => audit('delete', table, r, table === 'patients' ? `ชื่อ ${r.first_name} ${r.last_name}` : null));
    if (table === 'visit_summaries' && delRows.length) {
      const goneIds = new Set(delRows.map((r) => r.id));
      db.summary_visits = (db.summary_visits || []).filter((l) => !goneIds.has(l.summary_id));
    }
    if (table === 'achievements' && delRows.length) {
      const goneIds = new Set(delRows.map((r) => r.id));
      (db.visit_summaries || []).forEach((s) => { if (goneIds.has(s.achievement_id)) s.achievement_id = null; });
    }
    db[table] = rows.filter((r) => !(match(r) && visible(table, r)));
    return { data: null, error: null };
  }
  let out = rows.filter((r) => match(r) && visible(table, r));
  for (const [c, asc, nf] of [...st.orders].reverse()) {
    out = [...out].sort((a, b) => {
      const x = a[c] ?? null, y = b[c] ?? null;
      if (x === y) return 0;
      if (x === null) return nf ?? !asc ? -1 : 1;
      if (y === null) return nf ?? !asc ? 1 : -1;
      return (x < y ? -1 : 1) * (asc ? 1 : -1);
    });
  }
  if (st.head) return { data: null, count: out.length, error: null };
  const count = out.length;
  if (st.range) out = out.slice(st.range[0], st.range[1] + 1);
  if (st.limit != null) out = out.slice(0, st.limit);
  const res = finish(st, withEmbeds(table, out, st.cols));
  if (st.count) res.count = count;
  return res;
}

/* ---------- ฟังก์ชันในฐานข้อมูล (rpc) ---------- */
function rpc(name, a = {}) {
  log({ rpc: name, args: a });
  switch (name) {
    case 'public_tracking_stats': {
      const v = db.visits.filter((x) => x.fiscal_year === a.p_year && (a.p_unit == null || x.unit_id === a.p_unit));
      const drps = (list) => list.reduce((s, x) => s + (x.drps?.length || 0), 0);
      return { data: [{ visits: v.length, drps_found: drps(v), drps_resolved: drps(v.filter((x) => x.drp_resolved)), excess_resolved: 0 }], error: null };
    }
    case 'public_visit_days': {   // 72_visit_days.sql: ตัวเลขรวมรายวัน
      const m = new Map();
      for (const v of db.visits.filter((x) => x.visit_date >= a.p_from && x.visit_date <= a.p_to && (a.p_unit == null || x.unit_id === a.p_unit))) {
        const r = m.get(v.visit_date) || { day: v.visit_date, visits: 0, drps_found: 0, drps_resolved: 0 };
        r.visits++; r.drps_found += v.drps?.length || 0; if (v.drp_resolved) r.drps_resolved += v.drps?.length || 0; m.set(v.visit_date, r);
      }
      return { data: [...m.values()].sort((x, y) => x.day.localeCompare(y.day)), error: null };
    }
    case 'public_drp_stats': {
      const m = new Map();
      for (const v of db.visits.filter((x) => x.fiscal_year === a.p_year && (a.p_unit == null || x.unit_id === a.p_unit))) for (const d of v.drps || []) { const r = m.get(d) || { drp: d, found: 0, resolved: 0 }; r.found++; if (v.drp_resolved) r.resolved++; m.set(d, r); }
      return { data: [...m.values()].sort((x, y) => y.found - x.found || y.resolved - x.resolved || x.drp.localeCompare(y.drp)), error: null };
    }
    case 'public_unit_scores': {
      const items = new Set(db.criteria_items.filter((i) => i.fiscal_year === a.p_year).map((i) => i.id));
      return { data: db.units.map((u) => ({ unit_id: u.id, unit_name: u.name, score: db.item_status.filter((s) => s.unit_id === u.id && s.status === 'approved' && items.has(s.item_id)).length, max_score: items.size }))
        .sort((x, y) => y.score - x.score || x.unit_id - y.unit_id), error: null };
    }
    case 'bump_home_views': { const s = db.site_stats.find((x) => x.key === 'home_views'); s.count = (+s.count || 0) + 1; return { data: s.count, error: null }; }
    case 'bump_news_view': { const n = db.news.find((x) => x.id === a.p_news); if (n) n.view_count++; return { data: null, error: null }; }
    case 'bump_achievement_view': { const ac = db.achievements.find((x) => x.id === a.p_achievement); if (ac) ac.view_count = (+ac.view_count || 0) + 1; return { data: null, error: null }; }
    case 'start_fiscal_year': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      if (db.criteria_items.some((i) => i.fiscal_year === a.p_year)) return err(`ปีงบ ${a.p_year} มีเกณฑ์อยู่แล้ว`, 'P0001');
      const src = db.criteria_items.filter((i) => i.fiscal_year === a.p_year - 1);
      let id = newId('criteria_items');
      src.forEach((i) => db.criteria_items.push({ ...i, id: id++, fiscal_year: a.p_year }));
      db.criteria_years.push({ fiscal_year: a.p_year, created_at: now() });
      return { data: src.length, error: null };
    }
    case 'bump_doc_download': {
      const st = (db.document_stats ||= []), r = st.find((x) => x.doc_id === a.p_doc);
      if (r) r.downloads++; else st.push({ doc_id: a.p_doc, downloads: 1 });
      return { data: (r || st[st.length - 1]).downloads, error: null };
    }
    case 'approve_staff_request': case 'reject_staff_request': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = db.staff_requests.find((x) => x.id === a.p_id && x.status === 'pending');
      if (!r) return err('ไม่พบคำขอที่รออนุมัติ', 'P0001');
      if (name === 'reject_staff_request') { Object.assign(r, { status: 'rejected', review_note: a.p_note || null }); return { data: null, error: null }; }
      Object.assign(r, { status: 'approved', unit_id: a.p_unit ?? r.unit_id });
      db.staff_roster.push({ email: r.email, full_name: r.full_name, role: 'staff', unit_id: r.unit_id, phone: r.phone, active: true, created_at: now(), updated_at: now() });
      return { data: null, error: null };
    }
    case 'trash_item_status': case 'restore_item_status': case 'purge_item_status': {
      const s = db.item_status.find((x) => x.id === a.p_id);
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      if (!s) return err('ไม่พบรายการ', 'P0001');
      if (name === 'trash_item_status') {
        if (s.status === 'none') return err('ข้อนี้ยังไม่มีคำขอตรวจ', 'P0001');
        Object.assign(s, { trashed_status: s.status, status: 'none', trashed_at: now() }); return { data: null, error: null };
      }
      if (!s.trashed_at) return err('ไม่พบรายการในถังขยะ', 'P0001');
      if (name === 'restore_item_status') { Object.assign(s, { status: s.trashed_status || 'submitted', trashed_at: null, trashed_status: null }); return { data: null, error: null }; }
      const files = s.evidence_paths || [];
      Object.assign(s, { detail: null, evidence_paths: [], submitted_at: null, submitted_by: null, trashed_at: null, trashed_status: null });
      return { data: files, error: null };
    }
    case 'withdraw_item_status': {
      const s = db.item_status.find((x) => x.id === a.p_id);
      if (!s || !(isStaff() && s.unit_id === ME.unit_id)) return err('ไม่มีสิทธิ์', '42501');
      if (s.status !== 'submitted') return err('ยกเลิกได้เฉพาะข้อที่ส่งแล้วและยังรอตรวจ', 'P0001');
      s.status = s.review_comment && s.reviewed_at ? 'fix' : 'none'; s.submitted_at = null;
      return { data: s.status, error: null };
    }
    case 'mark_conversation_read': {
      const c = db.conversations.find((x) => x.id === a.p_conv);
      if (!convOk(c)) return err('ไม่มีสิทธิ์', 'P0001');
      if (c.citizen_id === ME.id) c.unread_citizen = 0; else c.unread_staff = 0;
      return { data: null, error: null };
    }
    case 'news_like_state': {   // แทน news_like_state(): ถูกใจของผู้ login + ของเครื่องที่ไม่ login
      const anon = (db.news_anon_likes || []).filter((x) => x.news_id === a.p_news && x.liked);
      const logged = (db.news_likes || []).filter((x) => x.news_id === a.p_news);
      return { data: [{ total: anon.length + logged.length, mine: logged.some((x) => x.user_id === ME?.id) || anon.some((x) => x.token === a.p_token) }], error: null };
    }
    case 'like_news_anon': {
      const n = db.news.find((x) => x.id === a.p_news && x.status === 'published');
      if (!n || !a.p_token) return err('ไม่พบข่าวนี้', 'P0001');
      const L = db.news_anon_likes || (db.news_anon_likes = []);
      const r = L.find((x) => x.news_id === a.p_news && x.token === a.p_token);
      if (r) r.liked = a.p_on; else L.push({ news_id: a.p_news, token: a.p_token, liked: a.p_on });
      return { data: L.filter((x) => x.news_id === a.p_news && x.liked).length + (db.news_likes || []).filter((x) => x.news_id === a.p_news).length, error: null };
    }
    case 'comment_news_anon': {
      const b = String(a.p_body || '').trim(), n = db.news.find((x) => x.id === a.p_news && x.status === 'published' && !x.comments_closed);
      if (!b) return err('กรุณาพิมพ์ความคิดเห็น', 'P0001');
      if ([...b].length > 15) return err('กรุณาเข้าสู่ระบบเพื่อเขียนแสดงความเห็นมากขึ้น (ไม่ได้เข้าสู่ระบบ พิมพ์ได้ไม่เกิน 15 ตัวอักษร)', 'P0001');
      if (!n) return err('ข่าวนี้ปิดรับความคิดเห็นแล้ว', 'P0001');
      const row = { id: newId('news_comments'), news_id: a.p_news, author_id: null, author_name: 'ผู้เยี่ยมชม', body: b, created_at: now() };
      db.news_comments.push(row);
      return { data: row.id, error: null };
    }
    case 'achievement_like_state': {
      const anon = (db.achievement_anon_likes || []).filter((x) => x.achievement_id === a.p_achievement && x.liked);
      const logged = (db.achievement_likes || []).filter((x) => x.achievement_id === a.p_achievement);
      return { data: [{ total: anon.length + logged.length, mine: logged.some((x) => x.user_id === ME?.id) || anon.some((x) => x.token === a.p_token) }], error: null };
    }
    case 'like_achievement_anon': {
      const ac = db.achievements.find((x) => x.id === a.p_achievement && !x.hidden);
      if (!ac || !a.p_token) return err('ไม่พบผลงานนี้', 'P0001');
      const L = db.achievement_anon_likes || (db.achievement_anon_likes = []);
      const r = L.find((x) => x.achievement_id === a.p_achievement && x.token === a.p_token);
      if (r) r.liked = a.p_on; else L.push({ achievement_id: a.p_achievement, token: a.p_token, liked: a.p_on });
      return { data: L.filter((x) => x.achievement_id === a.p_achievement && x.liked).length + (db.achievement_likes || []).filter((x) => x.achievement_id === a.p_achievement).length, error: null };
    }
    case 'comment_achievement_anon': {
      const b = String(a.p_body || '').trim(), ac = db.achievements.find((x) => x.id === a.p_achievement && !x.hidden && !x.comments_closed);
      if (!b) return err('กรุณาพิมพ์ความคิดเห็น', 'P0001');
      if ([...b].length > 15) return err('กรุณาเข้าสู่ระบบเพื่อเขียนแสดงความเห็นมากขึ้น (ไม่ได้เข้าสู่ระบบ พิมพ์ได้ไม่เกิน 15 ตัวอักษร)', 'P0001');
      if (!ac) return err('ผลงานนี้ปิดรับความคิดเห็นแล้ว', 'P0001');
      const row = { id: newId('achievement_comments'), achievement_id: a.p_achievement, author_id: null, author_name: 'ผู้เยี่ยมชม', body: b, created_at: now() };
      (db.achievement_comments || (db.achievement_comments = [])).push(row);
      return { data: row.id, error: null };
    }
    case 'purge_guest_chats': return { data: 0, error: null };
    case 'guest_chat_send': {   // แทน guest_chat_send(): แชทแบบไม่ต้องล็อกอิน (≤15 ตัวอักษร · วันละ 20 ข้อความ)
      if (ME) return err('เข้าสู่ระบบแล้ว กรุณาใช้แชทในหน้า "ของฉัน"', 'P0001');
      const name = String(a.p_name || '').trim(), b = String(a.p_body || '').trim(), k = 'g:' + a.p_token;
      if (!a.p_token) return err('ไม่พบรหัสเครื่อง กรุณารีเฟรชหน้า', 'P0001');
      if (!name || [...name].length > 30) return err('กรุณาใส่ชื่อเล่น (ไม่เกิน 30 ตัวอักษร)', 'P0001');
      if (!b) return err('กรุณาพิมพ์ข้อความ', 'P0001');
      if ([...b].length > 15) return err('กรุณาเข้าสู่ระบบเพื่อแชทต่อ (ยังไม่ได้ล็อกอิน พิมพ์ได้ข้อความละไม่เกิน 15 ตัวอักษร)', 'P0001');
      const mine = new Set(db.conversations.filter((c) => c.guest_key === k).map((c) => c.id));
      if (db.messages.filter((m) => mine.has(m.conversation_id) && m.sender_role === 'citizen' && Date.now() - Date.parse(m.created_at) < 864e5).length >= 20)
        return err('กรุณาเข้าสู่ระบบเพื่อแชทต่อ (ยังไม่ได้ล็อกอิน ส่งได้วันละ 20 ข้อความ)', 'P0001');
      let c = db.conversations.find((x) => x.guest_key === k && (x.target_unit ?? null) === (a.p_target ?? null));
      if (!c) { c = { id: crypto.randomUUID(), citizen_id: null, target_unit: a.p_target ?? null, guest_key: k, guest_name: name, unread_staff: 0, unread_citizen: 0, last_message_at: null, trashed_at: null, created_at: now() }; db.conversations.push(c); }
      c.guest_name = name;
      const row = { id: newId('messages'), conversation_id: c.id, sender_id: null, sender_role: 'citizen', sender_name: name, body: b, image_path: null, created_at: now() };
      db.messages.push(row);
      Object.assign(c, { last_message_at: row.created_at, last_message_preview: b, trashed_at: null }); c.unread_staff++;
      return { data: { id: row.id, sender_role: 'citizen', sender_name: name, body: b, created_at: row.created_at }, error: null };
    }
    case 'guest_chat_fetch': {
      const c = db.conversations.find((x) => x.guest_key === 'g:' + a.p_token && (x.target_unit ?? null) === (a.p_target ?? null));
      if (!c) return { data: [], error: null };
      c.unread_citizen = 0;
      const list = db.messages.filter((m) => m.conversation_id === c.id).sort((x, y) => (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : x.id - y.id));
      return { data: list.map(({ id, sender_role, sender_name, body, created_at }) => ({ id, sender_role, sender_name, body, created_at })), error: null };
    }
    case 'guest_chat_list':
      return { data: db.conversations.filter((x) => x.guest_key === 'g:' + a.p_token).map((c) => ({ target_unit: c.target_unit ?? null, unread: c.unread_citizen, last_message_at: c.last_message_at })), error: null };
    case 'transfer_patient': {   // แทน transfer_patient(): ย้ายผู้ป่วย + บันทึกเยี่ยมไปหน่วยใหม่
      const pt = db.patients.find((x) => x.id === a.p_patient);
      if (!pt) return err('ไม่พบผู้ป่วย', 'P0001');
      if (!(isAdmin() || (isStaff() && pt.unit_id === ME.unit_id))) return err('ไม่มีสิทธิ์', 'P0001');
      if (!db.units.some((u) => u.id === a.p_unit)) return err('ไม่พบ รพ.สต. ปลายทาง', 'P0001');
      Object.assign(pt, { unit_id: a.p_unit, home_unit_id: a.p_unit });
      db.visits.filter((v) => v.patient_id === pt.id).forEach((v) => { v.unit_id = a.p_unit; });
      audit('update', 'patients', pt, 'home_unit_id,unit_id');
      return { data: a.p_unit, error: null };
    }
    case 'trash_conversation': {
      const c = db.conversations.find((x) => x.id === a.p_conv);
      if (!convOk(c) || c.citizen_id === ME.id || !(isAdmin() || isStaff())) return err('ไม่มีสิทธิ์', 'P0001');
      c.trashed_at = a.p_trash ? now() : null; if (a.p_trash) c.unread_staff = 0;
      return { data: c.trashed_at, error: null };
    }
    case 'mark_staff_thread_read': {
      const t = (db.staff_threads || []).find((x) => x.staff_id === a.p_staff);
      if (!(isAdmin() || (isStaff() && a.p_staff === ME.id))) return err('ไม่มีสิทธิ์', 'P0001');
      if (t) { if (isAdmin()) t.unread_admin = 0; else t.unread_staff = 0; }
      return { data: null, error: null };
    }
    case 'mark_unit_chat_read': {
      const c = (db.unit_chats || []).find((x) => x.unit_id === a.p_unit);
      if (!(isAdmin() || (isStaff() && a.p_unit === ME.unit_id))) return err('ไม่มีสิทธิ์', 'P0001');
      if (c) { if (isAdmin()) c.unread_admin = 0; else c.unread_unit = 0; }
      return { data: null, error: null };
    }
    case 'log_patient_access': {
      const u = a.p_patient ? db.patients.find((x) => x.id === a.p_patient)?.unit_id : a.p_unit;
      if (!(isAdmin() || (isStaff() && u === ME.unit_id))) return err('ไม่มีสิทธิ์', '42501');
      audit(a.p_patient ? 'view' : 'list', 'patients', { id: a.p_patient ?? null, unit_id: u });
      return { data: null, error: null };
    }
    case 'admin_audit_log': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const q = (a.p_q || '').trim().toLowerCase();
      const out = db.audit_log.map((r) => {
        const pt = db.patients.find((x) => x.id === r.patient_id), pr = db.profiles.find((x) => x.id === r.actor_id);
        return { ...r, unit_name: db.units.find((x) => x.id === r.unit_id)?.name ?? null, patient_name: pt ? `${pt.first_name} ${pt.last_name}` : null,
          actor_name: pr?.full_name ?? null, actor_email: pr?.email ?? null, actor_role: pr?.role ?? null };
      }).filter((r) => (a.p_unit == null || r.unit_id === a.p_unit)
        && (!a.p_action || r.action === a.p_action || (a.p_action === 'read' && ['list', 'view'].includes(r.action)))
        && (!a.p_from || r.at.slice(0, 10) >= a.p_from) && (!a.p_to || r.at.slice(0, 10) <= a.p_to)
        && (!q || `${r.patient_name} ${r.actor_name} ${r.actor_email} ${r.detail}`.toLowerCase().includes(q)))
        .sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : y.id - x.id));
      return { data: out.slice(a.p_offset || 0, (a.p_offset || 0) + (a.p_limit || 200)).map((r) => ({ ...r, total: out.length })), error: null };
    }
    /* แทน ai_match_* (37_ai_match.sql): ตอบ "รอ" 1 รอบก่อนได้ผล · จับคู่ข้อเกณฑ์ด้วยตัวอักษร 3 ตัวที่ซ้ำกัน (ของจริงใช้ Gemini) */
    case 'ai_image_settings_get': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์ เฉพาะผู้ดูแลเท่านั้น', '42501');
      const defPrompt = 'Create ONLY ONE single tall portrait poster divided into 3 clearly separated sections stacked from top to bottom, with thin subtle divider lines. Flat modern vector graphic design, highly aesthetic and professional medical illustration.\n'
        + 'SECTION 1 (top - Executive Summary for patients & clinic front): An informative medical infographic poster. Clean minimalist layout, clear visual hierarchy, modern healthcare vector icons, core mechanism, and key tips.\n'
        + 'SECTION 2 (middle - Humorous 3-panel comic): A funny 3-panel comic strip in 2D hand-drawn editorial cartoon style with speech bubbles. Panel 1: Cute organ or pill character dealing with health stress. Panel 2: Discovering new medication/lifestyle solution with energetic spark. Panel 3: Happy healthy outcome with smiling patient. Humorous and lighthearted.\n'
        + 'SECTION 3 (bottom - Clinical Guideline & Matrix for healthcare staff): A professional clinical flowchart and structured decision matrix. Step-by-step decision tree, dosage/management comparison tables, color-coded sections, crisp and readable typography.\n'
        + 'Important: Use short, correctly spelled keywords and labels only. Highly organized, vibrant, zero visual clutter.';
      const st = (k) => (db.site_texts || []).find((x) => x.key === k)?.body;
      const cfg = db.ai_image_settings || {};
      return {
        data: {
          api_key: cfg.api_key ?? '',
          has_default_key: true,
          model: st('ai_image_model') || cfg.model || 'gemini-2.5-flash-image',
          prompt: st('ai_image_prompt') || cfg.prompt || defPrompt,
          locked: (st('ai_image_locked') ?? (cfg.locked === false ? 'off' : 'on')) !== 'off',
        },
        error: null,
      };
    }
    case 'ai_image_settings_save': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์ เฉพาะผู้ดูแลเท่านั้น', '42501');
      const cur = rpc('ai_image_settings_get').data;
      const api_key = String(a.p_api_key ?? '').trim();
      const model = String(a.p_model || 'gemini-2.5-flash-image').trim() || 'gemini-2.5-flash-image';
      const prompt = String(a.p_prompt ?? '').trim() || cur.prompt;
      const locked = a.p_locked !== false;
      db.ai_image_settings = { api_key, model, prompt, locked };
      const up = (key, body) => {
        const rows = (db.site_texts ||= []);
        const i = rows.findIndex((x) => x.key === key);
        const r = { key, body, updated_at: now() };
        if (i >= 0) rows[i] = r; else rows.push(r);
      };
      up('ai_image_model', model);
      up('ai_image_prompt', prompt);
      up('ai_image_locked', locked ? 'on' : 'off');
      return rpc('ai_image_settings_get');
    }
    case 'ai_news_image_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์ เฉพาะผู้ดูแลเท่านั้น', '42501');
      if (window.__rpcFailImage) return err('AI โควตาเต็มหรือมีผู้ใช้มาก กรุณาลองใหม่ภายหลัง', 'P0001');
      const title = String(a.p_title || '').trim();
      if (title.length < 3) return err('กรุณากรอกหัวข้อข่าวก่อน', 'P0001');
      const cfg = rpc('ai_image_settings_get').data;
      const L = (db.ai_image_jobs ||= []), row = { id: newId('criteria_items'), user_id: ME.id, title, body: a.p_body,
        model: cfg.model, prompt: `${cfg.prompt}\n\nTOPIC: ${title}\nCONTENT SUMMARY: ${a.p_body || ''}`,
        used_key: cfg.api_key || 'default_vault_key',
        status: 'pending', image_base64: null, mime_type: 'image/png', note: null, created_at: now(), polls: 0 };
      L.push(row); return { data: row.id, error: null };
    }
    case 'ai_news_image_poll': {
      const r = (db.ai_image_jobs || []).find((x) => x.id === a.p_id);
      if (!r || !isAdmin()) return err('ไม่พบงานสร้างภาพ', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 1) {
        r.image_base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
        r.mime_type = 'image/png';
        r.status = 'done';
        r.done_at = now();
      }
      return { data: { id: r.id, status: r.status, image_base64: r.image_base64, mime_type: r.mime_type, note: r.note }, error: null };
    }
    case 'ai_rider_summary_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์ เฉพาะผู้ดูแลเท่านั้น', '42501');
      const reqId = Date.now();
      (db.ai_rider_summary_jobs ||= []).push({ id: reqId, year: a.p_year, stats: a.p_stats, polls: 0 });
      return { data: reqId, error: null };
    }
    case 'ai_rider_summary_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const text = '• จัดส่งยาถึงบ้านสำเร็จรวม 5 ครั้ง ครอบคลุมผู้รับบริการ 5 คน\n• ตำบลตัวอย่างมีจำนวนการจัดส่งมากที่สุด (3 ครั้ง)\n• สิทธิประโยชน์จัดส่งยาฟรีให้ผู้ป่วยรวม 5 ครั้ง (100% ของการจัดส่งทั้งหมด)\n• ช่วยให้ผู้ป่วยได้รับยาตรงเวลา ต่อเนื่อง ปลอดภัย และลดความแออัดที่โรงพยาบาล';
      return { data: { status: 'done', text }, error: null };
    }

    case 'ai_match_start': {
      if (!isStaff() && !isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const t = String(a.p_text || '').trim();
      if (t.length < 10) return err('กรุณาพิมพ์รายละเอียดผลงานก่อน (อย่างน้อย 10 ตัวอักษร)', 'P0001');
      const ach = a.p_achievement && db.achievements.find((x) => x.id === a.p_achievement);
      const L = (db.ai_matches ||= []), row = { id: newId('ai_matches'), user_id: ME.id, unit_id: ach ? ach.unit_id : ME.unit_id, achievement_id: a.p_achievement || null,
        fiscal_year: fiscalYear(now()), input: t, status: 'pending', matches: [], note: null, created_at: now(), polls: 0 };
      L.push(row); return { data: row.id, error: null };
    }
    case 'ai_match_poll': {
      const r = (db.ai_matches || []).find((x) => x.id === a.p_id);
      if (!r || !(isAdmin() || r.user_id === ME?.id || (isStaff() && r.unit_id === ME.unit_id))) return err('ไม่พบรายการนี้', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 2) {
        const g = (x) => { const c = String(x).replace(/\s+/g, ''), o = new Set(); for (let i = 0; i + 3 <= c.length; i++) o.add(c.slice(i, i + 3)); return o; };
        const gi = g(r.input);
        r.matches = db.criteria_items.filter((i) => i.fiscal_year === r.fiscal_year)
          .map((i) => { const gb = g(i.body); let n = 0; gb.forEach((x) => { if (gi.has(x)) n++; }); return { i, sc: gb.size ? n / gb.size : 0 }; })
          .filter((x) => x.sc >= 0.2).sort((x, y) => y.sc - x.sc).slice(0, 3)
          .map(({ i }) => ({ item_id: i.id, item_no: i.item_no, reason: `ผลงานสอดคล้องกับ "${i.body.slice(0, 40)}"` }));
        r.status = 'done'; r.done_at = now();
      }
      return { data: { id: r.id, status: r.status, matches: r.matches, note: r.note, achievement_id: r.achievement_id }, error: null };
    }
    case 'staff_directory': {
      if (!isStaff() && !isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const ro = (email) => db.staff_roster.find((r) => r.email === String(email || '').toLowerCase());
      const joined = db.profiles.filter((p) => ['staff', 'admin'].includes(p.role)).map((p) => ({ id: p.id, full_name: ro(p.email)?.full_name || p.full_name || 'เจ้าหน้าที่', role: p.role, unit_id: p.unit_id, joined: true, position: ro(p.email)?.position || null }));
      const pending = db.staff_roster.filter((r) => r.active && !db.profiles.some((p) => String(p.email || '').toLowerCase() === r.email)).map((r) => ({ id: null, full_name: r.full_name, role: r.role, unit_id: r.unit_id, joined: false, position: r.position || null }));
      return { data: [...joined, ...pending].sort((a, b) => (a.role !== 'admin') - (b.role !== 'admin') || (a.unit_id ?? 0) - (b.unit_id ?? 0) || a.full_name.localeCompare(b.full_name, 'th')), error: null };
    }
    /* แทน summary_visit_list/detail (41_summary_visit_access.sql): ทุกเจ้าหน้าที่เห็นรายการ · ชื่อเต็ม/รายละเอียด = ผู้ร่วมลง/หน่วยที่ดูแล/ผู้ดูแล */
    case 'summary_visit_list': case 'summary_visit_detail': {
      if (!isStaff() && !isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const s = db.visit_summaries.find((x) => x.id === a.p_summary);
      const okFor = (v) => isAdmin() || (isStaff() && v.unit_id === ME.unit_id) || (s?.participant_ids || []).includes(ME.id);
      const links = (db.summary_visits || []).filter((l) => s && l.summary_id === s.id);
      if (name === 'summary_visit_detail') {
        const v = links.some((l) => l.visit_id === a.p_visit) && db.visits.find((x) => x.id === a.p_visit);
        if (!v) return err('ไม่พบรายการเยี่ยมนี้ในสรุปผลงาน', 'P0001');
        if (!okFor(v)) return err('ไม่มีสิทธิ์ดูรายละเอียด (เฉพาะผู้ร่วมลง เจ้าหน้าที่ รพ.สต. ที่ดูแล และผู้ดูแล)', '42501');
        const p = db.patients.find((x) => x.id === v.patient_id);
        return { data: { ...v, name: `${p.first_name} ${p.last_name}`, photos: (v.photo_paths || []).length, own: isAdmin() || (isStaff() && v.unit_id === ME.unit_id) }, error: null };
      }
      return { data: links.map((l) => {
        const v = db.visits.find((x) => x.id === l.visit_id), p = v && db.patients.find((x) => x.id === v.patient_id);
        if (!p) return null;
        const ok = okFor(v);
        return { visit_id: v.id, visit_date: v.visit_date, unit_id: v.unit_id, display_name: ok ? `${p.first_name} ${p.last_name}` : `${p.first_name.trim()}****`, can_open: ok };
      }).filter(Boolean).sort((x, y) => String(y.visit_date).localeCompare(String(x.visit_date))), error: null };
    }
    case 'summary_patient_count': {
      const s = db.visit_summaries.find((x) => x.id === a.p_summary);
      if (s?.patient_count != null && s.patient_count > 0) return { data: +s.patient_count, error: null };
      const vs = (db.summary_visits || []).filter((l) => l.summary_id === a.p_summary).map((l) => db.visits.find((v) => v.id === l.visit_id)?.patient_id).filter(Boolean);
      return { data: new Set(vs).size, error: null };
    }
    /* แทน ai_news_quiz_start / ai_news_check_poll (47_ai_news_check.sql): ตอบ "รอ" 1 รอบก่อนได้ผล (ของจริงใช้ Gemini อ่านบทความ)
       เฉลยที่มีคำว่า "ผิด" = AI คิดว่าไม่ตรงกับ PDF · ตัวเลือกที่ผู้ดูแลร่าง = เรียบเรียง + เติมให้ครบ 3 */
    case 'ai_news_quiz_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const n = db.news.find((x) => x.id === a.p_news);
      if (!n) return err('ไม่พบข่าวนี้', 'P0001');
      if (!/^https:\/\//.test(n.source_file_url || '')) return err('ข่าวนี้ไม่มีไฟล์ PDF ต้นฉบับให้ตรวจเทียบ', 'P0001');
      const items = a.p_items || [];
      if (!items.length) return err('กรุณาพิมพ์คำถามและคำตอบที่ถูกอย่างน้อย 1 ข้อ', 'P0001');
      if (items.some((x) => !String(x.q || '').trim() || !String(x.a || '').trim())) return err('ทุกข้อต้องมีทั้งคำถามและคำตอบที่ถูก', 'P0001');
      const row = { id: newId('ai_news_checks'), user_id: ME.id, news_id: n.id, kind: 'quiz', points: items.length, status: 'pending', result: null, note: null, created_at: now(), polls: 0,
        _fake: { pdf_read: true, items: items.map((x, i) => { const bad = /ผิด/.test(x.a); return { n: i + 1, ai_answer: bad ? 'คำตอบตามบทความ' : x.a, match: bad ? 'no' : 'yes', page: i + 2, explain: bad ? `บทความหน้า ${i + 2} เขียนต่างจากเฉลยนี้` : `บทความหน้า ${i + 2} อธิบายไว้`,
            answer_rewrite: bad ? '' : x.a.replace(/\s+/g, ' ') + ' (เรียบเรียงแล้ว)', distractors: [...(x.w || []).map((w) => w + ' (เรียบเรียง)'), 'ตัวเลือก ก', 'ตัวเลือก ข', 'ตัวเลือก ค'].slice(0, 3) }; }) } };
      (db.ai_news_checks ||= []).push(row); return { data: row.id, error: null };
    }
    case 'ai_news_check_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ai_news_checks || []).find((x) => x.id === a.p_id);
      if (!r) return err('ไม่พบรายการนี้', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 2) Object.assign(r, { status: 'done', result: r._fake, done_at: now() });
      return { data: { id: r.id, kind: r.kind, status: r.status, result: r.result, note: r.note, points: r.points }, error: null };
    }
    /* แทน ai_dose_start / ai_dose_poll (50_ai_dose.sql): ตอบ "รอ" 1 รอบ · ของจริงดึง RxNorm + ฉลากยา openFDA แล้วให้ Gemini ร่างขนาดยา
       ชื่อที่มีคำว่า notfound = ไม่พบในฐานข้อมูล */
    case 'ai_dose_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const q = String(a.p_name || '').trim().toLowerCase();
      if (!/^[a-z][a-z0-9 .,()/+-]{1,79}$/.test(q)) return err('กรุณาพิมพ์ชื่อสามัญภาษาอังกฤษในชื่อยา เช่น พาราเซตามอล (Paracetamol)', 'P0001');
      const nf = q.includes('notfound');
      const row = { id: newId('ai_dose_drafts'), query: q, status: 'pending', polls: 0, note: nf ? 'ไม่พบยานี้ในฐานข้อมูล กรุณาตรวจตัวสะกดชื่อสามัญภาษาอังกฤษ' : null,
        _fake: nf ? { rx: [], label: null } : {
          rx: [`${q} 120 MG/5ML Oral Suspension`, `${q} 100 MG/ML Oral Solution`, `${q} 500 MG Oral Tablet`, `${q} 10 MG/ML Topical Cream`],
          label: { brand: 'ตัวอย่าง', generic: q.toUpperCase(), effective: '20250101', dosage: 'Pediatric patients: 10 to 15 mg/kg every 4 to 6 hours as needed. Do not exceed 1000 mg per dose or 5 doses in 24 hours. Post-operative pain: 40 to 60 mg/kg/day in 4 divided doses.' },
          ai: [{ name: 'ลดไข้ แก้ปวด', per: 'dose', min: 10, max: 15, cap: 1000, freq: 'ทุก 4–6 ชั่วโมง เมื่อมีอาการ', quote: '10 to 15 mg/kg every 4 to 6 hours as needed' },
            { name: 'ปวดหลังผ่าตัด', per: 'day', min: 40, max: 60, times: 4, freq: 'แบ่งให้วันละ 4 ครั้ง', quote: '40 to 60 mg/kg/day in 4 divided doses' }],
          // 74_ai_dose_verify.sql: ข้อที่ตรวจกับฉลากไม่ผ่าน → ai_rejected + เหตุผล
          ai_rejected: [{ name: 'ข้อที่ AI แต่งขึ้น', per: 'day', min: 90, max: 90, times: 3, quote: '90 mg/kg/day', why: 'ข้อความที่ AI อ้างไม่พบในฉลากยา' }] } };
      if (q.includes('oldlabel') && row._fake.label) Object.assign(row._fake, { label: { ...row._fake.label, effective: '19990101' }, label_old: true });   // 80_ai_dose_label_age.sql
      (db.ai_dose_drafts ||= []).push(row); return { data: row.id, error: null };
    }
    case 'ai_dose_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ai_dose_drafts || []).find((x) => x.id === a.p_id);
      if (!r) return err('ไม่พบรายการนี้', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 2) Object.assign(r, { status: 'done', result: r._fake });
      return { data: { id: r.id, status: r.status, result: r.result || null, note: r.note, query: r.query }, error: null };
    }
    /* แทน ai_dose_fix_start / poll (87_drug_work.sql): AI ช่วยแก้ข้อบ่งใช้ที่ทดสอบสูตรไม่ผ่าน · ตอบ "รอ" 1 รอบ
       ต้องผูกฉลาก OpenFDA (ไม่ส่ง MIMS) · ต่อวันไม่มีจำนวนครั้ง → เติมวันละ 3 ครั้ง · ไม่มีตัวเลข → 10–15 · ชื่อข้อมีคำว่า AIBAD = คำตอบตรวจกับฉลากไม่ผ่าน */
    /* แทน dose_audit_now / poll / resolve (91): AI ตรวจย้อนหลัง · ตอบ "รอ" 1 รอบ · ข้อบ่งใช้ที่ชื่อมีคำว่า AUDITWRONG = ขัดกับฉลาก · ไม่มี = ตรงกับฉลาก */
    case 'dose_audit_now': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const d = (db.dose_drugs || []).find((x) => String(x.id) === String(a.p_dose)); if (!d) return err('ไม่พบข้อมูลขนาดยานี้', 'P0001');
      const l = (db.local_drugs || []).find((x) => x.fda_key && (x.dose_id === d.id || (x.ingredients || []).some((g) => g.dose_id === d.id)));
      if (!l) return err('ยานี้ยังไม่ได้ผูกฉลาก OpenFDA+DailyMed จึงให้ AI ตรวจย้อนหลังไม่ได้ (ไม่ส่งข้อความ MIMS)', 'P0001');
      const row = { id: newId('dose_audits'), dose_id: d.id, status: 'pending', polls: 0, created_at: now() };
      (db.dose_audits ||= []).push(row); return { data: row.id, error: null };
    }
    case 'dose_audit_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.dose_audits || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบรายการนี้', 'P0001');
      const d = db.dose_drugs.find((x) => x.id === r.dose_id);
      if (r.status === 'pending' && ++r.polls >= 2) {
        // AUDITWRONG = ตัวเลขขัด · AUDITOFF = นอกฉลาก · ข้อที่เภสัชกรตัดสินแล้ว (ตัวเลขเดิม) = คงการตัดสิน (แทน 92)
        const sig = (i) => JSON.stringify({ ...i, ref: undefined, checked: undefined, quote: undefined, note: undefined });
        const flags = (d.indications || []).filter((i) => /AUDITWRONG|AUDITOFF/.test(i.name || '')).map((i) => {
          const old = (d.audit_flags || []).find((f) => f.name === i.name && f.decision && f.sig === sig(i));
          return old || (/AUDITOFF/.test(i.name) ? { name: i.name, level: 'offlabel', why: 'ฉลากสหรัฐฯ ไม่มีข้อบ่งใช้นี้ (ข้อมูลจำลอง)', at: now(), sig: sig(i) }
            : { name: i.name, level: 'wrong', why: 'ฉลากให้ 10–15 มก./กก. (ข้อมูลจำลอง)', quote: '10 to 15 mg/kg every 6 hours', at: now(), sig: sig(i) });
        });
        Object.assign(r, { status: 'done', result: { flags } }); d.audit_flags = flags;
      }
      return { data: { id: r.id, status: r.status, result: r.result || null, note: null, flags: d.audit_flags || [] }, error: null };
    }
    case 'dose_audit_decide': {   // แทน dose_audit_decide (92)
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const d = (db.dose_drugs || []).find((x) => String(x.id) === String(a.p_dose)); if (!d) return err('ไม่พบข้อมูลขนาดยานี้', 'P0001');
      const v = (a.p_decision || '').trim();
      if (v && !['conflict', 'offlabel_ok', 'local', 'no_conflict'].includes(v)) return err('การตัดสินไม่ถูกต้อง', 'P0001');
      const i = (d.indications || []).find((x) => x.name === a.p_name);
      const sig = i ? JSON.stringify({ ...i, ref: undefined, checked: undefined, quote: undefined, note: undefined }) : null;
      d.audit_flags = (d.audit_flags || []).map((f) => { if (f.name !== a.p_name) return f; const { decision, decided_at, ...rest } = f; return v ? { ...rest, decision: v, decided_at: now(), sig } : rest; });
      return { data: d.audit_flags, error: null };
    }
    case 'dose_audit_resolve': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const d = (db.dose_drugs || []).find((x) => String(x.id) === String(a.p_dose)); if (!d) return err('ไม่พบข้อมูลขนาดยานี้', 'P0001');
      d.audit_flags = (d.audit_flags || []).filter((f) => f.name !== a.p_name); return { data: d.audit_flags, error: null };
    }
    case 'approve_dose': {   // แทน approve_dose (90)
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const d = (db.dose_drugs || []).find((x) => String(x.id) === String(a.p_id)); if (!d) return err('ไม่พบข้อมูลขนาดยานี้', 'P0001');
      if ((d.indications || []).some((i) => i.age_min == null)) return err('ข้อมูลขนาดยายังไม่ครบหรือไม่ผ่านกฎความปลอดภัย จึงยังแสดงในเครื่องคำนวณไม่ได้ · ยังไม่ระบุช่วงอายุ', '23514');
      Object.assign(d, { active: true, ai_draft: false, approved_at: now(), approved_by: ME.id, audit_flags: [] }); return { data: d.approved_at, error: null };
    }
    /* แทน ai_dose_web_start (90): AI ค้นจากเว็บพร้อมลิงก์ · ไม่ต้องผูกฉลาก · ตอบ "รอ" 1 รอบ · ชื่อข้อมีคำว่า AINONE = หาไม่พบ */
    case 'ai_dose_web_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const l = (db.local_drugs || []).find((x) => String(x.id) === String(a.p_local));
      if (!l) return err('ไม่พบยานี้', 'P0001');
      const ind = { ...(a.p_ind || {}) }; delete ind.ref;
      const fx = { ...ind, age_min: ind.age_min ?? 0, age_max: ind.age_max ?? 12, quote: ind.per === 'day' ? '10 to 15 mg/kg/day in 3 divided doses every 8 hours (maximum 1500 mg/day) (ข้อความจำลอง)' : '10 to 15 mg/kg every 8 hours (maximum 500 mg/dose) (ข้อความจำลอง)', ref: { label: 'AI ค้นจากเว็บ: dailymed.nlm.nih.gov', url: 'https://dailymed.nlm.nih.gov/dailymed/test' } };
      if (fx.min == null || fx.max == null) Object.assign(fx, { min: 10, max: 15 });
      if (fx.per === 'day' && !(fx.times >= 3)) fx.times = 3;
      if (!fx.fixed) { if (fx.per === 'day') fx.cap_day = 1500; else fx.cap = fx.cap || 500; }
      const sources = [{ title: 'nih.gov', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/test1' }, { title: 'who.int', url: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/test2' }];
      const none = /AINONE/.test(ind.name || '');
      const row = { id: newId('ai_dose_fixes'), local_id: l.id, status: 'pending', polls: 0, ind: a.p_ind, created_at: now(),
        _fake: none ? { none: true, why: 'ไม่พบข้อมูลที่เชื่อถือได้ (ข้อมูลจำลอง)', mode: 'web', sources, refs: [] }
          : { ind: fx, why: 'พบช่วงอายุและขนาดสูงสุดต่อวันในฉลาก DailyMed (ข้อมูลจำลอง)', mode: 'web', sources, refs: [{ title: 'DailyMed', url: 'https://dailymed.nlm.nih.gov/dailymed/test' }] } };
      (db.ai_dose_fixes ||= []).push(row); return { data: row.id, error: null };
    }
    case 'ai_dose_fix_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const l = (db.local_drugs || []).find((x) => String(x.id) === String(a.p_local));
      if (!l) return err('ไม่พบยานี้', 'P0001');
      if (!l.fda_key) return err('ยาตัวนี้ยังไม่ได้ผูกฉลาก OpenFDA+DailyMed ที่มีข้อความขนาดยา · ผูกฉลากก่อน (AI ใช้เฉพาะข้อมูลสาธารณะ ไม่ส่งข้อความ MIMS)', 'P0001');
      const ind = { ...(a.p_ind || {}) }; delete ind.ref;
      const fx = { ...ind, quote: ind.per === 'day' ? '10 to 15 mg/kg/day in 3 divided doses every 8 hours (ข้อความฉลากจำลอง)' : '10 to 15 mg/kg every 8 hours (ข้อความฉลากจำลอง)' };
      if (fx.min == null || fx.max == null) Object.assign(fx, { min: 10, max: 15 });
      if (fx.per === 'day' && !(fx.times >= 1)) fx.times = 3;
      if (!fx.fixed && fx.per === 'day' && !(fx.cap_day > 0)) fx.cap_day = 1500;
      if (!fx.fixed && fx.per !== 'day' && !(fx.cap > 0)) fx.cap = 500;
      const left = fx.age_min == null ? 'ยังไม่ระบุช่วงอายุ (อายุตั้งแต่ … ปี · ใช้ได้ทุกอายุ = 0)' : null;   // ฉลากไม่มีช่วงอายุ → ให้ค้นจากเว็บต่อ
      const bad = /AIBAD/.test(ind.name || '');
      const row = { id: newId('ai_dose_fixes'), local_id: l.id, status: 'pending', polls: 0, ind: a.p_ind, created_at: now(),
        _fake: bad ? { rejected: fx, why: 'ข้อความที่ AI อ้างไม่พบในฉลากยา', mode: 'label', sources: [], refs: [] } : { ind: fx, why: 'เติมจำนวนครั้งต่อวันและขนาดสูงสุดตามฉลาก (ข้อมูลจำลอง)', left, mode: 'label', sources: [], refs: [] } };
      (db.ai_dose_fixes ||= []).push(row); return { data: row.id, error: null };
    }
    /* แทน ai_drug_import_start / poll (89_ai_drug_import.sql): AI วิเคราะห์ไฟล์ยา · ตอบ "รอ" 1 รอบ
       ข้อความแบบตาราง (แท็บ) แถวแรก = หัวตาราง · มีคำว่า "รหัส" = บัญชียา รพ.สต. (code · name · category) ไม่มี = ยาในเว็บแอพ (name · category · strength)
       แถวที่ชื่อไม่อยู่ในไฟล์ = ตัดทิ้ง (เหมือนฐานข้อมูลจริง) · ข้อความ MIMS = ปฏิเสธ */
    case 'ai_drug_import_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const t = String(a.p_text || '');
      if (t.trim().length < 10) return err('ไฟล์ไม่มีข้อความให้อ่าน', 'P0001');
      if (/mims\.com|MIMS Thailand|MIMS Class/i.test(t)) return err('ไฟล์นี้เป็นข้อมูล MIMS · ไม่ส่งให้ AI (ข้อมูลสมาชิก) · ใช้ "นำเข้า MIMS" หรือวางข้อความหน้า MIMS ในหน้าทำงานทีละยาแทน', 'P0001');
      const lines = t.split('\n').map((x) => x.split('\t').map((c) => c.trim())).filter((r) => r.some(Boolean));
      const rpst = /รหัส/.test(lines[0].join(' '));
      const rowsOut = lines.slice(1).map((r) => (rpst ? { code: r[0], name: r[1], category: r[2] } : { name: r[0], category: r[1], strength: r[2], strength_unit: r[3] }))
        .map((o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v)));
      const keep = rowsOut.filter((o) => o.name && t.toLowerCase().includes(o.name.toLowerCase()));
      const row = { id: newId('ai_drug_imports'), status: 'pending', polls: 0, _fake: { target: rpst ? 'rpst' : 'drugs', why: rpst ? 'เป็นบัญชียาที่มีรหัสยาโรงพยาบาล (ข้อมูลจำลอง)' : 'เป็นรายการยาพร้อมความแรง (ข้อมูลจำลอง)', rows: keep, dropped: rowsOut.length - keep.length, unmapped: [] } };
      (db.ai_drug_imports ||= []).push(row); return { data: row.id, error: null };
    }
    case 'ai_drug_import_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ai_drug_imports || []).find((x) => x.id === a.p_id);
      if (!r) return err('ไม่พบรายการนี้', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 2) Object.assign(r, { status: 'done', result: r._fake });
      return { data: { id: r.id, status: r.status, result: r.result || null, note: null }, error: null };
    }
    case 'ai_dose_fix_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ai_dose_fixes || []).find((x) => x.id === a.p_id);
      if (!r) return err('ไม่พบรายการนี้', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 2) Object.assign(r, { status: 'done', result: r._fake, note: r._fake.rejected ? 'ค่าที่ AI เสนอตรวจกับฉลากไม่ผ่าน จึงไม่ใช้' : null });
      return { data: { id: r.id, status: r.status, result: r.result || null, note: r.note || null }, error: null };
    }
    /* แทน ai_delivery_start / ai_delivery_poll (53_delivery_reports.sql): ตอบ "รอ" 1 รอบ แล้วได้ข้อความสรุปจากตัวเลข */
    case 'ai_delivery_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.delivery_reports || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบรายงานนี้', 'P0001');
      Object.assign(r, { ai_status: 'pending', ai_polls: 0 }); return { data: null, error: null };
    }
    case 'ai_delivery_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.delivery_reports || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบรายงานนี้', 'P0001');
      if (r.ai_status === 'pending' && ++r.ai_polls >= 2) Object.assign(r, { ai_status: 'done', ai_text: `• จัดส่งยาสำเร็จ ${r.summary?.ok} ครั้ง ผู้ป่วย ${r.summary?.patients} คน\n• ช่องทางที่ใช้มากที่สุดคือ ${r.summary?.service?.[0]?.[0] || '-'}` });
      return { data: { id: r.id, ai_status: r.ai_status, ai_text: r.ai_text, ai_note: null }, error: null };
    }
    /* แทน ai_fda_th_start / poll (60_drug_calc_th.sql): ตอบ "รอ" 1 รอบ แล้วได้ภาษาไทยทุกหัวข้อของฉลาก (ข้อความจำลอง) */
    case 'ai_fda_th_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.drug_fda_labels || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบฉลากนี้', 'P0001');
      Object.assign(r, { th_status: 'pending', th_polls: 0 }); return { data: null, error: null };
    }
    case 'ai_fda_th_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.drug_fda_labels || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบฉลากนี้', 'P0001');
      if (r.th_status === 'pending' && ++r.th_polls >= 2) Object.assign(r, { th_status: 'done', th_reviewed: false, sections_th: (r.sections || []).map((x) => ({ title: x.title, body: [`(ภาษาไทย) ${x.title} ของ ${r.generic}`, 'ข้อที่สอง'] })) });
      return { data: { id: r.id, th_status: r.th_status, th_note: null, sections_th: r.sections_th || null }, error: null };
    }
    /* แทน ai_ddi_th_start / poll (61_ddi.sql): ตอบ "รอ" 1 รอบ แล้วได้คำอธิบาย/การจัดการภาษาไทย (ข้อความจำลอง) */
    case 'ai_ddi_th_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ddi_pairs || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบคู่ยานี้', 'P0001');
      Object.assign(r, { th_status: 'pending', th_polls: 0 }); return { data: null, error: null };
    }
    /* แทน dailymed_search / dailymed_result (69_dailymed.sql) */
    case 'dailymed_search': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      return { data: 777, error: null };
    }
    case 'dailymed_result': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      return { data: { status: 'done', query: 'loratadine', data: [{ title: 'LORATADINE TABLET [TEST PHARMA]', setid: 'aaaa1111-2222-3333-4444-555566667777', published_date: 'Oct 01, 2026', spl_version: 3 }] }, error: null };
    }
    case 'ai_ddi_th_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ddi_pairs || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบคู่ยานี้', 'P0001');
      if (r.th_status === 'pending' && ++r.th_polls >= 2) Object.assign(r, { th_status: 'done', th_reviewed: false, description_th: '(ภาษาไทย) ยาสองตัวนี้เสริมความเสี่ยงต่อกัน', management_th: '• หลีกเลี่ยงการใช้ร่วมกัน\n• ติดตามอาการ' });
      return { data: { id: r.id, th_status: r.th_status, th_note: null, description_th: r.description_th || null, management_th: r.management_th || null }, error: null };
    }
    /* แทน ai_news_topics_start / poll (54_news_topics.sql): ข่าวที่ยังไม่มีหมวด → หมวดที่ชื่ออยู่ในหัวข้อ/เนื้อหา หรือหมวดแรก */
    case 'ai_news_topics_start': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const tids = new Set((db.news_topics || []).map((t) => t.id));
      const ids = db.news.filter((n) => ['published', 'pending'].includes(n.status) && !(n.topic_ids || []).some((x) => tids.has(x))).map((n) => n.id).slice(0, 30);
      if (!ids.length) return { data: null, error: null };
      const row = { id: newId('ai_topic_runs'), news_ids: ids, status: 'pending', polls: 0, tagged: 0 };
      (db.ai_topic_runs ||= []).push(row); return { data: row.id, error: null };
    }
    case 'ai_news_topics_poll': {
      if (!isAdmin()) return err('ไม่มีสิทธิ์', '42501');
      const r = (db.ai_topic_runs || []).find((x) => x.id === a.p_id); if (!r) return err('ไม่พบรายการนี้', 'P0001');
      if (r.status === 'pending' && ++r.polls >= 2) {
        const T = db.news_topics || [], tids = new Set(T.map((t) => t.id));
        for (const id of r.news_ids) {
          const n = db.news.find((x) => x.id === id); if (!n || (n.topic_ids || []).some((x) => tids.has(x))) continue;
          const t = T.find((x) => `${n.title} ${n.body}`.includes(x.name)) || T[0]; if (!t) continue;
          n.topic_ids = [t.id]; r.tagged++;
        }
        r.status = 'done';
      }
      return { data: { id: r.id, status: r.status, note: null, tagged: r.tagged, total: r.news_ids.length }, error: null };
    }
    case 'ai_match_link': {
      const r = (db.ai_matches || []).find((x) => x.id === a.p_id && x.user_id === ME?.id), ach = db.achievements.find((x) => x.id === a.p_achievement);
      if (!r || !ach) return err('ไม่พบรายการนี้', 'P0001');
      Object.assign(r, { achievement_id: ach.id, unit_id: ach.unit_id }); return { data: null, error: null };
    }
    default: return err(`function ${name} not found in mock`, 'PGRST202');
  }
}

/* ---------- real-time ---------- */
window.__emit = (table, row) => {
  if (table === 'messages') {
    db.messages.push(row);
    const c = db.conversations.find((x) => x.id === row.conversation_id);
    if (c) { c.last_message_at = row.created_at; c.last_message_preview = row.body; if (row.sender_role === 'citizen') c.unread_staff++; else c.unread_citizen++; }
  }
  if (table === 'unit_messages') { db.unit_messages.push(row); bumpUnitChat(row); }
  for (const ch of window.__channels) for (const [flt, cb] of ch.hs) {
    if (flt.table === table && (!flt.filter || flt.filter === `conversation_id=eq.${row.conversation_id}` || flt.filter === `unit_id=eq.${row.unit_id}` || flt.filter === `staff_id=eq.${row.staff_id}`)) cb({ new: row, eventType: 'INSERT' });
    if (flt.table === 'conversations' && table === 'messages') cb({ new: {}, eventType: 'UPDATE' });
    if ((flt.table === 'unit_chats' || flt.table === 'staff_threads') && table === 'unit_messages') cb({ new: {}, eventType: 'UPDATE' });
  }
};

export function createClient(url, key) {
  log({ createClient: [url, key] });
  const session = ME ? { user: { id: ME.id, email: ME.email } } : null;
  const files = (window.__files = {}), blobs = new Map();
  const PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#dce4e8"/><text x="200" y="160" font-size="22" text-anchor="middle" fill="#4f636d">ไฟล์ตัวอย่าง</text></svg>');
  const blobUrl = (key) => { const b = blobs.get(key); if (!b) return null; b.url ??= URL.createObjectURL(b.blob); return b.url; };
  return {
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithOAuth: async (a) => { log({ oauth: a }); return { error: null }; },
      signOut: async () => { log({ signout: true }); return { error: null }; },
    },
    from: query,
    rpc: async (n, a) => rpc(n, a),
    channel(name) {
      const ch = { name, hs: [], on(type, flt, cb) { ch.hs.push([flt, cb]); return ch; }, subscribe() { window.__channels.push(ch); log({ subscribe: name }); return ch; } };
      return ch;
    },
    removeChannel(ch) { window.__channels = window.__channels.filter((x) => x !== ch); log({ unsubscribe: ch.name }); },
    storage: {
      from: (bucket) => ({
        getPublicUrl: (p) => ({ data: { publicUrl: blobUrl(`${bucket}/${p}`) || `https://img.test/${bucket}/${p}` } }),
        upload: async (path, blob, o = {}) => { log({ upload: bucket, path, size: blob.size, type: o.contentType }); files[`${bucket}/${path}`] = blob.size; blobs.set(`${bucket}/${path}`, { blob }); return { data: { path }, error: null }; },
        remove: async (paths) => { log({ remove: bucket, paths }); return { data: null, error: null }; },
        move: async (from, to) => { log({ move: bucket, from, to }); return { data: null, error: null }; },
        createSignedUrl: async (p, sec, o) => { log({ signed: bucket, path: p, opts: o }); return { data: { signedUrl: blobUrl(`${bucket}/${p}`) || PLACEHOLDER }, error: null }; },
      }),
    },
  };
}
