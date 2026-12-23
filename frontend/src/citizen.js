import { request } from "./api.js";
import { escapeHtml as h } from "./ui.js";
import { CITIZEN_CATEGORIES, REPORT_STATUS } from "./citizen-shared.js";

const BASE = "/api/citizen";
const date = (value) => new Date(value).toLocaleString("zh-CN", { hour12: false });
const options = (values) => Object.entries(values).map(([id, label]) => `<option value="${h(id)}">${h(label)}</option>`).join("");
const json = (path, method, body) => request(BASE + path, { method, body: JSON.stringify(body) });
const blank = (message) => `<p class="citizen-muted">${h(message)}</p>`;
const errorLine = '<p class="citizen-error" role="alert" hidden></p>';
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");

function showError(element, message = "") {
  const line = element.querySelector(".citizen-error");
  if (!line) return;
  line.hidden = !message;
  line.textContent = message;
}

function onSubmit(form, handler) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const buttons = [...form.querySelectorAll("button")].filter((button) => !button.disabled);
    buttons.forEach((button) => { button.disabled = true; });
    showError(form);
    try {
      await handler(new FormData(form), event.submitter);
    } catch (error) {
      showError(form, error.message);
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
}

function photoFields(maximum) {
  return `
    <fieldset class="citizen-photos">
      <legend>现场视频与照片</legend>
      <p class="citizen-muted">最多可添加 ${maximum} 个文件。支持拍摄或上传 1 个 MP4 / WebM / MOV 视频（不超过 30 MB），以及 JPEG / PNG / WebP 照片（每张不超过 3 MB）。</p>
      <div class="citizen-actions">
        <label class="primary-btn citizen-picker">拍摄 / 上传视频<input type="file" accept="video/mp4,video/webm,video/quicktime" capture="environment" aria-label="拍摄或上传视频"></label>
        <label class="secondary-btn citizen-picker">选择现场照片<input type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="选择现场照片"></label>
      </div>
      <div class="citizen-thumbnails" data-previews></div>
    </fieldset>`;
}

function mountPhotos(form, maximum) {
  let selected = [];
  const previews = form.querySelector("[data-previews]");
  if (!previews) return () => [];
  function paint() {
    previews.replaceChildren();
    selected.forEach(({ file, url }, index) => {
      const item = document.createElement("div");
      const isVideo = file.type.startsWith("video/") || /\.(mp4|m4v|webm|mov)$/i.test(file.name);
      item.innerHTML = `${isVideo
        ? `<video controls muted playsinline preload="metadata"></video>`
        : `<img alt="待上传照片 ${index + 1}">`}<button type="button" class="secondary-btn">移除</button>`;
      const preview = item.querySelector("video, img");
      if (preview) preview.src = url;
      item.querySelector("button").setAttribute("aria-label", `移除${isVideo ? "视频" : "照片"} ${index + 1}`);
      item.querySelector("button").onclick = () => {
        URL.revokeObjectURL(url);
        selected.splice(index, 1);
        paint();
      };
      previews.append(item);
    });
  }
  form.querySelectorAll('input[type="file"]').forEach((input) => input.addEventListener("change", () => {
    const added = Array.from(input.files);
    input.value = "";
    if (selected.length + added.length > maximum) return showError(form, `最多可添加 ${maximum} 个视频或照片文件`);
    if (added.some((file) => file.type.startsWith("video/") && file.size > 30 * 1024 * 1024)) {
      return showError(form, "单个视频不能超过 30 MB");
    }
    if (added.some((file) => file.type.startsWith("image/") && file.size > 3 * 1024 * 1024)) {
      return showError(form, "每张照片不能超过 3 MB");
    }
    const allowedImage = ["image/jpeg", "image/png", "image/webp"];
    const allowedVideo = ["video/mp4", "video/webm", "video/quicktime"];
    if (added.some((file) => file.type && !allowedImage.includes(file.type) && !allowedVideo.includes(file.type))) {
      return showError(form, "请选择 MP4、WebM、MOV 视频或 JPEG、PNG、WebP 照片");
    }
    if (added.some((file) => !file.type && !/\.(jpe?g|png|webp|mp4|m4v|webm|mov)$/i.test(file.name))) {
      return showError(form, "文件格式不在支持范围内");
    }
    const existingVideos = selected.filter(({ file }) => file.type.startsWith("video/") || /\.(mp4|m4v|webm|mov)$/i.test(file.name)).length;
    const addedVideos = added.filter((file) => file.type.startsWith("video/") || /\.(mp4|m4v|webm|mov)$/i.test(file.name)).length;
    if (existingVideos + addedVideos > 1) {
      return showError(form, "每条上报最多上传 1 个视频");
    }
    selected.push(...added.map((file) => ({ file, url: URL.createObjectURL(file) })));
    showError(form);
    paint();
  }));
  const observer = new MutationObserver(() => {
    if (!form.isConnected) {
      selected.forEach(({ url }) => URL.revokeObjectURL(url));
      observer.disconnect();
    }
  });
  observer.observe(document.querySelector("#app"), { subtree: true, childList: true });
  return () => selected.map(({ file }) => file);
}

