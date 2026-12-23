import {
  EVENTS,
  PERFORMANCE,
  TASKS,
} from "./data.js";
import {
  escapeHtml,
  pageHead,
  priorityBadge,
  statusPill,
} from "./ui.js";
import { api } from "./api.js";

const EMERGENCY_STAGES = ["受理审理", "派遣下发", "飞手执行", "受理复核", "整改结项"];

function emergencyTasks() {
  return TASKS
    .filter((task) =>
      task.type === "紧急任务" ||
      /总监督部门|领导紧急|紧急任务/.test(`${task.type}${task.source}${task.title}`) ||
      /紧急/.test(`${task.title}`),
    )
    .sort((left, right) => {
      const priorityDiff = String(left.priority || "").localeCompare(String(right.priority || ""));
      if (priorityDiff) return priorityDiff;
      return new Date(right.updatedAt || right.createdAt || 0) - new Date(left.updatedAt || left.createdAt || 0);
    });
}

export function emergencyProgressForTask(task) {
  const event =
    EVENTS.find((item) => item.taskId === task.id) ||
    EVENTS.find((item) => item.title === task.title) ||
    null;
  const status = task.status || "待受理";
  let currentIndex = 0;
  let finished = false;
  if (status === "待受理") {
    currentIndex = 0;
  } else if (status === "待下发") {
    currentIndex = 1;
  } else if (["待接单", "待飞手规划", "待执行", "执行中", "待审批"].includes(status)) {
    currentIndex = 2;
  } else if (status === "已完成") {
    if (!event) {
      currentIndex = 2;
    } else if (/待复核|待复检|待复核确认|已驳回/.test(event.status || "")) {
      currentIndex = 3;
    } else if (/待部门整改|已确认/.test(event.status || "")) {
      currentIndex = 3;
    } else if (/整改中|待验收|待受理部门验收|待结项|待受理复核|待无人机复检|现场复核中/.test(event.status || "")) {
      currentIndex = 4;
    } else if (/已完成|已关闭/.test(event.status || "")) {
      currentIndex = 4;
      finished = true;
    } else {
      currentIndex = 3;
    }
  }
  const percent = finished
    ? 100
    : Math.min(100, Math.round(((currentIndex + 0.5) / EMERGENCY_STAGES.length) * 100));
  const steps = EMERGENCY_STAGES.map((label, index) => ({
    label,
    state:
      finished || index < currentIndex
        ? "done"
        : index === currentIndex
          ? "active"
          : "pending",
  }));
  return {
    task,
    event,
    currentIndex,
    currentLabel: finished ? "已办结" : EMERGENCY_STAGES[currentIndex],
    percent,
    finished,
    steps,
  };
}

export function getEmergencyTaskProgress(taskId) {
  const task = TASKS.find((item) => item.id === taskId);
  if (!task) return null;
  return emergencyProgressForTask(task);
}

