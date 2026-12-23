import { handoffMarkup, workOrderHandoff } from "./workspace.js";
import { api } from "./api.js";
import {
  CITIZEN_REPORTS,
  DEPARTMENT_OPTIONS,
  EVENTS,
  OPS_STATS,
  PRIORITY_META,
  RECHECK_TASKS,
  RISKS,
  ROI_ITEMS,
  TASKS,
  WORK_ORDERS,
} from "./data.js";
import {
  escapeHtml,
  mapCanvas,
  pageHead,
  priorityBadge,
  slaText,
  statCards,
  statusPill,
  taskRows,
} from "./ui.js";

const mapLayers = [
  {
    id: "MAP-DEMO-CAMPUS",
    name: "校园试飞区演示底图",
    type: "事件底图",
    coordinateSystem: "WGS84 / GCJ-02",
    featureSummary: "本地演示地图",
    status: "已发布",
  },
];

const reviewState = {
  keyword: "",
  priority: "",
  status: "",
  page: 1,
  pageSize: 5,
};

const taskFilterState = {
  keyword: "",
  priority: "",
  status: "",
};

const workOrderFilterState = {
  keyword: "",
  priority: "",
  department: "",
};

const pilotReportState = {
  reportType: "inspection",
  statusTab: "pending",
  keyword: "",
  date: "",
};

const periodicTaskState = {
  statusTab: "plan",
  keyword: "",
  date: "",
};

const closureArchiveState = {
  keyword: "",
  date: "",
};

let selectedVerificationOrderId = "";

function filteredWorkOrders() {
  const keyword = workOrderFilterState.keyword.toLowerCase();
  return WORK_ORDERS.filter((order) => {
    const matchesKeyword =
      !keyword ||
      `${order.id} ${order.title} ${order.department} ${order.owner}`.toLowerCase().includes(keyword);
    return (
      matchesKeyword &&
      (!workOrderFilterState.priority || order.priority === workOrderFilterState.priority) &&
      (!workOrderFilterState.department || order.department === workOrderFilterState.department)
    );
  });
}

function workOrderKanbanMarkup() {
  const columns = [
    { key: "todo", label: "待接单" },
    { key: "doing", label: "整改中" },
    { key: "review", label: "待验收" },
    { key: "closed", label: "已关闭" },
  ];
  const orders = filteredWorkOrders();
  return columns
    .map((column) => {
      const items = orders.filter((order) => order.column === column.key);
      return `
        <section class="kanban-column">
          <div class="kanban-head"><span>${column.label}</span><span class="kanban-count">${items.length}</span></div>
          ${items.map((order) => `
            <article class="kanban-card" data-action="view-workorder" data-id="${escapeHtml(order.id)}" tabindex="0" role="button" aria-label="查看工单 ${escapeHtml(order.id)}">
              <div class="event-side-top">${priorityBadge(order.priority)}${slaText(order.deadline, order.deadlineTone, order.deadlineAt)}</div>
              <h4>${escapeHtml(order.title)}</h4>
              <p>${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.owner)}</p>
              <div class="card-handoff"><b>${escapeHtml(order.status)}</b><span>当前负责：${escapeHtml(workOrderHandoff(order).owner)}</span><span>下一步：${escapeHtml(workOrderHandoff(order).action)}</span></div>
            </article>
          `).join("") || '<div class="empty-state">暂无工单</div>'}
        </section>
      `;
    })
    .join("");
}

function filteredTasks() {
  const keyword = taskFilterState.keyword.toLowerCase();
  return TASKS.filter((task) => {
    const matchesKeyword =
      !keyword ||
      `${task.id} ${task.title} ${task.region} ${task.owner}`.toLowerCase().includes(keyword);
    return (
      matchesKeyword &&
      (!taskFilterState.priority || task.priority === taskFilterState.priority) &&
      (!taskFilterState.status || task.status === taskFilterState.status)
    );
  });
}

function filteredTaskRows() {
  const items = filteredTasks();
  return items.length
    ? taskRows(items)
    : `<tr><td colspan="8"><div class="empty-state">没有符合当前条件的巡检任务。</div></td></tr>`;
}

function filteredReviewEvents() {
  const keyword = reviewState.keyword.toLowerCase();
  return EVENTS.filter((event) => {
    const matchesKeyword =
      !keyword ||
      `${event.id} ${event.title} ${event.region}`.toLowerCase().includes(keyword);
    const matchesPriority = !reviewState.priority || event.priority === reviewState.priority;
    const matchesStatus = !reviewState.status || event.status === reviewState.status;
    return matchesKeyword && matchesPriority && matchesStatus;
  });
}

function reviewEventListMarkup() {
  const items = filteredReviewEvents();
  const pages = Math.max(1, Math.ceil(items.length / reviewState.pageSize));
  reviewState.page = Math.min(reviewState.page, pages);
  const start = (reviewState.page - 1) * reviewState.pageSize;
  const visible = items.slice(start, start + reviewState.pageSize);
  if (!visible.length) {
    return '<div class="empty-state">没有符合当前条件的事件任务。</div>';
  }
  return `
    <div class="review-event-list">
      ${visible.map((event) => `
        <button type="button" class="review-event-row" data-action="open-event" data-id="${escapeHtml(event.id)}">
          <span>${priorityBadge(event.priority)}</span>
          <span class="review-event-main">
            <strong>${escapeHtml(event.title)}</strong>
            <small>${escapeHtml(event.id)} · ${escapeHtml(event.region)}</small>
          </span>
          <span>${escapeHtml(event.time || "时间待确认")}</span>
          <span>${statusPill(event.status, event.status.includes("验收") ? "green" : event.status.includes("复检") ? "blue" : "orange")}</span>
        </button>
      `).join("")}
    </div>
    <div class="pagination-bar">
      <span>共 ${items.length} 项 · 第 ${reviewState.page}/${pages} 页</span>
      <div>
        <button class="secondary-btn" data-action="review-prev-page" ${reviewState.page <= 1 ? "disabled" : ""}>上一页</button>
        <button class="secondary-btn" data-action="review-next-page" ${reviewState.page >= pages ? "disabled" : ""}>下一页</button>
      </div>
    </div>
  `;
}

function mapLayerRows() {
  return mapLayers
    .map(
      (layer) => `
        <article class="map-layer-row" data-layer-id="${escapeHtml(layer.id)}">
          <span class="map-layer-icon">图</span>
          <div class="map-layer-main">
            <strong>${escapeHtml(layer.name)}</strong>
            <span>${escapeHtml(layer.type)} · ${escapeHtml(layer.coordinateSystem)} · ${escapeHtml(layer.featureSummary)}</span>
          </div>
          ${statusPill(layer.status, layer.status === "已发布" ? "green" : "orange")}
          ${
            layer.status === "待发布"
              ? `<button class="link-btn" data-action="publish-map-layer" data-id="${escapeHtml(layer.id)}">发布图层</button>`
              : `<span class="card-extra">当前事件地图图层</span>`
          }
        </article>
      `,
    )
    .join("");
}

export function refreshMapLayerList() {
  const container = document.querySelector("#map-layer-list");
  if (container) container.innerHTML = mapLayerRows();
  const regionContainer = document.querySelector("#map-region-list");
  if (regionContainer) regionContainer.innerHTML = mapRegionRows();
}

export function replaceMapLayers(layers) {
  mapLayers.splice(
    0,
    mapLayers.length,
    ...layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      type: layer.type,
      coordinateSystem: layer.coordinateSystem,
      featureSummary: layer.featureSummary || "待解析要素",
      status: layer.status === "PUBLISHED" ? "已发布" : "待发布",
    })),
  );
  refreshMapLayerList();
}

export function registerImportedMapLayer(layer) {
  mapLayers.unshift({
    id: layer.id,
    name: layer.name,
    type: layer.type,
    coordinateSystem: layer.coordinateSystem,
    featureSummary: layer.featureSummary,
    status: "待发布",
  });
  refreshMapLayerList();
}

export function publishImportedMapLayer(layerId) {
  const layer = mapLayers.find((item) => item.id === layerId);
  if (!layer) return null;
  layer.status = "已发布";
  refreshMapLayerList();
  return layer;
}

function intakeEmergencyQueueMarkup() {
  const pending = TASKS.filter(
    (task) =>
      task.status === "待受理" &&
      (task.owner === "受理部门" || /总监督部门紧急/.test(task.source || "")),
  );
  return `
    <section class="card" style="margin-bottom:16px">
      <div class="card-head">
        <div>
          <div class="card-title">总监督紧急任务（优先队列）</div>
          <div class="card-extra">总监督部门下达的 S0 紧急任务先由受理部门确认，再转派遣部门优先调度</div>
        </div>
        <span class="status-pill status-red">待受理 ${pending.length} 项</span>
      </div>
      <div class="card-body">
        <div class="role-entry-list">
          ${pending.map((task) => `
            <div class="role-entry-row orange">
              <span class="role-entry-index"></span>
              <span class="role-entry-copy">
                <strong>${escapeHtml(task.title)}</strong>
                <small>${escapeHtml(task.id)} · ${escapeHtml(task.region)} · ${escapeHtml(task.requirement || "紧急处置")}</small>
              </span>
              <em>S0 · 待受理</em>
              <button type="button" class="primary-btn" data-action="accept-emergency-task" data-id="${escapeHtml(task.id)}">受理并转派遣</button>
            </div>
          `).join("") || '<div class="empty-state">当前没有待受理的总监督紧急任务。</div>'}
        </div>
      </div>
    </section>
  `;
}