function mountReportForm(root, { report = null, getLocation, onSuccess }) {
  const maximum = 6 - (report?.photos.length || 0);
  root.innerHTML = `<form class="citizen-form">
    ${report ? '<label>补充说明<textarea name="message" maxlength="1000" rows="3"></textarea></label>' : `
      <label>问题类型<select name="category" required><option value="">请选择问题类型</option>${options(Object.fromEntries(CITIZEN_CATEGORIES.map((value) => [value, value])))}</select></label>
      <label>问题描述<textarea name="description" maxlength="1000" rows="4" required placeholder="请描述你在现场发现的问题"></textarea></label>
      <label>问题位置<input name="location" maxlength="200" required placeholder="填写道路、门牌号或附近地标"></label>
      ${getLocation && navigator.geolocation && window.isSecureContext ? '<button type="button" class="secondary-btn" data-locate>使用当前位置</button>' : ""}
    `}
    ${maximum > 0 ? photoFields(maximum) : ""}
    ${errorLine}
    <button type="submit" class="primary-btn">${report ? "提交补充材料" : "提交上报"}</button>
  </form>`;
  const form = root.querySelector("form");
  const files = mountPhotos(form, maximum);
  const requestKey = key();
  const locate = form.querySelector("[data-locate]");
  if (locate) locate.onclick = async () => {
    locate.disabled = true;
    try {
      const point = await getLocation();
      if (!point) throw new Error("未能获取位置，请手动填写");
      const coordinate = `经度 ${point.longitude.toFixed(5)}，纬度 ${point.latitude.toFixed(5)}`;
      if (!form.elements.location.value) form.elements.location.value = coordinate;
      else if (form.elements.location.value.length + coordinate.length + 3 <= 200) form.elements.location.value += `（${coordinate}）`;
      else throw new Error("位置说明过长，请精简后再添加坐标");
      showError(form);
    } catch (error) {
      showError(form, error.message);
    } finally {
      locate.disabled = false;
    }
  };
  onSubmit(form, async (data) => {
    if (!report && !files().length) throw new Error("请先拍摄或上传现场视频，或添加现场照片");
    data.set("requestKey", requestKey);
    files().forEach((file) => data.append("photos", file, file.name));
    const path = report ? `/reports/${report.id}/supplement` : "/reports";
    const saved = await request(BASE + path, { method: "POST", body: data });
    if (form.isConnected) await onSuccess(saved);
  });
}

function renderHistory(report) {
  return `<h3>处理记录</h3><ol class="citizen-timeline">${report.history.map((item) =>
    `<li>
      <div class="citizen-timeline-head">
        <strong>${h(REPORT_STATUS[item.status])}</strong>
        <time datetime="${h(item.createdAt)}">${date(item.createdAt)}</time>
      </div>
      <p>${h(item.message)}</p>
    </li>`,
  ).join("")}</ol>`;
}