function leaderOverviewBoard() {
  const emergencies = emergencyTasks();
  const closedCount = EVENTS.filter((event) => event.status === "已完成").length;
  const pendingAccept = TASKS.filter((task) => task.status === "待受理").length;
  const recheckCount = EVENTS.filter((event) => /待复核|待复检|待复核确认/.test(event.status || "")).length;
  const workingCount = EVENTS.filter((event) => /整改中|待验收|待受理部门验收|待结项/.test(event.status || "")).length;
  return `
    <section class="leader-single-board" aria-label="全域态势综合指挥大屏" data-leader-dashboard>
      <header class="page-head leader-board-head">
        <div>
          <h1>全域态势</h1>
          <p>区域市政运行、巡检、受理、整改与复检闭环一屏统览</p>
        </div>
        <div class="leader-board-actions">
          <button type="button" class="secondary-btn" data-route="leader-emergency">紧急任务推进</button>
          <button type="button" class="primary-btn" data-action="create-task">下达紧急任务</button>
        </div>
      </header>
      <div class="leader-board-grid">
        <aside class="leader-board-side left">
          <article class="card cc-panel leader-board-panel leader-closure-summary">
            <div class="cc-panel-title"><span>闭环总览</span><b>实时</b></div>
            <div class="cc-overview-body">
              <svg class="cc-ring" viewBox="0 0 150 150" aria-label="综合闭环率环形图">
                <circle cx="75" cy="75" r="50" class="cc-ring-track"></circle>
                <circle cx="75" cy="75" r="50" class="cc-ring-seg seg-a" stroke-dasharray="142 172"></circle>
                <circle cx="75" cy="75" r="50" class="cc-ring-seg seg-b" stroke-dasharray="88 226" stroke-dashoffset="-142"></circle>
                <circle cx="75" cy="75" r="50" class="cc-ring-seg seg-c" stroke-dasharray="60 254" stroke-dashoffset="-230"></circle>
                <text x="75" y="72" text-anchor="middle" class="cc-ring-value">${escapeHtml(String(PERFORMANCE.closureRate ?? 0))}%</text>
                <text x="75" y="91" text-anchor="middle" class="cc-ring-label">综合闭环</text>
              </svg>
              <div class="cc-overview-legend">
                <span><i class="cc-dot cyan"></i>已办结 <b>${closedCount}</b></span>
                <span><i class="cc-dot orange"></i>整改中 <b>${workingCount}</b></span>
                <span><i class="cc-dot green"></i>待复核 <b>${recheckCount}</b></span>
              </div>
            </div>
            <div class="leader-board-metrics">
              <div><span>任务总数</span><strong>${TASKS.length}</strong></div>
              <div><span>待受理</span><strong>${pendingAccept}</strong></div>
              <div><span>整改中</span><strong>${workingCount}</strong></div>
              <div><span>今日办结</span><strong>${closedCount}</strong></div>
            </div>
          </article>
        </aside>

        <article class="card cc-panel cc-center-map leader-board-map">
          <div class="cc-map-title">
            <div>
              <strong>城市治理一张图</strong>
              <span>巡检 / 受理 / 派遣 / 整改 / 复检叠加</span>
            </div>
            <div class="cc-map-status">
              <span><i></i>实时连接</span>
            </div>
          </div>
          <div class="cc-orbit-stage">
            <svg class="cc-orbit-map" viewBox="0 0 760 560" role="img" aria-label="区域市政运行态势地图">
              <defs>
                <radialGradient id="ccGlobeGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0" stop-color="#1d7db3" stop-opacity=".32"/>
                  <stop offset=".7" stop-color="#0b3a5d" stop-opacity=".16"/>
                  <stop offset="1" stop-color="#06111d" stop-opacity="0"/>
                </radialGradient>
              </defs>
              <circle cx="380" cy="280" r="224" fill="url(#ccGlobeGlow)" class="cc-orbit-base"></circle>
              <g class="cc-orbit-grid">
                <circle cx="380" cy="280" r="214"></circle>
                <circle cx="380" cy="280" r="176"></circle>
                <circle cx="380" cy="280" r="128" stroke-dasharray="5 8"></circle>
                <ellipse cx="380" cy="280" rx="214" ry="82"></ellipse>
                <ellipse cx="380" cy="280" rx="92" ry="214"></ellipse>
                <path d="M166 280H594M380 66V494"></path>
                <path d="M224 145C314 202 446 202 536 145M224 415C314 358 446 358 536 415"></path>
              </g>
              <g class="cc-orbit-zone">
                <path d="M266 176 384 132 488 184 524 286 466 380 336 404 232 328Z"></path>
                <path d="M300 220 392 194 452 244 430 330 344 354 278 300Z"></path>
                <path d="M350 250 408 236 430 288 390 324 338 300Z"></path>
              </g>
              <g class="cc-orbit-routes">
                <path d="M206 322C282 248 340 246 382 282S476 360 548 284"></path>
                <path d="M262 168C330 220 408 226 492 196S544 184 574 226"></path>
                <path d="M250 384C330 340 430 340 512 390"></path>
                <path d="M382 100C368 170 372 220 382 282S394 414 380 468"></path>
              </g>
              <g class="cc-orbit-pins">
                <g transform="translate(382 282)" class="cc-pin danger"><circle r="18"></circle><circle r="7"></circle></g>
                <g transform="translate(276 324)" class="cc-pin orange"><circle r="13"></circle><circle r="5"></circle></g>
                <g transform="translate(498 214)" class="cc-pin cyan"><circle r="13"></circle><circle r="5"></circle></g>
                <g transform="translate(462 374)" class="cc-pin green"><circle r="13"></circle><circle r="5"></circle></g>
              </g>
              <g class="cc-orbit-labels">
                <g transform="translate(392 274)"><rect x="14" y="-20" width="148" height="42"></rect><text x="25" y="-3">中心城区 · 实时事件</text><text x="25" y="14" class="warn">S0 紧急 ${emergencies.length} 项</text></g>
                <g transform="translate(210 340)"><rect x="-34" y="-15" width="122" height="34"></rect><text x="-24" y="6">北城片区</text></g>
                <g transform="translate(510 186)"><rect x="-8" y="-15" width="132" height="34"></rect><text x="2" y="6">东城片区</text></g>
                <g transform="translate(476 388)"><rect x="-4" y="-15" width="134" height="34"></rect><text x="6" y="6">产业园区</text></g>
              </g>
            </svg>
            <div class="cc-map-kpis">
              <span><b>${TASKS.length}</b>任务总数</span>
              <span><b>${pendingAccept}</b>待受理</span>
              <span><b>${workingCount}</b>整改中</span>
              <span><b>${recheckCount}</b>待复核</span>
              <span><b>${closedCount}</b>已办结</span>
            </div>
          </div>
          <div class="cc-map-footer">
            <span>巡检 / 整改 / 复检任务实时联动</span>
          </div>
        </article>

        <aside class="leader-board-side right">
          <article class="card cc-panel leader-board-panel leader-emergency-summary">
            <div class="cc-panel-title">
              <span>紧急任务推进</span>
              <button type="button" class="link-btn" data-route="leader-emergency">查看全部</button>
            </div>
            <div class="leader-board-emergency-list">
              ${emergencies.length ? emergencies.slice(0, 4).map((task) => {
                const progress = emergencyProgressForTask(task);
                return `
                  <button type="button" class="leader-board-emergency-row" data-action="open-emergency-progress" data-id="${escapeHtml(task.id)}">
                    <div class="leader-board-emergency-top">
                      ${priorityBadge(task.priority || "S0")}
                      <strong>${escapeHtml(task.title)}</strong>
                    </div>
                    <div class="leader-board-emergency-progress">
                      <div class="emergency-progress-track"><i style="width:${progress.percent}%"></i></div>
                      <span>${progress.percent}% · ${escapeHtml(progress.currentLabel)}</span>
                    </div>
                    <small>${escapeHtml(task.id)} · ${escapeHtml(task.owner || "受理部门")} · ${escapeHtml(task.status || "待受理")}</small>
                  </button>
                `;
              }).join("") : `
                <div class="empty-state leader-board-emergency-empty">
                  暂无紧急任务
                  <button type="button" class="primary-btn" data-action="create-task">下达紧急任务</button>
                </div>
              `}
            </div>
          </article>
        </aside>
      </div>
    </section>
  `;
}