function opsDashboardLegacy(role = "intake") {
  const isIntake = role !== "dispatch";
  if (isIntake) {
    const stats = [
      { label: "群众报告待审", value: "—", unit: "项", note: "视频/照片先经 AI 初筛，再人工审核", tone: "green", icon: "群" },
      { label: "飞机拍摄报告", value: String(EVENTS.length), unit: "项", note: "巡检与复检影像进入人工审理", tone: "blue", icon: "飞" },
      { label: "复检结果待审", value: String(WORK_ORDERS.filter((item) => item.column === "review" && item.status !== "待结项").length), unit: "项", note: "整改上传与飞手复检结果", tone: "orange", icon: "复" },
      { label: "已转派遣", value: String(EVENTS.filter((item) => /待部门整改|已确认/.test(item.status)).length + TASKS.filter((item) => /受理/.test(item.source)).length), unit: "项", note: "只转交经人工确认可信的任务", tone: "red", icon: "派" },
    ];
    const todos = [
      { route: "ops-citizen-reports", title: "群众报告审理", desc: "视频/照片 → AI 识别 → 人工判断是否可信", meta: "可信转派遣 · 存疑退飞手 · 不合格驳回", tone: "green" },
      { route: "intake-pilot-reports", title: "飞机拍摄报告审理", desc: "飞手巡检影像 → AI 识别 → 人工审核", meta: "查看原始影像、检测结果与来源", tone: "blue" },
      { route: "intake-recheck-review", title: "复检结果审理", desc: "整改部门上传 + 飞手复检影像 → 人工判断", meta: "合格转派遣结项 · 存疑再复检 · 不合格退回整改", tone: "orange" },
      { route: "intake-forwarded", title: "查看已转派遣", desc: "追踪已确认可信并进入派遣环节的任务", meta: "只读追踪，不在受理端结项", tone: "red" },
    ];
    return `
      ${pageHead(
        "受理总工作台",
        "受理部门只做三件事：审理群众报告、审理飞机拍摄报告、审理整改与复检结果，并把可信任务交给派遣部门。",
        `<button class="secondary-btn" data-route="ops-citizen-reports">群众报告</button>
         <button class="primary-btn" data-route="intake-pilot-reports">进入报告审理</button>`,
      )}
      <div class="role-process-strip">
        <span><b>01</b>接收报告 / 复检结果</span><i></i>
        <span><b>02</b>AI 自动识别</span><i></i>
        <span><b>03</b>受理人工审核</span><i></i>
        <span><b>04</b>可信任务转派遣</span>
      </div>
      ${statCards(stats)}
      ${intakeEmergencyQueueMarkup()}
      <div class="dashboard-grid role-workbench-grid">
        <section class="card">
          <div class="card-head">
            <div>
              <div class="card-title">受理核心工作入口</div>
              <div class="card-extra">按流程图重新拆分，不再混用派遣与结项功能</div>
            </div>
          </div>
          <div class="card-body">
            <div class="role-entry-list">
              ${todos.map((item) => `
                <button type="button" class="role-entry-row ${item.tone}" data-route="${item.route}">
                  <span class="role-entry-index"></span>
                  <span class="role-entry-copy">
                    <strong>${escapeHtml(item.title)}</strong>
                    <small>${escapeHtml(item.desc)}</small>
                  </span>
                  <em>${escapeHtml(item.meta)}</em>
                  <b>进入</b>
                </button>
              `).join("")}
            </div>
          </div>
        </section>
        <div class="stack">
          <section class="card">
            <div class="card-head">
              <div class="card-title">受理审核口径</div>
              <span class="card-extra">唯一判断标准</span>
            </div>
            <div class="card-body">
              <div class="role-rule-list">
                <div><b>可信 / 合格</b><span>转派遣部门继续分派或结项</span></div>
                <div><b>存疑</b><span>退回飞手再次复检</span></div>
                <div><b>不合格 / 无效</b><span>驳回或退回整改部门</span></div>
              </div>
            </div>
          </section>
          <section class="card">
            <div class="card-head">
              <div class="card-title">边界说明</div>
              <span class="card-extra">不属于受理</span>
            </div>
            <div class="card-body">
              <div class="page-note">任务向飞手或整改部门的具体分派、定期巡检设置，以及最终结项，由派遣部门完成；受理部门不保留地图、事件地图和通用流转工单模块。</div>
            </div>
          </section>
        </div>
      </div>
    `;
  }

  const dispatchStats = [
    { label: "待派遣可信任务", value: String(TASKS.filter((item) => ["待分配", "待下发", "待接单"].includes(item.status) || item.owner === "待分配").length), unit: "项", note: "仅接收受理已确认可信的任务", tone: "blue", icon: "派" },
    { label: "整改派单", value: String(WORK_ORDERS.filter((item) => ["todo", "doing"].includes(item.column)).length), unit: "项", note: "城管 / 市政 / 排水 / 交通 / 环卫", tone: "orange", icon: "改" },
    { label: "定期巡检任务", value: String(TASKS.filter((item) => /周期|每日|每周/.test(`${item.type}${item.source}${item.title}`)).length), unit: "项", note: "设置周期并对接飞手执行", tone: "green", icon: "周" },
    { label: "待结项结果", value: String(WORK_ORDERS.filter((item) => item.reviewDecision === "PASS" && item.column !== "closed").length), unit: "项", note: "受理判定合格后由派遣结项", tone: "red", icon: "结" },
  ];
  const dispatchEntries = [
    { route: "dispatch-queue", title: "待派遣任务", desc: "接收受理已确认可信的群众报告与飞机报告", meta: "按性质发整改部门或飞手", tone: "green" },
    { route: "dispatch-periodic", title: "定期巡检", desc: "设置巡检周期、区域和拍摄要求，对接飞手", meta: "周期任务 → 飞手执行", tone: "blue" },
    { route: "dispatch-closure", title: "结项处理", desc: "查看受理判定为合格的结果，由派遣正式结项", meta: "合格 → 结项归档", tone: "orange" },
  ];
  return `
    ${pageHead(
      "派遣总工作台",
      "派遣部门负责接收受理已判定可信的任务，按任务性质分派给整改部门或飞手，设置定期巡检，并对受理判定合格的结果执行结项。",
      `<button class="secondary-btn" data-route="dispatch-periodic">定期巡检</button>
       <button class="primary-btn" data-route="dispatch-queue">处理待派遣任务</button>`,
    )}
    <div class="role-process-strip">
      <span><b>01</b>接收可信任务</span><i></i>
      <span><b>02</b>按性质分类</span><i></i>
      <span><b>03</b>发整改部门 / 飞手</span><i></i>
      <span><b>04</b>合格结果结项</span>
    </div>
    ${statCards(dispatchStats)}
    <div class="dashboard-grid role-workbench-grid">
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">派遣核心工作入口</div>
            <div class="card-extra">不重复审理报告，不维护地图，只负责分派与结项</div>
          </div>
        </div>
        <div class="card-body">
          <div class="role-entry-list">
            ${dispatchEntries.map((item) => `
              <button type="button" class="role-entry-row ${item.tone}" data-route="${item.route}">
                <span class="role-entry-index"></span>
                <span class="role-entry-copy">
                  <strong>${escapeHtml(item.title)}</strong>
                  <small>${escapeHtml(item.desc)}</small>
                </span>
                <em>${escapeHtml(item.meta)}</em>
                <b>进入</b>
              </button>
            `).join("")}
          </div>
        </div>
      </section>
      <div class="stack">
        <section class="card">
          <div class="card-head">
            <div class="card-title">派遣分流规则</div>
            <span class="card-extra">按任务性质</span>
          </div>
          <div class="card-body">
            <div class="role-rule-list">
              <div><b>现场问题 / 整改类</b><span>分派给五类整改部门</span></div>
              <div><b>航拍 / 周期巡检类</b><span>设置为定期任务并对接飞手</span></div>
              <div><b>受理判定合格</b><span>进入结项处理并归档结果</span></div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <div class="card-title">与受理部门边界</div>
            <span class="card-extra">避免功能重复</span>
          </div>
          <div class="card-body">
            <div class="page-note">受理部门负责可信性、真实性和三路审理；派遣部门只处理已可信任务的分派、定期巡检设置与合格结项。</div>
          </div>
        </section>
      </div>
    </div>
  `;
}

const PILOT_PENDING_STATUSES = ["待复核", "待复检", "待复核确认", "存疑待复检"];
const PILOT_CONFIRMED_STATUSES = ["已确认", "待部门整改", "整改中", "待验收", "已完成"];

function isPilotReportEvent(event) {
  return /视觉识别|巡检|无人机|告警/.test(`${event.source}${event.id}`);
}

function pilotStatusGroup(status) {
  if (PILOT_PENDING_STATUSES.includes(status)) return "pending";
  if (PILOT_CONFIRMED_STATUSES.includes(status)) return "confirmed";
  if (status === "已驳回") return "rejected";
  return "pending";
}

function localDateKey(value) {
  const parsed = new Date(value || "");
  if (Number.isNaN(parsed.getTime())) return "";
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}

function rectificationReviewOrders() {
  return WORK_ORDERS.filter(
    (order) =>
      order.column === "review" &&
      !["待结项", "已关闭", "待无人机复检", "现场复核中"].includes(order.status),
  );
}

function forwardedTaskList() {
  return TASKS.filter((task) => /受理|紧急|可信/.test(task.source) || !["待受理", "待分配"].includes(task.status));
}

function pilotReportMatchesFilters(item) {
  const keyword = pilotReportState.keyword.trim().toLowerCase();
  if (keyword && !`${item.id} ${item.title || ""}`.toLowerCase().includes(keyword)) return false;
  if (pilotReportState.date) {
    const rawTime = item.time || item.createdAt || item.updatedAt || "";
    if (localDateKey(rawTime) !== pilotReportState.date) return false;
  }
  return true;
}

function pilotInspectionReports() {
  return EVENTS.filter(isPilotReportEvent).sort(
    (left, right) => new Date(right.time || right.createdAt || 0) - new Date(left.time || left.createdAt || 0),
  );
}

function pilotStatusCounts() {
  const counts = { pending: 0, confirmed: 0, rejected: 0 };
  pilotInspectionReports().forEach((event) => {
    const group = pilotStatusGroup(event.status);
    if (Object.hasOwn(counts, group)) counts[group] += 1;
  });
  return counts;
}

function pilotInspectionListMarkup() {
  const rows = pilotInspectionReports().filter(
    (event) => pilotStatusGroup(event.status) === pilotReportState.statusTab && pilotReportMatchesFilters(event),
  );
  if (!rows.length) {
    return `<div class="empty-state">当前分组没有符合筛选条件的飞机巡检报告。</div>`;
  }
  return `
    <div class="review-event-list">
      ${rows.map((event) => `
        <button type="button" class="review-event-row" data-action="open-event" data-id="${escapeHtml(event.id)}">
          <span>${priorityBadge(event.priority)}</span>
          <span class="review-event-main">
            <strong>${escapeHtml(event.title)}</strong>
            <small>${escapeHtml(event.id)} · ${escapeHtml(event.region)} · ${escapeHtml(event.source)}</small>
          </span>
          <span>AI 置信度 ${escapeHtml(event.confidence || "待识别")}</span>
          <span>${statusPill(event.status, pilotReportState.statusTab === "confirmed" ? "blue" : pilotReportState.statusTab === "pending" ? "orange" : "red")}</span>
        </button>
      `).join("")}
    </div>
  `;
}

function pilotRecheckListMarkup() {
  const rows = RECHECK_TASKS.filter((task) => pilotReportMatchesFilters(task));
  if (!rows.length) {
    return `<div class="empty-state">当前没有符合筛选条件的飞机复检影像。</div>`;
  }
  return `
    <div class="review-event-list">
      ${rows.map((task) => {
        const linkedLabel =
          task.linkedType === "work_order"
            ? `关联整改工单 ${task.linkedId}`
            : task.linkedType === "event"
              ? `关联事件 ${task.linkedId}`
              : task.linkedType === "citizen_report"
                ? `关联群众上报 ${task.linkedId}`
                : "独立复检任务";
        return `
          <button type="button" class="review-event-row recheck-report-row" data-action="view-recheck-report" data-id="${escapeHtml(task.id)}">
            <span>${priorityBadge(task.priority || "S2")}</span>
            <span class="review-event-main">
              <strong>${escapeHtml(task.title)} · 飞机复检影像</strong>
              <small>${escapeHtml(task.id)} · ${escapeHtml(task.region || "待确认区域")} · ${escapeHtml(linkedLabel)}</small>
            </span>
            <span>${escapeHtml(task.status || "待确认")}</span>
            <span>${statusPill(task.status === "已完成" ? "已回传" : task.status, task.status === "已完成" ? "green" : "orange")}</span>
          </button>
        `;
      }).join("")}
    </div>
  `;
}

function pilotReportListMarkup() {
  return pilotReportState.reportType === "recheck" ? pilotRecheckListMarkup() : pilotInspectionListMarkup();
}