function mountReview(root, report, notify, reload) {
  const actions = {
    accept: "可信：转交派遣部门",
    supplement: "材料不足：退回补充",
    reject: "不合格：驳回",
    duplicate: "重复上报：驳回",
  };
  const defaultFeedback = {
    accept: "感谢反馈，感谢您对空巡城安受理工作的支持。",
    supplement: "您上报的信息不够完整，请根据受理要求补充现场视频、照片或文字说明。",
    reject: "感谢反馈，经受理部门核验，您上报的问题暂不符合受理条件，感谢您的理解。",
    duplicate: "感谢反馈，该问题已有其他上报记录，我们将合并处理，避免重复受理。",
  };
  const allowed = report.workOrderId ? [] : report.status === "pending"
    ? ["accept", "supplement", "reject", "duplicate"] : report.status === "processing"
      ? ["supplement", "reject", "duplicate"] : report.status === "recheck"
        ? ["accept", "reject"] : [];
  root.innerHTML = `
    ${allowed.length ? `<form data-review class="citizen-form">
      <label>处理操作<select name="action">${options(Object.fromEntries(allowed.map((id) => [id, actions[id]])))}</select></label>
      <label>群众可见反馈<textarea name="message" maxlength="1000" rows="3" placeholder="${h(defaultFeedback[allowed[0]] || "")}"></textarea></label>
      ${errorLine}<button class="primary-btn" type="submit">提交处理结果</button>
    </form>` : ""}
    ${report.status === "processing" && !report.workOrderId ? `<div class="page-note"><strong>已转交派遣部门：</strong>该群众报告经受理审核判定可信，后续由派遣部门按问题类型分派给对应整改部门。受理部门不再重复派单。</div>` : ""}
    ${report.assignedDepartment ? `<p class="citizen-muted">派遣部门已分派责任部门：<strong>${h(report.assignedDepartment)}</strong></p>` : ""}
    ${report.workOrderId ? `<p class="citizen-muted">已形成整改工单 ${h(report.workOrderId)}，结项结果将由派遣部门归档。</p>` : ""}
    <form data-note class="citizen-form">
      <label>受理内部备注<textarea name="internalNote" maxlength="1000" rows="3">${h(report.internalNote)}</textarea></label>
      ${errorLine}<button class="secondary-btn" type="submit">保存内部备注</button>
    </form>`;
  const send = (body) => json(`/reports/${report.id}/review`, "POST", body);
  const review = root.querySelector("[data-review]");
  if (review) {
    review.elements.message.required = false;
    const syncFeedbackPlaceholder = () => {
      const action = review.elements.action.value;
      review.elements.message.placeholder = defaultFeedback[action]
        ? `留空将使用默认反馈：${defaultFeedback[action]}`
        : "可留空，系统将保存该操作的默认反馈";
    };
    review.elements.action.addEventListener("change", syncFeedbackPlaceholder);
    syncFeedbackPlaceholder();
    onSubmit(review, async (data) => { await send(Object.fromEntries(data)); await reload(); });
  }
  onSubmit(root.querySelector("[data-note]"), async (data) => {
    await send({ action: "note", internalNote: data.get("internalNote") });
    notify("内部备注已保存", "success");
  });
}

function renderReportDetail(root, report, operator, context, onBack, reload) {
  root.innerHTML = `
    <button type="button" class="secondary-btn" data-back>返回上报列表</button>
    <h2>${h(report.category)} <span class="citizen-status">${h(REPORT_STATUS[report.status])}</span></h2>
    <p class="citizen-id">${h(report.id)}</p>
    <p>${h(report.location)} ${operator ? `· 上报人 ${h(report.author)}` : ""}</p>
    <p class="citizen-copy">${h(report.description)}</p>
    <div class="citizen-thumbnails">${report.photos.map(({ url, mimeType }, index) =>
      String(mimeType || "").startsWith("video/")
        ? `<a href="${h(url)}" target="_blank" rel="noopener"><video src="${h(url)}" controls muted playsinline preload="metadata" aria-label="现场视频 ${index + 1}"></video></a>`
        : `<a href="${h(url)}" target="_blank" rel="noopener"><img src="${h(url)}" alt="现场照片 ${index + 1}" loading="lazy"></a>`
    ).join("")}</div>
    ${operator && Array.isArray(report.recheckEvidence) && report.recheckEvidence.length ? `
      <section class="citizen-recheck-evidence">
        <h3>飞手复检回传影像</h3>
        <div class="citizen-thumbnails">${report.recheckEvidence.map(({ url, mimeType, fileName }, index) =>
          String(mimeType || "").startsWith("video/")
            ? `<a href="${h(url)}" target="_blank" rel="noopener"><video src="${h(url)}" controls muted playsinline preload="metadata" aria-label="复检视频 ${index + 1}"></video></a>`
            : `<a href="${h(url)}" target="_blank" rel="noopener"><img src="${h(url)}" alt="${h(fileName || `复检照片 ${index + 1}`)}" loading="lazy"></a>`
        ).join("")}</div>
      </section>
    ` : ""}
    ${renderHistory(report)}
    <section data-report-actions></section>`;
  root.querySelector("[data-back]").onclick = onBack;
  const actions = root.querySelector("[data-report-actions]");
  if (operator) mountReview(actions, report, context.toast, reload);
  else if (report.status === "supplement") mountReportForm(actions, {
    report, onSuccess: async () => { context.toast("补充材料已提交", "success"); await reload(); },
  });
}