function leaderChartsMarkup() {
  const trendA = "10,142 94,124 178,132 262,96 346,108 430,72 514,84 598,48";
  const trendB = "10,166 94,156 178,150 262,138 346,144 430,120 514,112 598,96";
  return `
    <section class="leader-chart-grid" aria-label="全域态势多样化统计">
      <article class="card leader-chart-card">
        <div class="card-head">
          <div class="card-title">任务闭环构成</div>
          <span class="card-extra">实时结构</span>
        </div>
        <div class="card-body leader-chart-body">
          <svg class="leader-donut" viewBox="0 0 160 160" aria-label="任务闭环构成环形图">
            <circle cx="80" cy="80" r="54" class="donut-track"></circle>
            <circle cx="80" cy="80" r="54" class="donut-segment donut-a" stroke-dasharray="152 188"></circle>
            <circle cx="80" cy="80" r="54" class="donut-segment donut-b" stroke-dasharray="94 246" stroke-dashoffset="-152"></circle>
            <circle cx="80" cy="80" r="54" class="donut-segment donut-c" stroke-dasharray="58 282" stroke-dashoffset="-246"></circle>
            <text x="80" y="76" text-anchor="middle" class="donut-value">92%</text>
            <text x="80" y="98" text-anchor="middle" class="donut-label">综合闭环</text>
          </svg>
          <div class="leader-chart-legend">
            <span><i class="legend-dot cyan"></i>已结项 45</span>
            <span><i class="legend-dot green"></i>复检确认 28</span>
            <span><i class="legend-dot orange"></i>整改中 17</span>
          </div>
        </div>
      </article>

      <article class="card leader-chart-card leader-trend-card">
        <div class="card-head">
          <div class="card-title">七日受理与结项趋势</div>
          <span class="card-extra">近 7 日</span>
        </div>
        <div class="card-body leader-chart-body leader-chart-wide">
          <svg class="leader-line-chart" viewBox="0 0 608 196" preserveAspectRatio="none" aria-label="七日受理与结项趋势折线图">
            <g class="chart-grid-lines">
              <path d="M10 32H598M10 72H598M10 112H598M10 152H598"/>
            </g>
            <polyline points="${trendA}" class="trend-line trend-a"></polyline>
            <polyline points="${trendB}" class="trend-line trend-b"></polyline>
            <g class="trend-points trend-a-points">
              <circle cx="10" cy="142" r="4"></circle><circle cx="94" cy="124" r="4"></circle>
              <circle cx="178" cy="132" r="4"></circle><circle cx="262" cy="96" r="4"></circle>
              <circle cx="346" cy="108" r="4"></circle><circle cx="430" cy="72" r="4"></circle>
              <circle cx="514" cy="84" r="4"></circle><circle cx="598" cy="48" r="4"></circle>
            </g>
            <g class="trend-points trend-b-points">
              <circle cx="10" cy="166" r="4"></circle><circle cx="94" cy="156" r="4"></circle>
              <circle cx="178" cy="150" r="4"></circle><circle cx="262" cy="138" r="4"></circle>
              <circle cx="346" cy="144" r="4"></circle><circle cx="430" cy="120" r="4"></circle>
              <circle cx="514" cy="112" r="4"></circle><circle cx="598" cy="96" r="4"></circle>
            </g>
          </svg>
          <div class="leader-chart-legend trend-legend">
            <span><i class="legend-dot cyan"></i>受理任务</span>
            <span><i class="legend-dot green"></i>完成结项</span>
          </div>
        </div>
      </article>

      <article class="card leader-chart-card">
        <div class="card-head">
          <div class="card-title">重点领域健康度</div>
          <span class="card-extra">综合指数</span>
        </div>
        <div class="card-body leader-domain-list">
          ${[
            ["排水防涝", 91, "cyan"],
            ["市政设施", 84, "green"],
            ["市容环卫", 78, "orange"],
            ["交通设施", 72, "cyan"],
            ["城管秩序", 88, "green"],
          ].map(([name, score, tone]) => `
            <div class="domain-row">
              <span>${name}</span>
              <div class="domain-track"><i class="${tone}" style="width:${score}%"></i></div>
              <strong>${score}</strong>
            </div>
          `).join("")}
        </div>
      </article>
    </section>
  `;
}

