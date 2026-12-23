import { randomUUID } from "node:crypto";
import { db } from "./database.mjs";
import { DEPARTMENT_OPTIONS, PRIORITY_META } from "../frontend/src/data.js";
import { CITIZEN_CATEGORIES, REPORT_STATUS } from "../frontend/src/citizen-shared.js";
import { nextDatedId, nextWorkOrderId } from "./work-order-id.mjs";

const PHOTO_LIMIT = 6;
const IMAGE_SIZE = 3 * 1024 * 1024;
const VIDEO_SIZE = 30 * 1024 * 1024;
const BODY_LIMIT = PHOTO_LIMIT * IMAGE_SIZE + VIDEO_SIZE + 131072;
const DEFAULT_PUBLIC_FEEDBACK = {
  accept: "感谢反馈，感谢您对空巡城安受理工作的支持。",
  supplement: "您上报的信息不够完整，请根据受理要求补充现场视频、照片或文字说明。",
  reject: "感谢反馈，经受理部门核验，您上报的问题暂不符合受理条件，感谢您的理解。",
  duplicate: "感谢反馈，该问题已有其他上报记录，我们将合并处理，避免重复受理。",
};
const now = () => new Date().toISOString();

export class CitizenError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = "CITIZEN_REQUEST_ERROR";
  }
}

function transaction(operation) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function text(value, label, max, required = true) {
  const result = typeof value === "string" ? value.trim() : "";
  if ((required && !result) || result.length > max) {
    throw new CitizenError(400, `${label}须${required ? "填写且" : ""}不超过 ${max} 个字符`);
  }
  return result;
}

function integer(value, label, minimum, maximum = 1000000) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new CitizenError(400, `${label}须为 ${minimum} 至 ${maximum} 的整数`);
  }
  return value;
}

function key(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9-]{16,80}$/.test(value)) {
    throw new CitizenError(400, "提交编号无效，请重新打开表单");
  }
  return value;
}

function getReport(id, user) {
  const report = db.prepare("SELECT * FROM citizen_reports WHERE id = ?").get(id);
  if (!report || (user.role === "citizen" && report.user_id !== user.id)) {
    throw new CitizenError(404, "上报记录不存在");
  }
  return report;
}

function summary(row) {
  return {
    id: row.id, category: row.category, description: row.description,
    location: row.location, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    assignedDepartment: row.assigned_department || null,
  };
}

function detail(report, operator) {
  const history = db.prepare(`
    SELECT status, message, created_at AS createdAt FROM citizen_report_history
    WHERE report_id = ? ORDER BY id
  `).all(report.id);
  const photos = db.prepare("SELECT id, mime_type FROM citizen_report_photos WHERE report_id = ? ORDER BY rowid")
    .all(report.id).map(({ id, mime_type: mimeType }) => ({
      id,
      mimeType,
      kind: mimeType.startsWith("video/") ? "video" : "image",
      url: `/api/citizen/reports/${report.id}/photos/${id}`,
    }));
  const result = { ...summary(report), history, photos };
  if (operator) {
    const author = db.prepare("SELECT name FROM users WHERE id = ?").get(report.user_id);
    const recheckEvidence = db
      .prepare(`
        SELECT e.id, e.task_id, e.file_name, e.mime_type, e.capture_source, e.captured_at, e.created_at
        FROM evidence_files e
        JOIN tasks t ON t.id = e.task_id
        WHERE t.linked_type = 'citizen_report' AND t.linked_id = ?
        ORDER BY e.created_at
      `)
      .all(report.id)
      .map((row) => ({
        id: row.id,
        taskId: row.task_id,
        fileName: row.file_name,
        mimeType: row.mime_type,
        captureSource: row.capture_source,
        capturedAt: row.captured_at || row.created_at,
        url: `/api/files/evidence/${row.id}`,
      }));
    return {
      ...result,
      author: author.name,
      internalNote: report.internal_note,
      workOrderId: report.work_order_id,
      recheckEvidence,
    };
  }
  return result;
}

function addHistory(reportId, status, message, timestamp, requestKey = null) {
  db.prepare(`
    INSERT INTO citizen_report_history (report_id, status, message, created_at, request_key)
    VALUES (?, ?, ?, ?, ?)
  `).run(reportId, status, message, timestamp, requestKey);
}

