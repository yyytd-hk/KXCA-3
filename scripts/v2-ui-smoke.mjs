import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const artifactDirectory = join(projectDirectory, ".cache", "v2-ui");
const runId = Date.now();
const dataDirectory = join(artifactDirectory, `data-${runId}`);
const profileDirectory = join(artifactDirectory, `chrome-${runId}`);
const appPort = 5200 + Math.floor(Math.random() * 300);
const debugPort = 9600 + Math.floor(Math.random() * 300);
const baseUrl = `http://127.0.0.1:${appPort}`;
const chromePath = [
  process.env.KXZA_CHROME,
  process.env.ProgramFiles && join(process.env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe"),
  process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "Google", "Chrome", "Application", "chrome.exe"),
  process.env["ProgramFiles(x86)"] && join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe"),
].filter(Boolean).find((candidate) => existsSync(candidate));

if (!chromePath) throw new Error("未找到 Chrome 或 Edge，无法执行 V2 浏览器检查。");

await mkdir(artifactDirectory, { recursive: true });
await rm(dataDirectory, { recursive: true, force: true });
await rm(profileDirectory, { recursive: true, force: true });

const server = spawn(process.execPath, [join(projectDirectory, "server.mjs")], {
  cwd: projectDirectory,
  env: {
    ...process.env,
    KXZA_HOST: "127.0.0.1",
    KXZA_PORT: String(appPort),
    KXZA_DATA_DIR: dataDirectory,
    KXZA_SEED_DEMO: "true",
  },
  stdio: "ignore",
  windowsHide: true,
});