function leaderDashboardLegacy() {
  return `
    ${pageHead(
      "全域态势",
      "统览区域市政运行、巡检、群众上报、整改与复检闭环；遇到危急情况可直接向受理部门下达紧急任务。",
      `<button class="secondary-btn" data-action="export-report">导出日报</button>
       <button class="primary-btn" data-action="create-task">下达紧急任务</button>`,
    )}
    ${leaderCommandDeck()}
    ${statCards(LEADER_STATS)}
    ${priorityStrip([
      { code: "S0", count: 2, note: "立即响应 · 其中 1 项剩 42 分钟" },
      { code: "S1", count: 4, note: "原则上当日处置 · 2 项待复核" },
      { code: "S2", count: 7, note: "24 小时内安排 · 3 项整改中" },
      { code: "S3", count: 12, note: "按计划安排 · 无紧急时限" },
    ])}
    ${leaderChartsMarkup()}
    <div class="page-note" style="margin-bottom:14px">
      <strong>指挥边界：</strong>总监督部门负责全局态势、重点督办和紧急任务下达；普通任务仍由受理部门审理、派遣部门调度，飞手与整改部门分别执行。
    </div>
    <div class="dashboard-grid">
      <section class="card">
        <div class="card-head">
          <div>
            <div class="card-title">高风险事项督办</div>
            <div class="card-extra">按风险等级和剩余时限排序</div>
          </div>
          <button class="link-btn" data-route="leader-risks">查看全部</button>
        </div>
        <div class="card-body">
          <div class="risk-list">
            ${RISKS.slice(0, 5)
              .map(
                (risk) => `
                  <article class="risk-item">
                    ${priorityBadge(risk.priority)}
                    <div class="risk-main">
                      <strong>${escapeHtml(risk.title)}</strong>
                      <span>${escapeHtml(risk.region)} · ${escapeHtml(risk.department)} · ${escapeHtml(risk.status)}</span>
                    </div>
                    <div class="risk-right">
                      <strong>${escapeHtml(risk.deadline)}</strong>
                      <span>${escapeHtml(risk.time)}</span>
                    </div>
                  </article>
                `,
              )
              .join("")}
          </div>
        </div>
      </section>
      <div class="stack">
        <section class="card">
          <div class="card-head">
            <div class="card-title">部门处置负荷</div>
            <span class="card-extra">本周</span>
          </div>
          <div class="card-body">
            <div class="bar-chart">
              ${PERFORMANCE.departments
                .map(
                  (item) => `
                    <div class="bar-group">
                      <div class="bar" style="height:${item.load}%"></div>
                      <span>${escapeHtml(item.name)}</span>
                    </div>
                  `,
                )
                .join("")}
            </div>
            <div class="mini-kpi-line">
              <span>高风险事件按期处置率</span>
              <strong>88.4%</strong>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <div class="card-title">闭环卡点</div>
            <span class="card-extra">实时</span>
          </div>
          <div class="card-body">
            <div class="progress-row warning">
              <div class="progress-head"><span>待复核事件（8）</span><strong>22 min</strong></div>
              <div class="progress-track"><i style="width:68%"></i></div>
            </div>
            <div class="progress-row warning">
              <div class="progress-head"><span>超期工单（2）</span><strong>需关注</strong></div>
              <div class="progress-track"><i style="width:36%"></i></div>
            </div>
            <div class="progress-row good">
              <div class="progress-head"><span>复检同视角成功率</span><strong>86.4%</strong></div>
              <div class="progress-track"><i style="width:86.4%"></i></div>
            </div>
          </div>
        </section>
      </div>
    </div>
    <section class="card leader-closure-card">
      <div class="card-head">
        <div>
          <div class="card-title">闭环成效概览</div>
          <div class="card-extra">已并入治理驾驶舱，不再设置独立功能入口</div>
        </div>
        <button class="link-btn" data-action="export-report">导出完整报告</button>
      </div>
      <div class="card-body">
        <section class="stat-grid leader-outcome-stats">
          <article class="stat-card green"><div class="stat-label"><span>本周闭环率</span><span class="stat-icon">闭</span></div><div class="stat-value">${escapeHtml(String(PERFORMANCE.closureRate ?? 0))}<small>%</small></div><div class="stat-note">按已关闭工单实时计算</div></article>
          <article class="stat-card orange"><div class="stat-label"><span>超期率</span><span class="stat-icon">超</span></div><div class="stat-value">${escapeHtml(String(PERFORMANCE.overdueRate ?? 0))}<small>%</small></div><div class="stat-note">按超期未闭环工单实时计算</div></article>
          <article class="stat-card blue"><div class="stat-label"><span>平均闭环时长</span><span class="stat-icon">时</span></div><div class="stat-value" style="font-size:24px">${escapeHtml(PERFORMANCE.averageClosure || "—")}</div><div class="stat-note">由已结项工单创建至结项时间计算</div></article>
          <article class="stat-card red"><div class="stat-label"><span>复检成功率</span><span class="stat-icon">检</span></div><div class="stat-value">${escapeHtml(String(PERFORMANCE.recheckSuccess ?? 0))}<small>%</small></div><div class="stat-note">按无人机复检判定结果统计</div></article>
        </section>
        <div class="dashboard-grid equal">
          <section>
            <div class="leader-subhead">分阶段处理时延 <span>中位数</span></div>
            ${PERFORMANCE.stages
              .map(
                (stage, index) => `
                  <div class="progress-row ${index === 2 ? "warning" : "good"}">
                    <div class="progress-head"><span>${escapeHtml(stage.label)}</span><strong>${escapeHtml(stage.value)}</strong></div>
                    <div class="progress-track"><i style="width:${stage.percent}%"></i></div>
                  </div>
                `,
              )
              .join("")}
          </section>
          <section>
            <div class="leader-subhead">部门闭环情况 <span>本周</span></div>
            ${PERFORMANCE.departments
              .map(
                (item) => `
                  <div class="progress-row ${item.load > 75 ? "warning" : "good"}">
                    <div class="progress-head"><span>${escapeHtml(item.name)} · 已闭环 ${item.closed}</span><strong>${item.load}%</strong></div>
                    <div class="progress-track"><i style="width:${item.load}%"></i></div>
                  </div>
                `,
              )
              .join("")}
          </section>
        </div>
      </div>
    </section>
  `;
}

