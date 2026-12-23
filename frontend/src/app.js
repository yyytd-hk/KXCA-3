import { navigationPages, activeNavigation, handoffMarkup, taskHandoff, workOrderHandoff } from "./workspace.js";
import { api, getPasswordRuleText, request, validatePassword } from "./api.js";
import { mountCitizenFeature } from "./citizen.js";
import {
  APPROVALS,
  CITIZEN_REPORTS,
  DEPARTMENT_OPTIONS,
  EVENTS,
  FIELD_POSITION_META,
  FLIGHT_RECORDS,
  FLIGHT_TASKS,
  LEADER_STATS,
  OPS_STATS,
  PERFORMANCE,
  RECHECK_TASKS,
  RECTIFICATION_RECORDS,
  RISKS,
  ROI_ITEMS,
  ROLE_META,
  TASKS,
  WORK_ORDERS,
} from "./data.js";
import { getEmergencyTaskProgress, mountLeaderPage, renderLeaderPage } from "./pages-leader.js";
import {
  publishImportedMapLayer,
  registerImportedMapLayer,
  replaceMapLayers,
  mountOperationsPage,
  renderOperationsPage,
} from "./pages-operations.js";
import {
  clearRoutePoints,
  getRouteContextMeta,
  getRouteDraft,
  markRouteSaved,
  mountFieldPage,
  renderRouteValidation,
  renderFieldPage,
} from "./pages-field.js";
import {
  escapeHtml,
  openModal,
  positionToastRoot,
  priorityBadge,
  riskRows,
  slaText,
  statusPill,
  toast,
} from "./ui.js";

const app = document.querySelector("#app");
const SESSION_KEY = "kxza.session";
const IS_CITIZEN_ENTRY =
  window.location.pathname.endsWith("/citizen") ||
  window.location.pathname.endsWith("/citizen.html") ||
  new URLSearchParams(window.location.search).get("entry") === "citizen";

let session = loadSession();
let selectedRole = IS_CITIZEN_ENTRY ? "citizen" : "leader";
let selectedRegisterRole = IS_CITIZEN_ENTRY ? "citizen" : "intake";
let selectedFieldPosition = "";
let authMode = "login";
let citizenPending = 0;
let citizenReportToOpen = null;
let closeNotifications = null;
let captchaId = "";
let pendingMapFile = null;
let pendingMapPreview = null;
let activeRoutePlanId = null;
let unreadNotifications = 0;
let backendHealth = null;
let activeRectificationWorkOrderId = "";
let activeRouteTaskId = "";

const RESPONSIBILITY_DEPARTMENTS = DEPARTMENT_OPTIONS.filter((department) =>
  [
    "城管部门",
    "市政设施部门",
    "排水防涝部门",
    "交通设施部门",
    "市容环卫部门",
    "社区 / 园区管理单位",
  ].includes(department),
);

function workspaceGroup(role) {
  if (role === "intake" || role === "dispatch") return "operations";
  if (role === "pilot" || role === "rectifier") return "field";
  if (role === "operations") return "operations";
  if (role === "field") return "field";
  return role;
}

function getWorkspaceMeta(user) {
  return ROLE_META[user.role] || ROLE_META.citizen;
}

function loadSession() {
  try {
    const value = window.sessionStorage.getItem(SESSION_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function saveSession(nextSession) {
  session = nextSession;
  window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
}

function clearSession() {
  session = null;
  window.sessionStorage.removeItem(SESSION_KEY);
}

function getCurrentPage() {
  return window.location.hash.replace(/^#\/?/, "") || null;
}

function navigate(pageId) {
  if (!pageId) return;
  if (getCurrentPage() === pageId) {
    render();
    return;
  }
  window.location.hash = pageId;
}

function getRoleForPage(pageId) {
  if (pageId?.startsWith("leader-")) return "leader";
  if (pageId?.startsWith("intake-")) return "intake";
  if (pageId?.startsWith("dispatch-")) return "dispatch";
  if (pageId?.startsWith("ops-")) {
    if (pageId === "ops-events" && session?.user?.role === "pilot") return "pilot";
    return session?.user?.role === "dispatch" ? "dispatch" : "intake";
  }
  if (pageId?.startsWith("field-")) {
    if (["pilot", "rectifier"].includes(session?.user?.role)) return session.user.role;
    return pageId.includes("rectif") ? "rectifier" : "pilot";
  }
  if (pageId?.startsWith("citizen-")) return "citizen";
  return null;
}

function getPageTitle(roleMeta, pageId) {
  return navigationPages(roleMeta).find((item) => item.id === pageId)?.label || "工作台";
}

function closeWorkspaceMenus(except = null) {
  document.querySelectorAll("[data-nav-item].menu-open").forEach((item) => {
    if (item === except) return;
    item.classList.remove("menu-open");
    item.querySelector("[data-nav-menu-toggle]")?.setAttribute("aria-expanded", "false");
    item.querySelector(".nav-dropdown")?.classList.remove("open");
  });
}

function openWorkspaceMenu(item) {
  if (!item) return;
  closeWorkspaceMenus(item);
  const trigger = item.querySelector("[data-nav-menu-toggle]");
  const dropdown = item.querySelector(".nav-dropdown");
  if (!trigger || !dropdown) return;
  const rect = trigger.getBoundingClientRect();
  const menuWidth = 240;
  dropdown.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - menuWidth - 12))}px`;
  dropdown.style.top = `${Math.round(rect.bottom + 8)}px`;
  item.classList.add("menu-open");
  trigger.setAttribute("aria-expanded", "true");
  dropdown.classList.add("open");
}

async function refreshCaptcha() {
  const image = document.querySelector("#captcha-image");
  const refreshButton = document.querySelector("#captcha-refresh");
  if (!image || !refreshButton) return;

  refreshButton.disabled = true;
  image.classList.add("loading");
  try {
    const result = await api.getCaptcha();
    captchaId = result.captchaId;
    image.src = result.imageDataUri;
    image.dataset.captchaId = result.captchaId;
  } catch (error) {
    image.replaceWith(
      Object.assign(document.createElement("span"), {
        className: "captcha-error",
        textContent: "验证码加载失败，请点击刷新",
      }),
    );
    toast(error.message, "error");
  } finally {
    image.classList.remove("loading");
    refreshButton.disabled = false;
  }
}

function passwordToggleMarkup(inputId, label) {
  return `
    <button class="password-toggle" type="button" data-password-toggle="${inputId}" data-visible="false" aria-label="显示${label}" title="显示${label}" aria-pressed="false">
      <svg class="password-toggle-icon password-icon-visible" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12s-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z"></path>
        <circle cx="12" cy="12" r="3.2"></circle>
      </svg>
      <svg class="password-toggle-icon password-icon-hidden" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2.2 12s3.5-6.2 9.8-6.2S21.8 12 21.8 12s-3.5 6.2-9.8 6.2S2.2 12 2.2 12Z"></path>
        <circle cx="12" cy="12" r="3.2"></circle>
        <path d="M4 4l16 16"></path>
      </svg>
    </button>
  `;
}

const ROLE_ICONS = {
  leader: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.2-5 9-5 9 5 9 5-3.2 5-9 5-9-5-9-5Z"/><circle cx="12" cy="12" r="2.4"/><path d="M12 7v10"/></svg>',
  intake: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4z"/><path d="M4 14h5l1.5 2h3L15 14h5"/><path d="M9 9h6"/></svg>',
  dispatch: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11 21 4l-7 17-3-7-8-3Z"/><path d="m11 14 4-4"/></svg>',
  pilot: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="7" r="2.4"/><circle cx="18" cy="7" r="2.4"/><path d="M8 8.5 12 12l4-3.5M8 17h8M12 12v5M7 17l-2 3M17 17l2 3"/></svg>',
  rectifier: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5a4 4 0 0 0-5 5L4 17l3 3 5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-2.5 2-3Z"/></svg>',
  citizen: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="12" height="10"/><path d="m15 10 6-3v10l-6-3z"/><circle cx="8" cy="12" r="1.5"/></svg>',
};

function renderLogin(errorMessage = "", infoMessage = "") {
  const availableRoleKeys = IS_CITIZEN_ENTRY
    ? ["citizen"]
    : ["leader", "intake", "dispatch", "pilot", "rectifier"];
  const activeRoleKey = authMode === "login" ? selectedRole : selectedRegisterRole;
  const role = ROLE_META[activeRoleKey];
  const registrationDepartment = (() => {
    if (selectedRegisterRole === "citizen") return null;
    if (selectedRegisterRole === "leader") {
      return { fixed: "总监督部门", options: [] };
    }
    if (selectedRegisterRole === "intake") {
      return { fixed: "受理部门", options: [] };
    }
    if (selectedRegisterRole === "dispatch") {
      return { fixed: "派遣部门", options: [] };
    }
    if (selectedRegisterRole === "pilot") {
      return { fixed: "现场执行组", options: [] };
    }
    if (selectedRegisterRole === "rectifier") {
      return { fixed: "", options: RESPONSIBILITY_DEPARTMENTS };
    }
    if (selectedRegisterRole === "operations") {
      return { fixed: "市政巡检运营组", options: [] };
    }
    return null;
  })();
  document.title = IS_CITIZEN_ENTRY ? "群众上报入口｜空巡城安" : "内部工作台登录｜空巡城安";
  app.innerHTML = `
    <main class="login-page">
      <section class="login-brand-panel">
        <div class="brand-lockup">
          <div class="brand-symbol" aria-hidden="true"></div>
          <div class="brand-lockup-copy">
            <strong>空巡城安</strong>
            <span>无人机市政巡检与闭环处置平台</span>
          </div>
        </div>
        <div class="login-hero">
          <div class="login-eyebrow">Low-altitude city governance</div>
          <h1>让每一次低空巡检<span>形成治理闭环</span></h1>
          <p>从高风险 ROI 任务到飞手航线设计、事件复核、工单整改与现场证据验收，用明确的优先级和时限组织城市治理。</p>
        </div>
        <div class="login-flow" aria-label="业务流程">
          <span class="login-flow-item"><b>01</b>ROI 任务</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>02</b>飞手规划</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>03</b>事件复核</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>04</b>整改验收</span>
          <span class="login-flow-separator">›</span>
          <span class="login-flow-item"><b>05</b>闭环交付</span>
        </div>
      </section>

      <section class="login-form-panel ${authMode === "register" ? "register-mode" : ""}">
        <div class="login-form-wrap">
          <header class="login-form-head">
            <h2>${authMode === "login"
              ? (IS_CITIZEN_ENTRY ? "群众上报端登录" : "内部工作台登录")
              : (IS_CITIZEN_ENTRY ? "注册群众账号" : "创建工作人员账户")}</h2>
            ${authMode === "register" ? "<p>群众可自助注册；工作人员提交申请后由总监督部门审核。</p>" : ""}
          </header>

          <div class="auth-mode-switch" role="tablist" aria-label="登录或注册">
            <button class="auth-mode-btn ${authMode === "login" ? "active" : ""}" type="button" data-auth-mode="login">登录</button>
            <button class="auth-mode-btn ${authMode === "register" ? "active" : ""}" type="button" data-auth-mode="register">注册</button>
          </div>
          <div class="role-selector" role="radiogroup" aria-label="${authMode === "login" ? "选择登录身份" : "选择注册身份"}">
            ${availableRoleKeys
              .map((roleKey) => ROLE_META[roleKey])
              .map(
                (item) => `
                  <button class="role-choice ${item.key === activeRoleKey ? "active" : ""}" type="button" data-login-role="${item.key}" role="radio" aria-checked="${item.key === activeRoleKey}">
                    <span class="role-choice-icon">${ROLE_ICONS[item.key] || ROLE_ICONS.citizen}</span>
                    <strong>${item.label}</strong>
                    <span>${item.description}</span>
                  </button>
                `,
              )
              .join("")}
          </div>

          <form id="auth-form" class="login-form" novalidate>
            ${errorMessage ? `<div class="form-error" role="alert">${escapeHtml(errorMessage)}</div>` : ""}
            ${infoMessage ? `<div class="form-info" role="status">${escapeHtml(infoMessage)}</div>` : ""}
            ${
              authMode === "register"
                ? `
                  ${
                    selectedRegisterRole !== "citizen"
                      ? `
                        <div class="form-field">
                          <label for="name">姓名</label>
                          <div class="input-shell">
                            <span class="input-icon">名</span>
                            <input id="name" name="name" autocomplete="name" placeholder="请输入真实姓名" />
                          </div>
                        </div>
                      `
                      : ""
                  }
                  ${selectedRegisterRole !== "citizen" ? `
                    <div class="form-field">
                      <label for="apply-note">申请说明（选填）</label>
                      <div class="input-shell input-shell-textarea">
                        <textarea id="apply-note" name="applyNote" maxlength="500" rows="3" placeholder="可填写岗位、所属单位或申请理由，供总监督部门审核"></textarea>
                      </div>
                    </div>
                  ` : ""}
                  ${
                    registrationDepartment
                      ? `
                        <div class="form-field">
                          <label for="department">所属部门</label>
                          <div class="input-shell">
                            <span class="input-icon">部</span>
                            ${
                              registrationDepartment.fixed
                                ? `<input id="department" name="department" value="${escapeHtml(registrationDepartment.fixed)}" readonly />`
                                : `
                                  <select id="department" name="department" required>
                                    <option value="">请选择责任部门</option>
                                    ${registrationDepartment.options
                                      .map(
                                        (department) =>
                                          `<option value="${escapeHtml(department)}">${escapeHtml(department)}</option>`,
                                      )
                                      .join("")}
                                  </select>
                                `
                            }
                          </div>
                        </div>
                      `
                      : ""
                  }
                `
                : ""
            }
            <div class="form-field">
              <label for="username">账号</label>
              <div class="input-shell">
                <span class="input-icon">●</span>
                <input id="username" name="username" autocomplete="username" placeholder="${authMode === "login" ? "请输入账号" : "6-12 位，字母开头，可含数字和下划线"}" value="${authMode === "login" ? escapeHtml(role.username) : ""}" />
              </div>
            </div>
            <div class="form-field">
              <label for="password">密码</label>
              <div class="input-shell">
                <span class="input-icon">◇</span>
                <input id="password" name="password" type="password" autocomplete="current-password" placeholder="英文字母 + 数字，不少于 6 位" />
                ${passwordToggleMarkup("password", "密码")}
              </div>
            </div>
            ${
              authMode === "register"
                ? `
                  <div class="form-field">
                    <label for="confirm-password">确认密码</label>
                    <div class="input-shell">
                      <span class="input-icon">◇</span>
                      <input id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" placeholder="请再次输入密码" />
                      ${passwordToggleMarkup("confirm-password", "确认密码")}
                    </div>
                  </div>
                `
                : ""
            }
            <div class="form-field">
              <label for="captcha-input">图形验证码</label>
              <div class="captcha-row">
                <div class="input-shell">
                  <span class="input-icon">◎</span>
                  <input id="captcha-input" name="captcha" autocomplete="off" maxlength="4" placeholder="输入右侧字符" />
                </div>
                <button class="captcha-box" id="captcha-refresh" type="button" aria-label="刷新图形验证码">
                  <img id="captcha-image" alt="图形验证码" />
                </button>
              </div>
            </div>
            <button class="primary-btn login-submit" type="submit">${authMode === "login"
              ? "登 录"
              : selectedRegisterRole === "citizen" ? "注 册 并 登 录" : "提 交 账 号 申 请"}</button>
          </form>

          ${
            authMode === "login" && backendHealth?.demoAccounts
              ? `
                <div class="demo-credentials">
                  <strong>演示账号：</strong>
                  总监督部门 <b>manager01 / Manager01</b> · 受理部门 <b>intake01 / Intake01</b>
                  · 派遣部门 <b>dispatch01 / Dispatch01</b><br />
                  飞手 <b>pilot01 / Pilot01</b> · 整改部门 <b>rectifier01 / Rectify01</b>
                  ${IS_CITIZEN_ENTRY ? " · 群众 <b>citizen01 / Citizen01</b>" : ""}
                </div>
              `
              : authMode === "register" ? `
                <div class="demo-credentials">
                  <strong>注册说明：</strong>
                  账号 6-12 位，以英文字母开头；群众注册成功后自动登录；工作人员提交申请后由总监督部门审核。
                </div>
              ` : ""
          }
        </div>
      </section>
    </main>
  `;

  void refreshCaptcha();
  bindLoginEvents();
}

function bindLoginEvents() {
  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      authMode = button.dataset.authMode;
      renderLogin();
    });
  });

  document.querySelectorAll("[data-login-role]").forEach((button) => {
    button.addEventListener("click", () => {
      if (authMode === "login") selectedRole = button.dataset.loginRole;
      else selectedRegisterRole = button.dataset.loginRole;
      renderLogin();
    });
  });

  document.querySelector("#captcha-refresh").addEventListener("click", () => void refreshCaptcha());
  document.querySelectorAll("[data-password-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.querySelector(`#${button.dataset.passwordToggle}`);
      if (!input) return;
      const visible = button.dataset.visible !== "true";
      input.type = visible ? "text" : "password";
      button.dataset.visible = String(visible);
      button.setAttribute("aria-pressed", String(visible));
      const action = visible ? "隐藏" : "显示";
      const label = button.dataset.passwordToggle === "confirm-password" ? "确认密码" : "密码";
      button.setAttribute("aria-label", `${action}${label}`);
      button.setAttribute("title", `${action}${label}`);
    });
  });

  document.querySelector("#auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const { username: usernameInput, password: passwordInput, captcha: captchaInput } = form.elements;
    const username = usernameInput.value.trim();
    const password = passwordInput.value;
    const captcha = captchaInput.value.trim().toUpperCase();
    const submit = form.querySelector('button[type="submit"]');

    if (!username) {
      renderLogin("请输入账号。");
      return;
    }
    if (!/^[A-Za-z][A-Za-z0-9_]{5,11}$/.test(username)) {
      renderLogin("账号必须以英文字母开头，仅允许英文字母、数字和下划线，长度为 6-12 位。");
      return;
    }
    if (!validatePassword(password)) {
      renderLogin(`密码不符合规则：${getPasswordRuleText()}`);
      document.querySelector("#username").value = username;
      return;
    }
    if (!captcha) {
      renderLogin("请输入图形验证码。");
      document.querySelector("#username").value = username;
      return;
    }

    submit.disabled = true;
    submit.textContent = authMode === "login" ? "登 录 中" : "注 册 中";
    try {
      let result;
      if (authMode === "login") {
        result = await api.login({
          username,
          password,
          role: selectedRole,
          captchaId,
          captchaCode: captcha,
        });
      } else {
        const name = form.elements.name?.value.trim() || "";
        const department = form.elements.department?.value.trim() || "";
        const applyNote = form.elements.applyNote?.value.trim() || "";
        const fieldPosition =
          selectedRegisterRole === "pilot" || selectedRegisterRole === "rectifier"
            ? selectedRegisterRole
            : null;
        const confirmPassword = form.elements.confirmPassword.value;
        if (selectedRegisterRole !== "citizen" && name.length < 2) {
          throw new Error("请输入至少 2 个字符的姓名");
        }
        if (selectedRegisterRole === "rectifier" && !department) {
          throw new Error("请选择责任部门");
        }
        if (password !== confirmPassword) throw new Error("两次输入的密码不一致");
        result = await api.register({
          username,
          name,
          department,
          password,
          role: selectedRegisterRole,
          fieldPosition,
          applyNote,
          captchaId,
          captchaCode: captcha,
        });
      }
      if (result.pendingApproval) {
        authMode = "login";
        selectedRole = selectedRegisterRole;
        renderLogin("", result.message || "账号申请已提交，等待总监督部门审核。");
        return;
      }
      saveSession(result);
      toast(`欢迎，${result.user.name}`, "success");
      navigate(getWorkspaceMeta(result.user).home);
    } catch (error) {
      renderLogin(error.message);
      document.querySelector("#username").value = username;
    }
  });
}