function intakePilotReports() {
  const inspectionCount = pilotInspectionReports().length;
  const recheckCount = RECHECK_TASKS.length;
  const counts = pilotStatusCounts();
  return `
    ${pageHead(
      "飞机拍摄报告",
      "飞手回传的巡检报告与飞机复检影像统一在此查看：巡检报告按待复核/已确认分开，飞机复检影像单独分类。",
      "",
    )}
    <div class="report-ai-pipeline">
      <span><b>01</b>飞手回传影像</span><i></i>
      <span><b>02</b>AI 识别与人工复核</span><i></i>
      <span><b>03</b>巡检报告 / 复检影像分类</span><i></i>
      <span><b>04</b>可信任务进入派遣</span>
    </div>
    <section class="card event-review-list-card">
      <div class="card-head">
        <div>
          <div class="card-title">飞机拍摄报告</div>
          <div class="card-extra">按编号或时间筛选；点击任一项查看影像、AI 识别和人工审理窗口</div>
        </div>
        <span class="status-pill status-blue">共 ${inspectionCount + recheckCount} 项</span>
      </div>
      <div class="card-body">
        <div class="tabs intake-report-type-tabs" role="tablist" aria-label="报告类型">
          <button type="button" class="tab-btn ${pilotReportState.reportType === "inspection" ? "active" : ""}" data-pilot-report-type="inspection">飞机巡检报告 ${inspectionCount}</button>
          <button type="button" class="tab-btn ${pilotReportState.reportType === "recheck" ? "active" : ""}" data-pilot-report-type="recheck">飞机复检影像 ${recheckCount}</button>
        </div>
        <div class="review-toolbar pilot-report-toolbar">
          <input data-pilot-report-keyword value="${escapeHtml(pilotReportState.keyword)}" placeholder="按报告编号或标题筛选" aria-label="按编号筛选飞机拍摄报告" />
          <input type="date" data-pilot-report-date value="${escapeHtml(pilotReportState.date)}" aria-label="按时间筛选飞机拍摄报告" />
          <button type="button" class="secondary-btn" data-action="reset-pilot-report-filter">重置筛选</button>
        </div>
        <div class="pilot-status-tabs" data-pilot-status-tabs ${pilotReportState.reportType === "recheck" ? "hidden" : ""}>
          <button type="button" class="tab-btn ${pilotReportState.statusTab === "pending" ? "active" : ""}" data-pilot-status-tab="pending">待复核 ${counts.pending}</button>
          <button type="button" class="tab-btn ${pilotReportState.statusTab === "confirmed" ? "active" : ""}" data-pilot-status-tab="confirmed">已确认 ${counts.confirmed}</button>
          <button type="button" class="tab-btn ${pilotReportState.statusTab === "rejected" ? "active" : ""}" data-pilot-status-tab="rejected">已驳回 ${counts.rejected}</button>
        </div>
        <div id="pilot-report-list" aria-live="polite">${pilotReportListMarkup()}</div>
      </div>
    </section>
  `;
}

function intakeRecheckReview() {
  const reviewOrders = rectificationReviewOrders();
  if (!reviewOrders.some((order) => order.id === selectedVerificationOrderId)) {
    selectedVerificationOrderId = reviewOrders[0]?.id || "";
  }
  return `
    <div class="verification-page">
      ${pageHead(
        "整改后审理",
        "选择一项已提交整改的工单，查看整改部门上传的整改视频/照片，由受理部门判断：合格转派遣结项、存疑退回飞手复检、不合格退回整改部门。",
        `<span class="status-pill status-orange">待审理 ${reviewOrders.length} 项</span>`,
      )}
      <div class="report-ai-pipeline">
        <span><b>01</b>整改部门上传整改结果</span><i></i>
        <span><b>02</b>受理选择条目</span><i></i>
        <span><b>03</b>查看整改证据并人工判断</span><i></i>
        <span><b>04</b>合格交派遣结项</span>
      </div>
      <section class="card verification-task-picker">
        <div class="card-head">
          <div>
            <div class="card-title">待审理整改结果</div>
            <div class="card-extra">点击某一项，在下方查看证据并审理</div>
          </div>
          <span class="card-extra">共 ${reviewOrders.length} 项</span>
        </div>
        <div class="card-body">
          ${reviewOrders.length ? `
            <div class="verification-order-list">
              ${reviewOrders.map((order) => `
                <button type="button" class="verification-order-item ${order.id === selectedVerificationOrderId ? "active" : ""}" data-verification-order="${escapeHtml(order.id)}">
                  <span class="verification-order-item-top">${priorityBadge(order.priority)}${statusPill(order.status, order.status === "待受理复核" ? "red" : "orange")}</span>
                  <strong>${escapeHtml(order.title)}</strong>
                  <small>${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.owner)}</small>
                </button>
              `).join("")}
            </div>
          ` : '<div class="empty-state">当前没有待受理部门审理的整改结果。</div>'}
        </div>
      </section>
      <div id="verification-detail" class="verification-detail"></div>
    </div>
  `;
}

function intakeForwarded() {
  const forwardedTasks = forwardedTaskList();
  return `
    ${pageHead(
      "已转派遣",
      "这里只展示已经由受理部门判定可信并交给派遣部门的任务；飞机拍摄报告统一在“飞机拍摄报告”中查看，不再重复展示。",
      `<span class="status-pill status-green">已转派遣 ${forwardedTasks.length} 项</span>`,
    )}
    <section class="card">
      <div class="card-head">
        <div class="card-title">已转派遣任务</div>
        <span class="card-extra">由派遣部门继续处理</span>
      </div>
      <div class="card-body">
        <div class="role-entry-list">
          ${forwardedTasks.map((task) => `
            <button type="button" class="role-entry-row green" data-action="open-dispatched-task" data-id="${escapeHtml(task.id)}">
              <span class="role-entry-index"></span>
              <span class="role-entry-copy"><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.id)} · ${escapeHtml(task.source)}</small></span>
              <em>${escapeHtml(task.status)}</em><b>查看</b>
            </button>
          `).join("") || '<div class="empty-state">暂无已转派遣任务。</div>'}
        </div>
      </div>
    </section>
  `;
}

const INTAKE_MAP_FALLBACK_POSITIONS = [
  [22, 30], [50, 24], [74, 32], [34, 62], [62, 66], [82, 58], [18, 74], [48, 82],
];