function leaderDashboard() {
  return leaderOverviewBoard();
}

function leaderEmergency() {
  const emergencies = emergencyTasks();
  const pending = emergencies.filter((task) => task.status === "待受理").length;
  const progressing = emergencies.filter((task) => !["待受理", "已完成", "已关闭"].includes(task.status || "")).length;
  const finished = emergencies.filter((task) => emergencyProgressForTask(task).finished).length;
  return `
    ${pageHead(
      "紧急任务",
      "紧急任务以 S0 直达受理部门置顶审理；可新建紧急任务并查看每项任务从受理、派遣、飞手执行到整改结项的推进情况。",
      `<button class="primary-btn" data-action="create-task">新建紧急任务</button>`,
    )}
    <section class="leader-emergency-summary-grid">
      <article class="card"><span>紧急任务总数</span><strong>${emergencies.length}</strong><small>S0 优先通道</small></article>
      <article class="card"><span>待受理</span><strong>${pending}</strong><small>受理部门置顶审理</small></article>
      <article class="card"><span>推进中</span><strong>${progressing}</strong><small>派遣 / 飞手 / 整改</small></article>
      <article class="card"><span>已办结</span><strong>${finished}</strong><small>完成闭环归档</small></article>
    </section>
    <section class="leader-emergency-page-list">
      ${emergencies.length ? emergencies.map((task) => {
        const progress = emergencyProgressForTask(task);
        const event = progress.event;
        const updatedAt = task.updatedAt || task.createdAt;
        return `
          <article class="card leader-emergency-card">
            <div class="leader-emergency-head">
              <div>
                <div class="event-side-top">
                  ${priorityBadge(task.priority || "S0")}
                  ${statusPill(task.status || "待受理", task.status === "已完成" ? "green" : task.status === "待受理" ? "red" : "orange")}
                  <span class="task-tag-chip inspection">紧急任务</span>
                </div>
                <h3>${escapeHtml(task.title)}</h3>
                <p>${escapeHtml(task.id)} · ${escapeHtml(task.region || "待确认区域")} · ${escapeHtml(task.source || "总监督部门紧急下达")}</p>
              </div>
              <button type="button" class="secondary-btn" data-action="open-emergency-progress" data-id="${escapeHtml(task.id)}">查看推进详情</button>
            </div>
            <div class="leader-emergency-progress-row">
              <div class="emergency-progress-track"><i style="width:${progress.percent}%"></i></div>
              <strong>${progress.percent}%</strong>
              <span>当前：${escapeHtml(progress.currentLabel)}</span>
            </div>
            <ol class="emergency-progress-steps">
              ${progress.steps.map((step, index) => `
                <li class="${step.state}">
                  <i>${step.state === "done" ? "✓" : index + 1}</i>
                  <span>${escapeHtml(step.label)}</span>
                </li>
              `).join("")}
            </ol>
            <div class="leader-emergency-meta">
              <span>当前负责人：<b>${escapeHtml(task.owner || "受理部门")}</b></span>
              <span>关联事件：<b>${escapeHtml(event ? `${event.id} · ${event.status}` : "待飞手回传后生成")}</b></span>
              <span>最近更新：<b>${escapeHtml(updatedAt ? new Date(updatedAt).toLocaleString("zh-CN", { hour12: false }) : "—")}</b></span>
            </div>
          </article>
        `;
      }).join("") : `
        <section class="card">
          <div class="card-body">
            <div class="empty-state">
              暂无紧急任务，点击右上角“新建紧急任务”即可向受理部门下达 S0 紧急任务。
            </div>
          </div>
        </section>
      `}
    </section>
  `;
}

