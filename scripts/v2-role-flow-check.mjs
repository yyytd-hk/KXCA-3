import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const runId = `v2-flow-${Date.now()}`;
const dataDirectory = join(projectDirectory, ".cache", runId);
const port = 4500 + Math.floor(Math.random() * 200);
const baseUrl = `http://127.0.0.1:${port}`;

await mkdir(dataDirectory, { recursive: true });

const server = spawn(process.execPath, ["server.mjs"], {
  cwd: projectDirectory,
  env: {
    ...process.env,
    KXZA_HOST: "127.0.0.1",
    KXZA_PORT: String(port),
    KXZA_DATA_DIR: dataDirectory,
    KXZA_SEED_DEMO: "true",
  },
  stdio: "ignore",
  windowsHide: true,
});

const sleep = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

async function waitForServer() {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      // Wait for startup.
    }
    await sleep(100);
  }
  throw new Error("V2 流程测试服务未就绪");
}

let cookie = "";

async function request(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (cookie) headers.set("Cookie", cookie);
  const isForm = options.body instanceof FormData;
  if (options.body && !isForm && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const setCookie = response.headers.getSetCookie?.()[0] || response.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.code !== 0) {
    throw new Error(payload.message || `HTTP ${response.status}`);
  }
  return payload.data;
}

function captchaCode(imageDataUri) {
  const svg = Buffer.from(String(imageDataUri).split(",")[1], "base64").toString("utf8");
  return [...svg.matchAll(/<text[^>]*>([^<]+)<\/text>/g)]
    .map((match) => match[1])
    .join("");
}

async function login(role, username, password) {
  cookie = "";
  const captcha = await request("/api/auth/captcha");
  const result = await request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({
      role,
      username,
      password,
      captchaId: captcha.captchaId,
      captchaCode: captchaCode(captcha.imageDataUri),
    }),
  });
  assert.equal(result.user.role, role);
  return result.user;
}

try {
  await waitForServer();
  const health = await request("/api/health");
  assert.equal(health.users, 6);
  assert.equal(health.aiIntegration, "adapter-ready");

  const accounts = [
    ["leader", "manager01", "Manager01"],
    ["intake", "intake01", "Intake01"],
    ["dispatch", "dispatch01", "Dispatch01"],
    ["pilot", "pilot01", "Pilot01"],
    ["rectifier", "rectifier01", "Rectify01"],
    ["citizen", "citizen01", "Citizen01"],
  ];
  for (const account of accounts) {
    await login(...account);
  }

  await login("leader", "manager01", "Manager01");
  const emergency = await request("/api/tasks", {
    method: "POST",
    body: JSON.stringify({
      title: "东环路下穿通道积水",
      region: "东环路下穿通道",
      type: "紧急任务",
      source: "leader-ui",
      requirement: "立即核查并组织排水防涝处置",
    }),
  });
  assert.equal(emergency.priority, "S0");
  assert.equal(emergency.status, "待受理");
  assert.equal(emergency.owner, "受理部门");
  assert.equal(emergency.source, "总监督部门紧急下达");

  await login("citizen", "citizen01", "Citizen01");
  const submit = new FormData();
  submit.append("requestKey", "v2-video-flow-key-0001");
  submit.append("category", "排水防涝部门 · 积水与排水");
  submit.append("description", "下穿通道出现明显积水");
  submit.append("location", "东环路下穿通道");
  submit.append("photos", new Blob([Buffer.from("fake-mp4")], { type: "video/mp4" }), "scene.mp4");
  const report = await request("/api/citizen/reports", { method: "POST", body: submit });
  assert.equal(report.status, "pending");

  await login("intake", "intake01", "Intake01");
  const detail = await request(`/api/citizen/reports/${report.id}`);
  assert.equal(detail.photos[0].kind, "video");
  await request(`/api/citizen/reports/${report.id}/review`, {
    method: "POST",
    body: JSON.stringify({
      action: "doubt",
      internalNote: "视频位置与描述存在疑点，需要航拍复核",
    }),
  });
  const recheckReport = await request(`/api/citizen/reports/${report.id}`);
  assert.equal(recheckReport.status, "recheck");

  await login("pilot", "pilot01", "Pilot01");
  const pilotTasks = await request("/api/tasks");
  assert.ok(
    pilotTasks.some((task) => task.type === "飞机复检" && task.source === "受理部门存疑退回"),
    "受理存疑后未生成飞手复检任务",
  );

  await login("dispatch", "dispatch01", "Dispatch01");
  const dispatchDashboard = await request("/api/operations/dashboard");
  assert.ok(Array.isArray(dispatchDashboard.tasks));
  const layers = await request("/api/map-layers");
  assert.ok(Array.isArray(layers));

  await login("rectifier", "rectifier01", "Rectify01");
  const orders = await request("/api/work-orders");
  assert.ok(Array.isArray(orders));
  assert.ok(orders.every((order) => order.department === "市政设施部门"));

  console.log(JSON.stringify({
    passed: true,
    identities: accounts.map(([role]) => role),
    checks: {
      leaderEmergencyToIntake: emergency.id,
      citizenVideoReport: report.id,
      intakeDoubtToPilotRecheck: true,
      dispatchDashboard: true,
      rectifierDepartmentIsolation: true,
    },
  }, null, 2));
} finally {
  if (server.exitCode == null) {
    server.kill();
    await Promise.race([once(server, "exit"), sleep(2000)]);
  }
  await rm(dataDirectory, { recursive: true, force: true }).catch(() => {});
}