async function mountReports(root, operator, context) {
  let filter = "";
  let sequence = 0;
  async function showDetail(id) {
    const version = ++sequence;
    try {
      const report = await request(`${BASE}/reports/${id}`);
      if (version !== sequence || !root.isConnected) return;
      renderReportDetail(root, report, operator, context, () => void list(), () => showDetail(id));
      context.refresh();
    } catch (error) {
      if (version === sequence && root.isConnected) context.toast(error.message, "error");
    }
  }
  async function list() {
    const version = ++sequence;
    root.innerHTML = `
      <header class="citizen-heading"><h2>${operator ? "群众报告" : "我的上报"}</h2><p data-queue class="citizen-muted"></p></header>
      <div class="citizen-actions">
        <label>处理状态 <select data-status><option value="">全部状态</option>${options(REPORT_STATUS)}</select></label>
        <button type="button" class="secondary-btn" data-reload>刷新</button>
      </div>
      ${errorLine}<div data-report-list aria-live="polite">加载中…</div>`;
    const select = root.querySelector("[data-status]");
    select.value = filter;
    select.onchange = () => { filter = select.value; void list(); };
    root.querySelector("[data-reload]").onclick = () => void list();
    try {
      const { reports, pending } = await request(`${BASE}/reports?status=${encodeURIComponent(filter)}`);
      if (!root.isConnected || version !== sequence) return;
      if (operator) root.querySelector("[data-queue]").textContent = `待受理 ${pending} 条`;
      const target = root.querySelector("[data-report-list]");
      target.innerHTML = reports.length ? reports.map((item) => `
        <article class="citizen-record">
          <div class="citizen-record-copy">
            <h3><span>${h(item.category)}</span> <span class="citizen-status">${h(REPORT_STATUS[item.status])}</span></h3>
            <p>${h(item.location)}</p>
            <div class="citizen-record-meta">
              <time datetime="${h(item.updatedAt)}">${date(item.updatedAt)}</time>
              <small>编号 ${h(item.id)}</small>
            </div>
          </div>
          <button type="button" class="secondary-btn citizen-record-action" data-report-id="${h(item.id)}">查看详情</button>
        </article>`).join("") : blank("暂无符合条件的上报");
      target.querySelectorAll("[data-report-id]").forEach((button) => {
        button.onclick = () => void showDetail(button.dataset.reportId);
      });
      context.refresh();
    } catch (error) {
      if (version !== sequence || !root.isConnected) return;
      root.querySelector("[data-report-list]").textContent = "";
      showError(root, error.message);
    }
  }
  if (context.reportId) {
    await list();
    await showDetail(context.reportId);
  } else await list();
}

export function mountCitizenFeature(page, context) {
  const root = document.querySelector("#citizen-feature");
  if (!root) return;
  root.classList.toggle("citizen-feature-new-report", page === "citizen-new");
  if (page === "citizen-new") {
    root.innerHTML = `<header class="citizen-heading"><h2>我要上报</h2><p>提交市政问题的照片和位置，处理进度可在「我的上报」查看。</p></header><div data-new-report></div>`;
    const target = root.querySelector("[data-new-report]");
    mountReportForm(target, {
      getLocation: context.getLocation,
      onSuccess: (report) => {
        target.innerHTML = `<section role="status"><h3>上报已提交</h3><p class="citizen-id">编号 ${h(report.id)}</p>
          <p>当前状态 ${REPORT_STATUS[report.status]}</p><button type="button" class="primary-btn" data-route="citizen-reports">查看我的上报</button></section>`;
      },
    });
  } else if (page.endsWith("-reports")) void mountReports(root, page.startsWith("ops-"), context);
}