function leaderApplications() {
  return `
    ${pageHead(
      "账号审核",
      "工作人员注册采用申请审核制。申请人提交账号、身份、部门和申请说明后，必须由总监督部门审核通过才能登录。",
      `<span class="status-pill status-blue" id="staff-application-count">正在读取</span>`,
    )}
    <div class="page-note" style="margin-bottom:14px">
      <strong>安全机制：</strong>密码在申请阶段即使用随机盐哈希保存；审核通过前账号保持停用状态，不能建立登录会话。驳回后账号仍不可登录。
    </div>
    <section class="card">
      <div class="card-head">
        <div class="card-title">待审核申请</div>
        <span class="card-extra">总监督部门复核身份与责任部门</span>
      </div>
      <div class="card-body" id="staff-application-list">
        <div class="empty-state">正在加载工作人员账号申请…</div>
      </div>
    </section>
  `;
}

function leaderRisks() {
  return `
    ${pageHead(
      "重点督办",
      "聚焦 S0/S1 高风险事项、处理卡点、责任部门与剩余时限。",
      `<button class="primary-btn" data-action="escalate-risk">批量催办</button>`,
    )}
    <form class="toolbar" id="risk-filter-form">
      <div class="toolbar-group">
        <div class="search-box"><span>⌕</span><input id="risk-search-input" aria-label="搜索风险事项" placeholder="搜索事件编号、名称或区域" /></div>
        <select class="filter-select" id="risk-priority-filter" aria-label="风险等级">
          <option value="">全部等级</option>
          <option value="S0">S0 高风险紧急</option>
          <option value="S1">S1 较高优先级</option>
          <option value="S2">S2 计划性维护</option>
          <option value="S3">S3 常态化治理</option>
        </select>
        <select class="filter-select" id="risk-department-filter" aria-label="责任部门">
          <option value="">全部部门</option>
          <option value="城管">城管</option>
          <option value="市政">市政</option>
          <option value="排水">排水</option>
          <option value="交通">交通</option>
          <option value="环卫">环卫</option>
        </select>
      </div>
      <div class="toolbar-group">
        <button class="secondary-btn" type="submit">查询</button>
        <button class="ghost-btn" type="button" data-action="reset-risk-filters">重置</button>
      </div>
    </form>
    <section class="card">
      <div class="card-head">
        <div class="card-title">风险事项清单</div>
        <span class="card-extra" id="risk-result-count">共 ${RISKS.length} 条，S0/S1 默认置顶</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>等级</th>
              <th>事件</th>
              <th>区域</th>
              <th>责任部门</th>
              <th>处置状态</th>
              <th>时限</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody id="risk-table-body">${riskRows(RISKS)}</tbody>
        </table>
      </div>
    </section>
  `;
}