function notify({ userId = null, role = null, department = null, reportId, title, message, timestamp }) {
  db.prepare(`
    INSERT INTO notifications (id, audience_user_id, audience_role, audience_department, type, title, message, resource_type, resource_id, created_at)
    VALUES (?, ?, ?, ?, 'citizen_report', ?, ?, 'citizen_report', ?, ?)
  `).run(randomUUID(), userId, role, department, title, message, reportId, timestamp);
}

async function readSubmission(request) {
  const type = request.headers["content-type"] || "";
  if (!type.toLowerCase().startsWith("multipart/form-data;")) {
    throw new CitizenError(400, "请使用视频或照片上传表单");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > BODY_LIMIT) {
      request.resume();
      throw new CitizenError(413, "上传总大小超过限制");
    }
    chunks.push(chunk);
  }
  let form;
  try {
    form = await new Response(Buffer.concat(chunks), { headers: { "Content-Type": type } }).formData();
  } catch {
    throw new CitizenError(400, "无法读取视频或照片上传表单");
  }
  const files = form.getAll("photos");
  if (files.length > PHOTO_LIMIT) throw new CitizenError(400, "每条上报最多 6 个视频或照片文件");
  const photos = [];
  let videoCount = 0;
  for (const file of files) {
    if (!(file instanceof File)) throw new CitizenError(400, "媒体文件格式无效");
    const bytes = Buffer.from(await file.arrayBuffer());
    const jpeg = bytes.length >= 4 && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
    const png = bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const webp = bytes.length >= 16 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
    const imageMime = jpeg ? "image/jpeg" : png ? "image/png" : webp ? "image/webp" : "";
    if (imageMime) {
      if (file.size > IMAGE_SIZE) throw new CitizenError(413, "每张照片不能超过 3 MB");
      if (file.type !== imageMime && file.type !== "application/octet-stream") {
        throw new CitizenError(400, "照片格式与文件内容不一致");
      }
      photos.push({ bytes, mime: imageMime });
      continue;
    }
    const extension = String(file.name || "").toLowerCase().split(".").pop();
    const videoMime = {
      mp4: "video/mp4",
      m4v: "video/mp4",
      webm: "video/webm",
      mov: "video/quicktime",
    }[extension] || (["video/mp4", "video/webm", "video/quicktime"].includes(file.type) ? file.type : "");
    if (!videoMime) {
      throw new CitizenError(400, "仅支持 MP4、WebM、MOV 视频或 JPEG、PNG、WebP 照片");
    }
    if (file.size > VIDEO_SIZE) throw new CitizenError(413, "单个视频不能超过 30 MB");
    videoCount += 1;
    if (videoCount > 1) throw new CitizenError(400, "每条上报最多上传 1 个视频");
    photos.push({ bytes, mime: videoMime });
  }
  return { form, photos, requestKey: key(form.get("requestKey")) };
}

function savePhotos(reportId, photos) {
  const insert = db.prepare("INSERT INTO citizen_report_photos VALUES (?, ?, ?, ?)");
  for (const photo of photos) insert.run(randomUUID(), reportId, photo.mime, photo.bytes);
}