function renderStartupLoading() {
  document.title = "正在同步启动｜空巡城安";
  app.innerHTML = `
    <main class="startup-page">
      <section class="startup-card">
        <div class="brand-lockup startup-brand">
          <div class="brand-symbol" aria-hidden="true"></div>
          <div class="brand-lockup-copy">
            <strong>空巡城安</strong>
            <span>无人机市政巡检与闭环处置平台</span>
          </div>
        </div>
        <div class="startup-spinner" aria-hidden="true"></div>
        <h1>正在同步启动前端与后端</h1>
        <p>正在检查 SQLite 数据库、登录服务和业务接口，请稍候。</p>
        <div class="startup-steps">
          <span>启动本地服务</span>
          <span>连接 SQLite</span>
          <span>检查六类身份接口</span>
        </div>
      </section>
    </main>
  `;
}

function renderBackendFailure(message) {
  document.title = "后端连接失败｜空巡城安";
  app.innerHTML = `
    <main class="startup-page">
      <section class="startup-card startup-error-card">
        <div class="startup-error-mark">!</div>
        <h1>后端尚未同步就绪</h1>
        <p>${escapeHtml(message || "无法连接本地后端服务")}</p>
        <div class="startup-path-note">
          请关闭旧服务窗口，双击源码目录中的
          <code>空巡城安_一键启动.lnk</code>
        </div>
        <button class="primary-btn" type="button" data-action="retry-backend">重新检查并加载</button>
      </section>
    </main>
  `;
}

function renderAppShell(pageId) {
  const role = session.user.role;
  const group = workspaceGroup(role);
  const roleMeta = getWorkspaceMeta(session.user);
  const allowedPage =
    getRoleForPage(pageId) === role && navigationPages(roleMeta).some((item) => item.id === pageId)
      ? pageId
      : roleMeta.home;

  if (allowedPage !== pageId) {
    window.location.hash = allowedPage;
    return;
  }

  const pageTitle = getPageTitle(roleMeta, allowedPage);
  document.title = `${pageTitle}｜空巡城安`;

  app.innerHTML = `
    <div class="app-shell role-${role}">
      <header class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-symbol" aria-hidden="true"></div>
          <div>
            <strong>空巡城安</strong>
            <span>LOW-ALTITUDE GOVERNANCE</span>
          </div>
        </div>
        <nav class="side-nav" aria-label="${escapeHtml(roleMeta.label)}导航">
          ${roleMeta.nav
            .map((item) => {
              const isActive = item === activeNavigation(roleMeta, allowedPage);
              const queueBadge = item.id === "ops-citizen-reports"
                ? `<b class="citizen-queue-count" aria-label="待受理数量">${citizenPending}</b>`
                : "";
              if (!item.children?.length) {
                return `
                  <button class="nav-link ${isActive ? "active" : ""}" data-route="${item.id}" ${isActive ? 'aria-current="page"' : ""}>
                    <span class="nav-icon">${item.icon}</span>
                    <span>${item.label}</span>
                    ${queueBadge}
                  </button>
                `;
              }
              return `
                <div class="nav-item has-children" data-nav-item>
                  <button class="nav-link ${isActive ? "active" : ""}" type="button" data-nav-menu-toggle aria-haspopup="menu" aria-expanded="false">
                    <span class="nav-icon">${item.icon}</span>
                    <span>${item.label}</span>
                    <span class="nav-caret" aria-hidden="true">⌄</span>
                  </button>
                  <div class="nav-dropdown" role="menu" aria-label="${escapeHtml(item.label)}子功能">
                    ${item.children.map((child) => `
                      <button class="nav-dropdown-item ${child.id === allowedPage ? "active" : ""}" type="button" role="menuitem" data-route="${child.id}" ${child.id === allowedPage ? 'aria-current="page"' : ""}>
                        <span>${escapeHtml(child.label)}</span>
                        ${child.id === allowedPage ? '<b aria-hidden="true">✓</b>' : ""}
                      </button>
                    `).join("")}
                  </div>
                </div>
              `;
            })
            .join("")}
        </nav>
        <div class="sidebar-foot">
          <strong>当前权限边界</strong>
          ${
            role === "leader"
              ? "全域态势 · 重点督办 · 紧急任务下达"
              : role === "intake"
                ? "四类来源 · 受理审理 · 立案与退回"
                : role === "dispatch"
                  ? "整改派遣 · 定期巡检 · 复检与结项"
                  : role === "pilot"
                    ? "航线设计 · 巡检复检 · 地图与设备"
                    : role === "rectifier"
                      ? "本领域整改 · 视频回传 · 复检配合"
                : role === "citizen"
                  ? "视频上报 · 任务门类 · 我的上报"
                  : "岗位工作台"
          }
        </div>
      </header>

      <div class="main-shell">
        <header class="topbar">
          <div class="topbar-left">
            <div class="breadcrumb"><span>空巡城安</span><span>/</span><span>${escapeHtml(roleMeta.label)}</span><span>/</span><b>${escapeHtml(pageTitle)}</b></div>
            <span class="role-badge">${escapeHtml(roleMeta.label)}</span>
          </div>
          <div class="topbar-right">
            ${
              group === "citizen"
                ? '<span class="role-service-note">群众服务 · 上报与进度</span>'
                : `<div class="urgency-legend" aria-label="优先级图例">
                    <span class="legend-item s0"><i class="legend-dot"></i>S0 立即</span>
                    <span class="legend-item s1"><i class="legend-dot"></i>S1 当日</span>
                    <span class="legend-item s2"><i class="legend-dot"></i>S2 计划</span>
                    <span class="legend-item s3"><i class="legend-dot"></i>S3 常态</span>
                  </div>`
            }
            <button class="notification-trigger" type="button" data-action="open-notifications">
              <span>通</span>
              <b id="notification-count" class="${unreadNotifications ? "" : "hidden"}">${unreadNotifications}</b>
              通知
            </button>
            <div class="user-menu">
              <button class="user-trigger user-name-only" type="button" data-action="toggle-user-menu">
                <strong class="user-full-name">${escapeHtml(session.user.name)}</strong>
              </button>
              <div class="user-dropdown hidden" id="user-dropdown">
                ${role === "leader" ? '<button class="dropdown-item" data-action="open-audit-logs">审计日志</button>' : ""}
                <button class="dropdown-item" data-action="edit-profile">个人资料</button>
                <button class="dropdown-item" data-action="change-password">修改密码</button>
                <button class="dropdown-item danger" data-action="logout">退出登录</button>
              </div>
            </div>
          </div>
        </header>
        <main class="content">${renderPage(role, allowedPage)}</main>
      </div>
    </div>
  `;

  positionToastRoot();
  window.requestAnimationFrame(positionToastRoot);
  mountFieldPage(allowedPage, { toast });
  mountOperationsPage(allowedPage, { notify: toast });
  mountCitizenPage(allowedPage);
  mountLeaderPage(allowedPage, { notify: toast });
}

function mountCitizenPage(page) {
  if (!document.querySelector("#citizen-feature")) return;
  const reportId = page.endsWith("-reports") ? citizenReportToOpen : null;
  if (reportId) citizenReportToOpen = null;
  mountCitizenFeature(page, {
    toast, reportId, getLocation: readCurrentLocation,
    refresh: () => void refreshCitizenIndicators(),
  });
}

async function refreshCitizenIndicators() {
  const user = session?.user;
  if (!user || !["intake", "operations", "citizen"].includes(user.role)) return;
  try {
    const [unread, queue] = await Promise.all([
      api.getNotifications("unread"),
      ["intake", "operations"].includes(user.role) ? request("/api/citizen/queue") : null,
    ]);
    if (session?.user.id !== user.id) return;
    unreadNotifications = unread.length;
    const count = document.querySelector("#notification-count");
    if (count) {
      count.textContent = unreadNotifications;
      count.classList.toggle("hidden", !unreadNotifications);
    }
    if (queue) {
      citizenPending = queue.pending;
      const badge = document.querySelector(".citizen-queue-count");
      if (badge) badge.textContent = citizenPending;
    }
  } catch {
    // Existing screens remain usable if the indicators cannot refresh.
  }
}

function renderPage(role, pageId) {
  if (pageId.startsWith("ops-citizen-")) return '<section id="citizen-feature" class="citizen-feature"></section>';
  if (pageId.startsWith("citizen-")) return '<section id="citizen-feature" class="citizen-feature"></section>';
  if (role === "leader") return renderLeaderPage(pageId);
  if (role === "pilot" && pageId === "ops-events") {
    return renderOperationsPage(pageId, { role: "dispatch" });
  }
  if (["intake", "dispatch", "operations"].includes(role)) {
    return renderOperationsPage(pageId, { role });
  }
  if (pageId === "field-route" && !activeRouteTaskId) {
    activeRouteTaskId = FLIGHT_TASKS[0]?.id || "";
  }
  return renderFieldPage(pageId, {
    rectificationWorkOrderId: activeRectificationWorkOrderId,
    fieldPosition: role === "rectifier" ? "rectifier" : "pilot",
    routeTaskId: activeRouteTaskId,
  });
}

function replaceArray(target, nextItems) {
  if (!Array.isArray(nextItems)) return;
  target.splice(0, target.length, ...nextItems);
}

async function hydrateDomainData(user) {
  const role = user.role;
  const group = workspaceGroup(role);
  if (role === "citizen" || (role === "intake" && getCurrentPage()?.startsWith("ops-citizen-"))) {
    await refreshCitizenIndicators();
    return;
  }
  if (role === "leader") {
    const [dashboard, approvals, tasks, events, unread] = await Promise.all([
      api.getLeaderDashboard(),
      api.getApprovals(),
      api.getTasks(),
      api.getEvents(),
      api.getNotifications("unread"),
    ]);
    replaceArray(LEADER_STATS, dashboard.stats);
    replaceArray(RISKS, dashboard.risks);
    replaceArray(APPROVALS, approvals);
    replaceArray(TASKS, tasks);
    replaceArray(EVENTS, events);
    if (dashboard.performance) {
      Object.assign(PERFORMANCE, dashboard.performance);
    }
    unreadNotifications = unread.length;
    return;
  }

  if (group === "operations") {
    const [dashboard, rois, layers, unread] = await Promise.all([
      api.getOperationsDashboard(),
      api.getRois(),
      api.getMapLayers(),
      api.getNotifications("unread"),
    ]);
    replaceArray(OPS_STATS, dashboard.stats);
    replaceArray(TASKS, dashboard.tasks);
    replaceArray(EVENTS, dashboard.events);
    replaceArray(WORK_ORDERS, dashboard.workOrders);
    replaceArray(CITIZEN_REPORTS, dashboard.citizenReports || []);
    replaceArray(RECHECK_TASKS, dashboard.recheckTasks || []);
    replaceArray(ROI_ITEMS, rois);
    replaceMapLayers(layers);
    unreadNotifications = unread.length;
    return;
  }

  if (role === "rectifier") {
    const [tasks, orders, records, unread] = await Promise.all([
      api.getFieldTasks(),
      api.getWorkOrders(),
      api.getRectificationRecords(),
      api.getNotifications("unread"),
    ]);
    replaceArray(FLIGHT_TASKS, tasks);
    replaceArray(WORK_ORDERS, orders);
    replaceArray(RECTIFICATION_RECORDS, records);
    unreadNotifications = unread.length;
    return;
  }

  const [tasks, records, rois, layers, unread] = await Promise.all([
    api.getFieldTasks(),
    api.getFlightRecords(),
    api.getRois(),
    api.getMapLayers(),
    api.getNotifications("unread"),
  ]);
  replaceArray(FLIGHT_TASKS, tasks);
  replaceArray(FLIGHT_RECORDS, records);
  replaceArray(ROI_ITEMS, rois);
  replaceMapLayers(layers);
  unreadNotifications = unread.length;
}