function leaderApprovals() {
  return `
    ${pageHead(
      "重大审批",
      "点击事项查看完整说明、前后对比图片、处置信息与审批时间线。",
      `<span class="status-pill status-blue">3 项待审批</span>`,
    )}
    <section class="card" style="margin-bottom:16px">
      <div class="card-body">
        <div class="page-note">
          <strong>审批边界：</strong>总监督部门确认“是否执行、由谁负责、何时闭环”；航线由飞手设计，系统进行禁飞区、建筑、电量等约束校验。
        </div>
      </div>
    </section>
    <div class="approval-grid">
      ${APPROVALS.map(
        (item) => `
          <article class="approval-card approval-card-clickable" data-action="open-approval" data-id="${escapeHtml(item.id)}" tabindex="0" role="button">
            <div class="approval-top">
              ${priorityBadge(item.priority, true)}
              ${statusPill(item.type, "blue")}
            </div>
            <h3>${escapeHtml(item.title)}</h3>
            <p>${escapeHtml(item.desc)}</p>
            <div class="approval-meta">
              <span>${escapeHtml(item.requester)} · ${escapeHtml(item.time)}</span>
              <button class="primary-btn" data-action="open-approval" data-id="${escapeHtml(item.id)}">查看详情</button>
            </div>
          </article>
        `,
      ).join("")}
    </div>
  `;
}