function createReport(user, { form, photos, requestKey }) {
  const previous = db.prepare("SELECT * FROM citizen_reports WHERE user_id = ? AND request_key = ?").get(user.id, requestKey);
  if (previous) return summary(previous);
  const category = form.get("category");
  if (!CITIZEN_CATEGORIES.includes(category)) throw new CitizenError(400, "请选择问题类型");
  if (!photos.length) throw new CitizenError(400, "请至少拍摄或上传一段现场视频，或上传现场照片");
  const description = text(form.get("description"), "问题描述", 1000);
  const location = text(form.get("location"), "位置", 200);
  const id = nextDatedId(db, "CR", "citizen_reports");
  const timestamp = now();
  db.prepare(`
    INSERT INTO citizen_reports (id, user_id, request_key, category, description, location, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, user.id, requestKey, category, description, location, timestamp, timestamp);
  savePhotos(id, photos);
  addHistory(id, "pending", "已提交，等待受理部门审理。", timestamp);
  notify({ role: "operations", reportId: id, title: "收到群众上报", message: category, timestamp });
  return summary(getReport(id, user));
}

function supplementReport(report, { form, photos, requestKey }) {
  if (db.prepare("SELECT 1 FROM citizen_report_history WHERE report_id = ? AND request_key = ?").get(report.id, requestKey)) {
    return summary(report);
  }
  if (report.status !== "supplement") throw new CitizenError(409, "当前上报无需补充");
  const message = text(form.get("message"), "补充说明", 1000, false);
  if (!message && !photos.length) throw new CitizenError(400, "请填写补充说明或上传视频/照片");
  const count = db.prepare("SELECT COUNT(*) AS total FROM citizen_report_photos WHERE report_id = ?").get(report.id).total;
  if (count + photos.length > PHOTO_LIMIT) throw new CitizenError(400, "每条上报累计最多 6 个视频或照片文件");
  const timestamp = now();
  savePhotos(report.id, photos);
  db.prepare("UPDATE citizen_reports SET status = 'pending', updated_at = ? WHERE id = ?").run(timestamp, report.id);
  addHistory(report.id, "pending", message ? `补充说明：${message}` : "已补充现场视频或照片。", timestamp, requestKey);
  notify({ role: "operations", reportId: report.id, title: "收到上报补充材料", message: report.category, timestamp });
  return { ...summary(report), status: "pending", updatedAt: timestamp };
}

const transitions = {
  accept: { from: ["pending", "recheck"], status: "processing" },
  supplement: { from: ["pending", "processing"], status: "supplement" },
  reject: { from: ["pending", "processing"], status: "rejected" },
  duplicate: { from: ["pending", "processing"], status: "duplicate" },
};

function reviewReport(report, body, user = null) {
  const timestamp = now();
  const action = body.action;
  const roleKey = user?.roleKey || user?.role || null;
  const intakeActions = new Set([
    "accept",
    "doubt",
    "supplement",
    "reject",
    "duplicate",
  ]);
  const dispatchActions = new Set(["link", "createWorkOrder", "assignDispatch"]);
  if (roleKey && intakeActions.has(action) && roleKey !== "intake") {
    throw new CitizenError(403, "该审理动作只能由受理部门执行");
  }
  if (roleKey && dispatchActions.has(action) && roleKey !== "dispatch") {
    throw new CitizenError(403, "该分派动作只能由派遣部门执行");
  }
  if (action === "note") {
    db.prepare("UPDATE citizen_reports SET internal_note = ? WHERE id = ?")
      .run(text(body.internalNote, "内部备注", 1000, false), report.id);
    return;
  }
  if (action === "doubt") {
    if (!["pending", "processing"].includes(report.status)) {
      throw new CitizenError(409, "当前状态不能退回飞手复检");
    }
    const taskId = nextDatedId(db, "TASK", "tasks");
    const title = `${report.location} · ${report.category}复检`;
    db.prepare(`
      INSERT INTO tasks (
        id, title, type, priority, source, region, roi_count, roi_ids_json,
        status, status_tone, deadline, deadline_at, deadline_tone, requirement,
        owner, data_scope, linked_type, linked_id, created_by, created_at, updated_at
      ) VALUES (?, ?, '飞机复检', 'S2', '受理部门存疑退回', ?, 0, '[]',
        '待接单', 'orange', '受理部门直接联系飞手复检', NULL, 'safe', ?,
        '现场执行组', 'formal', 'citizen_report', ?, ?, ?, ?)
    `).run(
      taskId,
      title,
      report.location,
      `对群众上报“${report.description}”进行复检，核实后回传影像至受理部门。`,
      report.id,
      report.user_id,
      timestamp,
      timestamp,
    );
    db.prepare("UPDATE citizen_reports SET status = 'recheck', updated_at = ? WHERE id = ?")
      .run(timestamp, report.id);
    addHistory(report.id, "recheck", `存疑退回飞手复检，复检任务 ${taskId}。`, timestamp);
    notify({
      role: "field",
      department: "现场执行组",
      reportId: report.id,
      title: "受理部门退回存疑复检",
      message: `${title} · ${taskId}`,
      timestamp,
    });
    return;
  }
  if (action === "link" || action === "createWorkOrder" || action === "assignDispatch") {
    if (report.status !== "processing" || report.work_order_id) throw new CitizenError(409, "须先由受理部门判定可信，且每条上报只能分派一次");
    let orderId;
    if (action === "link") {
      orderId = text(body.workOrderId, "工单编号", 120);
      const order = db
        .prepare("SELECT board_column, department FROM work_orders WHERE id = ?")
        .get(orderId);
      if (!order || order.board_column === "closed") throw new CitizenError(400, "请选择未关闭的整改工单");
      if (db.prepare("SELECT 1 FROM citizen_reports WHERE work_order_id = ?").get(orderId)) {
        throw new CitizenError(409, "工单已关联其他群众上报");
      }
      body.department = order.department;
    } else {
      const department = body.department || report.assigned_department;
      const priority = body.priority || "S2";
      if (!DEPARTMENT_OPTIONS.slice(3).includes(department) || !Object.hasOwn(PRIORITY_META, priority)) {
        throw new CitizenError(400, "请选择有效的责任部门和优先级");
      }
      const title = text(body.title || `${report.category}整改`, "工单名称", 120);
      orderId = nextWorkOrderId(db);
      db.prepare(`
        INSERT INTO work_orders (id, title, priority, department, owner, status, board_column,
          deadline, deadline_at, deadline_tone, note, data_scope, created_at, updated_at)
        VALUES (?, ?, ?, ?, '整改人员', '待接单', 'todo', '待排期', NULL, 'safe', ?, 'formal', ?, ?)
      `).run(orderId, title, priority, department, `${report.location}：${report.description}`, timestamp, timestamp);
      db.prepare(`
        INSERT INTO notifications (id, audience_role, audience_department, type, title, message, resource_type, resource_id, created_at)
        VALUES (?, 'field', ?, 'work_order_created', '收到新的整改工单', ?, 'work_order', ?, ?)
      `).run(randomUUID(), department, title, orderId, timestamp);
    }
    db.prepare(`
      UPDATE citizen_reports
      SET work_order_id = ?, assigned_department = COALESCE(?, assigned_department), updated_at = ?
      WHERE id = ?
    `).run(orderId, body.department || report.assigned_department, timestamp, report.id);
    const message = `已分派至${body.department || report.assigned_department}进行现场处理。`;
    addHistory(report.id, "processing", message, timestamp);
    notify({ userId: report.user_id, reportId: report.id, title: "群众上报处理进度", message, timestamp });
    return;
  }
  const transition = Object.hasOwn(transitions, action) ? transitions[action] : null;
  if (!transition) throw new CitizenError(400, "处理操作无效");
  if (!transition.from.includes(report.status) || (report.work_order_id && action !== "accept")) {
    throw new CitizenError(409, "上报状态已变化，或正在等待关联工单验收");
  }
  const message =
    text(body.message, "公开反馈", 1000, false) ||
    DEFAULT_PUBLIC_FEEDBACK[action] ||
    "感谢反馈，感谢您对空巡城安受理工作的支持。";
  let assignedDepartment = report.assigned_department || null;
  if (action === "accept") {
    assignedDepartment = assignedDepartment || null;
  }
  db.prepare(`
    UPDATE citizen_reports SET status = ?, assigned_department = ?, updated_at = ? WHERE id = ?
  `).run(transition.status, assignedDepartment, timestamp, report.id);
  addHistory(report.id, transition.status, message, timestamp);
  notify({ userId: report.user_id, reportId: report.id, title: `群众上报：${REPORT_STATUS[transition.status]}`, message, timestamp });
}

function balance(userId) {
  return db.prepare("SELECT COALESCE(SUM(delta), 0) AS balance FROM citizen_points WHERE user_id = ?").get(userId).balance;
}

function addPoints(userId, delta, kind, reference, timestamp) {
  db.prepare("INSERT INTO citizen_points (user_id, delta, kind, reference, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(userId, delta, kind, reference, timestamp);
}

function redeem(user, body) {
  const requestKey = key(body.requestKey);
  const previous = db.prepare("SELECT * FROM citizen_redemptions WHERE user_id = ? AND request_key = ?").get(user.id, requestKey);
  if (previous) {
    if (previous.reward_id !== body.rewardId) throw new CitizenError(409, "该兑换请求已用于其他商品");
    return previous;
  }
  const reward = db.prepare("SELECT * FROM citizen_rewards WHERE id = ? AND active = 1")
    .get(text(body.rewardId, "商品编号", 80));
  if (!reward) throw new CitizenError(404, "商品已下架或不存在");
  if (reward.stock < 1) throw new CitizenError(409, "库存不足");
  if (balance(user.id) < reward.cost) throw new CitizenError(409, "积分余额不足");
  const id = `EX-${randomUUID().toUpperCase()}`;
  const timestamp = now();
  db.prepare("UPDATE citizen_rewards SET stock = stock - 1 WHERE id = ?").run(reward.id);
  addPoints(user.id, -reward.cost, "redeem", id, timestamp);
  db.prepare(`
    INSERT INTO citizen_redemptions VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, user.id, requestKey, reward.id, reward.name, reward.pickup, reward.cost, timestamp, timestamp);
  return { id, status: "pending" };
}