async function render() {
  if (!session) {
    renderLogin();
    return;
  }
  try {
    await hydrateDomainData(session.user);
  } catch (error) {
    renderBackendFailure(`业务数据加载失败：${error.message}`);
    return;
  }
  renderAppShell(getCurrentPage() || getWorkspaceMeta(session.user).home);
  if (session.user.role === "intake") void refreshCitizenIndicators();
}

function openPasswordModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>修改登录密码</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="password-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>当前密码
              <input name="currentPassword" type="password" autocomplete="current-password" required />
            </label>
            <label>新密码
              <input name="newPassword" type="password" autocomplete="new-password" required />
            </label>
            <label>确认新密码
              <input name="confirmPassword" type="password" autocomplete="new-password" required />
            </label>
            <div class="form-help">${getPasswordRuleText()}。</div>
            <div class="form-error hidden" id="password-error"></div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">确认修改</button>
        </div>
      </form>
    `,
    {
      onMount(root, close) {
        const form = root.querySelector("#password-form");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const error = root.querySelector("#password-error");
          const newPassword = form.elements.newPassword.value;
          const confirmPassword = form.elements.confirmPassword.value;
          if (!validatePassword(newPassword)) {
            error.textContent = getPasswordRuleText();
            error.classList.remove("hidden");
            return;
          }
          if (newPassword !== confirmPassword) {
            error.textContent = "两次输入的新密码不一致";
            error.classList.remove("hidden");
            return;
          }
          try {
            await api.changePassword({
              username: session.user.username,
              currentPassword: form.elements.currentPassword.value,
              newPassword,
            });
            toast("密码修改成功，下次登录请使用新密码", "success");
            close();
          } catch (requestError) {
            error.textContent = requestError.message;
            error.classList.remove("hidden");
          }
        });
      },
    },
  );
}

function openProfileModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>个人资料</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="profile-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>登录账号
              <input value="${escapeHtml(session.user.username)}" disabled />
            </label>
            <label>姓名
              <input name="name" value="${escapeHtml(session.user.name)}" required />
            </label>
            <label>所属部门
              ${
                session.user.role === "rectifier"
                  ? `<select name="department" required>
                      ${RESPONSIBILITY_DEPARTMENTS.map(
                        (department) =>
                          `<option ${department === session.user.department ? "selected" : ""}>${escapeHtml(department)}</option>`,
                      ).join("")}
                    </select>`
                  : `<input name="department" value="${escapeHtml(session.user.department)}" readonly />`
              }
            </label>
            <label>身份
              <input value="${escapeHtml(
                session.user.roleLabel,
              )}" disabled />
            </label>
            <div class="form-error hidden" id="profile-error"></div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">保存资料</button>
        </div>
      </form>
    `,
    {
      onMount(root, close) {
        const form = root.querySelector("#profile-form");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const error = root.querySelector("#profile-error");
          try {
            const user = await api.updateProfile({
              name: form.elements.name.value.trim(),
              department: form.elements.department.value.trim(),
            });
            saveSession({ ...session, user });
            close();
            toast("个人资料已更新", "success");
            render();
          } catch (requestError) {
            error.textContent = requestError.message;
            error.classList.remove("hidden");
          }
        });
      },
    },
  );
}

function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("zh-CN");
}

function formatWarningTime(event) {
  const parsed = new Date(event?.time);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleString("zh-CN", { hour12: false });
  }
  const source = new Date(event?.createdAt || "2026-12-12T00:00:00+08:00");
  const date = `${source.getFullYear()}.${String(source.getMonth() + 1).padStart(2, "0")}.${String(source.getDate()).padStart(2, "0")}`;
  return /^\d{2}:\d{2}$/.test(event?.time || "")
    ? `${date} ${event.time}`
    : "时间待确认";
}

function dateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function nextHourParts(now = new Date()) {
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return { date: dateInputValue(next), hour: String(next.getHours()).padStart(2, "0") };
}

function deadlinePickerMarkup() {
  const initial = nextHourParts();
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const value = String(hour).padStart(2, "0");
    return `<option value="${value}" ${value === initial.hour ? "selected" : ""}>${value}:00</option>`;
  }).join("");
  return `
    <div class="form-grid two">
      <label>截止日期<input name="deadlineDate" type="date" min="${dateInputValue(new Date())}" value="${initial.date}" required /></label>
      <label>截止小时<select name="deadlineHour" required>${hours}</select></label>
    </div>
  `;
}