const pages = {
  "leader-dashboard": leaderDashboard,
  "leader-applications": leaderApplications,
  "leader-emergency": leaderEmergency,
};

export function renderLeaderPage(pageId) {
  return (pages[pageId] || leaderDashboard)();
}

export function mountLeaderPage(pageId, { notify } = {}) {
  if (pageId !== "leader-applications") return;
  const list = document.querySelector("#staff-application-list");
  const count = document.querySelector("#staff-application-count");
  if (!list) return;

  const escape = escapeHtml;
  const load = async () => {
    try {
      const applications = await api.getStaffApplications("pending");
      if (count) count.textContent = `待审核 ${applications.length} 项`;
      if (!applications.length) {
        list.innerHTML = '<div class="empty-state">当前没有待审核的工作人员账号申请。</div>';
        return;
      }
      list.innerHTML = `
        <div class="staff-application-list">
          ${applications.map((item) => `
            <article class="staff-application-card">
              <div class="staff-application-main">
                <div class="event-side-top">
                  <span class="status-pill status-blue">${escape(item.roleLabel)}</span>
                  <span class="micro-tag">${escape(item.username)}</span>
                </div>
                <h3>${escape(item.name)}</h3>
                <dl>
                  <div><dt>申请身份</dt><dd>${escape(item.roleLabel)}</dd></div>
                  <div><dt>所属部门</dt><dd>${escape(item.department)}</dd></div>
                  <div><dt>申请时间</dt><dd>${escape(new Date(item.createdAt).toLocaleString("zh-CN", { hour12: false }))}</dd></div>
                  <div><dt>申请说明</dt><dd>${escape(item.applyNote || "未填写")}</dd></div>
                </dl>
              </div>
              <div class="staff-application-actions">
                <button class="secondary-btn" type="button" data-staff-application-action="reject" data-id="${escape(item.id)}">驳回申请</button>
                <button class="primary-btn" type="button" data-staff-application-action="approve" data-id="${escape(item.id)}">通过并启用账号</button>
              </div>
            </article>
          `).join("")}
        </div>
      `;
      list.querySelectorAll("[data-staff-application-action]").forEach((button) => {
        button.addEventListener("click", async () => {
          const action = button.dataset.staffApplicationAction;
          const comment = action === "reject"
            ? window.prompt("请输入驳回原因（选填）") || ""
            : "";
          button.disabled = true;
          try {
            await api.reviewStaffApplication(button.dataset.id, action, comment);
            notify?.(action === "approve" ? "账号申请已通过并启用" : "账号申请已驳回", "success");
            await load();
          } catch (error) {
            notify?.(error.message, "error");
            button.disabled = false;
          }
        });
      });
    } catch (error) {
      list.innerHTML = `<div class="empty-state">${escape(error.message)}</div>`;
      notify?.(error.message, "error");
    }
  };
  void load();
}