function parseEventCoordinate(event) {
  const numbers = String(event.coordinates || "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
  if (numbers.length < 2) return null;
  const [first, second] = numbers;
  if (Math.abs(first) <= 90 && Math.abs(second) <= 180) {
    return { latitude: first, longitude: second };
  }
  return { latitude: second, longitude: first };
}

function parseCitizenReportCoordinate(report) {
  const match = String(report.location || "").match(/经度\s*(-?\d+(?:\.\d+)?)[，,\s]*纬度\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const longitude = Number(match[1]);
  const latitude = Number(match[2]);
  return Number.isFinite(longitude) && Number.isFinite(latitude) ? { longitude, latitude } : null;
}

function positionIntakeMapPoints(points) {
  const located = points.filter((point) => point.coordinate);
  let bounds = null;
  if (located.length) {
    const longitudes = located.map((point) => point.coordinate.longitude);
    const latitudes = located.map((point) => point.coordinate.latitude);
    bounds = {
      minLon: Math.min(...longitudes),
      maxLon: Math.max(...longitudes),
      minLat: Math.min(...latitudes),
      maxLat: Math.max(...latitudes),
    };
  }
  points.forEach((point, index) => {
    if (point.coordinate && bounds) {
      const lonSpan = Math.max(0.002, bounds.maxLon - bounds.minLon);
      const latSpan = Math.max(0.002, bounds.maxLat - bounds.minLat);
      point.left = Number((14 + ((point.coordinate.longitude - bounds.minLon) / lonSpan) * 72).toFixed(1));
      point.top = Number((86 - ((point.coordinate.latitude - bounds.minLat) / latSpan) * 72).toFixed(1));
    } else {
      const fallback = INTAKE_MAP_FALLBACK_POSITIONS[index % INTAKE_MAP_FALLBACK_POSITIONS.length];
      [point.left, point.top] = fallback;
    }
  });
  return points;
}

function buildIntakeMapPoints() {
  const reviewOrders = rectificationReviewOrders();
  const rectificationEventIds = new Set(reviewOrders.map((order) => order.eventId).filter(Boolean));
  const points = [];
  EVENTS.forEach((event) => {
    const buckets = [];
    if (isPilotReportEvent(event)) buckets.push("pilot");
    if (rectificationEventIds.has(event.id)) buckets.push("rectification");
    if (/已确认|待部门整改|整改中|待验收|已完成/.test(event.status)) buckets.push("forwarded");
    points.push({
      id: event.id,
      kind: "event",
      priority: event.priority || "S3",
      title: `${event.title}（${event.priority || "S3"} · ${event.status}）`,
      buckets,
      coordinate: parseEventCoordinate(event),
    });
  });
  CITIZEN_REPORTS.filter((report) => report.status === "pending").forEach((report) => {
    points.push({
      id: report.id,
      kind: "citizen",
      priority: "S2",
      title: `${report.category} · ${report.location}（群众上报待审）`,
      buckets: ["citizen"],
      coordinate: parseCitizenReportCoordinate(report),
    });
  });
  return positionIntakeMapPoints(points);
}

function intakeEmergencyStripMarkup() {
  const pending = TASKS.filter(
    (task) =>
      task.status === "待受理" &&
      (task.owner === "受理部门" || /总监督部门紧急/.test(task.source || "")),
  );
  return `
    <section class="card intake-emergency-strip" aria-label="紧急任务">
      <div class="intake-emergency-label">
        <span class="intake-emergency-badge">S0</span>
        <div><strong>紧急任务</strong><span>总监督部门下达 · 受理优先确认</span></div>
      </div>
      <div class="intake-emergency-items">
        ${pending.length ? pending.map((task) => `
          <div class="intake-emergency-item">
            <span class="intake-emergency-item-main">
              <strong>${escapeHtml(task.title)}</strong>
              <small>${escapeHtml(task.id)} · ${escapeHtml(task.region)} · ${escapeHtml(task.requirement || "紧急处置")}</small>
            </span>
            <button type="button" class="primary-btn" data-action="accept-emergency-task" data-id="${escapeHtml(task.id)}">受理并转派遣</button>
          </div>
        `).join("") : '<span class="intake-emergency-empty">当前没有待受理的紧急任务。</span>'}
      </div>
    </section>
  `;
}

function intakeDashboardMarkup() {
  const points = buildIntakeMapPoints();
  const blocks = [
    {
      key: "citizen",
      title: "群众报告待审",
      count: CITIZEN_REPORTS.filter((report) => report.status === "pending").length,
      note: "待受理的群众视频 / 照片上报",
      route: "ops-citizen-reports",
    },
    {
      key: "pilot",
      title: "飞机拍摄报告",
      count: EVENTS.filter(isPilotReportEvent).length,
      note: `巡检报告与复检影像分类查看${RECHECK_TASKS.length ? ` · 复检影像 ${RECHECK_TASKS.length} 项` : ""}`,
      route: "intake-pilot-reports",
    },
    {
      key: "rectification",
      title: "整改后审理",
      count: rectificationReviewOrders().length,
      note: "整改部门提交、待受理部门审理",
      route: "intake-recheck-review",
    },
    {
      key: "forwarded",
      title: "已转派遣",
      count: forwardedTaskList().length,
      note: "已确认可信并交派遣部门的任务",
      route: "intake-forwarded",
    },
  ];
  return `
    ${pageHead("受理总工作台", "事件点位地图与受理工作入口", "")}
    ${intakeEmergencyStripMarkup()}
    <div class="intake-command-dashboard" data-intake-dashboard>
      <div class="intake-map-shell">
        <section class="card intake-map-board">
          <div class="intake-map-board-head">
            <div>
              <strong>事件点位地图</strong>
              <span>点位颜色按 S 等级区分：S0 红 · S1 橙 · S2 蓝 · S3 绿</span>
            </div>
            <div class="intake-map-board-meta">共 ${points.length} 个点位</div>
          </div>
          <div class="map-card intake-map-card">
            <div class="demo-map">
              <div class="map-building building-1"></div>
              <div class="map-building building-2"></div>
              <div class="map-building building-3"></div>
              <div class="map-building building-4"></div>
              <div class="map-building building-5"></div>
              <div class="map-building building-6"></div>
              <div class="map-road horizontal-1"></div>
              <div class="map-road horizontal-2"></div>
              <div class="map-road vertical-1"></div>
              <div class="map-road vertical-2"></div>
              <div class="map-park"></div>
              <div class="water"></div>
              <div class="intake-map-focus-zone" hidden></div>
              ${points.map((point) => `
                <button
                  type="button"
                  class="map-event-pin ${String(point.priority).toLowerCase()} ${point.kind === "citizen" ? "citizen-point" : ""}"
                  style="left:${point.left}%;top:${point.top}%"
                  data-intake-point="${escapeHtml(point.id)}"
                  data-buckets="${escapeHtml(point.buckets.join(" "))}"
                  aria-label="${escapeHtml(point.title)}"
                  title="${escapeHtml(point.title)}"
                  ${point.kind === "citizen"
                    ? `data-action="open-citizen-report-map" data-id="${escapeHtml(point.id)}"`
                    : `data-action="open-event" data-id="${escapeHtml(point.id)}"`}
                ></button>
              `).join("")}
            </div>
            <div class="map-legend">
              ${priorityBadge("S0")}
              ${priorityBadge("S1")}
              ${priorityBadge("S2")}
              ${priorityBadge("S3")}
              <span>点击右侧工作块可高亮对应点位区域</span>
            </div>
          </div>
        </section>
        <aside class="intake-work-drawer" data-intake-drawer aria-label="受理工作栏">
          <button type="button" class="intake-drawer-toggle" data-action="toggle-intake-drawer" aria-expanded="true" aria-label="收起或展开工作栏">
            <span class="intake-drawer-toggle-arrow">›</span>
            <span class="intake-drawer-toggle-text">工作栏</span>
          </button>
          <div class="intake-drawer-inner">
            <div class="intake-drawer-head">
              <div>
                <strong>受理工作栏</strong>
                <span>点击工作块高亮对应区域</span>
              </div>
            </div>
            <div class="intake-work-block-list">
              ${blocks.map((block) => `
                <article class="intake-work-block" tabindex="0" role="button" data-action="intake-highlight" data-bucket="${block.key}" data-intake-work-block="${block.key}">
                  <div class="intake-work-block-top">
                    <span class="intake-work-block-count">${block.count}</span>
                    <strong class="intake-work-block-title">${escapeHtml(block.title)}</strong>
                  </div>
                  <p>${escapeHtml(block.note)}</p>
                  <button type="button" class="intake-work-block-link" data-route="${block.route}">查看详情</button>
                </article>
              `).join("")}
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;
}

function opsDashboard(role = "intake") {
  if (role === "dispatch") return dispatchDashboardMarkup();
  return intakeDashboardMarkup();
}

function opsRoi() {
  return `
    ${pageHead(
      "巡检区域与规则",
      "受理部门定义“检查哪里、检查什么、何时检查”，飞行路径由飞手设计。",
      `<button class="primary-btn" data-action="new-roi">框选新 ROI</button>`,
    )}
    <div class="roi-layout">
      <section class="card">
        <div class="card-head">
          <div class="card-title">重点巡检 ROI</div>
          <select class="filter-select" aria-label="ROI 类型"><option>全部类型</option><option>点状 ROI</option><option>线状 ROI</option><option>面状 ROI</option></select>
        </div>
        <div class="card-body">
          <div class="roi-list">
            ${ROI_ITEMS.map(
              (roi) => `
                <article class="roi-item">
                  <div>
                    <strong>${escapeHtml(roi.name)}</strong>
                    <span>${escapeHtml(roi.id)} · ${escapeHtml(roi.type)} · ${escapeHtml(roi.region)}</span>
                    <span>${escapeHtml(roi.requirement)}</span>
                  </div>
                  <div style="text-align:right">
                    ${priorityBadge(roi.priority)}
                    <button class="link-btn" data-action="edit-roi" data-id="${escapeHtml(roi.id)}" style="display:block;margin-top:8px">编辑</button>
                  </div>
                </article>
              `,
            ).join("")}
          </div>
        </div>
      </section>
      <div class="stack">
        ${mapCanvas({ title: "ROI 框选模式 · 仅定义业务范围" })}
        <section class="card">
          <div class="card-head"><div class="card-title">规则摘要</div><span class="card-extra">当前选中 ROI</span></div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>风险等级</span><b>${priorityBadge("S0", true)}</b></div>
              <div class="detail-row"><span>巡检周期</span><b>每日 09:30</b></div>
              <div class="detail-row"><span>事件触发</span><b>火灾警情 / 投诉 / 重大活动</b></div>
              <div class="detail-row"><span>复检要求</span><b>现场证据优先；争议或证据不足时按需复检</b></div>
              <div class="detail-row"><span>拍摄要求</span><b>俯视 25m，每个 ROI ≥ 2 张</b></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function opsTasks() {
  return `
    ${pageHead(
      "任务与定期巡检",
      "受理通过的任务进入派遣；常规巡检可设置周期计划并对接飞手，复检任务沿用原区域与拍摄要求。",
      `<button class="primary-btn" data-action="create-task">创建任务</button>`,
    )}
    <div class="page-note" style="margin-bottom:14px">
      <strong>下发规则：</strong>新任务先处于“待下发”且负责人为“待分配”；点击下发后进入现场执行组任务池，飞手接单后进入个人“待飞手规划”。
    </div>
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="search-box"><span>⌕</span><input data-task-keyword aria-label="搜索任务" placeholder="搜索任务编号、名称、区域或负责人" /></div>
        <select class="filter-select" data-task-priority aria-label="筛选任务等级">
          <option value="">全部等级</option><option>S0</option><option>S1</option><option>S2</option><option>S3</option>
        </select>
        <select class="filter-select" data-task-status aria-label="筛选任务状态">
          <option value="">全部状态</option>
          ${[...new Set(TASKS.map((task) => task.status))].map((value) => `<option>${escapeHtml(value)}</option>`).join("")}
        </select>
        <button class="primary-btn" data-action="search-tasks">搜索</button>
        <button class="secondary-btn" data-action="reset-tasks">重置</button>
      </div>
      <span class="card-extra" data-task-result-count>共 ${TASKS.length} 项任务</span>
    </div>
    <section class="card">
      <div class="card-head">
        <div class="card-title">任务列表</div>
        <span class="card-extra">S0 默认置顶</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>等级</th>
              <th>任务</th>
              <th>触发来源</th>
              <th>区域 / ROI</th>
              <th>状态</th>
              <th>时限</th>
              <th>负责人</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody data-task-rows>${filteredTaskRows()}</tbody>
        </table>
      </div>
    </section>
  `;
}

function mapRegionRows() {
  const regions = mapLayers.filter((layer) =>
    /安全约束|禁飞|限飞|管制|圈选/.test(`${layer.type}${layer.name}`),
  );
  if (!regions.length) {
    return '<div class="empty-state map-region-empty">尚未圈选禁飞区、限飞区或临时管制区域，点击上方按钮开始圈画。</div>';
  }
  return `
    <div class="map-region-list">
      ${regions.map((region) => `
        <article class="map-region-item">
          <span class="map-region-icon">区</span>
          <div>
            <strong>${escapeHtml(region.name)}</strong>
            <small>${escapeHtml(region.type)} · ${escapeHtml(region.coordinateSystem)} · ${escapeHtml(region.featureSummary)}</small>
          </div>
          ${statusPill(region.status, region.status === "已发布" ? "green" : "orange")}
        </article>
      `).join("")}
    </div>
  `;
}

function opsEvents() {
  return `
    ${pageHead(
      "地图更新",
      "维护业务底图、禁飞区、限飞区与区域变化信息；圈选区域和导入地图统一在右侧操作。",
      `<span class="status-pill status-blue">飞手地图维护</span>`,
    )}
    <div class="map-update-layout">
      <section class="card map-update-map-card">
        <div class="card-head">
          <div>
            <div class="card-title">业务底图 · 圈选区域与导入图层</div>
            <div class="card-extra">底图不再显示事件侧栏，仅展示地图与已圈选的安全约束区域</div>
          </div>
          ${statusPill("飞手可维护", "blue")}
        </div>
        <div class="card-body">
          ${mapCanvas({ title: "业务底图 · 禁飞区 / 限飞区 / 圈选区域", showNoFly: true, eventPins: false })}
        </div>
      </section>
      <aside class="map-update-side">
        <section class="card map-region-card">
          <div class="card-head">
            <div>
              <div class="card-title">圈选区域</div>
              <div class="card-extra">圈画禁飞区、限飞区或临时管制区，保存为安全约束图层</div>
            </div>
            <button class="secondary-btn" data-action="new-map-region">圈画禁飞区 / 限飞区</button>
          </div>
          <div class="card-body" id="map-region-list">${mapRegionRows()}</div>
        </section>
        <section class="card map-import-card" id="map-import-card">
          <div class="card-head">
            <div>
              <div class="card-title">导入地图</div>
              <div class="card-extra">导入后先解析预览，核对文件范围、坐标系和要素数量，再发布到业务底图</div>
            </div>
            ${statusPill("支持预览后发布", "blue")}
          </div>
          <div class="card-body">
            <div class="map-import-requirements" aria-label="地图文件类型和上传要求">
              <div>
                <strong>矢量图层</strong>
                <span><code>.geojson / .json / .kml</code>；SHP 请压缩为 ZIP，且必须包含同名 <code>.shp</code>、<code>.shx</code>、<code>.dbf</code>、<code>.prj</code> 文件。</span>
              </div>
              <div>
                <strong>点位表格</strong>
                <span><code>.csv</code> 必须包含 <code>name</code>、<code>longitude</code>、<code>latitude</code> 列，可选 <code>category</code>、<code>priority</code>、<code>department</code>。</span>
              </div>
              <div>
                <strong>地理影像</strong>
                <span><code>.tif / .tiff</code> 必须带空间参考；<code>.png / .jpg</code> 必须与同名世界文件（如 <code>.jgw / .pgw</code>）一并打包为 ZIP。</span>
              </div>
              <div>
                <strong>统一要求</strong>
                <span>GeoJSON/JSON/KML/CSV 不超过 50 MB，ZIP/GeoTIFF 不超过 200 MB；必须明确选择 WGS84、GCJ-02 或 CGCS2000。不支持加密、损坏或缺少坐标信息的文件，导入后需人工核对范围再发布。</span>
              </div>
            </div>
            <div class="map-import-grid">
              <div class="map-upload-zone" id="map-upload-zone" data-action="select-map-file" tabindex="0" role="button">
                <input id="map-file-input" type="file" accept=".geojson,.json,.kml,.zip,.csv,.tif,.tiff" hidden />
                <span class="map-upload-icon">图</span>
                <strong>选择或拖入地图文件</strong>
                <p>支持 GeoJSON、KML、SHP/影像 ZIP、CSV 和带空间参考的 GeoTIFF</p>
                <button class="secondary-btn" type="button" data-action="select-map-file">选择文件</button>
              </div>
              <div class="map-import-settings">
                <div class="form-grid two">
                  <label>地图名称
                    <input id="map-layer-name" placeholder="例如：学苑园区正射影像" />
                  </label>
                  <label>图层用途
                    <select id="map-layer-type">
                      <option value="正射影像底图">正射影像底图</option>
                      <option value="事件底图">事件底图</option>
                      <option value="设施资产图层">设施资产图层</option>
                      <option value="ROI 批量导入">ROI 批量导入</option>
                      <option value="建筑与道路图层">建筑与道路图层</option>
                      <option value="安全约束图层">安全约束图层</option>
                    </select>
                  </label>
                  <label>坐标系
                    <select id="map-coordinate-system">
                      <option value="WGS84">WGS84（无人机飞控）</option>
                      <option value="GCJ02">GCJ-02（高德显示）</option>
                      <option value="CGCS2000">CGCS2000</option>
                    </select>
                  </label>
                  <label>导入方式
                    <select id="map-import-mode">
                      <option value="新图层">新建图层</option>
                      <option value="追加图层">追加到现有图层</option>
                      <option value="替换图层">替换现有图层</option>
                    </select>
                  </label>
                </div>
                <div class="map-import-actions">
                  <button class="secondary-btn" type="button" data-action="preview-map-file">解析并预览</button>
                  <button class="primary-btn" type="button" data-action="confirm-map-import">确认导入</button>
                </div>
              </div>
              <aside class="map-import-preview" id="map-import-preview">
                <div class="empty-state">选择地图文件后，在此预览格式、坐标范围、要素数量或影像缩略图。</div>
              </aside>
            </div>
            <div class="map-layer-list-head">
              <div>
                <strong>当前地图图层</strong>
                <span>导入后进入待发布状态，确认坐标与覆盖范围后再发布到业务底图</span>
              </div>
              <button class="link-btn" type="button" data-action="preview-map-file">刷新预览</button>
            </div>
            <div class="map-layer-list" id="map-layer-list">${mapLayerRows()}</div>
          </div>
        </section>
      </aside>
    </div>
  `;
}

function opsReview() {
  return `
    ${pageHead(
      "受理结果审理",
      "对群众视频、飞机巡检、飞机复检和总监督部门紧急任务进行人工审理；AI 识别仅作辅助，审理结论以人工为准。",
      "",
    )}
    <section class="card event-review-list-card">
      <div class="card-head">
        <div>
          <div class="card-title">全部来源待审队列</div>
          <div class="card-extra">合格转派遣 · 存疑退飞手复检 · 不合格驳回，并保留全链审计</div>
        </div>
      </div>
      <div class="card-body">
        <div class="review-toolbar">
          <input data-review-keyword placeholder="搜索任务标题或编号" aria-label="搜索复核事件" />
          <select data-review-priority aria-label="筛选风险等级">
            <option value="">全部等级</option>
            <option>S0</option><option>S1</option><option>S2</option><option>S3</option>
          </select>
          <select data-review-status aria-label="筛选事件状态">
            <option value="">全部状态</option>
            ${[...new Set(EVENTS.map((event) => event.status))].map((value) => `<option>${escapeHtml(value)}</option>`).join("")}
          </select>
          <button class="primary-btn" data-action="search-review-events">搜索</button>
          <button class="secondary-btn" data-action="reset-review-events">重置</button>
        </div>
        <div id="review-event-list" aria-live="polite">${reviewEventListMarkup()}</div>
      </div>
    </section>
  `;
}

function opsWorkorders() {
  return `
    ${pageHead(
      "整改派遣与流转",
      "按城管、市政设施、排水防涝、交通设施、市容环卫五类责任域派发；整改视频返回受理节点，存疑时由受理部门直接联系飞手复检；派遣部门只在巡检任务中联系飞手。",
      `<button class="primary-btn" data-action="dispatch-workorder">新建派单</button>`,
    )}
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="search-box"><span>⌕</span><input data-workorder-keyword aria-label="搜索整改工单" placeholder="搜索工单编号、名称、部门或负责人" /></div>
        <select class="filter-select" data-workorder-department aria-label="筛选责任部门">
          <option value="">全部部门</option>
          ${[...new Set(WORK_ORDERS.map((order) => order.department))].map((value) => `<option>${escapeHtml(value)}</option>`).join("")}
        </select>
        <select class="filter-select" data-workorder-priority aria-label="筛选工单等级">
          <option value="">全部等级</option><option>S0</option><option>S1</option><option>S2</option><option>S3</option>
        </select>
      </div>
      <div class="toolbar-group toolbar-actions-right">
        <span class="card-extra" data-workorder-result-count>共 ${WORK_ORDERS.length} 项工单</span>
        <button class="primary-btn" data-action="search-workorders">搜索</button>
        <button class="secondary-btn" data-action="reset-workorders">重置</button>
      </div>
    </div>
    <div class="kanban" id="workorder-kanban">${workOrderKanbanMarkup()}</div>
  `;
}

function intakePilotReportsLegacy() {
  const reports = EVENTS.filter((event) => /视觉识别|巡检|无人机|告警/.test(`${event.source}${event.id}`));
  return `
    ${pageHead(
      "飞机拍摄报告",
      "飞手回传的巡检与复检照片/视频先经过 AI 自动识别，再由受理部门人工审核可信性。可信转派遣，存疑退回飞手复检，不合格驳回。",
      `<button class="secondary-btn" data-route="intake-recheck-review">查看复检结果</button>`,
    )}
    <div class="report-ai-pipeline">
      <span><b>01</b>飞手回传影像</span><i></i>
      <span><b>02</b>AI 识别问题与置信度</span><i></i>
      <span><b>03</b>人工审核可信性</span><i></i>
      <span><b>04</b>可信任务进入派遣</span>
    </div>
    <section class="card event-review-list-card">
      <div class="card-head">
        <div>
          <div class="card-title">飞机拍摄待审报告</div>
          <div class="card-extra">点击任一报告可打开影像、AI 识别和人工审理窗口</div>
        </div>
        <span class="status-pill status-blue">共 ${reports.length} 项</span>
      </div>
      <div class="card-body">
        <div class="review-event-list">
          ${reports.map((event) => `
            <button type="button" class="review-event-row" data-action="open-event" data-id="${escapeHtml(event.id)}">
              <span>${priorityBadge(event.priority)}</span>
              <span class="review-event-main">
                <strong>${escapeHtml(event.title)}</strong>
                <small>${escapeHtml(event.id)} · ${escapeHtml(event.region)} · ${escapeHtml(event.source)}</small>
              </span>
              <span>AI 置信度 ${escapeHtml(event.confidence || "待识别")}</span>
              <span>${statusPill(event.status, event.status.includes("复核") ? "orange" : event.status.includes("验收") ? "green" : "blue")}</span>
            </button>
          `).join("") || '<div class="empty-state">当前没有飞机拍摄报告。</div>'}
        </div>
      </div>
    </section>
  `;
}

function intakeRecheckReviewLegacy() {
  const reviewOrders = WORK_ORDERS.filter((order) => order.column === "review" && order.status !== "待结项" && order.status !== "已关闭");
  return `
    <div class="verification-page">
      ${pageHead(
        "复检结果审理",
        "先查看整改部门上传的整改视频，再查看飞手复检回传影像，由受理部门判断：合格转派遣结项、存疑再次退回飞手复检、不合格退回整改部门。",
        `<span class="status-pill status-orange">待审理 ${reviewOrders.length} 项</span>`,
      )}
      <div class="report-ai-pipeline">
        <span><b>01</b>整改部门上传结果</span><i></i>
        <span><b>02</b>飞手复检回传</span><i></i>
        <span><b>03</b>受理人工比对</span><i></i>
        <span><b>04</b>合格交派遣结项</span>
      </div>
      <section class="card verification-task-picker">
        <div class="card-body">
          ${reviewOrders.length ? `
            <label>选择待审理的整改 / 复检结果
              <select data-verification-select>
                ${reviewOrders.map((order) => `<option value="${escapeHtml(order.id)}">${escapeHtml(order.title)} · ${escapeHtml(order.department)} · ${escapeHtml(order.id)}</option>`).join("")}
              </select>
            </label>
          ` : '<div class="empty-state">当前没有待受理部门审理的整改或复检结果。</div>'}
        </div>
      </section>
      <div id="verification-detail" class="verification-detail"></div>
    </div>
  `;
}

function intakeForwardedLegacy() {
  const forwardedEvents = EVENTS.filter((event) => /已确认|待部门整改|整改中|待验收|已完成/.test(event.status));
  const forwardedTasks = TASKS.filter((task) => /受理|紧急|可信/.test(task.source) || !["待受理", "待分配"].includes(task.status));
  return `
    ${pageHead(
      "已转派遣",
      "这里只展示已经由受理部门判定可信并交给派遣部门的任务，受理部门不再在此重复派单或结项。",
      `<span class="status-pill status-green">已转派遣 ${forwardedEvents.length + forwardedTasks.length} 项</span>`,
    )}
    <div class="dashboard-grid equal">
      <section class="card">
        <div class="card-head">
          <div class="card-title">已确认的飞机拍摄报告</div>
          <span class="card-extra">点击查看原始报告</span>
        </div>
        <div class="card-body">
          <div class="role-entry-list">
            ${forwardedEvents.map((event) => `
              <button type="button" class="role-entry-row blue" data-action="open-event" data-id="${escapeHtml(event.id)}">
                <span class="role-entry-index"></span>
                <span class="role-entry-copy"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.id)} · ${escapeHtml(event.region)}</small></span>
                <em>可信 · 已转派遣</em><b>查看</b>
              </button>
            `).join("") || '<div class="empty-state">暂无已确认报告。</div>'}
          </div>
        </div>
      </section>
      <section class="card">
        <div class="card-head">
          <div class="card-title">已转派遣任务</div>
          <span class="card-extra">由派遣部门继续处理</span>
        </div>
        <div class="card-body">
          <div class="role-entry-list">
            ${forwardedTasks.slice(0, 8).map((task) => `
              <button type="button" class="role-entry-row green" data-action="open-dispatched-task" data-id="${escapeHtml(task.id)}">
                <span class="role-entry-index"></span>
                <span class="role-entry-copy"><strong>${escapeHtml(task.title)}</strong><small>${escapeHtml(task.id)} · ${escapeHtml(task.source)}</small></span>
                <em>${escapeHtml(task.status)}</em><b>查看</b>
              </button>
            `).join("") || '<div class="empty-state">暂无已转派遣任务。</div>'}
          </div>
        </div>
      </section>
    </div>
  `;
}

function dispatchEmergencyTasks() {
  return TASKS.filter(
    (task) =>
      task.owner === "待分配" &&
      task.status === "待下发" &&
      /紧急|总监督/.test(`${task.type}${task.source}${task.title}`),
  );
}

function openWorkOrders() {
  return WORK_ORDERS.filter((order) => order.column !== "closed" && order.status !== "已关闭");
}

function pendingClosureOrders() {
  return WORK_ORDERS.filter(
    (order) =>
      order.column !== "closed" &&
      order.status !== "已关闭" &&
      (order.status === "待结项" || order.reviewDecision === "PASS"),
  );
}

function pendingDispatchItems() {
  const dispatchedEventIds = new Set(WORK_ORDERS.map((order) => order.eventId).filter(Boolean));
  const eventItems = EVENTS.filter(
    (event) =>
      ["待部门整改", "已确认"].includes(event.status) &&
      !dispatchedEventIds.has(event.id),
  ).map((event) => ({
    kind: "event",
    id: event.id,
    title: event.title,
    priority: event.priority || "S2",
    region: event.region || "待确认区域",
    summary: `${event.category || "事件"} · 受理部门判定可信`,
    source: "受理部门转交",
    time: event.time || event.createdAt || "",
  }));
  const citizenItems = CITIZEN_REPORTS.filter(
    (report) => report.status === "processing" && !report.assignedDepartment && !report.workOrderId,
  ).map((report) => ({
    kind: "citizen",
    id: report.id,
    title: `${report.category} · ${report.location}`,
    priority: "S2",
    region: report.location || "待确认区域",
    summary: report.description || "群众上报",
    source: "受理部门转交",
    time: report.updatedAt || report.createdAt || "",
  }));
  return [...eventItems, ...citizenItems].sort((left, right) => {
    const priorityDiff = String(left.priority).localeCompare(String(right.priority));
    if (priorityDiff) return priorityDiff;
    return new Date(right.time || 0) - new Date(left.time || 0);
  });
}

function periodicTaskList() {
  return TASKS.filter(
    (task) =>
      task.type !== "飞机复检" &&
      /周期|每日|每周|巡检/.test(`${task.type}${task.source}${task.title}`),
  );
}

function periodicStatusGroup(status) {
  if (/已完成|已关闭|已归档/.test(status || "")) return "completed";
  if (/待下发|待飞手规划|待规划|待审批/.test(status || "")) return "plan";
  return "pickup";
}

function periodicTaskCounts() {
  const counts = { plan: 0, pickup: 0, completed: 0 };
  periodicTaskList().forEach((task) => {
    const group = periodicStatusGroup(task.status);
    if (Object.hasOwn(counts, group)) counts[group] += 1;
  });
  return counts;
}

function filteredPeriodicTasks() {
  const keyword = periodicTaskState.keyword.trim().toLowerCase();
  return periodicTaskList().filter((task) => {
    if (periodicStatusGroup(task.status) !== periodicTaskState.statusTab) return false;
    if (
      keyword &&
      !`${task.id} ${task.title} ${task.region} ${task.owner} ${task.source}`
        .toLowerCase()
        .includes(keyword)
    ) {
      return false;
    }
    if (periodicTaskState.date) {
      const rawTime = task.deadlineAt || task.time || task.updatedAt || "";
      if (localDateKey(rawTime) !== periodicTaskState.date) return false;
    }
    return true;
  });
}

function periodicTaskRowsMarkup() {
  const rows = filteredPeriodicTasks();
  if (!rows.length) {
    return '<tr><td colspan="7"><div class="empty-state">当前分组没有符合条件的定期巡检任务。</div></td></tr>';
  }
  return rows
    .map(
      (task) => `
        <tr>
          <td>${priorityBadge(task.priority)}</td>
          <td class="title-cell">${escapeHtml(task.title)}</td>
          <td>${escapeHtml(task.type)} · ${escapeHtml(task.source)}</td>
          <td>${escapeHtml(task.region)}</td>
          <td>${statusPill(task.status, task.statusTone)}</td>
          <td>${escapeHtml(task.owner)}</td>
          <td>
            <div class="table-actions">
              <button class="link-btn" data-action="open-dispatched-task" data-id="${escapeHtml(task.id)}">查看详情</button>
              ${task.owner === "待分配" && task.status === "待下发"
                ? `<button class="primary-btn" data-action="send-task" data-id="${escapeHtml(task.id)}">下发飞手</button>`
                : ""}
            </div>
          </td>
        </tr>
      `,
    )
    .join("");
}

function dispatchEmergencyStripMarkup() {
  const pending = dispatchEmergencyTasks();
  return `
    <section class="card intake-emergency-strip dispatch-emergency-strip" aria-label="紧急任务">
      <div class="intake-emergency-label">
        <span class="intake-emergency-badge">S0</span>
        <div><strong>紧急任务</strong><span>总监督部门下达 · 派遣优先下发</span></div>
      </div>
      <div class="intake-emergency-items">
        ${pending.length ? pending.map((task) => `
          <div class="intake-emergency-item">
            <span class="intake-emergency-item-main">
              <strong>${escapeHtml(task.title)}</strong>
              <small>${escapeHtml(task.id)} · ${escapeHtml(task.region)} · ${escapeHtml(task.requirement || "紧急处置")}</small>
            </span>
            <button type="button" class="primary-btn" data-action="open-dispatch-emergency" data-id="${escapeHtml(task.id)}">查看并下发</button>
          </div>
        `).join("") : '<span class="intake-emergency-empty">当前没有待下发的紧急任务。</span>'}
      </div>
    </section>
  `;
}

function buildDispatchMapPoints() {
  const pendingEventIds = new Set(
    pendingDispatchItems().filter((item) => item.kind === "event").map((item) => item.id),
  );
  const openOrderEventIds = new Set(openWorkOrders().map((order) => order.eventId).filter(Boolean));
  const closureOrders = pendingClosureOrders();
  const closureEventIds = new Set(closureOrders.map((order) => order.eventId).filter(Boolean));
  const points = [];
  EVENTS.forEach((event) => {
    const buckets = [];
    if (pendingEventIds.has(event.id)) buckets.push("dispatch", "pending");
    if (openOrderEventIds.has(event.id)) buckets.push("dispatch", "assigned");
    if (closureEventIds.has(event.id)) buckets.push("dispatch", "closure");
    points.push({
      id: event.id,
      kind: "event",
      priority: event.priority || "S3",
      title: `${event.title}（${event.priority || "S3"} · ${event.status}）`,
      buckets,
      coordinate: parseEventCoordinate(event),
    });
  });
  closureOrders
    .filter((order) => !order.eventId || !EVENTS.some((event) => event.id === order.eventId))
    .forEach((order) => {
      points.push({
        id: order.id,
        kind: "workorder",
        priority: order.priority || "S2",
        title: `${order.title}（待结案 · ${order.department}）`,
        buckets: ["dispatch", "closure"],
        coordinate: null,
      });
    });
  pendingDispatchItems()
    .filter((item) => item.kind === "citizen")
    .forEach((item) => {
      const report = CITIZEN_REPORTS.find((entry) => entry.id === item.id);
      points.push({
        id: item.id,
        kind: "citizen",
        priority: item.priority || "S2",
        title: `${item.title}（群众上报 · 待派单）`,
        buckets: ["dispatch", "pending"],
        coordinate: report ? parseCitizenReportCoordinate(report) : null,
      });
    });
  const emergencyIds = new Set(dispatchEmergencyTasks().map((task) => task.id));
  periodicTaskList()
    .filter((task) => !emergencyIds.has(task.id))
    .forEach((task) => {
      points.push({
        id: task.id,
        kind: "task",
        priority: task.priority || "S2",
        title: `${task.title}（定期巡检 · ${task.status}）`,
        buckets: ["periodic"],
        coordinate: null,
      });
    });
  dispatchEmergencyTasks().forEach((task) => {
    points.push({
      id: task.id,
      kind: "emergency",
      priority: "S0",
      title: `${task.title}（紧急任务 · ${task.status}）`,
      buckets: ["emergency"],
      coordinate: null,
    });
  });
  return positionIntakeMapPoints(points);
}

function dispatchDashboardMarkup() {
  const points = buildDispatchMapPoints();
  const pendingCount = pendingDispatchItems().length;
  const assignedCount = openWorkOrders().length;
  const periodicCount = periodicTaskList().length;
  const closureCount = pendingClosureOrders().length;
  return `
    ${pageHead("派遣总工作台", "事件点位地图与派遣工作入口", "")}
    ${dispatchEmergencyStripMarkup()}
    <div class="intake-command-dashboard" data-dispatch-dashboard>
      <div class="intake-map-shell">
        <section class="card intake-map-board">
          <div class="intake-map-board-head">
            <div>
              <strong>事件点位地图</strong>
              <span>点位颜色按 S 等级区分：S0 红 · S1 橙 · S2 蓝 · S3 绿</span>
            </div>
            <div class="intake-map-board-meta">共 ${points.length} 个点位</div>
          </div>
          <div class="map-card intake-map-card">
            <div class="demo-map">
              <div class="map-building building-1"></div>
              <div class="map-building building-2"></div>
              <div class="map-building building-3"></div>
              <div class="map-building building-4"></div>
              <div class="map-building building-5"></div>
              <div class="map-building building-6"></div>
              <div class="map-road horizontal-1"></div>
              <div class="map-road horizontal-2"></div>
              <div class="map-road vertical-1"></div>
              <div class="map-road vertical-2"></div>
              <div class="map-park"></div>
              <div class="water"></div>
              <div class="intake-map-focus-zone" hidden></div>
              ${points.map((point) => {
                const action =
                  point.kind === "task"
                    ? "open-dispatched-task"
                    : point.kind === "workorder"
                      ? "view-workorder"
                      : point.kind === "emergency"
                        ? "open-dispatch-emergency"
                        : point.kind === "citizen"
                          ? "open-dispatch-pending"
                          : "open-event";
                return `
                  <button
                    type="button"
                    class="map-event-pin ${String(point.priority).toLowerCase()}"
                    style="left:${point.left}%;top:${point.top}%"
                    data-intake-point="${escapeHtml(point.id)}"
                    data-buckets="${escapeHtml(point.buckets.join(" "))}"
                    data-action="${action}"
                    data-kind="${escapeHtml(point.kind)}"
                    data-id="${escapeHtml(point.id)}"
                    aria-label="${escapeHtml(point.title)}"
                    title="${escapeHtml(point.title)}"
                  ></button>
                `;
              }).join("")}
            </div>
            <div class="map-legend">
              ${priorityBadge("S0")}
              ${priorityBadge("S1")}
              ${priorityBadge("S2")}
              ${priorityBadge("S3")}
              <span>点击右侧工作块可高亮对应点位区域</span>
            </div>
          </div>
        </section>
        <aside class="intake-work-drawer" data-intake-drawer aria-label="派遣工作栏">
          <button type="button" class="intake-drawer-toggle" data-action="toggle-intake-drawer" aria-expanded="true" aria-label="收起或展开工作栏">
            <span class="intake-drawer-toggle-arrow">›</span>
            <span class="intake-drawer-toggle-text">工作栏</span>
          </button>
          <div class="intake-drawer-inner">
            <div class="intake-drawer-head">
              <div>
                <strong>派遣工作栏</strong>
                <span>点击工作块高亮对应区域</span>
              </div>
            </div>
            <div class="intake-work-block-list">
              <article class="intake-work-block" tabindex="0" role="button" data-intake-work-block="dispatch" data-action="dispatch-highlight" data-bucket="dispatch">
                <div class="intake-work-block-top">
                  <span class="intake-work-block-count">${pendingCount + assignedCount}</span>
                  <strong class="intake-work-block-title">整改派单</strong>
                </div>
                <p>待派单 ${pendingCount} 项 · 已派单 ${assignedCount} 项</p>
                <div class="dispatch-block-split">
                  <button type="button" class="dispatch-split-chip" data-action="dispatch-highlight" data-bucket="pending">待派单 ${pendingCount}</button>
                  <button type="button" class="dispatch-split-chip" data-action="dispatch-highlight" data-bucket="assigned">已派单 ${assignedCount}</button>
                </div>
                <button type="button" class="intake-work-block-link" data-route="dispatch-queue">查看详情</button>
              </article>
              <article class="intake-work-block" tabindex="0" role="button" data-intake-work-block="periodic" data-action="dispatch-highlight" data-bucket="periodic">
                <div class="intake-work-block-top">
                  <span class="intake-work-block-count">${periodicCount}</span>
                  <strong class="intake-work-block-title">定期巡检任务</strong>
                </div>
                <p>待飞手规划、待接单与已完成分类查看</p>
                <button type="button" class="intake-work-block-link" data-route="dispatch-periodic">查看详情</button>
              </article>
              <article class="intake-work-block" tabindex="0" role="button" data-intake-work-block="closure" data-action="dispatch-highlight" data-bucket="closure">
                <div class="intake-work-block-top">
                  <span class="intake-work-block-count">${closureCount}</span>
                  <strong class="intake-work-block-title">待结案</strong>
                </div>
                <p>受理判定合格、等待派遣结项或存疑返回</p>
                <button type="button" class="intake-work-block-link" data-route="dispatch-closure">查看详情</button>
              </article>
            </div>
          </div>
        </aside>
      </div>
    </div>
  `;
}

function dispatchQueue() {
  const pendingItems = pendingDispatchItems();
  return `
    ${pageHead(
      "待派遣任务",
      "统一接收受理部门判定可信的任务，不再区分群众报告或飞机报告。点击任务查看详情后，在弹窗最底部选择责任部门派单。",
      `<span class="status-pill status-orange">待派单 ${pendingItems.length} 项</span>`,
    )}
    ${dispatchEmergencyStripMarkup()}
    <section class="card dispatch-pending-card">
      <div class="card-head">
        <div>
          <div class="card-title">待派单（来自受理部门）</div>
          <div class="card-extra">点击任一项查看详情，在最底部选择责任部门后派单；巡检任务统一在“定期巡检”处理</div>
        </div>
        <span class="card-extra">共 ${pendingItems.length} 项</span>
      </div>
      <div class="card-body">
        <div class="role-entry-list">
          ${pendingItems.map((item) => `
            <button type="button" class="role-entry-row orange dispatch-pending-row" data-action="open-dispatch-pending" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
              <span class="role-entry-index"></span>
              <span class="role-entry-copy">
                <strong>${escapeHtml(item.title)}</strong>
                <small>${escapeHtml(item.id)} · ${escapeHtml(item.region)} · ${escapeHtml(item.source)}</small>
              </span>
              <em>${escapeHtml(item.priority)} · 待派单</em>
              <b>查看详情</b>
            </button>
          `).join("") || '<div class="empty-state">当前没有待派单任务。</div>'}
        </div>
      </div>
    </section>
  `;
}

function dispatchPeriodic() {
  const counts = periodicTaskCounts();
  return `
    ${pageHead(
      "定期巡检",
      "派遣部门设置巡检周期、任务区域和拍摄要求，并对接飞手执行。按待飞手规划、待接单、已完成分组查看并筛选。",
      `<button class="primary-btn" data-action="create-task">设置定期巡检</button>`,
    )}
    <section class="card">
      <div class="card-head">
        <div>
          <div class="card-title">定期巡检任务</div>
          <div class="card-extra">仅负责计划与飞手对接，不设置地图图层</div>
        </div>
        <span class="card-extra">共 ${periodicTaskList().length} 项</span>
      </div>
      <div class="card-body">
        <div class="tabs dispatch-status-tabs" role="tablist" aria-label="定期巡检状态">
          <button type="button" class="tab-btn ${periodicTaskState.statusTab === "plan" ? "active" : ""}" data-periodic-status-tab="plan">待飞手规划 ${counts.plan}</button>
          <button type="button" class="tab-btn ${periodicTaskState.statusTab === "pickup" ? "active" : ""}" data-periodic-status-tab="pickup">待接单 ${counts.pickup}</button>
          <button type="button" class="tab-btn ${periodicTaskState.statusTab === "completed" ? "active" : ""}" data-periodic-status-tab="completed">已完成 ${counts.completed}</button>
        </div>
        <div class="review-toolbar">
          <input data-periodic-keyword value="${escapeHtml(periodicTaskState.keyword)}" placeholder="按任务编号、名称、区域或飞手筛选" aria-label="筛选定期巡检任务" />
          <input type="date" data-periodic-date value="${escapeHtml(periodicTaskState.date)}" aria-label="按计划时间筛选定期巡检任务" />
          <button type="button" class="secondary-btn" data-action="reset-periodic-filter">重置筛选</button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>等级</th><th>任务</th><th>来源 / 周期</th><th>区域</th><th>状态</th><th>执行人</th><th>操作</th></tr></thead>
            <tbody id="periodic-task-rows">${periodicTaskRowsMarkup()}</tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

function filteredClosedOrders() {
  const keyword = closureArchiveState.keyword.trim().toLowerCase();
  return WORK_ORDERS.filter((order) => order.column === "closed").filter((order) => {
    if (
      keyword &&
      !`${order.id} ${order.title} ${order.department} ${order.owner}`
        .toLowerCase()
        .includes(keyword)
    ) {
      return false;
    }
    if (closureArchiveState.date) {
      const rawTime = order.closedAt || order.updatedAt || order.createdAt || order.deadlineAt || "";
      if (localDateKey(rawTime) !== closureArchiveState.date) return false;
    }
    return true;
  });
}

function closedOrderListMarkup() {
  const orders = filteredClosedOrders();
  if (!orders.length) {
    return '<div class="empty-state">当前筛选条件下暂无已结项归档记录。</div>';
  }
  return `
    <div class="role-entry-list">
      ${orders.map((order) => `
        <button type="button" class="role-entry-row blue" data-action="view-workorder" data-id="${escapeHtml(order.id)}">
          <span class="role-entry-index"></span>
          <span class="role-entry-copy">
            <strong>${escapeHtml(order.title)}</strong>
            <small>${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.closedAt ? new Date(order.closedAt).toLocaleString("zh-CN", { hour12: false }) : "已归档")}</small>
          </span>
          <em>已结项</em><b>查看</b>
        </button>
      `).join("")}
    </div>
  `;
}

function dispatchClosure() {
  const pendingClosures = pendingClosureOrders();
  return `
    ${pageHead(
      "结项处理",
      "受理部门判定合格的结果进入这里，由派遣部门作两种选择：可结案并归档，或存疑返回受理重新检查。",
      `<span class="status-pill status-green">待结案 ${pendingClosures.length} 项</span>`,
    )}
    <section class="card">
      <div class="card-head">
        <div>
          <div class="card-title">待结案结果</div>
          <div class="card-extra">受理合格 → 派遣选择“可结案”或“存疑 · 返回受理”</div>
        </div>
        <span class="card-extra">共 ${pendingClosures.length} 项</span>
      </div>
      <div class="card-body">
        <div class="role-entry-list">
          ${pendingClosures.map((order) => `
            <div class="role-entry-row green">
              <span class="role-entry-index"></span>
              <span class="role-entry-copy">
                <strong>${escapeHtml(order.title)}</strong>
                <small>${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.owner)}</small>
              </span>
              <em>受理判定：合格</em>
              <button type="button" class="secondary-btn" data-action="view-workorder" data-id="${escapeHtml(order.id)}">查看证据</button>
              <button type="button" class="secondary-btn" data-action="dispatch-return" data-id="${escapeHtml(order.id)}">存疑 · 返回受理</button>
              <button type="button" class="primary-btn" data-action="dispatch-close" data-id="${escapeHtml(order.id)}">可结案</button>
            </div>
          `).join("") || '<div class="empty-state">当前没有待结案结果。</div>'}
        </div>
      </div>
    </section>
    <section class="card" style="margin-top:16px">
      <div class="card-head">
        <div>
          <div class="card-title">已结项归档</div>
          <div class="card-extra">按结项编号、名称、部门或结项时间筛选</div>
        </div>
        <span class="card-extra" data-closure-count>共 ${filteredClosedOrders().length} 项</span>
      </div>
      <div class="card-body">
        <div class="review-toolbar">
          <input data-closure-keyword value="${escapeHtml(closureArchiveState.keyword)}" placeholder="按归档编号、名称或部门筛选" aria-label="按编号筛选已结项归档" />
          <input type="date" data-closure-date value="${escapeHtml(closureArchiveState.date)}" aria-label="按时间筛选已结项归档" />
          <button type="button" class="secondary-btn" data-action="reset-closure-filter">重置筛选</button>
        </div>
        <div id="closed-order-list" aria-live="polite">${closedOrderListMarkup()}</div>
      </div>
    </section>
  `;
}

function opsVerification() {
  const reviewOrders = WORK_ORDERS.filter((order) => order.column === "review" && order.status !== "待结项" && order.status !== "已关闭");
  return `
    <div class="verification-page">
    ${pageHead(
      "复检协调与结项",
      "整改部门提交视频后返回受理节点；受理部门直接审理，合格转派遣结项，存疑由受理部门直接联系飞手复检。不是所有整改都需要复检，派遣部门只在巡检任务中联系飞手。",
      `<span class="status-pill status-orange">待验收 ${reviewOrders.length} 项</span>`,
    )}
    <section class="card verification-task-picker">
      <div class="card-body">
        ${reviewOrders.length ? `
          <label>选择待验收任务
            <select data-verification-select>
              ${reviewOrders.map((order) => `<option value="${escapeHtml(order.id)}">${escapeHtml(order.title)} · ${escapeHtml(order.department)} · ${escapeHtml(order.id)}</option>`).join("")}
            </select>
          </label>
        ` : '<div class="empty-state">当前没有待受理部门验收的整改工单。</div>'}
      </div>
    </section>
    <div id="verification-detail" class="verification-detail"></div>
    </div>
  `;
}

function verificationMedia(items, emptyText) {
  if (!items.length) return `<div class="empty-state">${escapeHtml(emptyText)}</div>`;
  return `<div class="verification-media-grid">${items.map((item) => `
    <figure>
      ${String(item.mimeType || "").startsWith("image/")
        ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer"><img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.fileName || "现场证据")}" loading="lazy" /></a>`
        : `<a class="verification-file-link" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">打开文件</a>`}
      <figcaption>${escapeHtml(item.fileName || "现场证据")}<span>${escapeHtml(item.captureSource || "现场上传")} · ${escapeHtml(item.capturedAt || item.createdAt || "")}</span></figcaption>
    </figure>
  `).join("")}</div>`;
}

async function renderVerificationDetail(root, workOrderId, notify) {
  if (!root || !workOrderId) return;
  root.innerHTML = '<div class="empty-state">正在加载验收任务与证据…</div>';
  try {
    const order = await api.getWorkOrder(workOrderId);
    const [rectificationEvidence, eventEvidence] = await Promise.all([
      api.getEvidence({ workOrderId }),
      order.eventId ? api.getEvidence({ eventId: order.eventId }) : [],
    ]);
    const sourceEvidence = order.sourceReport?.photos || eventEvidence;
    root.innerHTML = `
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">${escapeHtml(order.title)}</div>
            <div class="card-extra">${escapeHtml(order.id)} · ${escapeHtml(order.department)} · ${escapeHtml(order.owner)}</div>
          </div>
          <div class="event-side-top">${priorityBadge(order.priority)}${statusPill(order.status, "orange")}</div>
        </div>
        <div class="card-body">
          ${handoffMarkup(workOrderHandoff(order))}
          <div class="detail-list">
            <div class="detail-row detail-row-deadline"><span>处置期限</span><b>${slaText(order.deadline, order.deadlineTone, order.deadlineAt)}</b></div>
            <div class="detail-row"><span>整改说明</span><b>${escapeHtml(order.note || "尚未提交")}</b></div>
            <div class="detail-row"><span>提交时间</span><b>${escapeHtml(order.submittedAt ? new Date(order.submittedAt).toLocaleString("zh-CN", { hour12: false }) : "—")}</b></div>
            ${order.reviewDecision === "DISPATCH_RETURN" ? `<div class="detail-row"><span>派遣退回说明</span><b>${escapeHtml(order.reviewComment || "请受理部门重新检查")}</b></div>` : ""}
          </div>
        </div>
      </section>
      <div class="verification-compare">
        <section class="card">
          <div class="card-head"><div class="card-title">原始问题证据</div><span class="card-extra">${order.sourceReport ? "群众上报图片" : "事件图片"}</span></div>
          <div class="card-body">${verificationMedia(sourceEvidence, "未找到原始问题图片")}</div>
        </section>
        <section class="card">
          <div class="card-head"><div class="card-title">部门整改后证据</div><span class="card-extra">${rectificationEvidence.length} 个文件</span></div>
          <div class="card-body">${verificationMedia(rectificationEvidence, "责任部门尚未提交整改图片")}</div>
        </section>
      </div>
      <section class="card verification-decision-card">
        <div class="card-body verification-decision-bar">
          <div>
            <strong>整改后审理判断</strong>
            <span>核对整改部门上传的整改证据并作三路判断；飞机复检影像统一在“飞机拍摄报告 → 飞机复检影像”中查看。受理部门判为合格后只转交派遣部门结项。</span>
          </div>
          <div class="verification-actions">
            <button class="verification-action-btn" data-action="return-evidence" data-work-order-id="${escapeHtml(order.id)}">不合格 · 退回整改</button>
            <button class="verification-action-btn" data-action="request-uav-recheck" data-work-order-id="${escapeHtml(order.id)}">存疑 · 再退飞手复检</button>
            <button class="verification-action-btn primary" data-action="submit-management-verification" data-work-order-id="${escapeHtml(order.id)}">合格 · 转派遣结项</button>
          </div>
        </div>
      </section>
    `;
  } catch (error) {
    root.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
    notify?.(error.message, "error");
  }
}

const pages = {
  "ops-dashboard": opsDashboard,
  "intake-pilot-reports": intakePilotReports,
  "intake-recheck-review": intakeRecheckReview,
  "intake-forwarded": intakeForwarded,
  "dispatch-queue": dispatchQueue,
  "dispatch-periodic": dispatchPeriodic,
  "dispatch-closure": dispatchClosure,
  "ops-roi": opsRoi,
  "ops-tasks": opsTasks,
  "ops-events": opsEvents,
  "ops-review": opsReview,
  "ops-workorders": opsWorkorders,
  "ops-verification": opsVerification,
};

export function renderOperationsPage(pageId, { role = "intake" } = {}) {
  const page = pages[pageId] || opsDashboard;
  return page(role);
}

export function mountOperationsPage(pageId, { notify } = {}) {
  if (pageId === "dispatch-periodic") {
    const rows = document.querySelector("#periodic-task-rows");
    const keyword = document.querySelector("[data-periodic-keyword]");
    const date = document.querySelector("[data-periodic-date]");
    if (!rows || !keyword || !date) return;
    let timer = null;
    const paint = () => {
      periodicTaskState.keyword = keyword.value.trim();
      periodicTaskState.date = date.value || "";
      rows.innerHTML = periodicTaskRowsMarkup();
    };
    document.querySelectorAll("[data-periodic-status-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        periodicTaskState.statusTab = button.dataset.periodicStatusTab;
        document.querySelectorAll("[data-periodic-status-tab]").forEach((item) => {
          item.classList.toggle("active", item === button);
        });
        paint();
      });
    });
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 220);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") paint();
    });
    date.addEventListener("change", paint);
    date.addEventListener("input", paint);
    document.querySelector('[data-action="reset-periodic-filter"]')?.addEventListener("click", () => {
      periodicTaskState.keyword = "";
      periodicTaskState.date = "";
      keyword.value = "";
      date.value = "";
      paint();
    });
    return;
  }
  if (pageId === "dispatch-closure") {
    const list = document.querySelector("#closed-order-list");
    const count = document.querySelector("[data-closure-count]");
    const keyword = document.querySelector("[data-closure-keyword]");
    const date = document.querySelector("[data-closure-date]");
    if (!list || !keyword || !date) return;
    let timer = null;
    const paint = () => {
      closureArchiveState.keyword = keyword.value.trim();
      closureArchiveState.date = date.value || "";
      list.innerHTML = closedOrderListMarkup();
      if (count) count.textContent = `共 ${filteredClosedOrders().length} 项`;
    };
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 220);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") paint();
    });
    date.addEventListener("change", paint);
    date.addEventListener("input", paint);
    document.querySelector('[data-action="reset-closure-filter"]')?.addEventListener("click", () => {
      closureArchiveState.keyword = "";
      closureArchiveState.date = "";
      keyword.value = "";
      date.value = "";
      paint();
    });
    return;
  }
  if (pageId === "intake-pilot-reports") {
    const list = document.querySelector("#pilot-report-list");
    const keyword = document.querySelector("[data-pilot-report-keyword]");
    const date = document.querySelector("[data-pilot-report-date]");
    const statusTabsWrap = document.querySelector("[data-pilot-status-tabs]");
    if (!list || !keyword || !date) return;
    let timer = null;
    const paint = () => {
      pilotReportState.keyword = keyword.value.trim();
      pilotReportState.date = date.value || "";
      list.innerHTML = pilotReportListMarkup();
    };
    document.querySelectorAll("[data-pilot-report-type]").forEach((button) => {
      button.addEventListener("click", () => {
        pilotReportState.reportType = button.dataset.pilotReportType;
        document.querySelectorAll("[data-pilot-report-type]").forEach((item) => item.classList.toggle("active", item === button));
        if (statusTabsWrap) statusTabsWrap.hidden = pilotReportState.reportType === "recheck";
        paint();
      });
    });
    document.querySelectorAll("[data-pilot-status-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        pilotReportState.statusTab = button.dataset.pilotStatusTab;
        document.querySelectorAll("[data-pilot-status-tab]").forEach((item) => item.classList.toggle("active", item === button));
        paint();
      });
    });
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 220);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") paint();
    });
    date.addEventListener("change", paint);
    date.addEventListener("input", paint);
    document.querySelector('[data-action="reset-pilot-report-filter"]')?.addEventListener("click", () => {
      pilotReportState.keyword = "";
      pilotReportState.date = "";
      keyword.value = "";
      date.value = "";
      paint();
    });
    return;
  }
  if (pageId === "ops-workorders") {
    const kanban = document.querySelector("#workorder-kanban");
    const keyword = document.querySelector("[data-workorder-keyword]");
    const department = document.querySelector("[data-workorder-department]");
    const priority = document.querySelector("[data-workorder-priority]");
    const count = document.querySelector("[data-workorder-result-count]");
    if (!kanban || !keyword || !department || !priority || !count) return;
    let timer = null;
    const paint = () => {
      workOrderFilterState.keyword = keyword.value.trim();
      workOrderFilterState.department = department.value;
      workOrderFilterState.priority = priority.value;
      kanban.innerHTML = workOrderKanbanMarkup();
      count.textContent = `共 ${filteredWorkOrders().length} 项工单`;
    };
    keyword.value = workOrderFilterState.keyword;
    department.value = workOrderFilterState.department;
    priority.value = workOrderFilterState.priority;
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 250);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") paint();
    });
    document.querySelector('[data-action="search-workorders"]')?.addEventListener("click", paint);
    document.querySelector('[data-action="reset-workorders"]')?.addEventListener("click", () => {
      keyword.value = "";
      department.value = "";
      priority.value = "";
      paint();
    });
    return;
  }
  if (pageId === "ops-tasks") {
    const rows = document.querySelector("[data-task-rows]");
    const keyword = document.querySelector("[data-task-keyword]");
    const priority = document.querySelector("[data-task-priority]");
    const status = document.querySelector("[data-task-status]");
    const count = document.querySelector("[data-task-result-count]");
    if (!rows || !keyword || !priority || !status || !count) return;
    let timer = null;
    const paint = () => {
      taskFilterState.keyword = keyword.value.trim();
      taskFilterState.priority = priority.value;
      taskFilterState.status = status.value;
      rows.innerHTML = filteredTaskRows();
      count.textContent = `共 ${filteredTasks().length} 项任务`;
    };
    keyword.value = taskFilterState.keyword;
    priority.value = taskFilterState.priority;
    status.value = taskFilterState.status;
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 250);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") paint();
    });
    document.querySelector('[data-action="search-tasks"]')?.addEventListener("click", paint);
    document.querySelector('[data-action="reset-tasks"]')?.addEventListener("click", () => {
      keyword.value = "";
      priority.value = "";
      status.value = "";
      paint();
    });
    return;
  }
  if (pageId === "ops-review") {
    const list = document.querySelector("#review-event-list");
    const keyword = document.querySelector("[data-review-keyword]");
    const priority = document.querySelector("[data-review-priority]");
    const status = document.querySelector("[data-review-status]");
    if (!list || !keyword || !priority || !status) return;
    let timer = null;
    const paint = () => {
      list.innerHTML = reviewEventListMarkup();
    };
    keyword.value = reviewState.keyword;
    priority.value = reviewState.priority;
    status.value = reviewState.status;
    const search = () => {
      reviewState.keyword = keyword.value.trim();
      reviewState.priority = priority.value;
      reviewState.status = status.value;
      reviewState.page = 1;
      paint();
    };
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(search, 250);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") search();
    });
    document.querySelector('[data-action="search-review-events"]')?.addEventListener("click", search);
    document.querySelector('[data-action="reset-review-events"]')?.addEventListener("click", () => {
      keyword.value = "";
      priority.value = "";
      status.value = "";
      search();
    });
    list.addEventListener("click", (event) => {
      const previous = event.target.closest('[data-action="review-prev-page"]');
      const next = event.target.closest('[data-action="review-next-page"]');
      if (previous) {
        reviewState.page = Math.max(1, reviewState.page - 1);
        paint();
      } else if (next) {
        reviewState.page += 1;
        paint();
      }
    });
    return;
  }
  if (!["ops-verification", "intake-recheck-review"].includes(pageId)) return;
  const detail = document.querySelector("#verification-detail");
  if (!detail) return;
  const orderButtons = [...document.querySelectorAll("[data-verification-order]")];
  if (orderButtons.length) {
    if (!orderButtons.some((button) => button.dataset.verificationOrder === selectedVerificationOrderId)) {
      selectedVerificationOrderId = orderButtons[0].dataset.verificationOrder;
    }
    const load = () => {
      orderButtons.forEach((button) => button.classList.toggle("active", button.dataset.verificationOrder === selectedVerificationOrderId));
      void renderVerificationDetail(detail, selectedVerificationOrderId, notify);
    };
    orderButtons.forEach((button) => {
      button.addEventListener("click", () => {
        selectedVerificationOrderId = button.dataset.verificationOrder;
        load();
      });
    });
    load();
    return;
  }
  const select = document.querySelector("[data-verification-select]");
  if (!select) {
    detail.innerHTML = '<div class="empty-state">当前没有待受理部门审理的整改结果。</div>';
    return;
  }
  const load = () => renderVerificationDetail(detail, select.value, notify);
  select.addEventListener("change", load);
  void load();
}