function readDeadline(form) {
  const date = form.elements.deadlineDate.value;
  const hour = form.elements.deadlineHour.value;
  if (!date || !/^\d{2}$/.test(hour)) throw new Error("请选择截止日期和小时");
  const deadlineAt = `${date}T${hour}:00:00+08:00`;
  if (!Number.isFinite(Date.parse(deadlineAt)) || Date.parse(deadlineAt) <= Date.now()) {
    throw new Error("截止时间必须晚于当前时间");
  }
  return {
    deadlineAt,
    deadline: `${date.replaceAll("-", ".")} ${hour}:00 前`,
  };
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function evidenceCollectionMarkup(items, emptyText = "尚无已上传证据") {
  if (!items.length) {
    return `<div class="evidence-empty">${escapeHtml(emptyText)}</div>`;
  }
  return `
    <div class="evidence-file-grid">
      ${items
        .map((item) => {
          const media = item.mimeType.startsWith("image/")
            ? `<img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.fileName)}" />`
            : item.mimeType.startsWith("video/")
              ? `<video src="${escapeHtml(item.url)}" controls preload="metadata"></video>`
              : `<div class="evidence-file-generic">${escapeHtml(item.fileName.split(".").pop()?.toUpperCase() || "FILE")}</div>`;
          return `
            <article class="evidence-file-card">
              <div class="evidence-file-media">${media}</div>
              <div class="evidence-file-copy">
                <strong>${escapeHtml(item.fileName)}</strong>
                ${item.taskTag ? `<span class="task-tag-chip ${item.taskTag === "复检" ? "recheck" : "inspection"}">${escapeHtml(item.taskTag)}标签</span>` : ""}
                <span>${escapeHtml(item.captureSource || "APP_CAMERA")} · ${formatBytes(item.size)}</span>
                <span>拍摄：${escapeHtml(formatDateTime(item.capturedAt))}</span>
                <a href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">打开原始文件</a>
              </div>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
}

async function openTaskDetailModal(taskId) {
  const task = await api.getTask(taskId);
  const isRecheck = task.type === "飞机复检";
  const taskTag = isRecheck ? "复检" : "巡检";
  openModal(
    `
      <div class="modal-head">
        <h3>${isRecheck ? "复检任务详情" : "巡检任务详情"}</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(task.priority, true)}
            ${statusPill(task.status, task.statusTone)}
            <span class="task-tag-chip ${isRecheck ? "recheck" : "inspection"}">${taskTag}标签</span>
          </div>
          <h3>${escapeHtml(task.title)}</h3>
          <p>${escapeHtml(task.id)} · ${escapeHtml(task.region)}</p>
        </div>
        ${handoffMarkup(taskHandoff(task))}
        <div class="detail-list">
          <div class="detail-row"><span>任务类型</span><b>${escapeHtml(task.type)}</b></div>
          <div class="detail-row"><span>触发来源</span><b>${escapeHtml(task.source)}</b></div>
          <div class="detail-row"><span>ROI 数量</span><b>${task.rois} 个</b></div>
          <div class="detail-row"><span>负责人</span><b>${escapeHtml(task.owner)}</b></div>
          <div class="detail-row"><span>截止时间</span><b>${escapeHtml(task.deadline)} ${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}</b></div>
          <div class="detail-row"><span>拍摄要求</span><b>${escapeHtml(task.requirement)}</b></div>
          <div class="detail-row"><span>创建时间</span><b>${escapeHtml(formatDateTime(task.createdAt))}</b></div>
          <div class="detail-row"><span>最后更新</span><b>${escapeHtml(formatDateTime(task.updatedAt))}</b></div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
      </div>
    `,
    { width: "760px", modalClass: "leader-detail-modal" },
  );
}

function openWorkOrderCreateModal(initialEventId = "") {
  openModal(
    `
      <div class="modal-head">
        <h3>新建整改派单</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="work-order-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>关联事件
              <select name="eventId">
                <option value="">不关联已有事件</option>
                ${EVENTS.map(
                  (item) =>
                    `<option value="${escapeHtml(item.id)}" ${item.id === initialEventId ? "selected" : ""}>${escapeHtml(item.id)} · ${escapeHtml(item.title)}</option>`,
                ).join("")}
              </select>
            </label>
            <label>工单名称<input name="title" required placeholder="例如：清理消防通道临时设施" /></label>
            <div class="form-grid two">
              <label>风险等级
                <select name="priority">
                  <option value="S0">S0 高风险紧急</option>
                  <option value="S1">S1 较高优先级</option>
                  <option value="S2">S2 计划性维护</option>
                  <option value="S3">S3 常态化治理</option>
                </select>
              </label>
              <label>责任部门
                <select name="department">
                  ${RESPONSIBILITY_DEPARTMENTS.map(
                    (name) =>
                      `<option ${name === "市政设施部门" ? "selected" : ""}>${escapeHtml(name)}</option>`,
                  ).join("")}
                </select>
              </label>
            </div>
            ${deadlinePickerMarkup()}
            <label>补充说明<textarea name="note" placeholder="填写处置要求、现场注意事项或验收要求"></textarea></label>
            <div class="page-note">派单后进入“待接单”，整改证据仍需通过 App 现场拍摄并提交受理部门验收。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">创建并派发</button>
        </div>
      </form>
    `,
    {
      width: "680px",
      onMount(root, close) {
        root.querySelector("#work-order-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          try {
            const deadline = readDeadline(form);
            await api.createWorkOrder({
              eventId: form.elements.eventId.value || null,
              title: form.elements.title.value.trim(),
              priority: form.elements.priority.value,
              department: form.elements.department.value,
              status: "待接单",
              column: "todo",
              deadline: deadline.deadline,
              deadlineAt: deadline.deadlineAt,
              deadlineTone: form.elements.priority.value === "S0" ? "danger" : "warning",
              note: form.elements.note.value.trim(),
            });
            close();
            toast("整改工单已创建并派发", "success");
            await render();
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
    },
  );
}

async function openWorkOrderDetailModal(workOrderId) {
  const workOrder = await api.getWorkOrder(workOrderId);
  const [originalEvidence, rectificationEvidence] = await Promise.all([
    workOrder.eventId
      ? api.getEvidence({ eventId: workOrder.eventId })
      : Promise.resolve([]),
    api.getEvidence({ workOrderId }),
  ]);
  openModal(
    `
      <div class="modal-head">
        <h3>工单详情与证据</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(workOrder.priority, true)}
            ${statusPill(workOrder.status, "blue")}
          </div>
          <h3>${escapeHtml(workOrder.title)}</h3>
          <p>${escapeHtml(workOrder.id)} · ${escapeHtml(workOrder.department)} · ${escapeHtml(workOrder.owner)}</p>
        </div>
        ${handoffMarkup(workOrderHandoff(workOrder))}
        <div class="detail-list">
          <div class="detail-row detail-row-deadline"><span>处置期限</span><b>${slaText(workOrder.deadline, workOrder.deadlineTone, workOrder.deadlineAt)}</b></div>
          <div class="detail-row"><span>整改说明</span><b>${escapeHtml(workOrder.note || "尚未提交")}</b></div>
          <div class="detail-row"><span>验收决定</span><b>${escapeHtml(workOrder.reviewDecision || "待验收")}</b></div>
          <div class="detail-row"><span>验收意见</span><b>${escapeHtml(workOrder.reviewComment || "—")}</b></div>
          <div class="detail-row"><span>提交时间</span><b>${escapeHtml(formatDateTime(workOrder.submittedAt))}</b></div>
        </div>
        ${
          workOrder.sourceReport
            ? `
              <div class="modal-subhead">群众上报原始问题</div>
              <div class="detail-list">
                <div class="detail-row"><span>上报编号</span><b>${escapeHtml(workOrder.sourceReport.id)}</b></div>
                <div class="detail-row"><span>问题类别</span><b>${escapeHtml(workOrder.sourceReport.category)}</b></div>
                <div class="detail-row"><span>问题位置</span><b>${escapeHtml(workOrder.sourceReport.location)}</b></div>
                <div class="detail-row"><span>问题描述</span><b>${escapeHtml(workOrder.sourceReport.description)}</b></div>
                <div class="detail-row"><span>上报人</span><b>${escapeHtml(workOrder.sourceReport.author || "群众")}</b></div>
                <div class="detail-row"><span>上报时间</span><b>${escapeHtml(formatDateTime(workOrder.sourceReport.createdAt))}</b></div>
              </div>
              ${evidenceCollectionMarkup(workOrder.sourceReport.photos, "该群众上报没有图片")}
            `
            : ""
        }
        ${
          workOrder.eventId
            ? `
              <div class="modal-subhead">无人机 / 事件原始证据</div>
              <div class="evidence-owner-note">由现场执行或无人机事件证据链接入；受理部门只核验，不替代现场取证。</div>
              ${evidenceCollectionMarkup(originalEvidence, "原始航拍/事件图片尚未关联到该工单")}
            `
            : ""
        }
        <div class="modal-subhead">部门整改证据</div>
        <div class="evidence-owner-note">由责任部门在整改完成后使用 App 现场相机上传。</div>
        ${evidenceCollectionMarkup(rectificationEvidence, "责任部门尚未提交整改照片或视频")}
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
      </div>
    `,
    { width: "980px", modalClass: "leader-detail-modal" },
  );
}

async function openNotificationsModal() {
  const items = await api.getNotifications();
  unreadNotifications = items.filter((item) => item.status === "unread").length;
  closeNotifications = openModal(
    `
      <div class="modal-head">
        <h3>通知中心</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body notification-list">
        ${
          items.length
            ? items
                .map(
                  (item) => `
                    <article class="notification-item ${item.status === "unread" ? "unread" : ""}" data-notification-id="${escapeHtml(item.id)}">
                      <div class="notification-copy">
                        <strong>${escapeHtml(item.title)}</strong>
                        <p>${escapeHtml(item.message)}</p>
                        <span>${escapeHtml(formatDateTime(item.createdAt))}</span>
                      </div>
                      <div class="notification-actions">
                      ${
                        item.resourceType === "citizen_report"
                          ? `<button class="link-btn" data-action="open-citizen-report" data-report="${escapeHtml(item.resourceId)}" data-id="${escapeHtml(item.id)}">查看上报</button>`
                          : ""
                      }
                      ${
                        item.status === "unread"
                          ? `<button class="link-btn" data-action="read-notification" data-id="${escapeHtml(item.id)}">标为已读</button>`
                          : statusPill("已读", "green")
                      }
                      </div>
                    </article>
                  `,
                )
                .join("")
            : '<div class="empty-state">当前没有通知</div>'
        }
      </div>
      <div class="modal-foot"><button class="ghost-btn" type="button" data-modal-close>关闭</button></div>
    `,
    { width: "760px" },
  );
}

async function openAuditLogsModal() {
  const logs = await api.getAuditLogs(200);
  openModal(
    `
      <div class="modal-head">
        <h3>系统审计日志与数据库备份</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="audit-toolbar">
          <div class="search-box"><span>⌕</span><input id="audit-search" placeholder="搜索人员、动作或对象编号" /></div>
          <button class="primary-btn" data-action="create-backup">立即备份数据库</button>
        </div>
        <div class="audit-log-list">
          ${
            logs.length
              ? logs
                  .map(
                    (item) => `
                      <article class="audit-log-item" data-audit-search="${escapeHtml(
                        `${item.userName || ""} ${item.action} ${item.resourceId || ""} ${item.role || ""}`,
                      )}">
                        <div>
                          <strong>${escapeHtml(item.action)}</strong>
                          <p>${escapeHtml(item.userName || "系统")} · ${escapeHtml(item.role || "—")} · ${escapeHtml(item.resourceType)} ${escapeHtml(item.resourceId || "")}</p>
                        </div>
                        <span>${escapeHtml(formatDateTime(item.createdAt))}</span>
                      </article>
                    `,
                  )
                  .join("")
              : '<div class="empty-state">暂无审计记录</div>'
          }
        </div>
      </div>
      <div class="modal-foot"><button class="ghost-btn" type="button" data-modal-close>关闭</button></div>
    `,
    {
      width: "980px",
      modalClass: "leader-detail-modal",
      onMount(root) {
        root.querySelector("#audit-search")?.addEventListener("input", (event) => {
          const keyword = event.currentTarget.value.trim().toLowerCase();
          root.querySelectorAll(".audit-log-item").forEach((item) => {
            item.classList.toggle(
              "hidden",
              keyword && !item.dataset.auditSearch.toLowerCase().includes(keyword),
            );
          });
        });
      },
    },
  );
}

function exportDateLabel() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function normalizeExportEventName(value, fallback) {
  return String(value || "")
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 80) || fallback;
}

function startBrowserDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.rel = "noopener";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function setExportError(root, message = "") {
  const line = root.querySelector("#export-error");
  if (!line) return;
  line.hidden = !message;
  line.textContent = message;
}

function openExportModal(kind) {
  const isLeaderReport = kind === "leader-daily";
  const title = isLeaderReport ? "导出治理日报" : "导出执行记录";
  const defaultEventName = isLeaderReport ? "治理日报" : "执行记录";
  const defaultFileName = `${exportDateLabel()}-${defaultEventName}.xls`;

  openModal(
    `
      <div class="modal-head">
        <h3>${title}</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="export-form">
        <div class="modal-body">
          <div class="form-grid">
            <div class="page-note">
              文件将以 Excel 工作簿格式生成。点击保存后会打开系统文件保存窗口，可自行选择任意本地位置。
              若当前浏览器不支持系统保存窗口，将使用浏览器下载并由浏览器询问或按默认下载目录保存。
            </div>
            <label>事件名称
              <input name="eventName" value="${escapeHtml(defaultEventName)}" maxlength="80" placeholder="例如：暴雨排水口复核" required />
            </label>
            <div class="export-file-preview">将保存为 <strong id="export-file-name">${escapeHtml(defaultFileName)}</strong></div>
            <div class="form-help">字体：微软雅黑；标题 16 磅加粗，表头 11 磅加粗，正文 11 磅。</div>
            <p class="form-error" id="export-error" role="alert" hidden></p>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">选择位置并保存</button>
        </div>
      </form>
    `,
    {
      width: "680px",
      onMount(root, close) {
        const form = root.querySelector("#export-form");
        const eventInput = form.elements.eventName;
        const preview = form.querySelector("#export-file-name");
        const syncPreview = () => {
          const eventName = normalizeExportEventName(eventInput.value, defaultEventName);
          preview.textContent = `${exportDateLabel()}-${eventName}.xls`;
        };
        eventInput.addEventListener("input", syncPreview);
        root.querySelector("#export-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const submitButton = form.querySelector('[type="submit"]');
          const eventName = normalizeExportEventName(eventInput.value, defaultEventName);
          eventInput.value = eventName;
          syncPreview();
          setExportError(root);
          let fileHandle = null;
          if (typeof window.showSaveFilePicker === "function") {
            try {
              fileHandle = await window.showSaveFilePicker({
                suggestedName: `${exportDateLabel()}-${eventName}.xls`,
                types: [{
                  description: "Excel 工作簿",
                  accept: { "application/vnd.ms-excel": [".xls"] },
                }],
              });
            } catch (error) {
              if (error?.name === "AbortError") {
                toast("已取消导出，未生成文件", "info");
                return;
              }
              setExportError(root, `无法打开保存窗口：${error.message}`);
              return;
            }
          }
          submitButton.disabled = true;
          submitButton.textContent = "正在生成 Excel…";
          try {
            const exported = isLeaderReport
              ? await api.exportLeaderDaily({ eventName })
              : await api.exportSorties({ eventName });
            if (fileHandle) {
              const writable = await fileHandle.createWritable();
              await writable.write(exported.blob);
              await writable.close();
              close();
              toast(`Excel 已保存：${fileHandle.name || exported.fileName}`, "success");
            } else {
              startBrowserDownload(exported.blob, exported.fileName);
              close();
              toast(`Excel 下载已开始：${exported.fileName}`, "success");
            }
          } catch (error) {
            setExportError(root, `导出失败：${error.message}`);
          } finally {
            submitButton.disabled = false;
            submitButton.textContent = "选择位置并保存";
          }
        });
      },
    },
  );
}

async function openRiskModal(id) {
  const data = RISKS.find((item) => item.id === id);
  if (!data) {
    toast("未找到该风险事项", "error");
    return;
  }
  const evidence = await api.getEvidence({ eventId: id });
  openModal(
    `
      <div class="modal-head">
        <h3>风险事项详情与图片证明</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(data.priority, true)}
            ${statusPill(data.status, "blue")}
          </div>
          <h3>${escapeHtml(data.title)}</h3>
          <p>${escapeHtml(data.id)} · ${escapeHtml(data.category)} · ${escapeHtml(data.region)}</p>
        </div>
        <div class="risk-detail-grid">
          <div class="risk-evidence-panel">
            ${evidenceCollectionMarkup(evidence, "该风险事项尚未上传原始航拍图片")}
            <div class="evidence-caption">图片、外部告警与识别结果共同构成事件证据链</div>
          </div>
          <div class="risk-detail-side">
            <div class="detail-list">
              <div class="detail-row"><span>责任部门</span><b>${escapeHtml(data.department)}</b></div>
              <div class="detail-row"><span>当前状态</span><b>${statusPill(data.status, "blue")}</b></div>
              <div class="detail-row"><span>剩余时限</span><b>${escapeHtml(data.deadline)}</b></div>
              <div class="detail-row"><span>首次发现</span><b>${escapeHtml(data.time)}</b></div>
              <div class="detail-row"><span>坐标精度</span><b>GNSS 提示位置，需人工复核</b></div>
            </div>
            <div class="modal-subhead">处置时间线</div>
            <div class="timeline">
              <div class="timeline-item"><b>${escapeHtml(data.time)} 首次发现</b>航拍图片与业务规则触发疑似事件</div>
              <div class="timeline-item"><b>人工复核完成</b>受理部门确认事件并保留原始图片</div>
              <div class="timeline-item"><b>当前环节</b>${escapeHtml(data.status)} · 责任部门 ${escapeHtml(data.department)}</div>
            </div>
          </div>
        </div>
        <div class="page-note">总监督部门可执行催办、升级和跨部门协调，但不会直接修改航线、ROI 或飞手参数。</div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
        <button class="primary-btn" type="button" data-action="escalate-risk" data-id="${escapeHtml(id)}">发起催办</button>
      </div>
    `,
    { width: "980px", modalClass: "leader-detail-modal" },
  );
}

async function openApprovalModal(id) {
  const data = APPROVALS.find((item) => item.id === id);
  if (!data) {
    toast("未找到该审批事项", "error");
    return;
  }
  let workOrder = null;
  let originalEvidence = [];
  let rectificationEvidence = [];
  if (data.workOrderId) {
    workOrder = await api.getWorkOrder(data.workOrderId);
    [originalEvidence, rectificationEvidence] = await Promise.all([
      workOrder.eventId
        ? api.getEvidence({ eventId: workOrder.eventId })
        : Promise.resolve([]),
      api.getEvidence({ workOrderId: data.workOrderId }),
    ]);
  }

  openModal(
    `
      <div class="modal-head">
        <h3>重大事项审批详情</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(data.priority, true)}
            ${statusPill(data.type, "blue")}
          </div>
          <h3>${escapeHtml(data.title)}</h3>
          <p>${escapeHtml(data.id)} · ${escapeHtml(data.requester)} · ${escapeHtml(formatDateTime(data.time))}</p>
        </div>
        <div class="compare-grid approval-compare">
          <section class="compare-card">
            <div class="compare-head"><span>整改前 / 第一次采集</span><span class="status-pill status-orange">原始证据</span></div>
            <div class="approval-evidence-panel">${evidenceCollectionMarkup(
              originalEvidence,
              "原始航拍证据尚未上传到本系统",
            )}</div>
          </section>
          <section class="compare-card">
            <div class="compare-head"><span>整改后 / 第二次采集</span><span class="status-pill status-green">待审批</span></div>
            <div class="approval-evidence-panel">${evidenceCollectionMarkup(
              rectificationEvidence,
              "该审批尚未关联整改证据",
            )}</div>
          </section>
        </div>
        <div class="approval-detail-grid">
          <div class="detail-list">
            <div class="detail-row"><span>审批类型</span><b>${escapeHtml(data.type)}</b></div>
            <div class="detail-row"><span>申请说明</span><b>${escapeHtml(data.desc)}</b></div>
            <div class="detail-row"><span>申请人员</span><b>${escapeHtml(data.requester)}</b></div>
            <div class="detail-row"><span>发起时间</span><b>${escapeHtml(formatDateTime(data.time))}</b></div>
            <div class="detail-row"><span>关联证据</span><b>${originalEvidence.length + rectificationEvidence.length} 个文件 · ${escapeHtml(data.workOrderId || "未关联工单")}</b></div>
          </div>
          <div>
            <div class="modal-subhead">审批时间线</div>
            <div class="timeline">
              <div class="timeline-item"><b>受理部门提交审批</b>附问题图片、整改图片和处置说明</div>
              <div class="timeline-item"><b>系统完整性检查</b>前后视角可比较，证据链完整</div>
              <div class="timeline-item"><b>等待总监督部门决策</b>可选择批准或退回补充材料</div>
            </div>
          </div>
        </div>
        <label class="approval-comment">审批意见
          <textarea id="approval-comment" placeholder="填写批准或退回说明"></textarea>
        </label>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>取消</button>
        <button class="danger-btn" type="button" data-action="reject-approval" data-id="${escapeHtml(id)}">退回补充</button>
        <button class="primary-btn" type="button" data-action="approve" data-id="${escapeHtml(id)}">批准通过</button>
      </div>
    `,
    { width: "1040px", modalClass: "leader-detail-modal" },
  );
}

function openRoiCreateModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>新增巡检 ROI</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="roi-create-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>ROI 名称<input name="name" maxlength="80" required placeholder="例如：西门排水口" /></label>
            <div class="form-grid two">
              <label>所属区域<input name="region" maxlength="80" required placeholder="例如：西门片区" /></label>
              <label>风险等级
                <select name="priority">
                  <option value="S0">S0 高风险紧急</option>
                  <option value="S1">S1 较高优先级</option>
                  <option value="S2">S2 计划性维护</option>
                  <option value="S3">S3 常态化治理</option>
                </select>
              </label>
            </div>
            <div class="form-grid two">
              <label>ROI 类型
                <select name="type"><option>面状 ROI</option><option>点状 ROI</option><option>线状 ROI</option></select>
              </label>
              <label>问题类别<input name="category" maxlength="50" placeholder="例如：排水与积水" /></label>
            </div>
            <label>巡检要求<textarea name="requirement" maxlength="500" required placeholder="检查内容、拍摄对象和判定要求"></textarea></label>
            <label>规则说明<input name="rule" maxlength="200" placeholder="例如：暴雨预警触发 / 每周巡检" /></label>
            <fieldset class="roi-draw-field">
              <legend>ROI 范围</legend>
              <p class="citizen-muted">在地图上依次点击至少 3 个点完成圈选，或导入 GeoJSON 面数据。</p>
              <label class="secondary-btn file-button">导入 GeoJSON<input id="roi-file" type="file" accept=".geojson,.json,application/geo+json,application/json" /></label>
              <div class="roi-draw-map" id="roi-draw-map">
                <div class="map-grid-surface"></div>
                <svg class="roi-draw-overlay" viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
              </div>
              <span class="roi-draw-status" data-roi-draw-status>尚未圈选</span>
            </fieldset>
            <p class="form-error" data-roi-error hidden></p>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">保存 ROI</button>
        </div>
      </form>
    `,
    {
      width: "760px",
      onMount(root, close) {
        const map = root.querySelector("#roi-draw-map");
        const overlay = root.querySelector(".roi-draw-overlay");
        const status = root.querySelector("[data-roi-draw-status]");
        let points = [];
        let geometry = null;
        const paint = () => {
          overlay.innerHTML = points.length
            ? `<polygon points="${points.map(([x, y]) => `${x},${y}`).join(" ")}"></polygon>${points
                .map(([x, y], index) => `<circle cx="${x}" cy="${y}" r="1.8"><title>点 ${index + 1}</title></circle>`)
                .join("")}`
            : "";
          status.textContent = points.length
            ? `已圈选 ${points.length} 个点`
            : geometry
              ? "已导入面数据"
              : "尚未圈选";
        };
        map.addEventListener("click", (event) => {
          const rect = map.getBoundingClientRect();
          points.push([
            Number((((event.clientX - rect.left) / rect.width) * 100).toFixed(2)),
            Number((((event.clientY - rect.top) / rect.height) * 100).toFixed(2)),
          ]);
          geometry = null;
          paint();
        });
        root.querySelector("#roi-file").addEventListener("change", async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          try {
            const payload = JSON.parse(await file.text());
            const candidate = payload.type === "FeatureCollection"
              ? payload.features?.find((item) => ["Polygon", "MultiPolygon"].includes(item.geometry?.type))?.geometry
              : payload.type === "Feature"
                ? payload.geometry
                : payload;
            if (!candidate || !["Polygon", "MultiPolygon"].includes(candidate.type)) {
              throw new Error("文件未包含 Polygon 或 MultiPolygon 面数据");
            }
            geometry = candidate;
            points = [];
            root.querySelector("[data-roi-error]").hidden = true;
            paint();
          } catch (error) {
            root.querySelector("[data-roi-error]").hidden = false;
            root.querySelector("[data-roi-error]").textContent = error.message;
          }
        });
        root.querySelector("#roi-create-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const error = root.querySelector("[data-roi-error]");
          error.hidden = true;
          if (!geometry && points.length < 3) {
            error.hidden = false;
            error.textContent = "请至少圈选 3 个点，或导入 ROI 面数据";
            return;
          }
          const selectedGeometry = geometry || {
            type: "Polygon",
            coordinates: [[...points, points[0]].map(([x, y]) => [x, y])],
          };
          try {
            await api.createRoi({
              name: form.elements.name.value.trim(),
              type: form.elements.type.value,
              category: form.elements.category.value.trim() || "综合巡检",
              priority: form.elements.priority.value,
              region: form.elements.region.value.trim(),
              requirement: form.elements.requirement.value.trim(),
              rule: form.elements.rule.value.trim() || "按巡检规则执行",
              geometry: selectedGeometry,
            });
            close();
            toast("ROI 已创建并保存范围", "success");
            await render();
          } catch (submitError) {
            error.hidden = false;
            error.textContent = submitError.message;
          }
        });
      },
    },
  );
}