function updateRedemption(id, action) {
  const order = db.prepare("SELECT * FROM citizen_redemptions WHERE id = ?").get(id);
  if (!order) throw new CitizenError(404, "兑换记录不存在");
  if (!["cancel", "collect"].includes(action)) throw new CitizenError(400, "兑换操作无效");
  if (order.status !== "pending") throw new CitizenError(409, "兑换记录已处理");
  const timestamp = now();
  const status = action === "cancel" ? "cancelled" : "collected";
  db.prepare("UPDATE citizen_redemptions SET status = ?, updated_at = ? WHERE id = ?").run(status, timestamp, id);
  if (action === "cancel") {
    db.prepare("UPDATE citizen_rewards SET stock = stock + 1 WHERE id = ?").run(order.reward_id);
    addPoints(order.user_id, order.cost, "refund", order.id, timestamp);
  }
  return { id, status };
}

function storeReward(id, body) {
  const values = [
    text(body.name, "商品名称", 80), text(body.description, "商品说明", 300, false),
    text(body.pickup, "领取说明", 300), integer(body.cost, "所需积分", 1),
    integer(body.stock, "库存", 0), body.active === true ? 1 : 0,
  ];
  if (id) {
    const changed = db.prepare("UPDATE citizen_rewards SET name = ?, description = ?, pickup = ?, cost = ?, stock = ?, active = ? WHERE id = ?")
      .run(...values, id).changes;
    if (!changed) throw new CitizenError(404, "商品不存在");
  } else {
    id = randomUUID();
    db.prepare("INSERT INTO citizen_rewards (name, description, pickup, cost, stock, active, id) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(...values, id);
  }
  return { id };
}

export async function handleCitizenApi({ request, response, url, method, user, success, readJsonBody }) {
  const path = url.pathname;
  if (!path.startsWith("/api/citizen/")) return false;
  if (!user) throw new CitizenError(401, "请先登录");
  if (user.role === "intake" || user.role === "dispatch") {
    user = { ...user, role: "operations", roleKey: user.role };
  }
  const operator = user.role === "operations";
  if (!operator && user.role !== "citizen") throw new CitizenError(403, "当前身份没有访问权限");
  const only = (role) => {
    if (user.role !== role) throw new CitizenError(403, "当前身份无权执行此操作");
  };
  const reply = (data, status) => { success(response, data, status); return true; };
  if (path === "/api/citizen/queue" && method === "GET") {
    only("operations");
    return reply({ pending: db.prepare("SELECT COUNT(*) AS n FROM citizen_reports WHERE status = 'pending'").get().n });
  }
  if (path === "/api/citizen/reports") {
    if (method === "GET") {
      const status = url.searchParams.get("status") || null;
      if (status && !Object.hasOwn(REPORT_STATUS, status)) throw new CitizenError(400, "筛选状态无效");
      const owner = operator ? null : user.id;
      const rows = db.prepare(`
        SELECT * FROM citizen_reports WHERE (? IS NULL OR user_id = ?) AND (? IS NULL OR status = ?)
        ORDER BY updated_at DESC, id
      `).all(owner, owner, status, status);
      const pending = operator ? db.prepare("SELECT COUNT(*) AS n FROM citizen_reports WHERE status = 'pending'").get().n : null;
      return reply({ reports: rows.map(summary), pending });
    }
    if (method === "POST") {
      only("citizen");
      const submission = await readSubmission(request);
      return reply(transaction(() => createReport(user, submission)), 201);
    }
  }
  const reportRoute = path.match(/^\/api\/citizen\/reports\/([^/]+)(?:\/(review|supplement|photos)(?:\/([^/]+))?)?$/);
  if (reportRoute) {
    const [, id, action, photoId] = reportRoute;
    const report = getReport(id, user);
    if (!action && method === "GET") return reply(detail(report, operator));
    if (action === "photos" && photoId && method === "GET") {
      const photo = db.prepare("SELECT mime_type, content FROM citizen_report_photos WHERE id = ? AND report_id = ?").get(photoId, id);
      if (!photo) throw new CitizenError(404, "照片不存在");
      response.writeHead(200, { "Content-Type": photo.mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      response.end(photo.content);
      return true;
    }
    if (action === "supplement" && !photoId && method === "POST") {
      only("citizen");
      const submission = await readSubmission(request);
      return reply(transaction(() => supplementReport(getReport(id, user), submission)));
    }
    if (action === "review" && !photoId && method === "POST") {
      only("operations");
      const body = await readJsonBody(request);
      return reply(transaction(() => {
        reviewReport(getReport(id, user), body, user);
        return detail(getReport(id, user), true);
      }));
    }
  }
  if (path === "/api/citizen/wallet" && method === "GET") {
    only("citizen");
    return reply({
      balance: balance(user.id),
      entries: db.prepare("SELECT delta, kind, reference, created_at FROM citizen_points WHERE user_id = ? ORDER BY id DESC").all(user.id),
    });
  }
  const rewardRoute = path.match(/^\/api\/citizen\/rewards(?:\/([^/]+))?$/);
  if (rewardRoute) {
    const [, id] = rewardRoute;
    if (!id && method === "GET") {
      return reply(db.prepare("SELECT * FROM citizen_rewards WHERE (? = 1 OR active = 1) ORDER BY name, id").all(operator ? 1 : 0));
    }
    if ((!id && method === "POST") || (id && method === "PATCH")) {
      only("operations");
      return reply(storeReward(id, await readJsonBody(request)), id ? 200 : 201);
    }
  }
  if (path === "/api/citizen/settings") {
    only("operations");
    if (method === "GET") return reply(db.prepare("SELECT report_reward AS reportReward FROM citizen_settings WHERE id = 1").get());
    if (method === "PATCH") {
      const body = await readJsonBody(request);
      const reportReward = integer(body.reportReward, "每条办结奖励", 0, 10000);
      db.prepare("UPDATE citizen_settings SET report_reward = ? WHERE id = 1").run(reportReward);
      return reply({ reportReward });
    }
  }
  if (path === "/api/citizen/redemptions") {
    if (method === "GET") {
      const owner = operator ? null : user.id;
      return reply(db.prepare(`
        SELECT r.id, r.reward_name, r.pickup, r.cost, r.status, r.created_at, r.updated_at,
               CASE WHEN ? = 1 THEN u.name END AS author
        FROM citizen_redemptions r JOIN users u ON u.id = r.user_id
        WHERE (? IS NULL OR r.user_id = ?) ORDER BY r.created_at DESC
      `).all(operator ? 1 : 0, owner, owner));
    }
    if (method === "POST") {
      only("citizen");
      const body = await readJsonBody(request);
      return reply(transaction(() => redeem(user, body)), 201);
    }
  }
  const redemptionRoute = path.match(/^\/api\/citizen\/redemptions\/([^/]+)$/);
  if (redemptionRoute && method === "PATCH") {
    only("operations");
    const body = await readJsonBody(request);
    return reply(transaction(() => updateRedemption(redemptionRoute[1], body.action)));
  }
  throw new CitizenError(404, "接口不存在");
}