const chrome = spawn(chromePath, [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--no-sandbox",
  "--disable-gpu",
  "--hide-scrollbars",
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${profileDirectory}`,
  "about:blank",
], { stdio: "ignore", windowsHide: true });

const sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

async function waitForUrl(url, attempts = 80) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) return;
    } catch {
      // Wait for service startup.
    }
    await sleep(100);
  }
  throw new Error(`服务未就绪：${url}`);
}

let socket;
let commandId = 0;
const pending = new Map();

function command(method, params = {}) {
  return new Promise((resolveCommand, rejectCommand) => {
    const id = ++commandId;
    const timeout = setTimeout(() => {
      pending.delete(id);
      rejectCommand(new Error(`浏览器命令超时：${method}`));
    }, 15000);
    pending.set(id, {
      resolve(value) {
        clearTimeout(timeout);
        resolveCommand(value);
      },
      reject(error) {
        clearTimeout(timeout);
        rejectCommand(error);
      },
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const result = await command("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result?.value;
}

async function waitForExpression(expression, attempts = 120) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      if (await evaluate(expression)) return;
    } catch {
      // Navigation can invalidate context temporarily.
    }
    await sleep(100);
  }
  const state = await evaluate(`({url: location.href, title: document.title, text: document.body.innerText.slice(0, 600)})`);
  throw new Error(`页面条件未满足：${expression}\n${JSON.stringify(state)}`);
}

async function screenshot(name) {
  const result = await command("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await writeFile(join(artifactDirectory, name), Buffer.from(result.data, "base64"));
}

async function navigate(url) {
  await command("Page.navigate", { url });
  await waitForExpression(`document.readyState === "complete"`);
}

async function loginInBrowser({ entry = "/", role, username, password, home }) {
  await navigate(`${baseUrl}${entry}`);
  await evaluate(`(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    sessionStorage.removeItem("kxza.session");
    history.replaceState(null, "", ${JSON.stringify(entry)});
  })()`);
  await command("Page.reload");
  await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
  const result = await evaluate(`
    (async () => {
      const captcha = (await (await fetch("/api/auth/captcha")).json()).data;
      const svg = atob(captcha.imageDataUri.split(",")[1]);
      const code = [...svg.matchAll(/<text[^>]*>([^<]+)<\\/text>/g)].map((match) => match[1]).join("");
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: ${JSON.stringify(username)},
          password: ${JSON.stringify(password)},
          role: ${JSON.stringify(role)},
          captchaId: captcha.captchaId,
          captchaCode: code
        })
      });
      const payload = await response.json();
      if (payload.code !== 0) throw new Error(payload.message);
      sessionStorage.setItem("kxza.session", JSON.stringify(payload.data));
      history.replaceState(null, "", "#${home}");
      return payload.data.user;
    })()
  `);
  assert.equal(result.role, role);
  await command("Page.reload");
  await waitForExpression(`Boolean(document.querySelector(".app-shell.role-${role}"))`);
  await sleep(350);
}

async function inspectWorkspace(role, expectedNav) {
  const state = await evaluate(`(() => {
    const shell = document.querySelector(".app-shell");
    const bodySize = parseFloat(getComputedStyle(document.body).fontSize);
    const content = document.querySelector(".content");
    const nav = [...document.querySelectorAll(".nav-link")].map((item) => item.innerText.replace(/\\s+/g, " ").trim());
    const overflow = document.documentElement.scrollWidth > innerWidth + 1;
    const radius = [...document.querySelectorAll(".card, .primary-btn, .secondary-btn, .input-shell")]
      .filter((item) => item.getBoundingClientRect().width > 0)
      .map((item) => parseFloat(getComputedStyle(item).borderRadius));
    return {
      shellClass: shell?.className || "",
      hash: location.hash,
      title: document.title,
      nav,
      userNameOnly: Boolean(document.querySelector(".topbar .user-full-name")) && !document.querySelector(".topbar .avatar"),
      overflow,
      bodySize,
      contentWidth: content?.getBoundingClientRect().width || 0,
      maxRadius: radius.length ? Math.max(...radius) : 0,
      cardShadow: [...document.querySelectorAll(".card")].map((item) => getComputedStyle(item).boxShadow)
    };
  })()`);
  assert.match(state.shellClass, new RegExp(`role-${role}`));
  assert.equal(state.overflow, false, `${role} 页面出现横向溢出`);
  assert.equal(state.userNameOnly, true, `${role} 右上角仍显示姓氏头像或职位信息`);
  assert.ok(state.bodySize >= 14, `${role} 正文字号小于 14px`);
  assert.ok(state.maxRadius >= 7 && state.maxRadius <= 20, `${role} 圆角层级超出霁蓝主题范围：${state.maxRadius}`);
  for (const label of expectedNav) {
    assert.ok(state.nav.some((item) => item.includes(label)), `${role} 缺少导航：${label}`);
  }
  return state;
}

async function auditPageBackgrounds(role, page, expectedLabel = "") {
  await evaluate(`location.hash = ${JSON.stringify(page)}`);
  await waitForExpression(
    `location.hash === ${JSON.stringify(`#${page}`)} && Boolean(document.querySelector(".content"))`,
  );
  if (expectedLabel) {
    await waitForExpression(
      `(document.querySelector(".page-head h1")?.innerText.trim() || document.querySelector("#citizen-feature h2")?.innerText.trim()) === ${JSON.stringify(expectedLabel)}`,
    );
  }
  if (page === "intake-recheck-review") {
    await waitForExpression(
      `Boolean(document.querySelector("#verification-detail .card")) || (Boolean(document.querySelector("#verification-detail .empty-state")) && !document.querySelector("#verification-detail").innerText.includes("正在加载"))`,
    );
  }
  await sleep(280);
  const state = await evaluate(`(() => {
    const visible = [...document.querySelectorAll("body *")].filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 2 && rect.height > 2 && style.display !== "none" &&
        style.visibility !== "hidden" && Number(style.opacity) > 0;
    });
    const whiteFill = visible.map((element) => {
      const style = getComputedStyle(element);
      const match = style.backgroundColor.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
      if (!match) return null;
      const [, r, g, b, alpha = "1"] = match;
      if (Number(r) + Number(g) + Number(b) >= 160 || Number(alpha) < 0.65) return null;
      return {
        tag: element.tagName,
        className: String(element.className || "").slice(0, 120),
        id: element.id || "",
        color: style.backgroundColor,
        text: element.innerText?.slice(0, 60) || ""
      };
    }).filter(Boolean);
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      whiteFill,
      title: document.title
    };
  })()`);
  if (expectedLabel) {
    const heading = await evaluate(
      `document.querySelector(".page-head h1")?.innerText.trim() || document.querySelector("#citizen-feature h2")?.innerText.trim() || ""`,
    );
    assert.equal(heading, expectedLabel, `${role}/${page} 顶部导航名称与页面标题不一致`);
  }
  assert.equal(state.overflow, false, `${role}/${page} 存在横向溢出`);
  assert.equal(
    state.whiteFill.length,
    0,
    `${role}/${page} 仍存在深色残留：${JSON.stringify(state.whiteFill.slice(0, 12))}`,
  );
}

async function auditOpenModal(triggerSelector, label, slug = "dialog") {
  await evaluate(`document.querySelector(${JSON.stringify(triggerSelector)})?.click()`);
  await waitForExpression(`Boolean(document.querySelector(".modal"))`);
  await sleep(260);
  const whiteFill = await evaluate(`[...document.querySelectorAll(".modal *")].filter((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const match = style.backgroundColor.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
    if (rect.width <= 2 || rect.height <= 2 || style.display === "none" || style.visibility === "hidden" || !match) return false;
    const [, r, g, b, alpha = "1"] = match;
    return Number(r) + Number(g) + Number(b) < 160 && Number(alpha) >= 0.65;
  }).map((element) => ({
    tag: element.tagName,
    className: String(element.className || ""),
    text: element.innerText?.slice(0, 40) || ""
  }))`);
  assert.equal(whiteFill.length, 0, `${label}存在深色残留：${JSON.stringify(whiteFill.slice(0, 12))}`);
  await screenshot(`modal-${slug}.png`);
  await evaluate(`document.querySelector(".modal [data-modal-close]")?.click()`);
  await waitForExpression(`!document.querySelector(".modal")`);
}

try {
  await waitForUrl(`${baseUrl}/api/health`);
  await waitForUrl(`http://127.0.0.1:${debugPort}/json/version`);
  const targetResponse = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, {
    method: "PUT",
    signal: AbortSignal.timeout(10000),
  });
  const target = await targetResponse.json();
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolveSocket, rejectSocket) => {
    socket.onopen = resolveSocket;
    socket.onerror = rejectSocket;
  });
  socket.onmessage = (event) => {
    const payload = JSON.parse(event.data);
    if (!payload.id) return;
    const handler = pending.get(payload.id);
    if (!handler) return;
    pending.delete(payload.id);
    if (payload.error) handler.reject(new Error(payload.error.message));
    else handler.resolve(payload.result);
  };

  await command("Page.enable");
  await command("Runtime.enable");
  await command("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await navigate(baseUrl);
  await evaluate(`(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    sessionStorage.removeItem("kxza.session");
  })()`);
  await command("Page.reload");
  await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
  const loginAudit = await evaluate(`(() => {
    const icons = [...document.querySelectorAll(".role-choice-icon")];
    const whiteFill = [...document.querySelectorAll("body *")].filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const match = style.backgroundColor.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
      if (rect.width <= 2 || rect.height <= 2 || style.display === "none" || style.visibility === "hidden" || !match) return false;
      const [, r, g, b, alpha = "1"] = match;
      return Number(r) + Number(g) + Number(b) < 160 && Number(alpha) >= 0.65;
    }).map((element) => ({ tag: element.tagName, className: String(element.className || ""), text: element.innerText?.slice(0, 40) || "" }));
    return {
      iconCount: icons.length,
      allRounded: icons.every((item) => parseFloat(getComputedStyle(item).borderRadius) >= 8),
      allHaveSvg: icons.every((item) => Boolean(item.querySelector("svg"))),
      iconText: icons.map((item) => item.innerText.trim()).join(""),
      hasSmallEntryLink: Boolean(document.querySelector(".entry-channel-link")),
      loginHasCityImage: getComputedStyle(document.querySelector(".login-page")).backgroundImage.includes("city-night") ||
        getComputedStyle(document.querySelector(".login-brand-panel")).backgroundImage.includes("city-night"),
      whiteFill
    };
  })()`);
  assert.equal(loginAudit.iconCount, 5);
  assert.equal(loginAudit.allRounded, true, "登录身份图标未使用圆角描边容器");
  assert.equal(loginAudit.allHaveSvg, true);
  assert.equal(loginAudit.iconText, "");
  assert.equal(loginAudit.hasSmallEntryLink, false);
  assert.equal(loginAudit.loginHasCityImage, false, "登录页仍包含城市底图");
  assert.equal(loginAudit.whiteFill.length, 0, `登录页存在深色残留：${JSON.stringify(loginAudit.whiteFill.slice(0, 10))}`);
  await screenshot("v2-login.png");

  await evaluate(`document.querySelector('[data-auth-mode="register"]').click()`);
  await waitForExpression(`Boolean(document.querySelector('[data-login-role="rectifier"]'))`);
  await evaluate(`document.querySelector('[data-login-role="rectifier"]').click()`);
  await waitForExpression(`Boolean(document.querySelector("#department"))`);
  const registerAudit = await evaluate(`(() => {
    const select = document.querySelector("#department");
    const style = getComputedStyle(select);
    return {
      hasRegistrationCode: Boolean(document.querySelector("#registration-code, [name='registrationCode']")),
      pageTextHasRegistrationCode: document.body.innerText.includes("注册码"),
      selectColor: style.color,
      selectBackground: style.backgroundColor,
      selectBorder: style.borderColor,
      roleLabel: document.querySelector(".role-choice.active strong")?.innerText || "",
      submitLabel: document.querySelector(".login-submit")?.innerText || ""
    };
  })()`);
  assert.equal(registerAudit.hasRegistrationCode, false);
  assert.equal(registerAudit.pageTextHasRegistrationCode, false);
  assert.equal(registerAudit.roleLabel, "整改部门");
  assert.match(registerAudit.selectColor, /rgb\((140,\s*153,\s*178|16,\s*31,\s*70)\)/);
  assert.ok(["rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"].includes(registerAudit.selectBackground), "注册下拉框背景未使用瓷白输入壳");
  assert.match(registerAudit.submitLabel, /提.*交.*账.*号.*申.*请/);
  await screenshot("v2-register-rectifier.png");
  await evaluate(`(() => {
    const form = document.querySelector("#auth-form");
    form.elements.name.value = "审核测试";
    form.elements.applyNote.value = "市政设施巡检岗位申请";
    form.elements.department.value = "市政设施部门";
    form.elements.username.value = "applytest01";
    form.elements.password.value = "Apply123";
    form.querySelector("#confirm-password").value = "Apply123";
    const svg = atob(document.querySelector("#captcha-image").src.split(",")[1]);
    form.elements.captcha.value = [...svg.matchAll(/<text[^>]*>([^<]+)<\\/text>/g)].map((match) => match[1]).join("");
    form.requestSubmit();
  })()`);
  await waitForExpression(`document.querySelector(".form-info")?.innerText.includes("等待总监督部门审核")`);

  const roleChecks = [
    { role: "leader", username: "manager01", password: "Manager01", home: "leader-dashboard", nav: ["全域态势", "账号审核", "紧急任务"], routes: ["leader-dashboard", "leader-applications", "leader-emergency"], labels: { "leader-dashboard": "全域态势", "leader-applications": "账号审核", "leader-emergency": "紧急任务" } },
    { role: "intake", username: "intake01", password: "Intake01", home: "ops-dashboard", nav: ["受理总工作台", "群众报告", "飞机拍摄报告", "整改后审理", "已转派遣"], routes: ["ops-dashboard", "ops-citizen-reports", "intake-pilot-reports", "intake-recheck-review", "intake-forwarded"], labels: { "ops-dashboard": "受理总工作台", "ops-citizen-reports": "群众报告", "intake-pilot-reports": "飞机拍摄报告", "intake-recheck-review": "整改后审理", "intake-forwarded": "已转派遣" } },
    { role: "dispatch", username: "dispatch01", password: "Dispatch01", home: "ops-dashboard", nav: ["派遣总工作台", "待派遣任务", "定期巡检", "结项处理"], routes: ["ops-dashboard", "dispatch-queue", "dispatch-periodic", "dispatch-closure"], labels: { "ops-dashboard": "派遣总工作台", "dispatch-queue": "待派遣任务", "dispatch-periodic": "定期巡检", "dispatch-closure": "结项处理" } },
    { role: "pilot", username: "pilot01", password: "Pilot01", home: "field-tasks", nav: ["任务中心", "地图更新", "飞行作业", "回传记录"], routes: ["field-tasks", "ops-events", "field-route", "field-flight", "field-records"], labels: { "field-tasks": "任务中心", "ops-events": "地图更新", "field-route": "航线设计", "field-flight": "设备与飞行", "field-records": "回传记录" }, children: ["航线设计", "设备与飞行"] },
    { role: "rectifier", username: "rectifier01", password: "Rectify01", home: "field-tasks", nav: ["待整改", "整改反馈", "处置记录"], routes: ["field-tasks", "field-rectify", "field-rectification-records"], labels: { "field-tasks": "待整改", "field-rectify": "整改反馈", "field-rectification-records": "处置记录" } },
  ];

  const results = {};
  for (const item of roleChecks) {
    await loginInBrowser({ role: item.role, username: item.username, password: item.password, home: item.home });
    results[item.role] = await inspectWorkspace(item.role, item.nav);
    await auditOpenModal(
      '[data-action="open-notifications"]',
      `${item.role}通知中心`,
      `notifications-${item.role}`,
    );
    if (item.role === "leader") {
      const leaderTop = await evaluate(`(() => {
        const navText = [...document.querySelectorAll(".side-nav .nav-link")].map((node) => node.innerText.trim()).join(" ");
        return {
          hasBoard: Boolean(document.querySelector(".leader-single-board")),
          hasCenterMap: Boolean(document.querySelector(".leader-single-board .cc-center-map .cc-orbit-map")),
          leftPanels: document.querySelectorAll(".leader-single-board .leader-board-side.left .cc-panel").length,
          rightPanels: document.querySelectorAll(".leader-single-board .leader-board-side.right .cc-panel").length,
          hasLegacyRiskNav: navText.includes("重点督办"),
          hasLegacyApprovalNav: navText.includes("重大审批"),
          boardBottom: Math.round(document.querySelector(".leader-single-board")?.getBoundingClientRect().bottom || 0),
          viewportHeight: innerHeight,
          bodyUsesUserCityImage: getComputedStyle(document.body).backgroundImage.includes("city-blueprint.jpg")
        };
      })()`);
      assert.equal(leaderTop.hasBoard, true);
      assert.equal(leaderTop.hasCenterMap, true);
      assert.equal(leaderTop.leftPanels, 1);
      assert.equal(leaderTop.rightPanels, 1);
      assert.equal(leaderTop.hasLegacyRiskNav, false);
      assert.equal(leaderTop.hasLegacyApprovalNav, false);
      assert.ok(leaderTop.boardBottom <= leaderTop.viewportHeight + 2, "总监督全域态势未在单屏内展示");
      assert.equal(leaderTop.bodyUsesUserCityImage, true);
    }
    if (item.role === "pilot") {
      const pilotNav = await evaluate(`({
        top: [...document.querySelectorAll(".side-nav > .nav-link, .side-nav > .nav-item > .nav-link")].map((node) => node.querySelectorAll("span")[1]?.innerText.trim() || ""),
        children: [...document.querySelectorAll(".side-nav .nav-dropdown-item")].map((node) => node.textContent.replace(/\\s+/g, " ").trim())
      })`);
      assert.deepEqual(pilotNav.top, ["任务中心", "地图更新", "飞行作业", "回传记录"]);
      assert.deepEqual(pilotNav.children, item.children);
    }
    for (const page of item.routes) {
      await auditPageBackgrounds(item.role, page, item.labels?.[page] || "");
    }
    if (item.role === "leader") {
      await evaluate(`location.hash = "leader-emergency"`);
      await waitForExpression(`Boolean(document.querySelector('[data-action="open-emergency-progress"]'))`);
      await auditOpenModal('[data-action="open-emergency-progress"]', "紧急任务推进详情弹窗", "emergency-progress");
    }
    if (item.role === "intake") {
      await evaluate(`location.hash = "intake-pilot-reports"`);
      await waitForExpression(`Boolean(document.querySelector('[data-action="open-event"]'))`);
      await auditOpenModal('[data-action="open-event"]', "飞机报告详情弹窗", "pilot-report-detail");
    }
    if (item.role === "dispatch") {
      await evaluate(`location.hash = "dispatch-queue"`);
      await waitForExpression(`Boolean(document.querySelector('[data-action="open-dispatch-pending"]'))`);
      await auditOpenModal('[data-action="open-dispatch-pending"]', "待派单详情与派单弹窗", "dispatch-pending-detail");
    }
    await evaluate(`location.hash = ${JSON.stringify(`#${item.home}`)}`);
    await waitForExpression(`location.hash === ${JSON.stringify(`#${item.home}`)}`);
    await sleep(220);
    if (item.role === "leader") {
      await evaluate(`document.querySelector('[data-action="create-task"]').click()`);
      await waitForExpression(`Boolean(document.querySelector(".emergency-task-modal"))`);
      const emergencyAudit = await evaluate(`(() => {
        const modal = document.querySelector(".emergency-task-modal");
        const whiteFill = [...modal.querySelectorAll("*")].filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          const match = style.backgroundColor.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
          if (rect.width <= 2 || rect.height <= 2 || style.display === "none" || style.visibility === "hidden" || !match) return false;
          const [, r, g, b, alpha = "1"] = match;
          return Number(r) + Number(g) + Number(b) < 160 && Number(alpha) >= 0.65;
        }).map((element) => ({ tag: element.tagName, className: String(element.className || ""), text: element.innerText?.slice(0, 40) || "" }));
        return {
          title: modal.querySelector(".modal-head h3")?.innerText || "",
          hasRoiPicker: Boolean(modal.querySelector(".roi-select-grid")),
          whiteFill
        };
      })()`);
      assert.equal(emergencyAudit.title, "下达紧急任务");
      assert.equal(emergencyAudit.hasRoiPicker, false);
      assert.equal(emergencyAudit.whiteFill.length, 0, `紧急任务弹窗存在深色残留：${JSON.stringify(emergencyAudit.whiteFill.slice(0, 10))}`);
      await screenshot("v2-emergency-modal.png");
      await evaluate(`document.querySelector(".emergency-task-modal [data-modal-close]").click()`);
    }
    await screenshot(`v2-${item.role}.png`);
  }

  await command("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const mobileResults = {};
  for (const item of roleChecks) {
    await loginInBrowser({ role: item.role, username: item.username, password: item.password, home: item.home });
    await evaluate(`window.scrollTo(0, 0)`);
    await sleep(120);
    mobileResults[item.role] = await evaluate(`(() => {
      const sidebar = document.querySelector(".sidebar");
      const content = document.querySelector(".content");
      const nav = document.querySelector(".side-nav");
      const deck = document.querySelector(".leader-command-deck");
      return {
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        sidebarWidth: sidebar?.getBoundingClientRect().width || 0,
        contentRight: content?.getBoundingClientRect().right || 0,
        navScrollable: nav ? nav.scrollWidth >= nav.clientWidth : false,
        deckColumns: deck ? getComputedStyle(deck).gridTemplateColumns.split(" ").length : null,
        bodySize: parseFloat(getComputedStyle(document.body).fontSize)
      };
    })()`);
    assert.equal(mobileResults[item.role].overflow, false, `${item.role} 手机端出现横向溢出`);
    assert.ok(mobileResults[item.role].sidebarWidth <= 390.5, `${item.role} 手机端侧栏宽度异常`);
    assert.ok(mobileResults[item.role].contentRight <= 391, `${item.role} 手机端内容超出视口`);
    assert.ok(mobileResults[item.role].bodySize >= 14);
    if (item.role === "leader") {
      assert.equal(mobileResults[item.role].deckColumns, 1, "总监督部门指挥大屏手机端未切换为单列");
    }
    await screenshot(`v2-mobile-${item.role}.png`);
  }
  await command("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  await evaluate(`(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    sessionStorage.removeItem("kxza.session");
  })()`);
  await navigate(`${baseUrl}/citizen?entry=citizen`);
  await waitForExpression(`Boolean(document.querySelector("#captcha-image")?.dataset.captchaId)`);
  const citizenLogin = await evaluate(`({
    roles: [...document.querySelectorAll("[data-login-role]")].map((item) => item.innerText.replace(/\\s+/g, " ").trim()),
    hasRoleSelector: Boolean(document.querySelector(".role-selector")),
    title: document.title
  })`);
  assert.equal(citizenLogin.roles.length, 1);
  assert.match(citizenLogin.roles[0], /群众/);
  await screenshot("v2-citizen-login.png");
  await loginInBrowser({
    entry: "/citizen?entry=citizen",
    role: "citizen",
    username: "citizen01",
    password: "Citizen01",
    home: "citizen-new",
  });
  const citizenState = await evaluate(`({
    shell: document.querySelector(".app-shell")?.className || "",
    hasVideoInput: Boolean(document.querySelector('input[accept*="video/mp4"]')),
    categoryOptions: document.querySelector('select[name="category"]')?.options.length || 0,
    nav: [...document.querySelectorAll(".nav-link")].map((item) => item.innerText.trim()),
    heading: document.querySelector("#citizen-feature h2")?.innerText.trim() || "",
    bodySize: parseFloat(getComputedStyle(document.body).fontSize),
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    whiteFill: [...document.querySelectorAll("body *")].filter((element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const match = style.backgroundColor.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
      if (rect.width <= 2 || rect.height <= 2 || style.display === "none" || style.visibility === "hidden" || !match) return false;
      const [, r, g, b, alpha = "1"] = match;
      return Number(r) + Number(g) + Number(b) < 160 && Number(alpha) >= 0.65;
    }).map((element) => ({ tag: element.tagName, className: String(element.className || "") }))
  })`);
  assert.match(citizenState.shell, /role-citizen/);
  assert.equal(citizenState.hasVideoInput, true);
  assert.equal(citizenState.categoryOptions, 6);
  assert.equal(citizenState.overflow, false);
  assert.equal(citizenState.heading, "我要上报");
  assert.ok(citizenState.bodySize >= 14);
  assert.equal(citizenState.whiteFill.length, 0, `群众上报页存在深色残留：${JSON.stringify(citizenState.whiteFill)}`);
  await screenshot("v2-citizen-report.png");
  await evaluate(`location.hash = "citizen-reports"`);
  await waitForExpression(`location.hash === "#citizen-reports" && Boolean(document.querySelector("#citizen-feature"))`);
  await sleep(260);
  assert.equal(
    await evaluate(`document.querySelector("#citizen-feature h2")?.innerText.trim() || ""`),
    "我的上报",
  );
  const citizenListWhite = await evaluate(`[...document.querySelectorAll("#citizen-feature *")].filter((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const match = style.backgroundColor.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
    if (rect.width <= 2 || rect.height <= 2 || style.display === "none" || style.visibility === "hidden" || !match) return false;
    const [, r, g, b, alpha = "1"] = match;
    return Number(r) + Number(g) + Number(b) < 160 && Number(alpha) >= 0.65;
  }).map((element) => ({ tag: element.tagName, className: String(element.className || "") }))`);
  assert.equal(citizenListWhite.length, 0, `我的上报页存在深色残留：${JSON.stringify(citizenListWhite)}`);
  await command("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evaluate(`location.hash = "citizen-new"`);
  await waitForExpression(`location.hash === "#citizen-new" && Boolean(document.querySelector("[data-new-report] form"))`);
  const citizenMobile = await evaluate(`(() => {
    const feature = document.querySelector("#citizen-feature").getBoundingClientRect();
    const controls = [...document.querySelectorAll("#citizen-feature input, #citizen-feature select, #citizen-feature textarea, #citizen-feature button")];
    return {
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      featureFits: feature.left >= -1 && feature.right <= innerWidth + 1,
      controlsFit: controls.every((control) => {
        const rect = control.getBoundingClientRect();
        return rect.left >= feature.left - 1 && rect.right <= feature.right + 1;
      })
    };
  })()`);
  assert.equal(citizenMobile.overflow, false, "群众上报页手机端出现横向溢出");
  assert.equal(citizenMobile.featureFits, true);
  assert.equal(citizenMobile.controlsFit, true);
  await screenshot("v2-mobile-citizen-report.png");
  results.citizen = citizenState;

  await writeFile(
    join(artifactDirectory, "result.json"),
    JSON.stringify({ passed: true, results }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, roles: Object.keys(results) }, null, 2));
} finally {
  try { socket?.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { server.kill(); } catch {}
}