function openOpsStatModal(index) {
  const stat = OPS_STATS[index];
  if (!stat) return;
  const configs = [
    {
      title: "待规划巡检任务",
      items: TASKS.filter((task) =>
        ["待下发", "待审批", "待飞手规划"].includes(task.status),
      ),
      empty: "暂无待规划巡检任务。",
      render: (task) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(task.priority)}<strong>${escapeHtml(task.title)}</strong><span>${escapeHtml(task.id)} · ${escapeHtml(task.region)} · ${task.rois} 个 ROI</span></div>
        <div>${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}<span>${escapeHtml(task.owner)}</span></div>
      </article>`,
    },
    {
      title: "待复核事件",
      items: EVENTS.filter((event) => event.status.includes("复核") || event.status.includes("复检")),
      empty: "暂无待复核事件。",
      render: (event) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(event.priority)}<strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.id)} · ${escapeHtml(event.region)}</span></div>
        <div>${statusPill(event.status, "orange")}<span>${escapeHtml(event.source)}</span></div>
      </article>`,
    },
    {
      title: "待派单问题",
      items: EVENTS.filter((event) => ["待部门整改", "待派单", "待复核确认"].includes(event.status)),
      empty: "暂无待派单问题。",
      render: (event) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(event.priority)}<strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.category)} · ${escapeHtml(event.region)}</span></div>
        <div>${statusPill(event.status, "orange")}<span>${escapeHtml(event.department || "责任部门待确认")}</span></div>
      </article>`,
    },
    {
      title: "待整改验收",
      items: WORK_ORDERS.filter((order) => order.column === "review"),
      empty: "暂无待整改验收工单。",
      render: (order) => `<article class="ops-stat-detail-row">
        <div>${priorityBadge(order.priority)}<strong>${escapeHtml(order.title)}</strong><span>${escapeHtml(order.id)} · ${escapeHtml(order.department)}</span></div>
        <div>${slaText(order.deadline, order.deadlineTone, order.deadlineAt)}<span>${escapeHtml(order.owner)}</span></div>
      </article>`,
    },
  ];
  const config = configs[index];
  if (!config) return;
  openModal(
    `
      <div class="modal-head"><h3>${escapeHtml(config.title)}</h3><button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button></div>
      <div class="modal-body">
        <div class="ops-stat-modal-summary">${escapeHtml(stat.label)} · ${escapeHtml(String(stat.value))} ${escapeHtml(stat.unit || "")}</div>
        ${config.items.length ? config.items.map(config.render).join("") : `<div class="empty-state">${escapeHtml(config.empty)}</div>`}
      </div>
      <div class="modal-foot"><button class="secondary-btn" type="button" data-modal-close>关闭</button></div>
    `,
    { width: "760px" },
  );
}

function eventForTask(taskId) {
  return EVENTS.find((event) => event.taskId === taskId) || null;
}

function focusDashboardEvent(eventId) {
  const pin = document.querySelector(`[data-map-event="${CSS.escape(eventId)}"]`);
  document.querySelectorAll(".map-event-pin.active").forEach((item) => item.classList.remove("active"));
  const mapCard = document.querySelector(".ops-dashboard-grid .map-card");
  if (!pin || !mapCard) return;
  pin.classList.add("active");
  mapCard.classList.add("map-focus-active");
  mapCard.style.setProperty("--map-focus-x", pin.style.left || "50%");
  mapCard.style.setProperty("--map-focus-y", pin.style.top || "50%");
}

function openDispatchedTaskDetail(taskId, eventId = "") {
  const explicitEvent = EVENTS.find((item) => item.id === eventId);
  const resolvedTaskId = taskId || explicitEvent?.taskId || "";
  const task = TASKS.find((item) => item.id === resolvedTaskId);
  const event =
    explicitEvent ||
    eventForTask(resolvedTaskId) ||
    EVENTS.find((item) => item.title === task?.title);
  if (!task && !event) {
    toast("未找到对应的已派任务或预警事件", "error");
    return;
  }
  if (event?.id) focusDashboardEvent(event.id);
  const title = task?.title || event?.title || "已派任务详情";
  const id = task?.id || event?.id || "";
  const priority = task?.priority || event?.priority || "S3";
  const status = task?.status || event?.status || "状态待确认";
  const region = task?.region || event?.region || "区域待确认";
  const owner = task?.owner || event?.department || "待分配";
  const taskIsRecheck = task?.type === "飞机复检";
  openModal(
    `
      <div class="modal-head"><h3>${escapeHtml(title)}</h3><button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button></div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(priority, true)}${statusPill(status, "blue")}
            ${task ? `<span class="task-tag-chip ${taskIsRecheck ? "recheck" : "inspection"}">${taskIsRecheck ? "复检" : "巡检"}标签</span>` : ""}
          </div>
          <p>${escapeHtml(id)} · ${escapeHtml(region)}</p>
        </div>
        <div class="detail-list">
          <div class="detail-row"><span>当前负责人</span><b>${escapeHtml(owner)}</b></div>
          <div class="detail-row"><span>任务区域</span><b>${escapeHtml(region)}</b></div>
          ${task?.deadline ? `<div class="detail-row detail-row-deadline"><span>处置期限</span><b>${slaText(task.deadline, task.deadlineTone, task.deadlineAt)}</b></div>` : ""}
          ${event?.time ? `<div class="detail-row"><span>最初预警时间</span><b>${escapeHtml(formatWarningTime(event))}</b></div>` : ""}
          ${task?.requirement ? `<div class="detail-row"><span>执行要求</span><b>${escapeHtml(task.requirement)}</b></div>` : ""}
        </div>
      </div>
      <div class="modal-foot">
        <button class="secondary-btn" type="button" data-modal-close>关闭</button>
        ${event?.id ? `<button class="primary-btn" type="button" data-action="urge-dispatched-task" data-event-id="${escapeHtml(event.id)}" data-task-id="${escapeHtml(task?.id || "")}">催促</button>` : '<button class="primary-btn" type="button" disabled>暂无可催促对象</button>'}
      </div>
    `,
    { width: "720px" },
  );
}

function openTaskModal() {
  const leaderEmergency = session?.user?.role === "leader";
  openModal(
    `
      <div class="modal-head">
        <h3>${leaderEmergency ? "下达紧急任务" : "创建 ROI 巡检任务"}</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="task-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>任务名称<input name="title" placeholder="例如：暴雨预警排水口核验" required /></label>
            ${leaderEmergency ? `
              <div class="emergency-modal-banner">
                <strong>S0 紧急通道</strong>
                <span>提交后直接进入受理部门置顶队列，优先审理和派遣。</span>
              </div>
            ` : `
              <div class="form-grid two">
                <label>风险等级
                  <select name="priority">
                    <option value="S0">S0 高风险紧急</option>
                    <option value="S1">S1 较高优先级</option>
                    <option value="S2">S2 计划性维护</option>
                    <option value="S3">S3 常态化治理</option>
                  </select>
                </label>
                <label>任务来源
                  <select name="type">
                    <option>周期任务</option>
                    <option>告警触发</option>
                    <option>外部告警</option>
                    <option>人工补录</option>
                  </select>
                </label>
              </div>
              <fieldset class="roi-select-grid">
                <legend>选择任务 ROI <span data-roi-selection-count>已选 ${ROI_ITEMS.length} 个</span></legend>
                ${ROI_ITEMS.map(
                  (roi) => `
                    <label>
                      <input type="checkbox" name="roiIds" value="${escapeHtml(roi.id)}" checked />
                      <span><strong>${escapeHtml(roi.name)}</strong><small>${escapeHtml(roi.id)} · ${escapeHtml(roi.region)}</small></span>
                    </label>
                  `,
                ).join("")}
              </fieldset>
            `}
            <label>${leaderEmergency ? "任务位置" : "巡检区域"}
              <input name="region" placeholder="${leaderEmergency ? "例如：东环路下穿通道" : "例如：东门片区"}" required />
            </label>
            ${deadlinePickerMarkup()}
            <label>${leaderEmergency ? "处置要求" : "拍摄要求"}
              <textarea name="requirement" placeholder="${leaderEmergency ? "说明紧急处置目标、协同要求和反馈时限" : "只描述业务目标和证据要求，不填写航点"}" ${leaderEmergency ? "required" : ""}></textarea>
            </label>
            <div class="page-note">${leaderEmergency
              ? "紧急任务以 S0 直接进入受理部门；受理通过后由派遣部门快速联系整改，复检由受理部门直接联系飞手。"
              : "任务创建后先进入“待下发”；在任务列表中下发到现场执行组后，由飞手接单并独立设计航线。"}</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">${leaderEmergency ? "确认下达紧急任务" : "创建待下发任务"}</button>
        </div>
      </form>
    `,
    {
      width: "620px",
      modalClass: leaderEmergency ? "emergency-task-modal" : "",
      onMount(root, close) {
        const syncRoiCount = () => {
          const count = root.querySelectorAll('input[name="roiIds"]:checked').length;
          const output = root.querySelector("[data-roi-selection-count]");
          if (output) output.textContent = `已选 ${count} 个`;
        };
        root.querySelectorAll('input[name="roiIds"]').forEach((input) => {
          input.addEventListener("change", syncRoiCount);
        });
        root.querySelector("#task-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const roiIds = [...form.querySelectorAll('input[name="roiIds"]:checked')].map((input) => input.value);
          if (!leaderEmergency && !roiIds.length) {
            toast("请至少选择一个任务 ROI", "error");
            return;
          }
          try {
            const deadline = readDeadline(form);
            const priority = leaderEmergency ? "S0" : form.elements.priority.value;
            await api.createTask({
              title: form.elements.title.value.trim(),
              priority,
              type: leaderEmergency ? "紧急任务" : form.elements.type.value,
              source: leaderEmergency
                ? "总监督部门紧急下达"
                : `${form.elements.type.value} · ${session?.user?.role === "dispatch" ? "派遣部门定期巡检" : "受理部门创建"}`,
              region: form.elements.region.value.trim(),
              rois: leaderEmergency ? 0 : roiIds.length,
              roiIds: leaderEmergency ? [] : roiIds,
              status: leaderEmergency ? "待受理" : "待下发",
              statusTone: leaderEmergency ? "red" : "gray",
              deadline: deadline.deadline,
              deadlineAt: deadline.deadlineAt,
              deadlineTone: priority === "S0" ? "danger" : "warning",
              requirement: form.elements.requirement.value.trim()
                || (leaderEmergency ? "立即核查并按 S0 优先处置" : "按 ROI 业务要求完成证据采集"),
              owner: leaderEmergency ? "受理部门" : "待分配",
            });
            close();
            toast(leaderEmergency
              ? "紧急任务已下达，已进入受理部门置顶队列"
              : "任务已创建，等待下发到现场执行组", "success");
            render();
          } catch (error) {
            toast(error.message, "error");
          }
        });
      },
    },
  );
}

async function openEventModal(eventId) {
  const event = EVENTS.find((item) => item.id === eventId);
  const evidence = await api.getEvidence({ eventId });
  const reviewable = ["待复核", "待复检", "待复核确认"].includes(event?.status);
  openModal(
    `
      <div class="modal-head">
        <h3>事件复核详情</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <div class="modal-body">
        <div class="form-grid">
          <div class="event-side-top">
            ${priorityBadge(event?.priority || "S1")}
            ${statusPill(event?.status || "待复核", "orange")}
          </div>
          <h3 class="event-review-title">${escapeHtml(event?.title || "疑似事件")}</h3>
          <div class="detail-list">
            <div class="detail-row"><span>来源</span><b>${escapeHtml(event?.source || "视觉识别")}</b></div>
            <div class="detail-row"><span>置信度</span><b>${escapeHtml(event?.confidence || "待识别")}</b></div>
            <div class="detail-row"><span>AI / 人工分类</span><b>${escapeHtml(event?.category || "待识别")}</b></div>
            <div class="detail-row"><span>坐标</span><b>${escapeHtml(event?.coordinates || "待定位")}</b></div>
            <div class="detail-row"><span>处理建议</span><b>人工确认后再转入派遣</b></div>
          </div>
          ${reviewable ? `<label>人工修正分类结果（可选，后续回传 YOLO 模型训练接口）
            <input id="event-review-category" maxlength="80" value="${escapeHtml(event?.category || "")}" placeholder="例如：消防通道 / 排水防涝 / 道路破损" />
          </label>` : ""}
          <div class="modal-subhead">事件原始证据</div>
          ${evidenceCollectionMarkup(evidence, "该事件尚无已上传的原始照片或视频")}
          <div class="page-note">模型输出只代表“疑似事件”，确认、升级或驳回均需保留人工操作记录。YOLO 模型尚未接入时，报告以“待识别”状态进入人工审理。</div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
        ${reviewable ? `
          <button class="danger-btn" type="button" data-action="reject-event" data-id="${escapeHtml(eventId)}">不合格 · 驳回</button>
          <button class="ghost-btn" type="button" data-action="doubt-event" data-id="${escapeHtml(eventId)}">存疑 · 退飞手复检</button>
          <button class="primary-btn" type="button" data-action="confirm-event" data-id="${escapeHtml(eventId)}">可信 · 转派遣</button>
        ` : `<span class="card-extra">该报告已审理或已完成复检，当前状态：${escapeHtml(event?.status || "—")}</span>`}
      </div>
    `,
    { width: "820px", modalClass: "event-review-modal" },
  );
}

function openRectificationModal() {
  const workOrder = WORK_ORDERS.find((item) => item.id === activeRectificationWorkOrderId);
  if (!workOrder) {
    toast("请先选择需要反馈的整改任务", "info");
    return;
  }
  if (!["todo", "doing"].includes(workOrder.column)) {
    toast("当前工单已提交或已关闭，请查看处理进度。", "info");
    return;
  }
  const workOrderId = workOrder.id;
  openModal(
    `
      <div class="modal-head">
        <h3>上传整改视频</h3>
        <button class="icon-btn" type="button" data-modal-close>×</button>
      </div>
      <form id="rectification-form">
        <div class="modal-body">
          <div class="form-grid">
            <div class="event-side-top">
              ${priorityBadge(workOrder.priority || "S2")}
              ${statusPill(workOrder.status, "orange")}
              <span class="mission-tag">${escapeHtml(workOrder.id)}</span>
            </div>
            <div class="page-note">
              <strong>${escapeHtml(workOrder.title)}</strong><br />
              责任部门：${escapeHtml(workOrder.department || "本部门")} · 整改人员统一上传
            </div>
            <label>整改后现场视频
              <input name="videos" type="file" accept="video/*" multiple required />
            </label>
            <div class="form-help">可选择一段或多段整改后现场视频；上传前请核对文件，确认后点击“上传至受理”。</div>
            <label>整改说明（可选）
              <textarea name="note" maxlength="500" rows="3" placeholder="留空将自动填写“已完成现场整改并上传整改视频”"></textarea>
            </label>
            <div class="page-note">点击“上传至受理”后，整改视频统一回传受理部门审理。受理判定合格后由派遣部门结项；只有证据存疑时，才由受理部门直接联系飞手复检，不是所有整改都需要复检。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit" data-rectification-submit>上传至受理</button>
        </div>
      </form>
    `,
    {
      width: "680px",
      onMount(root, close) {
        const form = root.querySelector("#rectification-form");
        const submitButton = root.querySelector("[data-rectification-submit]");
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          const files = [...(form.elements.videos.files || [])];
          if (!files.length) {
            toast("请先选择整改后的现场视频", "error");
            return;
          }
          const note = form.elements.note.value.trim() || "已完成现场整改并上传整改视频";
          if (submitButton) {
            submitButton.disabled = true;
            submitButton.textContent = "正在上传至受理…";
          }
          try {
            const capturedLocation = await readCurrentLocation();
            await api.submitRectification({
              workOrderId,
              note,
              files,
              capturedLocation,
            });
            close();
            toast("整改视频已上传至受理部门", "success");
            await render();
          } catch (error) {
            toast(error.message || "整改视频上传失败，请稍后重试", "error");
            if (submitButton) {
              submitButton.disabled = false;
              submitButton.textContent = "上传至受理";
            }
          }
        });
      },
    },
  );
}

function openTaskUploadModal(taskId) {
  const task = FLIGHT_TASKS.find((item) => item.id === taskId);
  if (!task) {
    toast("未找到对应的飞行任务", "error");
    return;
  }
  const isRecheck =
    task.taskType === "recheck" ||
    /复检/.test(`${task.kind || ""}${task.uploadLabel || ""}${task.title || ""}`);
  const taskTag = task.taskTag || (isRecheck ? "复检" : "巡检");
  openModal(
    `
      <div class="modal-head">
        <h3>${isRecheck ? "打包上传复检影像" : "打包上传巡检影像"}</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="task-upload-form">
        <div class="modal-body">
          <div class="form-grid">
            <div class="event-side-top">
              ${priorityBadge(task.priority || "S2")}
              <span class="task-tag-chip ${isRecheck ? "recheck" : "inspection"}">${escapeHtml(taskTag)}标签</span>
              <span class="mission-tag">${escapeHtml(task.id)}</span>
            </div>
            <div class="page-note">
              <strong>${escapeHtml(task.title)}</strong><br />
              本任务标签为“<b>${escapeHtml(taskTag)}任务</b>”。请先添加并检查全部影像，点击弹窗底部“确认打包上传”后才会一次性打包回传受理部门，确认前不会上传任何文件。
            </div>
            <div class="upload-package-box">
              <label>添加现场影像（照片或视频，可多选，也可分批添加）
                <input id="task-upload-input" name="files" type="file" accept="image/*,video/*" multiple />
              </label>
              <div class="form-help">添加后可在此检查文件名称和大小，拍错或选错的文件可随时移除；确认打包上传前不会上传。</div>
              <div class="upload-staging" id="task-upload-staging" aria-live="polite"></div>
            </div>
            <label>回传说明（可选）
              <textarea name="note" maxlength="500" rows="3" placeholder="${isRecheck ? "填写复检拍摄位置、角度或补充说明" : "填写拍摄区域、覆盖点位或补充说明"}"></textarea>
            </label>
            <div class="form-help">系统会按本任务标签（${escapeHtml(taskTag)}）打包归档并上传给受理部门；当前无人机飞控与 YOLO 模型尚未接入，仅保留识别任务接口，不伪造识别结果。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit" data-task-upload-submit disabled>确认打包上传</button>
        </div>
      </form>
    `,
    {
      width: "720px",
      onMount(root, close) {
        const form = root.querySelector("#task-upload-form");
        if (!form) return;
        const input = root.querySelector("#task-upload-input");
        const staging = root.querySelector("#task-upload-staging");
        const submitButton = root.querySelector("[data-task-upload-submit]");
        let queuedFiles = [];
        let uploading = false;
        const revokeAll = () => {
          queuedFiles.forEach((entry) => {
            if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
          });
        };
        const renderStaging = () => {
          if (!queuedFiles.length) {
            staging.innerHTML =
              '<div class="empty-state upload-staging-empty">尚未添加影像。可点击上方选择多张照片或视频，确认前可逐个移除。</div>';
          } else {
            staging.innerHTML = queuedFiles
              .map((entry, index) => {
                const { file, previewUrl } = entry;
                const isImage = String(file.type || "").startsWith("image/");
                const isVideo = String(file.type || "").startsWith("video/");
                return `
                  <article class="upload-staging-item">
                    <div class="upload-staging-thumb">
                      ${isImage && previewUrl
                        ? `<img src="${previewUrl}" alt="${escapeHtml(file.name)}" />`
                        : `<span>${isVideo ? "视频" : isImage ? "照片" : "文件"}</span>`}
                    </div>
                    <div class="upload-staging-copy">
                      <strong>${escapeHtml(file.name)}</strong>
                      <span>${isImage ? "照片" : isVideo ? "视频" : "文件"} · ${formatBytes(file.size)} · 待打包</span>
                    </div>
                    <button type="button" class="link-btn upload-staging-remove" data-remove-upload-file="${index}">移除</button>
                  </article>
                `;
              })
              .join("");
          }
          if (submitButton) {
            submitButton.disabled = uploading || !queuedFiles.length;
            submitButton.textContent = uploading
              ? "正在打包上传…"
              : queuedFiles.length
                ? `确认打包上传（${queuedFiles.length} 个文件）`
                : "确认打包上传";
          }
        };
        renderStaging();
        input?.addEventListener("change", () => {
          const picked = [...(input.files || [])];
          input.value = "";
          picked.forEach((file) => {
            const previewUrl =
              String(file.type || "").startsWith("image/") ? URL.createObjectURL(file) : "";
            queuedFiles.push({ file, previewUrl });
          });
          renderStaging();
        });
        staging?.addEventListener("click", (event) => {
          const removeButton = event.target.closest("[data-remove-upload-file]");
          if (!removeButton) return;
          const index = Number(removeButton.dataset.removeUploadFile);
          if (!Number.isInteger(index) || index < 0 || index >= queuedFiles.length) return;
          const [removed] = queuedFiles.splice(index, 1);
          if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
          renderStaging();
        });
        root.querySelectorAll("[data-modal-close]").forEach((button) => {
          button.addEventListener("click", revokeAll);
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (uploading) return;
          if (!queuedFiles.length) {
            toast("请先添加需要打包上传的影像文件", "error");
            return;
          }
          uploading = true;
          renderStaging();
          try {
            const capturedLocation = await readCurrentLocation();
            await api.submitTaskPackage(task.id, {
              note: form.elements.note.value.trim(),
              files: queuedFiles.map((entry) => entry.file),
              capturedLocation,
              taskTag,
            });
            revokeAll();
            close();
            toast(`${taskTag}影像包已打包上传并回传受理部门`, "success");
            await render();
          } catch (error) {
            uploading = false;
            renderStaging();
            toast(error.message || "影像打包回传失败", "error");
          }
        });
      },
    },
  );
}

async function readCurrentLocation() {
  if (!navigator.geolocation) return null;
  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => resolve(null), 2500);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        window.clearTimeout(timeout);
        resolve({
          longitude: position.coords.longitude,
          latitude: position.coords.latitude,
          accuracy: position.coords.accuracy,
        });
      },
      () => {
        window.clearTimeout(timeout);
        resolve(null);
      },
      {
        enableHighAccuracy: true,
        timeout: 2200,
        maximumAge: 0,
      },
    );
  });
}

async function reviewEvent(id, decision) {
  try {
    const category = document.querySelector("#event-review-category")?.value.trim() || "";
    await api.reviewEvent(id, decision, "", category);
    document.querySelector("#modal-root").innerHTML = "";
    toast(
      decision === "confirm"
        ? "报告判定可信，已转交派遣部门"
        : decision === "doubt"
          ? "报告判定存疑，已退回飞手再次复检"
          : "报告判定不合格，已驳回归档",
      "success",
    );
    render();
  } catch (error) {
    toast(error.message, "error");
  }
}

function applyRiskFilters() {
  const form = document.querySelector("#risk-filter-form");
  if (!form) return;

  const keyword = document.querySelector("#risk-search-input")?.value.trim().toLowerCase() || "";
  const priority = document.querySelector("#risk-priority-filter")?.value || "";
  const department = document.querySelector("#risk-department-filter")?.value || "";
  const filtered = RISKS.filter((risk) => {
    const searchable = [risk.id, risk.title, risk.region, risk.category, risk.department]
      .join(" ")
      .toLowerCase();
    return (
      (!keyword || searchable.includes(keyword)) &&
      (!priority || risk.priority === priority) &&
      (!department || risk.department === department)
    );
  });

  const body = document.querySelector("#risk-table-body");
  if (body) {
    body.innerHTML = filtered.length
      ? riskRows(filtered)
      : '<tr><td colspan="7"><div class="empty-state">没有符合当前筛选条件的风险事项</div></td></tr>';
  }
  const count = document.querySelector("#risk-result-count");
  if (count) count.textContent = `共 ${filtered.length} 条，处置状态统一使用蓝色标识`;
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function collectGeoJsonPositions(value, positions = []) {
  if (!Array.isArray(value)) return positions;
  if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
    positions.push([value[0], value[1]]);
    return positions;
  }
  value.forEach((item) => collectGeoJsonPositions(item, positions));
  return positions;
}

function updateMapImportPreview(markup) {
  const preview = document.querySelector("#map-import-preview");
  if (preview) preview.innerHTML = markup;
}

async function previewMapFile(file = pendingMapFile) {
  if (!file) {
    toast("请先选择地图文件", "error");
    return;
  }

  pendingMapFile = file;
  const extension = file.name.split(".").pop()?.toLowerCase() || "";
  const nameInput = document.querySelector("#map-layer-name");
  if (nameInput && !nameInput.value.trim()) {
    nameInput.value = file.name.replace(/\.[^.]+$/, "");
  }

  updateMapImportPreview('<div class="map-import-loading">正在解析文件...</div>');

  try {
    if (extension === "geojson" || extension === "json") {
      const payload = JSON.parse(await file.text());
      const features =
        payload.type === "FeatureCollection"
          ? payload.features || []
          : payload.type === "Feature"
            ? [payload]
            : [];
      const positionLists = features.flatMap((feature) =>
        collectGeoJsonPositions(feature.geometry?.coordinates || []),
      );
      const bounds = positionLists.length
        ? [
            Math.min(...positionLists.map((item) => item[0])),
            Math.min(...positionLists.map((item) => item[1])),
            Math.max(...positionLists.map((item) => item[0])),
            Math.max(...positionLists.map((item) => item[1])),
          ]
        : null;
      pendingMapPreview = {
        featureSummary: `${features.length} 个 GeoJSON 要素`,
        details: bounds
          ? `范围：${bounds[0].toFixed(5)}, ${bounds[1].toFixed(5)} → ${bounds[2].toFixed(5)}, ${bounds[3].toFixed(5)}`
          : "未发现坐标范围",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>GeoJSON 解析成功</strong>
          <span>${escapeHtml(pendingMapPreview.featureSummary)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
          <span>文件：${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
        </div>
      `);
      return;
    }

    if (extension === "csv") {
      const rows = (await file.text())
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      pendingMapPreview = {
        featureSummary: `${Math.max(0, rows.length - 1)} 条坐标记录`,
        details: rows[0] ? `表头：${rows[0].replaceAll(",", " / ")}` : "未发现表头",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>CSV 解析成功</strong>
          <span>${escapeHtml(pendingMapPreview.featureSummary)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
          <span>导入后需要确认经纬度列和坐标系。</span>
        </div>
      `);
      return;
    }

    if (["png", "jpg", "jpeg"].includes(extension)) {
      const previewUrl = URL.createObjectURL(file);
      pendingMapPreview = {
        featureSummary: "栅格影像",
        details: "PNG/JPG 需要至少两个地面控制点后才能作为地理底图。",
      };
      updateMapImportPreview(`
        <div class="map-image-preview"><img src="${previewUrl}" alt="地图文件预览" /></div>
        <div class="map-preview-success">
          <strong>${escapeHtml(file.name)}</strong>
          <span>${formatFileSize(file.size)} · 需要地面控制点标定</span>
        </div>
      `);
      return;
    }

    if (extension === "tif" || extension === "tiff") {
      pendingMapPreview = {
        featureSummary: "GeoTIFF 正射影像",
        details: "正式接入后由后端读取地理参考、影像范围和缩略图。",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>GeoTIFF 文件已选择</strong>
          <span>${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
        </div>
      `);
      return;
    }

    if (extension === "zip") {
      pendingMapPreview = {
        featureSummary: "地图 ZIP 压缩包",
        details: "后端将检查完整 SHP 文件集，或影像主文件与同名世界文件。",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>SHP ZIP 文件已选择</strong>
          <span>${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
        </div>
      `);
      return;
    }

    if (extension === "kml") {
      pendingMapPreview = {
        featureSummary: "KML 矢量图层",
        details: "正式接入后由后端解析地标、线状和面状要素。",
      };
      updateMapImportPreview(`
        <div class="map-preview-success">
          <strong>KML 文件已选择</strong>
          <span>${escapeHtml(file.name)} · ${formatFileSize(file.size)}</span>
          <span>${escapeHtml(pendingMapPreview.details)}</span>
        </div>
      `);
      return;
    }

    throw new Error("不支持的文件格式");
  } catch (error) {
    pendingMapPreview = null;
    updateMapImportPreview(`
      <div class="map-preview-error">
        <strong>文件预览失败</strong>
        <span>${escapeHtml(error.message)}</span>
      </div>
    `);
  }
}

async function confirmMapImport() {
  if (!pendingMapFile || !pendingMapPreview) {
    toast("请先选择并成功预览地图文件", "error");
    return;
  }

  const name = document.querySelector("#map-layer-name")?.value.trim();
  if (!name) {
    toast("请填写地图名称", "error");
    return;
  }

  const layer = await api.importMapLayer({
    name,
    fileName: pendingMapFile.name,
    fileSize: pendingMapFile.size,
    type: document.querySelector("#map-layer-type")?.value || "事件底图",
    coordinateSystem:
      document.querySelector("#map-coordinate-system")?.value || "WGS84",
    importMode: document.querySelector("#map-import-mode")?.value || "新图层",
    featureSummary: pendingMapPreview.featureSummary,
  }, pendingMapFile);

  registerImportedMapLayer(layer);
  updateMapImportPreview(`
    <div class="map-preview-success">
      <strong>地图已导入，等待发布</strong>
      <span>${escapeHtml(layer.name)}</span>
      <span>${escapeHtml(layer.type)} · ${escapeHtml(layer.coordinateSystem)}</span>
      <span>请在下方“当前地图图层”中完成发布。</span>
    </div>
  `);
  toast("地图图层已导入，当前状态为待发布", "success");
  pendingMapFile = null;
  pendingMapPreview = null;
}

async function publishMapLayer(layerId) {
  const result = await api.publishMapLayer(layerId);
  const layer = publishImportedMapLayer(layerId);
  if (!layer || result.status !== "PUBLISHED") {
    toast("图层发布失败", "error");
    return;
  }
  toast(`图层“${layer.name}”已发布到事件地图`, "success");
}

function openMapRegionModal() {
  openModal(
    `
      <div class="modal-head">
        <h3>圈画禁飞区 / 限飞区</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="map-region-form">
        <div class="modal-body">
          <div class="form-grid">
            <label>区域名称<input name="name" required maxlength="100" placeholder="例如：东环路施工临时禁飞区" /></label>
            <div class="form-grid two">
              <label>区域类型
                <select name="regionType">
                  <option value="禁飞区">禁飞区</option>
                  <option value="限飞区">限飞区</option>
                  <option value="临时管制区">临时管制区</option>
                </select>
              </label>
              <label>坐标系
                <select name="coordinateSystem">
                  <option value="GCJ02">GCJ-02（高德显示）</option>
                  <option value="WGS84">WGS84（无人机飞控）</option>
                  <option value="CGCS2000">CGCS2000</option>
                </select>
              </label>
            </div>
            <label>区域边界顶点（每行一个“经度,纬度”，至少 3 行，按边界顺序填写）
              <textarea name="points" rows="6" required placeholder="121.4737,31.2304&#10;121.4752,31.2304&#10;121.4752,31.2318&#10;121.4737,31.2318"></textarea>
            </label>
            <div class="form-help">当前地图为本地演示底图，区域以坐标多边形保存为“安全约束图层”，发布后供航线设计与飞手复检核对；后续地图服务接入后可直接在底图上拖拽绘制。</div>
          </div>
        </div>
        <div class="modal-foot">
          <button class="ghost-btn" type="button" data-modal-close>取消</button>
          <button class="primary-btn" type="submit">保存区域并待发布</button>
        </div>
      </form>
    `,
    {
      width: "660px",
      onMount(root, close) {
        root.querySelector("#map-region-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const lines = form.elements.points.value
            .split(/\r?\n|;/)
            .map((line) => line.trim())
            .filter(Boolean);
          const points = lines
            .map((line) => line.split(/[,，\s]+/).map(Number))
            .filter((pair) => pair.length >= 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
            .map(([longitude, latitude]) => [longitude, latitude]);
          if (points.length < 3) {
            toast("区域边界至少需要 3 行有效的“经度,纬度”坐标", "error");
            return;
          }
          try {
            await api.createMapRegion({
              name: form.elements.name.value.trim(),
              regionType: form.elements.regionType.value,
              coordinateSystem: form.elements.coordinateSystem.value,
              points,
            });
            close();
            toast("特殊区域已保存为安全约束图层，待发布", "success");
            await render();
          } catch (error) {
            toast(error.message || "区域保存失败", "error");
          }
        });
      },
    },
  );
}

function applyCommandMapHighlight(rootSelector, bucket) {
  const dashboard = document.querySelector(rootSelector);
  if (!dashboard) return;
  const blocks = [...dashboard.querySelectorAll("[data-intake-work-block]")];
  blocks.forEach((block) => {
    const isSplitParent =
      block.dataset.bucket === "dispatch" && ["pending", "assigned"].includes(bucket);
    const active = block.dataset.intakeWorkBlock === bucket || isSplitParent;
    block.classList.toggle("active", active);
  });
  const pins = [...dashboard.querySelectorAll("[data-intake-point]")];
  const activePins = [];
  pins.forEach((pin) => {
    const buckets = String(pin.dataset.buckets || "").split(/\s+/).filter(Boolean);
    const matches = Boolean(bucket) && buckets.includes(bucket);
    pin.classList.toggle("active", matches);
    pin.classList.toggle("dimmed", Boolean(bucket) && !matches);
    if (matches) activePins.push(pin);
  });
  const zone = dashboard.querySelector(".intake-map-focus-zone");
  if (!zone) return;
  if (!bucket || !activePins.length) {
    zone.hidden = true;
    return;
  }
  const lefts = activePins.map((pin) => Number.parseFloat(pin.style.left)).filter(Number.isFinite);
  const tops = activePins.map((pin) => Number.parseFloat(pin.style.top)).filter(Number.isFinite);
  if (!lefts.length || !tops.length) {
    zone.hidden = true;
    return;
  }
  const minLeft = Math.min(...lefts);
  const maxLeft = Math.max(...lefts);
  const minTop = Math.min(...tops);
  const maxTop = Math.max(...tops);
  const left = Math.max(1, minLeft - 6);
  const top = Math.max(1, minTop - 7);
  zone.style.left = `${left}%`;
  zone.style.top = `${top}%`;
  zone.style.width = `${Math.min(98 - left, maxLeft - minLeft + 12)}%`;
  zone.style.height = `${Math.min(98 - top, maxTop - minTop + 14)}%`;
  const activeBlock =
    blocks.find((block) => block.dataset.intakeWorkBlock === bucket) ||
    blocks.find((block) => String(block.dataset.bucket || "").split(/\s+/).includes(bucket)) ||
    (["pending", "assigned"].includes(bucket)
      ? blocks.find((block) => block.dataset.bucket === "dispatch")
      : null);
  zone.textContent = activeBlock?.querySelector(".intake-work-block-title")?.textContent || "";
  zone.hidden = false;
}

function applyIntakeMapHighlight(bucket) {
  applyCommandMapHighlight("[data-intake-dashboard]", bucket);
}

function applyDispatchMapHighlight(bucket) {
  applyCommandMapHighlight("[data-dispatch-dashboard]", bucket);
}

async function openRecheckReportModal(taskId) {
  const task = RECHECK_TASKS.find((item) => item.id === taskId);
  if (!task) {
    toast("未找到对应的飞机复检影像", "error");
    return;
  }
  try {
    const evidence = await api.getEvidence({ taskId });
    const linkedLabel =
      task.linkedType === "work_order"
        ? `整改工单 ${task.linkedId}`
        : task.linkedType === "event"
          ? `事件 ${task.linkedId}`
          : task.linkedType === "citizen_report"
            ? `群众上报 ${task.linkedId}`
            : "独立复检任务";
    openModal(
      `
        <div class="modal-head">
          <h3>飞机复检影像</h3>
          <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
        </div>
        <div class="modal-body">
          <div class="form-grid">
            <div class="event-side-top">${priorityBadge(task.priority || "S2")}${statusPill(task.status || "待确认", task.status === "已完成" ? "green" : "orange")}</div>
            <h3 class="event-review-title">${escapeHtml(task.title || "飞机复检影像")}</h3>
            <div class="detail-list">
              <div class="detail-row"><span>复检任务</span><b>${escapeHtml(task.id)}</b></div>
              <div class="detail-row"><span>关联业务</span><b>${escapeHtml(linkedLabel)}</b></div>
              <div class="detail-row"><span>任务来源</span><b>${escapeHtml(task.source || "受理部门存疑退回")}</b></div>
              <div class="detail-row"><span>任务区域</span><b>${escapeHtml(task.region || "待确认区域")}</b></div>
              <div class="detail-row"><span>回传时间</span><b>${escapeHtml(task.updatedAt ? new Date(task.updatedAt).toLocaleString("zh-CN", { hour12: false }) : "—")}</b></div>
            </div>
            <div class="modal-subhead">飞手复检回传影像</div>
            ${evidenceCollectionMarkup(evidence, "该复检任务尚未回传影像")}
          </div>
        </div>
        <div class="modal-foot"><button class="ghost-btn" type="button" data-modal-close>关闭</button></div>
      `,
      { width: "820px", modalClass: "event-review-modal" },
    );
  } catch (error) {
    toast(error.message || "加载复检影像失败", "error");
  }
}

function openDispatchAssignModal({
  title,
  subtitle,
  priority,
  details,
  evidence,
  defaultTitle,
  dispatchLabel = "派单给责任部门",
  onDispatch,
}) {
  openModal(
    `
      <div class="modal-head">
        <h3>查看并派单</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <form id="dispatch-assign-form">
        <div class="modal-body">
          <div class="leader-detail-heading">
            <div class="event-side-top">
              ${priorityBadge(priority, true)}
              ${statusPill("待派单", "orange")}
            </div>
            <h3>${escapeHtml(title)}</h3>
            <p>${escapeHtml(subtitle || "受理部门转交")}</p>
          </div>
          <div class="detail-list">
            ${details.map(([label, value]) => `
              <div class="detail-row"><span>${escapeHtml(label)}</span><b>${escapeHtml(value || "—")}</b></div>
            `).join("")}
          </div>
          <div class="modal-subhead">现场证据</div>
          ${evidenceCollectionMarkup(evidence || [], "暂无原始影像证据")}
          <div class="page-note">请先核对以上详情与证据，再在弹窗最底部选择责任部门并派单。</div>
        </div>
        <div class="modal-foot dispatch-assign-footer">
          <div class="dispatch-assign-fields">
            <label>派单给
              <select name="department" required>
                <option value="">选择责任部门</option>
                ${RESPONSIBILITY_DEPARTMENTS.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("")}
              </select>
            </label>
            <label>工单名称
              <input name="title" required value="${escapeHtml(defaultTitle)}" />
            </label>
            <label>优先级
              <select name="priority">
                ${["S0", "S1", "S2", "S3"].map((level) => `<option value="${level}" ${level === priority ? "selected" : ""}>${level}</option>`).join("")}
              </select>
            </label>
          </div>
          <button class="primary-btn" type="submit" data-dispatch-assign-submit>${escapeHtml(dispatchLabel)}</button>
        </div>
      </form>
    `,
    {
      width: "820px",
      modalClass: "event-review-modal",
      onMount(root, close) {
        const form = root.querySelector("#dispatch-assign-form");
        if (!form) return;
        const departmentSelect = form.elements.department;
        const submitButton = form.querySelector("[data-dispatch-assign-submit]");
        const syncLabel = () => {
          if (!submitButton) return;
          submitButton.textContent = departmentSelect.value
            ? `派单给${departmentSelect.value}`
            : dispatchLabel;
        };
        departmentSelect.addEventListener("change", syncLabel);
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          if (!departmentSelect.value) {
            toast("请先选择责任部门", "error");
            return;
          }
          if (submitButton) submitButton.disabled = true;
          try {
            await onDispatch({
              department: departmentSelect.value,
              title: form.elements.title.value.trim(),
              priority: form.elements.priority.value,
            });
            close();
            toast(`已派单给${departmentSelect.value}`, "success");
            await render();
          } catch (error) {
            toast(error.message || "派单失败，请稍后重试", "error");
            if (submitButton) submitButton.disabled = false;
          }
        });
      },
    },
  );
}

async function openDispatchPendingModal(kind, id) {
  try {
    if (kind === "citizen") {
      const report = await api.getCitizenReport(id);
      const photos = (report.photos || []).map((photo, index) => ({
        ...photo,
        fileName: `群众上报影像-${index + 1}`,
        size: photo.size || 0,
        captureSource: "群众上报",
        capturedAt: report.createdAt,
      }));
      openDispatchAssignModal({
        title: `${report.category} · ${report.location}`,
        subtitle: `${report.id} · 受理部门判定可信 · 来源：${report.author || "群众"}`,
        priority: "S2",
        details: [
          ["上报编号", report.id],
          ["问题类型", report.category],
          ["问题位置", report.location],
          ["问题描述", report.description],
          ["上报人", report.author || "群众"],
          ["上报时间", formatDateTime(report.createdAt)],
        ],
        evidence: photos,
        defaultTitle: `${report.category}整改`,
        onDispatch: async (values) => {
          await api.dispatchCitizenReport(report.id, {
            department: values.department,
            priority: values.priority,
            title: values.title,
          });
        },
      });
      return;
    }
    const event = EVENTS.find((item) => item.id === id);
    if (!event) {
      toast("未找到对应的待派单事件", "error");
      return;
    }
    const evidence = await api.getEvidence({ eventId: event.id });
    openDispatchAssignModal({
      title: event.title,
      subtitle: `${event.id} · 受理部门转交 · 原始来源：${event.source || "事件"}`,
      priority: event.priority || "S2",
      details: [
        ["事件编号", event.id],
        ["事件类型", event.category],
        ["事件区域", event.region],
        ["事件状态", event.status],
        ["置信度 / 来源", event.confidence || event.source || "—"],
        ["发现时间", formatDateTime(event.time)],
      ],
      evidence,
      defaultTitle: event.title,
      onDispatch: async (values) => {
        await api.createWorkOrder({
          eventId: event.id,
          title: values.title,
          priority: values.priority,
          department: values.department,
          status: "待接单",
          column: "todo",
          deadline: "待排期",
          deadlineAt: null,
          deadlineTone: values.priority === "S0" ? "danger" : "warning",
          note: "",
        });
      },
    });
  } catch (error) {
    toast(error.message || "加载待派单详情失败", "error");
  }
}

async function openDispatchEmergencyModal(taskId) {
  let task = TASKS.find((item) => item.id === taskId);
  if (!task) {
    try {
      task = await api.getTask(taskId);
    } catch (error) {
      toast(error.message || "未找到紧急任务", "error");
      return;
    }
  }
  openModal(
    `
      <div class="modal-head">
        <h3>紧急任务详情与下发</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">${priorityBadge(task.priority || "S0", true)}${statusPill(task.status || "待下发", "red")}</div>
          <h3>${escapeHtml(task.title)}</h3>
          <p>${escapeHtml(task.id)} · 总监督部门紧急下达 · 受理部门已转交</p>
        </div>
        <div class="detail-list">
          <div class="detail-row"><span>任务编号</span><b>${escapeHtml(task.id)}</b></div>
          <div class="detail-row"><span>任务类型</span><b>${escapeHtml(task.type || "紧急任务")}</b></div>
          <div class="detail-row"><span>任务来源</span><b>${escapeHtml(task.source || "总监督部门紧急下达")}</b></div>
          <div class="detail-row"><span>任务区域</span><b>${escapeHtml(task.region || "待确认区域")}</b></div>
          <div class="detail-row"><span>执行要求</span><b>${escapeHtml(task.requirement || "按业务要求执行")}</b></div>
          <div class="detail-row"><span>当前状态</span><b>${escapeHtml(task.status || "待下发")}</b></div>
        </div>
        <div class="page-note">核对紧急任务详情后，在弹窗最底部下发现场执行组。</div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>取消</button>
        <button class="primary-btn" type="button" data-dispatch-emergency-submit="${escapeHtml(task.id)}">下发现场执行组</button>
      </div>
    `,
    {
      width: "700px",
      onMount(root, close) {
        const button = root.querySelector("[data-dispatch-emergency-submit]");
        if (!button) return;
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            await api.dispatchTask(task.id, "现场执行组");
            close();
            toast("紧急任务已下发现场执行组", "success");
            await render();
          } catch (error) {
            toast(error.message || "下发紧急任务失败", "error");
            button.disabled = false;
          }
        });
      },
    },
  );
}

function openEmergencyProgressModal(taskId) {
  const progress = getEmergencyTaskProgress(taskId);
  if (!progress) {
    toast("未找到对应的紧急任务", "error");
    return;
  }
  const { task, event, steps, percent, currentLabel, finished } = progress;
  openModal(
    `
      <div class="modal-head">
        <h3>紧急任务推进详情</h3>
        <button class="icon-btn" type="button" data-modal-close aria-label="关闭">×</button>
      </div>
      <div class="modal-body">
        <div class="leader-detail-heading">
          <div class="event-side-top">
            ${priorityBadge(task.priority || "S0", true)}
            ${statusPill(task.status || "待受理", task.status === "已完成" ? "green" : "orange")}
            <span class="task-tag-chip inspection">紧急任务</span>
          </div>
          <h3>${escapeHtml(task.title)}</h3>
          <p>${escapeHtml(task.id)} · ${escapeHtml(task.region || "待确认区域")} · ${escapeHtml(task.source || "总监督部门紧急下达")}</p>
        </div>
        <div class="leader-emergency-progress-row">
          <div class="emergency-progress-track"><i style="width:${percent}%"></i></div>
          <strong>${percent}%</strong>
          <span>当前环节：${escapeHtml(currentLabel)}${finished ? " · 已完成闭环" : ""}</span>
        </div>
        <ol class="emergency-progress-steps">
          ${steps.map((step, index) => `
            <li class="${step.state}">
              <i>${step.state === "done" ? "✓" : index + 1}</i>
              <span>${escapeHtml(step.label)}</span>
            </li>
          `).join("")}
        </ol>
        <div class="detail-list">
          <div class="detail-row"><span>当前负责人</span><b>${escapeHtml(task.owner || "受理部门")}</b></div>
          <div class="detail-row"><span>任务类型</span><b>${escapeHtml(task.type || "紧急任务")}</b></div>
          <div class="detail-row"><span>处置要求</span><b>${escapeHtml(task.requirement || "按业务要求优先处置")}</b></div>
          <div class="detail-row"><span>创建时间</span><b>${escapeHtml(formatDateTime(task.createdAt))}</b></div>
          <div class="detail-row"><span>最近更新</span><b>${escapeHtml(formatDateTime(task.updatedAt))}</b></div>
          <div class="detail-row"><span>关联事件</span><b>${escapeHtml(event ? `${event.id} · ${event.status}` : "飞手回传后生成，当前尚未生成关联事件")}</b></div>
          ${event ? `<div class="detail-row"><span>事件来源</span><b>${escapeHtml(event.source || "—")}</b></div>` : ""}
          ${event?.reviewNote ? `<div class="detail-row"><span>复核说明</span><b>${escapeHtml(event.reviewNote)}</b></div>` : ""}
        </div>
      </div>
      <div class="modal-foot">
        <button class="ghost-btn" type="button" data-modal-close>关闭</button>
      </div>
    `,
    { width: "720px" },
  );
}

function bindGlobalActions() {
  document.addEventListener("click", async (event) => {
    try {
    const navMenuToggle = event.target.closest("[data-nav-menu-toggle]");
    if (navMenuToggle) {
      const item = navMenuToggle.closest("[data-nav-item]");
      openWorkspaceMenu(item);
      return;
    }
    if (!event.target.closest("[data-nav-item].has-children")) {
      closeWorkspaceMenus();
    }
    const mapEventButton = event.target.closest("[data-map-event]");
    if (mapEventButton) {
      openDispatchedTaskDetail("", mapEventButton.dataset.mapEvent);
      return;
    }
    if (!event.target.closest("[data-map-popover]")) {
      document.querySelectorAll("[data-map-popover]").forEach((item) => {
        item.hidden = true;
      });
    }
    const routeButton = event.target.closest("[data-route]");
    if (routeButton) {
      if (routeButton.dataset.route === "field-rectify") {
        const taskCard = routeButton.closest("[data-task-id]");
        if (taskCard?.dataset.taskId) {
          activeRectificationWorkOrderId = taskCard.dataset.taskId;
        } else {
          activeRectificationWorkOrderId = "";
        }
      }
      if (routeButton.dataset.route === "field-route") {
        const taskId =
          routeButton.dataset.taskId ||
          routeButton.closest("[data-task-id]")?.dataset.taskId;
        if (taskId && taskId !== activeRouteTaskId) {
          activeRouteTaskId = taskId;
          activeRoutePlanId = null;
        }
      }
      closeWorkspaceMenus();
      navigate(routeButton.dataset.route);
      return;
    }

    if (event.target.closest('[data-action="toggle-user-menu"]')) {
      document.querySelector("#user-dropdown")?.classList.toggle("hidden");
      return;
    }

    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;
    const action = actionButton.dataset.action;

    if (action === "retry-backend") {
      window.location.reload();
      return;
    }

    if (action === "open-ops-stat") {
      openOpsStatModal(Number(actionButton.dataset.statIndex));
      return;
    }

    if (action === "open-dispatched-task") {
      openDispatchedTaskDetail(actionButton.dataset.id);
      return;
    }

    if (action === "urge-dispatched-task") {
      actionButton.disabled = true;
      try {
        await api.urgeRisk(actionButton.dataset.eventId, "受理部门催促责任部门尽快处理");
        actionButton.textContent = "已催促";
        toast("催促已发送，并记录操作日志", "success");
      } catch (error) {
        actionButton.disabled = false;
        toast(error.message || "催促失败，请稍后重试", "error");
      }
      return;
    }

    if (action === "logout") {
      await api.logout().catch(() => {});
      clearSession();
      citizenReportToOpen = null;
      toast("已安全退出", "info");
      window.location.hash = "";
      renderLogin();
      return;
    }

    if (action === "open-citizen-report") {
      await api.markNotificationRead(actionButton.dataset.id);
      citizenReportToOpen = actionButton.dataset.report;
      closeNotifications?.();
      navigate(session.user.role === "citizen" ? "citizen-reports" : "ops-citizen-reports");
      return;
    }

    if (action === "change-password") {
      openPasswordModal();
      return;
    }

    if (action === "edit-profile") {
      openProfileModal();
      return;
    }

    if (action === "select-map-file") {
      document.querySelector("#map-file-input")?.click();
      return;
    }

    if (action === "preview-map-file") {
      await previewMapFile();
      return;
    }

    if (action === "confirm-map-import") {
      await confirmMapImport();
      return;
    }

    if (action === "publish-map-layer") {
      await publishMapLayer(actionButton.dataset.id);
      return;
    }

    if (action === "new-map-region") {
      openMapRegionModal();
      return;
    }

    if (action === "toggle-intake-drawer") {
      const drawer = actionButton.closest("[data-intake-drawer]");
      if (drawer) {
        const collapsed = drawer.classList.toggle("collapsed");
        actionButton.setAttribute("aria-expanded", String(!collapsed));
      }
      return;
    }

    if (action === "dispatch-highlight") {
      applyDispatchMapHighlight(actionButton.dataset.bucket || "");
      return;
    }

    if (action === "open-dispatch-pending") {
      await openDispatchPendingModal(actionButton.dataset.kind || "", actionButton.dataset.id || "");
      return;
    }

    if (action === "open-dispatch-emergency") {
      await openDispatchEmergencyModal(actionButton.dataset.id || "");
      return;
    }

    if (action === "open-emergency-progress") {
      openEmergencyProgressModal(actionButton.dataset.id || "");
      return;
    }

    if (action === "intake-highlight") {
      applyIntakeMapHighlight(actionButton.dataset.bucket || "");
      return;
    }

    if (action === "open-citizen-report-map") {
      citizenReportToOpen = actionButton.dataset.id || null;
      navigate("ops-citizen-reports");
      return;
    }

    if (action === "view-recheck-report") {
      await openRecheckReportModal(actionButton.dataset.id);
      return;
    }

    if (action === "open-notifications") {
      await openNotificationsModal();
      return;
    }

    if (action === "read-notification") {
      await api.markNotificationRead(actionButton.dataset.id);
      unreadNotifications = Math.max(0, unreadNotifications - 1);
      await render();
      await openNotificationsModal();
      return;
    }

    if (action === "open-audit-logs") {
      document.querySelector("#user-dropdown")?.classList.add("hidden");
      await openAuditLogsModal();
      return;
    }

    if (action === "create-backup") {
      const backup = await api.createBackup();
      toast(`数据库备份已生成：${backup.path}`, "success");
      return;
    }

    if (action === "export-report") {
      openExportModal("leader-daily");
      return;
    }

    if (action === "export-flight-record") {
      openExportModal("sortie-records");
      return;
    }

    if (action === "escalate-risk") {
      await api.urgeRisk(actionButton.dataset.id, "总监督部门发起催办");
      document.querySelector("#modal-root").innerHTML = "";
      toast("催办已发送至责任部门，并记录审计日志", "success");
      await render();
      return;
    }

    if (action === "reset-risk-filters") {
      document.querySelector("#risk-filter-form")?.reset();
      applyRiskFilters();
      return;
    }

    if (action === "view-risk") {
      await openRiskModal(actionButton.dataset.id);
      return;
    }

    if (action === "open-approval") {
      await openApprovalModal(actionButton.dataset.id);
      return;
    }

    if (action === "approve") {
      const comment =
        document.querySelector("#approval-comment")?.value.trim() ||
        "总监督部门批准通过";
      await api.reviewApproval(actionButton.dataset.id, "approve", comment);
      document.querySelector("#modal-root").innerHTML = "";
      toast("审批已通过，记录已写入审计日志", "success");
      await render();
      return;
    }

    if (action === "reject-approval") {
      const comment =
        document.querySelector("#approval-comment")?.value.trim() ||
        "请受理部门补充材料后重新提交";
      await api.reviewApproval(actionButton.dataset.id, "reject", comment);
      document.querySelector("#modal-root").innerHTML = "";
      toast("事项已退回受理部门补充材料", "info");
      await render();
      return;
    }

    if (action === "accept-emergency-task") {
      await api.acceptEmergencyTask(actionButton.dataset.id);
      toast("紧急任务已由受理部门确认并转交派遣部门", "success");
      await render();
      return;
    }

    if (action === "open-task-upload") {
      openTaskUploadModal(actionButton.dataset.id);
      return;
    }

    if (action === "create-task") {
      openTaskModal();
      return;
    }

    if (action === "view-task") {
      await openTaskDetailModal(actionButton.dataset.id);
      return;
    }

    if (action === "send-task") {
      await api.dispatchTask(actionButton.dataset.id, "现场执行组");
      toast("任务已下发至现场执行组", "success");
      await render();
      return;
    }

    if (action === "claim-task") {
      await api.claimTask(actionButton.dataset.id);
      toast("任务已接单并归入你的个人任务", "success");
      await render();
      return;
    }

    if (action === "new-roi") {
      openRoiCreateModal();
      return;
    }

    if (action === "edit-roi") {
      toast("ROI 编辑功能将在下一步接入", "info");
      return;
    }

    if (action === "open-event") {
      await openEventModal(actionButton.dataset.id);
      return;
    }

    if (action === "confirm-event") {
      reviewEvent(actionButton.dataset.id, "confirm");
      return;
    }

    if (action === "reject-event") {
      reviewEvent(actionButton.dataset.id, "reject");
      return;
    }

    if (action === "doubt-event") {
      reviewEvent(actionButton.dataset.id, "doubt");
      return;
    }

    if (action === "manual-review") {
      toast("已转入人工现场核查，并保留原事件链", "info");
      return;
    }

    if (action === "dispatch-workorder") {
      openWorkOrderCreateModal(actionButton.dataset.eventId || "");
      return;
    }

    if (action === "view-workorder") {
      await openWorkOrderDetailModal(actionButton.dataset.id);
      return;
    }

    if (action === "dispatch-close") {
      await api.closeWorkOrder(actionButton.dataset.id);
      toast("结果已由派遣部门正式结项并归档", "success");
      await render();
      return;
    }

    if (action === "dispatch-return") {
      await api.dispatchReturnWorkOrder(
        actionButton.dataset.id,
        "派遣部门复核存疑，请受理部门重新检查。",
      );
      toast("存疑结果已返回受理部门重新检查", "info");
      await render();
      return;
    }

    if (action === "return-evidence") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "RETURN",
        method: "PHOTO",
        comment: "要求补充全景照片或连续视频",
      });
      toast("已退回责任部门补充现场照片或连续视频", "info");
      await render();
      return;
    }

    if (action === "manual-onsite-review") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "ONSITE_REVIEW",
        method: "ONSITE",
        comment: "转现场监督人员独立复核",
      });
      toast("已转现场监督复核，将由人工独立确认整改结果", "success");
      await render();
      return;
    }

    if (action === "request-uav-recheck" || action === "request-verification") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "UAV_RECHECK",
        method: "UAV",
        comment: "证据不足或存在争议，转同点位无人机复核",
      });
      toast("已转无人机复检，等待飞手确认同点位复检航线", "success");
      await render();
      return;
    }

    if (action === "submit-management-verification") {
      const workOrderId = actionButton.dataset.workOrderId || document.querySelector("[data-verification-select]")?.value;
      if (!workOrderId) {
        toast("请先选择待验收任务", "error");
        return;
      }
      await api.reviewRectificationEvidence({
        workOrderId,
        decision: "PASS",
        method: "PHOTO",
        comment: "受理部门核对整改与复检结果后判定合格，转派遣部门结项。",
      });
      toast("受理判定合格，结果已转入派遣部门结项处理", "success");
      await render();
      return;
    }

    if (action === "pass-verification") {
      toast("验收通过，事件已关闭并生成整改证据包", "success");
      return;
    }

    if (action === "clear-route") {
      clearRoutePoints();
      toast("航点已清空，可在地图上重新添加", "info");
      return;
    }

    if (action === "validate-route") {
      if (!activeRoutePlanId) {
        toast("请先保存航线草稿，再执行基础坐标校验", "info");
        return;
      }
      const validation = await api.validateRoutePlan(activeRoutePlanId);
      renderRouteValidation(validation);
      toast(
        validation.valid
          ? "基础校验通过；正式空间与飞机性能校验仍待相关数据接入"
          : `基础校验未通过：${validation.issues.join("；")}`,
        validation.valid ? "info" : "error",
      );
      return;
    }

    if (action === "save-route") {
      const draft = getRouteDraft();
      if (!draft.waypoints.length) {
        toast("航线没有航点，无法保存", "error");
        return;
      }
      const routeMeta = getRouteContextMeta();
      const route = await api.saveRoutePlan({
        taskId: activeRouteTaskId || routeMeta.taskId || FLIGHT_TASKS[0]?.id,
        version: "V3",
        waypoints: draft.waypoints,
        parameters: draft.parameters,
        sourceTaskId: routeMeta.taskTag === "巡检" ? routeMeta.sourceTaskId : "",
        sourceRouteId: routeMeta.taskTag === "巡检" ? routeMeta.sourceRouteId : "",
      });
      activeRoutePlanId = route.id;
      markRouteSaved(route);
      const validation = await api.validateRoutePlan(route.id);
      renderRouteValidation(validation);
      toast(
        validation.valid
          ? `航线草稿 ${route.id} 已保存，基础校验通过`
          : `航线草稿 ${route.id} 已保存，但校验未通过：${validation.issues.join("；")}`,
        validation.valid ? "success" : "error",
      );
      return;
    }

    if (action === "route-layer") {
      document.querySelectorAll('[data-action="route-layer"]').forEach((item) => item.classList.remove("active"));
      actionButton.classList.add("active");
      return;
    }

    if (action === "start-flight" || action === "fake-upload") {
      toast(
        action === "start-flight"
          ? "飞机尚在开发中，当前不会发送真实起飞指令"
          : "请使用整改反馈中的 App 现场取证入口",
        "info",
      );
      return;
    }

    if (action === "open-rectification" || action === "capture-rectification-evidence") {
      if (actionButton.dataset.id) {
        activeRectificationWorkOrderId = actionButton.dataset.id;
      }
      openRectificationModal();
      return;
    }
    } catch (error) {
      toast(error.message || "操作失败，请稍后重试", "error");
    }
  });

  document.addEventListener("submit", (event) => {
    if (event.target.id === "risk-filter-form") {
      event.preventDefault();
      applyRiskFilters();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeWorkspaceMenus();
    const button = event.target.closest('[role="button"][data-action]');
    if (button && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      button.click();
    }
  });

  document.addEventListener("change", (event) => {
    if (event.target.matches("[data-rectification-task-select]")) {
      activeRectificationWorkOrderId = event.target.value;
      void render();
      return;
    }
    if (event.target.id === "map-file-input" && event.target.files?.[0]) {
      void previewMapFile(event.target.files[0]);
    }
  });

  document.addEventListener("dragover", (event) => {
    const dropZone = event.target.closest("#map-upload-zone");
    if (dropZone) {
      event.preventDefault();
      dropZone.classList.add("dragging");
    }
  });

  document.addEventListener("dragleave", (event) => {
    const dropZone = event.target.closest("#map-upload-zone");
    if (dropZone) dropZone.classList.remove("dragging");
  });

  document.addEventListener("drop", (event) => {
    const dropZone = event.target.closest("#map-upload-zone");
    if (!dropZone) return;
    event.preventDefault();
    dropZone.classList.remove("dragging");
    const file = event.dataTransfer?.files?.[0];
    if (file) void previewMapFile(file);
  });

  document.addEventListener("pointerover", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item && !item.contains(event.relatedTarget)) openWorkspaceMenu(item);
  });

  document.addEventListener("pointerout", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item && !item.contains(event.relatedTarget)) {
      item.classList.remove("menu-open");
      item.querySelector("[data-nav-menu-toggle]")?.setAttribute("aria-expanded", "false");
      item.querySelector(".nav-dropdown")?.classList.remove("open");
    }
  });

  document.addEventListener("focusin", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item) openWorkspaceMenu(item);
  });

  document.addEventListener("focusout", (event) => {
    const item = event.target.closest("[data-nav-item].has-children");
    if (item && !item.contains(event.relatedTarget)) {
      item.classList.remove("menu-open");
      item.querySelector("[data-nav-menu-toggle]")?.setAttribute("aria-expanded", "false");
      item.querySelector(".nav-dropdown")?.classList.remove("open");
    }
  });

  window.addEventListener("scroll", () => closeWorkspaceMenus(), true);
  window.addEventListener("resize", () => closeWorkspaceMenus());

  document.addEventListener("click", (event) => {
    const menu = document.querySelector("#user-dropdown");
    if (!menu || menu.classList.contains("hidden")) return;
    if (!event.target.closest(".user-menu")) {
      menu.classList.add("hidden");
    }
  });
}

window.addEventListener("hashchange", () => void render());
window.addEventListener("focus", () => void refreshCitizenIndicators());
window.setInterval(() => {
  if (!document.hidden) void refreshCitizenIndicators();
}, 45000);

async function bootstrap() {
  bindGlobalActions();
  renderStartupLoading();

  try {
    const [health] = await Promise.all([
      api.health(),
      new Promise((resolve) => window.setTimeout(resolve, 450)),
    ]);
    backendHealth = health;
  } catch (error) {
    renderBackendFailure(error.message);
    return;
  }

  if (!session) {
    renderLogin();
    return;
  }

  try {
    const currentUser = await api.me();
    saveSession({ ...session, user: currentUser });
    if (!getCurrentPage()) {
      window.location.hash = getWorkspaceMeta(currentUser).home;
    } else {
      render();
    }
  } catch {
    clearSession();
    renderLogin("登录状态已失效，请重新登录。");
  }
}

void bootstrap();
