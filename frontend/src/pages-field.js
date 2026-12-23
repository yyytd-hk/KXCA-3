import { handoffMarkup, workOrderHandoff } from "./workspace.js";
import { api } from "./api.js";
import {
  FLIGHT_RECORDS,
  FLIGHT_TASKS,
  RECTIFICATION_RECORDS,
  ROI_ITEMS,
  ROUTE_DEFAULT_POINTS,
  WORK_ORDERS,
} from "./data.js";
import {
  escapeHtml,
  mapCanvas,
  pageHead,
  priorityBadge,
  slaText,
  statusPill,
  taskCard,
} from "./ui.js";

const FALLBACK_ROUTE_BOUNDS = Object.freeze({
  minLongitude: 121.4250,
  maxLongitude: 121.4310,
  minLatitude: 31.2350,
  maxLatitude: 31.2420,
});
let routePoints = [];
let routeTaskContextId = "";
let activeRouteRois = [];
let routeProjection = createMapProjection(FALLBACK_ROUTE_BOUNDS);
let routeGeometryNotice = "";
let routeTaskIsRecheck = false;
let routeHistorySourceTaskId = "";
let routeHistorySourceRouteId = "";
let routeHistoryVersion = 0;
let routeHistoryLoadedForTaskId = "";

const rectificationRecordState = {
  keyword: "",
  status: "",
  date: "",
};

function isRecheckTask(task) {
  return Boolean(
    task &&
      (task.taskType === "recheck" ||
        /复检/.test(`${task.kind || ""}${task.uploadLabel || ""}`)),
  );
}

function taskTagOf(task) {
  return isRecheckTask(task) ? "复检" : "巡检";
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function coordinatePairs(geometry) {
  const pairs = [];
  const walk = (value) => {
    if (
      Array.isArray(value) &&
      value.length >= 2 &&
      Number.isFinite(Number(value[0])) &&
      Number.isFinite(Number(value[1]))
    ) {
      const longitude = Number(value[0]);
      const latitude = Number(value[1]);
      if (
        longitude >= -180 &&
        longitude <= 180 &&
        latitude >= -90 &&
        latitude <= 90
      ) {
        pairs.push([longitude, latitude]);
      }
      return;
    }
    if (Array.isArray(value)) value.forEach(walk);
  };
  walk(geometry?.coordinates);
  return pairs;
}

function geometryIsPlausible(geometry) {
  const type = geometry?.type;
  const pairs = coordinatePairs(geometry);
  if (type === "Point") return pairs.length >= 1;
  if (type === "LineString" || type === "MultiLineString") return pairs.length >= 2;
  if (type === "Polygon" || type === "MultiPolygon") return pairs.length >= 3;
  return pairs.length >= 1;
}

function taskRoiGeometry(rois) {
  const pairs = rois.flatMap((roi) => coordinatePairs(roi.geometry));
  if (!pairs.length) {
    return {
      valid: false,
      reason: rois.length
        ? "任务包中的 ROI 缺少有效经纬度，地图已保留默认位置。"
        : "任务包尚未绑定 ROI，地图已保留默认位置。",
      pairs,
    };
  }
  const invalidRoi = rois.find((roi) => !geometryIsPlausible(roi.geometry));
  if (invalidRoi) {
    return {
      valid: false,
      reason: `${invalidRoi.id} 的点位数不足或几何数据不合法，已使用可用点位显示，请运营重新导入。`,
      pairs,
    };
  }
  return { valid: true, reason: "", pairs };
}

function createMapProjection(bounds) {
  const centerLongitude = (bounds.minLongitude + bounds.maxLongitude) / 2;
  const centerLatitude = (bounds.minLatitude + bounds.maxLatitude) / 2;
  const longitudeSpan = Math.max(0.001, bounds.maxLongitude - bounds.minLongitude);
  const latitudeSpan = Math.max(0.001, bounds.maxLatitude - bounds.minLatitude);
  const geographyRatio =
    (longitudeSpan * Math.cos((centerLatitude * Math.PI) / 180)) / latitudeSpan;
  const mapRatio = 1.45;
  let width = 0.78;
  let height = 0.72;
  if (geographyRatio > mapRatio) {
    height = width / geographyRatio;
  } else {
    width = height * geographyRatio;
  }
  width = Math.min(0.82, Math.max(0.28, width));
  height = Math.min(0.74, Math.max(0.28, height));
  return {
    centerLongitude,
    centerLatitude,
    longitudeSpan,
    latitudeSpan,
    width,
    height,
    toMap(longitude, latitude) {
      return {
        x: 50 + ((longitude - centerLongitude) / longitudeSpan) * width * 100,
        y: 50 - ((latitude - centerLatitude) / latitudeSpan) * height * 100,
      };
    },
    fromMap(x, y) {
      return {
        longitude:
          centerLongitude + ((x - 50) / 100 / width) * longitudeSpan,
        latitude:
          centerLatitude - ((y - 50) / 100 / height) * latitudeSpan,
      };
    },
  };
}

function projectionForRois(rois) {
  const geometry = taskRoiGeometry(rois);
  if (!geometry.pairs.length) {
    return {
      projection: createMapProjection(FALLBACK_ROUTE_BOUNDS),
      ...geometry,
    };
  }
  const longitudes = geometry.pairs.map(([longitude]) => longitude);
  const latitudes = geometry.pairs.map(([, latitude]) => latitude);
  const paddingLongitude = Math.max(
    0.0003,
    (Math.max(...longitudes) - Math.min(...longitudes)) * 0.16,
  );
  const paddingLatitude = Math.max(
    0.0003,
    (Math.max(...latitudes) - Math.min(...latitudes)) * 0.16,
  );
  return {
    projection: createMapProjection({
      minLongitude: Math.min(...longitudes) - paddingLongitude,
      maxLongitude: Math.max(...longitudes) + paddingLongitude,
      minLatitude: Math.min(...latitudes) - paddingLatitude,
      maxLatitude: Math.max(...latitudes) + paddingLatitude,
    }),
    ...geometry,
  };
}

function coordinateAtMapPoint(projection, x, y) {
  const point = projection.fromMap(x, y);
  return {
    longitude: Number(point.longitude.toFixed(6)),
    latitude: Number(point.latitude.toFixed(6)),
  };
}

function defaultTaskRoute(projection) {
  return ROUTE_DEFAULT_POINTS.map((point, index) => ({
    ...point,
    ...coordinateAtMapPoint(projection, point.x, point.y),
    index: index + 1,
  }));
}

function prepareTaskRoute(task, rois) {
  if (routeTaskContextId === task.id) return;
  const resolved = projectionForRois(rois);
  activeRouteRois = rois;
  routeProjection = resolved.projection;
  routeGeometryNotice = resolved.reason;
  routeTaskContextId = task.id;
  routeTaskIsRecheck = isRecheckTask(task);
  routeHistorySourceTaskId = "";
  routeHistorySourceRouteId = "";
  routeHistoryVersion = 0;
  routeHistoryLoadedForTaskId = "";
  routePoints = routeTaskIsRecheck ? [] : defaultTaskRoute(routeProjection);
}

function renderGeometryShape(geometry, roi, projection) {
  if (!geometryIsPlausible(geometry)) return "";
  const shapeClass = `route-roi-shape priority-${String(roi.priority || "S2").toLowerCase()}`;
  const point = (coordinate) => {
    const mapped = projection.toMap(coordinate[0], coordinate[1]);
    return `${mapped.x.toFixed(3)},${mapped.y.toFixed(3)}`;
  };
  if (geometry.type === "Point") {
    const mapped = projection.toMap(geometry.coordinates[0], geometry.coordinates[1]);
    return `<circle class="${shapeClass}" cx="${mapped.x}" cy="${mapped.y}" r="1.45"><title>${escapeHtml(roi.id)} ${escapeHtml(roi.name)}</title></circle>`;
  }
  if (geometry.type === "LineString") {
    return `<polyline class="${shapeClass}" points="${geometry.coordinates.map(point).join(" ")}"><title>${escapeHtml(roi.id)} ${escapeHtml(roi.name)}</title></polyline>`;
  }
  if (geometry.type === "MultiLineString") {
    return geometry.coordinates.map((line) =>
      `<polyline class="${shapeClass}" points="${line.map(point).join(" ")}"><title>${escapeHtml(roi.id)} ${escapeHtml(roi.name)}</title></polyline>`,
    ).join("");
  }
  const polygons =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];
  return polygons.map((polygon) =>
    polygon.map((ring) =>
      `<polygon class="${shapeClass}" points="${ring.map(point).join(" ")}"><title>${escapeHtml(roi.id)} ${escapeHtml(roi.name)}</title></polygon>`,
    ).join(""),
  ).join("");
}

function roiFocusMarkup(rois, projection) {
  const shapes = rois.map((roi) => renderGeometryShape(roi.geometry, roi, projection)).join("");
  const labels = rois.map((roi, index) => {
    const pairs = coordinatePairs(roi.geometry);
    if (!pairs.length) return "";
    const longitude = pairs.reduce((sum, pair) => sum + pair[0], 0) / pairs.length;
    const latitude = pairs.reduce((sum, pair) => sum + pair[1], 0) / pairs.length;
    const mapped = projection.toMap(longitude, latitude);
    return `<span class="route-roi-label" style="left:${clamp(mapped.x, 8, 92)}%;top:${clamp(mapped.y, 10, 90)}%"><b>${escapeHtml(roi.id)}</b>${index === 0 ? escapeHtml(roi.name) : ""}</span>`;
  }).join("");
  return {
    shapes,
    labels,
  };
}

function fieldTasks(fieldPosition = "pilot") {
  const isRectifier = fieldPosition === "rectifier";
  if (isRectifier) {
    return `
      ${pageHead(
        "待整改",
        "只显示当前所属责任部门的整改工单；完成现场整改后通过 App 相机提交证据。",
        `<span class="status-pill status-blue">部门整改人员</span>`,
      )}
      <div class="task-grid" id="field-task-grid">
        ${FLIGHT_TASKS.map((task) => `<div data-kind="${escapeHtml(task.kind)}">${taskCard(task)}</div>`).join("")}
      </div>
      <section class="card" style="margin-top:16px">
        <div class="card-body">
          <div class="page-note">
            <strong>整改规则：</strong>整改视频由本部门整改人员上传并提交受理部门审理。受理判定合格后由派遣部门结项；只有证据存疑时才由受理部门直接联系飞手复检，不是所有整改都需要复检，派遣部门只在巡检任务中联系飞手。
          </div>
        </div>
      </section>
    `;
  }
  const pilotTasks = FLIGHT_TASKS.filter(
    (task) => task.page !== "field-rectify" && !/整改/.test(task.kind || ""),
  );
  const inspectionTasks = pilotTasks.filter((task) => !isRecheckTask(task));
  const recheckTasks = pilotTasks.filter(isRecheckTask);
  const groupMarkup = (kind, title, description, tasks) => `
    <section class="pilot-task-group ${kind}">
      <div class="pilot-task-group-head">
        <div class="pilot-task-group-title">
          <span class="pilot-task-group-mark">${kind === "inspection" ? "巡" : "复"}</span>
          <div>
            <h3>${title} <span class="task-tag-chip ${kind === "inspection" ? "inspection" : "recheck"}">${kind === "inspection" ? "巡检标签" : "复检标签"}</span></h3>
            <p>${description}</p>
          </div>
        </div>
        <span class="status-pill status-${kind === "inspection" ? "blue" : "orange"}">${tasks.length} 项</span>
      </div>
      ${
        tasks.length
          ? `<div class="task-grid pilot-task-grid">${tasks.map((task) => taskCard(task)).join("")}</div>`
          : `<div class="empty-state">当前没有${title}。</div>`
      }
    </section>
  `;
  return `
    ${pageHead(
      "任务中心",
      "巡检任务与复检任务分区展示：巡检任务自动沿用历史航线，核对后即可开始；复检任务需要重新设计全新航线，两类影像分别按标签打包回传受理部门。",
      `<span class="status-pill status-blue">飞手</span>`,
    )}
    <div class="pilot-task-overview">
      <div class="pilot-task-overview-card inspection">
        <span class="overview-mark">巡</span>
        <div><strong>巡检任务</strong><b>${inspectionTasks.length}</b><p>沿用历史航线 · 核对后开始 · 巡检标签回传</p></div>
      </div>
      <div class="pilot-task-overview-card recheck">
        <span class="overview-mark">复</span>
        <div><strong>复检任务</strong><b>${recheckTasks.length}</b><p>重新设计全新航线 · 复检标签回传</p></div>
      </div>
    </div>
    ${groupMarkup(
      "inspection",
      "巡检任务",
      "系统自动载入该区域曾经保存的航线，飞手只需检查航点与参数即可开始；影像统一打包按“巡检”标签回传受理。",
      inspectionTasks,
    )}
    ${groupMarkup(
      "recheck",
      "复检任务",
      "由受理或整改复核触发的复检任务，需要重新设计全新航线；影像统一打包按“复检”标签回传受理。",
      recheckTasks,
    )}
    <section class="card" style="margin-top:16px">
      <div class="card-body">
        <div class="page-note">
          <strong>接单规则：</strong>飞手负责航线、飞行、地图与设备检查；巡检和复检任务分别标记并回传，受理部门按标签区分审理。
        </div>
      </div>
    </section>
  `;
}

function fieldMap() {
  return `
    ${pageHead(
      "地图与禁飞区维护",
      "维护业务底图、禁飞区、限飞区和区域变化信息，为巡检航线与飞手复检提供准确底图。",
      `<button class="secondary-btn" data-action="select-map-file">导入地图图层</button>
       <button class="primary-btn" data-action="publish-map-layer">发布新版本</button>`,
    )}
    <div class="dashboard-grid">
      ${mapCanvas({ title: "业务底图 · 禁飞区 / 限飞区 / 变化区域", showNoFly: true, eventPins: false })}
      <div class="stack">
        <section class="card">
          <div class="card-head">
            <div class="card-title">禁飞与限飞约束</div>
            <span class="card-extra">当前版本 v2.7.1</span>
          </div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>禁飞区</span><b>8 处 · 已校验</b></div>
              <div class="detail-row"><span>限飞区</span><b>12 处 · 高度限制</b></div>
              <div class="detail-row"><span>临时管制</span><b>2 处 · 今日生效</b></div>
              <div class="detail-row"><span>地图变化</span><b>新增 3 / 变更 5</b></div>
              <div class="detail-row"><span>坐标系</span><b>飞控 WGS84 · 展示 GCJ-02</b></div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head">
            <div class="card-title">待核对更新</div>
            <span class="card-extra">飞手确认后发布</span>
          </div>
          <div class="card-body">
            <div class="check-list">
              <div class="check-item"><i class="check-icon">1</i>东环路施工区域边界变化</div>
              <div class="check-item"><i class="check-icon">2</i>滨河路临时禁飞范围更新</div>
              <div class="check-item warn"><i class="check-icon">3</i>产业园区新增建筑轮廓待核对</div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function routeMapMarkup(task, taskRois) {
  const focus = roiFocusMarkup(taskRois, routeProjection);
  return `
    <div class="route-map-wrap" id="route-map">
      <div class="map-toolbar">
        <span class="map-title-chip" data-roi-focus="${routeGeometryNotice ? "fallback" : "focused"}">${escapeHtml(task.region)} · ${escapeHtml(task.title)} · ${routeGeometryNotice ? "默认地图位置" : "已自动定位 ROI"}</span>
        <div class="map-layer-tools">
          <button class="map-layer-chip active" type="button" data-action="route-layer">标准</button>
          <button class="map-layer-chip" type="button" data-action="route-layer">卫星</button>
          <button class="map-layer-chip" type="button" data-action="route-layer">ROI</button>
          <button class="map-layer-chip" type="button" data-action="route-layer">安全走廊</button>
        </div>
      </div>
      <div class="demo-map interactive-map route-focus-map" data-roi-focus="${routeGeometryNotice ? "false" : "true"}" data-task-id="${escapeHtml(task.id)}">
        <div class="route-map-base">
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
        </div>
        <svg class="route-roi-layer" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="任务 ROI 高亮范围">
          ${focus.shapes}
        </svg>
        <div class="route-roi-labels">${focus.labels}</div>
        <div class="no-fly-zone"><span>临时禁飞区</span></div>
        <svg class="route-line" id="route-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"></svg>
        ${routeGeometryNotice ? `<div class="route-map-notice" role="status">${escapeHtml(routeGeometryNotice)}</div>` : ""}
      </div>
      <div class="route-instruction">已按任务包 ROI 自动缩放 · 点击地图添加航点 · 手动缩放和平移不会被反复重置</div>
    </div>
  `;
}

function fieldRoute(task, taskRois) {
  prepareTaskRoute(task, taskRois);
  const isRecheck = isRecheckTask(task);
  const taskTag = taskTagOf(task);
  return `
    ${pageHead(
      "航线设计",
      isRecheck
        ? "复检任务需要重新设计全新航线：点击地图添加航点，核对参数与校验结果后再保存。"
        : "巡检任务会自动载入该区域曾经保存的航线，飞手只需检查航点与参数，即可沿用或保存。",
      slaText(task.deadline, task.deadlineTone, task.deadlineAt),
    )}
    <div class="route-mode-banner ${isRecheck ? "recheck" : "inspection"}" id="route-history-banner">
      <span class="task-tag-chip ${isRecheck ? "recheck" : "inspection"}">${taskTag}任务</span>
      <div>
        <strong>${isRecheck ? "复检任务：重新设计全新航线" : "巡检任务：自动沿用历史航线"}</strong>
        <p id="route-history-text">${
          isRecheck
            ? "系统不会为复检任务载入历史航线，请根据原视角与复检目标重新设计完整航线。"
            : "正在检查该任务及同区域巡检任务曾经保存的航线，载入后请核对航点与飞行参数。"
        }</p>
      </div>
    </div>
    <section class="route-workbench">
      <aside class="route-panel left">
        <div class="route-section">
          <div class="route-section-title">任务包 <span>${escapeHtml(task.id)}</span></div>
          <div class="mission-summary">
            <h3>${escapeHtml(task.title)}</h3>
            <p>${escapeHtml(task.requirement || "飞手接收业务目标与 ROI，航线、观察点、高度和拍照动作全部由飞手确认。")}</p>
            <div class="mission-tags">
              ${priorityBadge(task.priority)}
              <span class="task-tag-chip ${isRecheck ? "recheck" : "inspection"}">${taskTag}标签</span>
              <span class="mission-tag">${escapeHtml(task.deadline)}</span>
              <span class="mission-tag">${taskRois.length} 个 ROI</span>
            </div>
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">ROI 列表 <span>只读</span></div>
          <div class="roi-route-list">
            ${taskRois.length ? taskRois.map(
              (roi) => `
                <div class="roi-route-item">
                  <div><b>${escapeHtml(roi.id)} ${escapeHtml(roi.name)}</b><br><span>${escapeHtml(roi.region)} · ${escapeHtml(roi.requirement)}</span></div>
                  <span>ROI</span>
                </div>
              `,
            ).join("") : '<p class="citizen-muted">该任务尚未绑定 ROI，请联系受理部门补充。</p>'}
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">拍摄要求 <span>固定参数</span></div>
          <div class="check-list">
            <div class="check-item"><i class="check-icon">✓</i>俯视 25m，目标清晰度不低于 1080P</div>
            <div class="check-item"><i class="check-icon">✓</i>每个 ROI 至少 2 张有效照片</div>
            <div class="check-item"><i class="check-icon">${isRecheck ? "!" : "✓"}</i>${isRecheck ? "复检任务需重新设计全新航线，并继承原视角参数" : "巡检任务自动载入历史航线，核对后即可沿用"}</div>
          </div>
        </div>
      </aside>

      ${routeMapMarkup(task, taskRois)}

      <aside class="route-panel right">
        <div class="route-section">
          <div class="route-section-title">飞行参数 <span>飞手设置</span></div>
          <div class="range-row">
            <div class="range-head"><span>飞行高度</span><b id="altitude-value">25 m</b></div>
            <input id="altitude-range" type="range" min="10" max="60" value="25" step="1" />
          </div>
          <div class="range-row">
            <div class="range-head"><span>巡航速度</span><b id="speed-value">4.5 m/s</b></div>
            <input id="speed-range" type="range" min="2" max="10" value="4.5" step="0.5" />
          </div>
          <div class="range-row">
            <div class="range-head"><span>悬停拍照</span><b id="hover-value">3 s</b></div>
            <input id="hover-range" type="range" min="1" max="8" value="3" step="1" />
          </div>
        </div>
        <div class="route-section">
          <div class="route-section-title">架次估算 <span>实时</span></div>
          <div class="metric-box">
            <div><span>预计耗电</span><br><strong id="battery-value">64%</strong></div>
            <span>返航余量 30%<br><b id="route-length">约 320 m</b></span>
          </div>
        </div>
        <div class="route-section route-validation-section">
          <div class="route-section-title">基础校验准则 <span>固定展示</span></div>
          <ol class="route-validation-rules">
            <li>航点数量为 2–120 个，必须形成可执行航线。</li>
            <li>纬度须在 -90～90，经度须在 -180～180。</li>
            <li>飞行高度须在 10～120 m，巡航速度须在 1～15 m/s。</li>
            <li>相邻航点不得重合，单段航程不得超过 5 km。</li>
            <li>全航线总航程不得超过 30 km。</li>
          </ol>
          <p class="route-validation-help">未通过时保留草稿并逐项提示；禁飞区、建筑缓冲和飞机性能数据接入后再执行正式空间校验。</p>
          <div class="route-validation-heading">本次校验结果 <span id="check-count" class="status-pill status-blue">尚未校验</span></div>
          <div class="check-list" id="route-validation-results">
            <div class="check-item"><i class="check-icon">i</i>保存或点击“基础校验”后显示结果</div>
          </div>
        </div>
      </aside>

      <footer class="route-footer">
        <div class="route-version">
          <span class="version-pill" id="route-version-pill">${isRecheck ? "复检 · 新航线" : "巡检 · 沿用历史航线"}</span>
          <span>航点：<b id="waypoint-count">${routePoints.length}</b></span>
          <span>飞手：王飞手 · 修改于 10:36</span>
        </div>
        <div class="route-footer-actions">
          <button class="ghost-btn" data-action="clear-route">清空航点</button>
          <button class="secondary-btn" data-action="validate-route">基础校验</button>
          <button class="primary-btn" data-action="save-route">${isRecheck ? "保存新航线并校验" : "核对并保存航线"}</button>
          <button class="ghost-btn" type="button" disabled title="地图禁飞区、建筑缓冲和飞机性能参数接入后才能提交执行">提交执行（待接入）</button>
        </div>
      </footer>
    </section>
  `;
}

function resolveTaskRois(task) {
  if (!task) return [];
  const explicit = Array.isArray(task.roiIds)
    ? ROI_ITEMS.filter((roi) => task.roiIds.includes(roi.id))
    : [];
  if (explicit.length) return explicit;
  const regionTokens = String(task.region || "")
    .split(/[\/、,，\s]+/)
    .filter(Boolean);
  return ROI_ITEMS.filter((roi) =>
    regionTokens.some((token) => roi.region.includes(token) || token.includes(roi.region)),
  );
}

function fieldFlight() {
  return `
    ${pageHead(
      "设备与飞行",
      "显示飞前检查、实时遥测、当前航点和异常中止入口。",
      `<span class="status-pill status-orange">待起飞</span>
       <button class="primary-btn" data-action="start-flight">开始执行</button>`,
    )}
    <div class="dashboard-grid">
      ${mapCanvas({ title: "实时遥测 · 计划航线 / 实际轨迹", showNoFly: true, eventPins: false })}
      <div class="stack">
        <section class="card">
          <div class="card-head"><div class="card-title">飞前检查</div><span class="card-extra">4 / 5 完成</span></div>
          <div class="card-body">
            <div class="check-list">
              <div class="check-item"><i class="check-icon">✓</i>桨叶、机架与载荷固定检查完成</div>
              <div class="check-item"><i class="check-icon">✓</i>电池健康度 96%，返航余量 30%</div>
              <div class="check-item"><i class="check-icon">✓</i>遥控链路与 4G 链路正常</div>
              <div class="check-item"><i class="check-icon">✓</i>空域与天气条件复核完成</div>
              <div class="check-item warn"><i class="check-icon">!</i>等待飞控任务 ACK 确认</div>
            </div>
          </div>
        </section>
        <section class="card">
          <div class="card-head"><div class="card-title">实时状态</div><span class="card-extra">10:48:22</span></div>
          <div class="card-body">
            <div class="detail-list">
              <div class="detail-row"><span>当前航点</span><b>3 / 8</b></div>
              <div class="detail-row"><span>飞行高度</span><b>25.2 m</b></div>
              <div class="detail-row"><span>速度</span><b>4.3 m/s</b></div>
              <div class="detail-row"><span>剩余电量</span><b>82%</b></div>
              <div class="detail-row"><span>链路状态</span><b><span class="status-pill status-green">正常</span></b></div>
            </div>
          </div>
        </section>
      </div>
    </div>
  `;
}

function fieldRecords() {
  return `
    ${pageHead(
      "回传记录",
      "保留计划航线、实际轨迹、航线版本、拍摄点与数据完整性。",
      `<button class="secondary-btn" data-action="export-flight-record">导出记录</button>`,
    )}
    <section class="card">
      <div class="card-head">
        <div class="card-title">架次记录</div>
        <span class="card-extra">计划与实际差异实时归档</span>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead><tr><th>架次</th><th>任务</th><th>类型</th><th>执行时间</th><th>航线版本</th><th>飞手</th><th>状态</th><th>照片</th><th>时长</th></tr></thead>
          <tbody>
            ${FLIGHT_RECORDS.map(
              (record) => {
                const recordIsRecheck = /复检/.test(record.task);
                return `
                <tr>
                  <td>${escapeHtml(record.id)}</td>
                  <td class="title-cell">${escapeHtml(record.task)}</td>
                  <td><span class="task-tag-chip ${recordIsRecheck ? "recheck" : "inspection"}">${recordIsRecheck ? "复检" : "巡检"}</span></td>
                  <td>${escapeHtml(record.date)}</td>
                  <td>${escapeHtml(record.routeVersion)}</td>
                  <td>${escapeHtml(record.pilot)}</td>
                  <td>${statusPill(record.result, record.result === "已完成" ? "green" : "orange")}</td>
                  <td>${escapeHtml(record.photos)}</td>
                  <td>${escapeHtml(record.duration)}</td>
                </tr>
              `;
              },
            ).join("")}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function rectificationDateKey(value) {
  const parsed = new Date(value || "");
  if (Number.isNaN(parsed.getTime())) return "";
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
}

function filteredRectificationRecords() {
  const keyword = rectificationRecordState.keyword.trim().toLowerCase();
  return RECTIFICATION_RECORDS.filter((record) => {
    if (rectificationRecordState.status && record.status !== rectificationRecordState.status) {
      return false;
    }
    if (
      keyword &&
      !`${record.id} ${record.title} ${record.department || ""} ${record.status || ""}`
        .toLowerCase()
        .includes(keyword)
    ) {
      return false;
    }
    if (rectificationRecordState.date) {
      const rawTime =
        record.submittedAt || record.reviewedAt || record.closedAt || record.updatedAt || record.createdAt || "";
      if (rectificationDateKey(rawTime) !== rectificationRecordState.date) return false;
    }
    return true;
  });
}

function rectificationDecisionLabel(record) {
  if (record.reviewDecision === "PASS") return "合格";
  if (record.reviewDecision === "RETURN") return "不合格 · 退回整改";
  if (record.reviewDecision === "DISPATCH_RETURN") return "存疑 · 返回受理";
  if (record.column === "closed") return "已结项";
  return "待受理审理";
}

function rectificationRecordRowsMarkup() {
  const rows = filteredRectificationRecords();
  if (!rows.length) {
    return '<tr><td colspan="6"><div class="empty-state">当前筛选条件下暂无处置记录</div></td></tr>';
  }
  return rows
    .map((record) => {
      const submittedDate = new Date(record.submittedAt || "");
      const submitted = !record.submittedAt
        ? "尚未提交"
        : Number.isNaN(submittedDate.getTime())
          ? String(record.submittedAt)
          : submittedDate.toLocaleString("zh-CN", { hour12: false });
      return `
        <tr>
          <td>${escapeHtml(record.id)}</td>
          <td class="title-cell">${escapeHtml(record.title)}</td>
          <td>${priorityBadge(record.priority)}</td>
          <td>${statusPill(record.status, record.column === "closed" ? "green" : "blue")}</td>
          <td>${escapeHtml(submitted)}</td>
          <td>${escapeHtml(rectificationDecisionLabel(record))}</td>
        </tr>
      `;
    })
    .join("");
}

function fieldRectificationRecords() {
  const statuses = [
    ...new Set([
      ...RECTIFICATION_RECORDS.map((record) => record.status).filter(Boolean),
      "待接单",
      "待派发",
      "整改中",
      "已退回补拍",
      "待验收",
      "待受理部门验收",
      "待结项",
      "待受理复核",
      "已关闭",
    ]),
  ];
  return `
    ${pageHead(
      "处置记录",
      "集中展示本部门所有整改过的任务工单，支持按时间、状态、编号筛选和关键词搜索。",
      `<span class="status-pill status-blue">共 ${filteredRectificationRecords().length} 项</span>`,
    )}
    <section class="card">
      <div class="card-head">
        <div>
          <div class="card-title">整改处置记录</div>
          <div class="card-extra">仅显示当前部门；按编号、名称、时间或状态组合筛选</div>
        </div>
        <span class="card-extra" data-rectification-record-count>共 ${filteredRectificationRecords().length} 项</span>
      </div>
      <div class="card-body">
        <div class="review-toolbar rectification-record-toolbar">
          <input data-rectification-record-keyword value="${escapeHtml(rectificationRecordState.keyword)}" placeholder="输入编号、工单名称或状态搜索" aria-label="按编号搜索处置记录" />
          <select data-rectification-record-status aria-label="按状态筛选处置记录">
            <option value="">全部状态</option>
            ${statuses.map((status) => `<option value="${escapeHtml(status)}" ${rectificationRecordState.status === status ? "selected" : ""}>${escapeHtml(status)}</option>`).join("")}
          </select>
          <input type="date" data-rectification-record-date value="${escapeHtml(rectificationRecordState.date)}" aria-label="按时间筛选处置记录" />
          <button type="button" class="primary-btn" data-action="search-rectification-records">搜索</button>
          <button type="button" class="secondary-btn" data-action="reset-rectification-records">重置</button>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr><th>工单</th><th>整改事项</th><th>风险等级</th><th>当前状态</th><th>证据提交</th><th>验收结果</th></tr></thead>
            <tbody id="rectification-record-rows">${rectificationRecordRowsMarkup()}</tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

function fieldRectify() {
  const workOrders = WORK_ORDERS.filter((order) => order.column !== "closed");
  return `
    ${pageHead(
      "整改反馈",
      "本部门待反馈整改任务集中展示，点击任一任务弹出悬浮窗，上传整改后的视频并点击“上传至受理”即可。",
      `<span class="status-pill status-blue">待反馈 ${workOrders.filter((order) => ["todo", "doing"].includes(order.column)).length} 项</span>`,
    )}
    <section class="card rectification-feedback-card">
      <div class="card-head">
        <div>
          <div class="card-title">整改任务列表</div>
          <div class="card-extra">整改人员按部门账号统一上传，不对应个人“师傅”角色</div>
        </div>
        <span class="card-extra">共 ${workOrders.length} 项</span>
      </div>
      <div class="card-body">
        <div class="role-entry-list rectification-feedback-list">
          ${workOrders.map((order) => {
            const canSubmit = ["todo", "doing"].includes(order.column);
            return `
              <div class="role-entry-row ${canSubmit ? "orange" : "green"}">
                <span class="role-entry-index"></span>
                <span class="role-entry-copy">
                  <strong>${escapeHtml(order.title)}</strong>
                  <small>${escapeHtml(order.id)} · ${escapeHtml(order.department || "责任部门")} · 整改人员 · ${escapeHtml(order.deadline || "待处理")}</small>
                </span>
                <em>${priorityBadge(order.priority)} · ${escapeHtml(order.status)}</em>
                <button
                  type="button"
                  class="${canSubmit ? "primary-btn" : "secondary-btn"}"
                  data-action="${canSubmit ? "open-rectification" : "view-workorder"}"
                  data-id="${escapeHtml(order.id)}"
                >${canSubmit ? "上传整改视频" : "查看进度"}</button>
              </div>
            `;
          }).join("") || '<div class="empty-state">当前没有需要反馈的整改任务。</div>'}
        </div>
      </div>
    </section>
    <section class="card" style="margin-top:16px">
      <div class="card-body">
        <div class="page-note">
          <strong>整改流程：</strong>整改人员上传整改后视频 → 提交受理部门审理。受理判定合格后转派遣部门结项；只有证据存疑时，由受理部门直接联系飞手复检。不是所有整改都必须复检，派遣部门只在巡检任务中联系飞手。
        </div>
      </div>
    </section>
  `;
}

const pages = {
  "field-map": fieldMap,
  "field-route": fieldRoute,
  "field-flight": fieldFlight,
  "field-records": fieldRecords,
  "field-rectify": fieldRectify,
  "field-rectification-records": fieldRectificationRecords,
};

export function renderFieldPage(pageId, {
  rectificationWorkOrderId,
  fieldPosition = "pilot",
  routeTaskId = "",
} = {}) {
  if (pageId === "field-tasks") {
    return fieldTasks(fieldPosition);
  }
  if (pageId === "field-rectify") {
    return fieldRectify(rectificationWorkOrderId);
  }
  if (pageId === "field-route") {
    const task =
      FLIGHT_TASKS.find((item) => item.id === routeTaskId) ||
      FLIGHT_TASKS[0];
    if (!task) return fieldTasks(fieldPosition);
    return fieldRoute(task, resolveTaskRois(task));
  }
  return (pages[pageId] || (() => fieldTasks(fieldPosition)))();
}

function renderRouteOverlay() {
  const svg = document.querySelector("#route-line");
  if (!svg) return;

  const points = routePoints.map((point) => `${point.x},${point.y}`).join(" ");
  svg.innerHTML = `
    <polyline points="${points}" fill="none" stroke="rgba(18,94,195,.17)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    <polyline points="${points}" fill="none" stroke="#1769e0" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
    ${routePoints
      .map(
        (point, index) => `
          <circle cx="${point.x}" cy="${point.y}" r="1.15" fill="white" stroke="#1769e0" stroke-width=".65" vector-effect="non-scaling-stroke" />
          <text x="${point.x}" y="${point.y - 2.2}" text-anchor="middle" font-size="1.55" font-weight="700" fill="#115bc8">${index + 1}</text>
        `,
      )
      .join("")}
  `;
  renderRouteMetrics();
}

function renderRouteMetrics() {
  const count = document.querySelector("#waypoint-count");
  const length = document.querySelector("#route-length");
  const battery = document.querySelector("#battery-value");
  let distance = 0;
  for (let index = 1; index < routePoints.length; index += 1) {
    const previous = routePoints[index - 1];
    const current = routePoints[index];
    if (
      Number.isFinite(Number(previous.longitude)) &&
      Number.isFinite(Number(previous.latitude)) &&
      Number.isFinite(Number(current.longitude)) &&
      Number.isFinite(Number(current.latitude))
    ) {
      const radius = 6_371_000;
      const radians = (degrees) => (Number(degrees) * Math.PI) / 180;
      const latitude1 = radians(previous.latitude);
      const latitude2 = radians(current.latitude);
      const latitudeDelta = latitude2 - latitude1;
      const longitudeDelta = radians(current.longitude - previous.longitude);
      const value =
        Math.sin(latitudeDelta / 2) ** 2 +
        Math.cos(latitude1) * Math.cos(latitude2) * Math.sin(longitudeDelta / 2) ** 2;
      distance += 2 * radius * Math.asin(Math.min(1, Math.sqrt(value)));
    }
  }
  if (count) count.textContent = String(routePoints.length);
  if (length) {
    length.textContent = distance >= 1000
      ? `约 ${(distance / 1000).toFixed(2)} km`
      : `约 ${Math.round(distance)} m`;
  }
  if (battery) {
    battery.textContent = `${Math.min(92, Math.round(34 + distance / 90))}%`;
  }
}

function applyRouteHistoryParameters(parameters = {}) {
  const setRange = (id, outputId, value, suffix) => {
    const input = document.querySelector(`#${id}`);
    const output = document.querySelector(`#${outputId}`);
    if (!input || value == null || !Number.isFinite(Number(value))) return;
    input.value = String(value);
    if (output) output.textContent = `${input.value}${suffix}`;
  };
  setRange("altitude-range", "altitude-value", parameters.altitude, " m");
  setRange("speed-range", "speed-value", parameters.speed, " m/s");
  setRange("hover-range", "hover-value", parameters.hover, " s");
}

function setRouteHistoryBanner(text, tone = "") {
  const banner = document.querySelector("#route-history-banner");
  const label = document.querySelector("#route-history-text");
  if (banner && tone) {
    banner.classList.remove("lookup-failed", "history-loaded");
    if (tone) banner.classList.add(tone);
  }
  if (label) label.textContent = text;
}

function applyRouteHistoryData(data) {
  if (!data || !data.latest || !Array.isArray(data.latest.waypoints) || !data.latest.waypoints.length) {
    setRouteHistoryBanner(
      "未找到已保存的历史航线，已显示默认航线草稿；请核对航点后保存，下一次将自动沿用。",
      "lookup-failed",
    );
    return false;
  }
  const points = data.latest.waypoints
    .map((waypoint, index) => {
      const longitude = Number(waypoint.longitude);
      const latitude = Number(waypoint.latitude);
      const mapped =
        Number.isFinite(longitude) && Number.isFinite(latitude)
          ? routeProjection.toMap(longitude, latitude)
          : { x: Number(waypoint.mapX) || 50, y: Number(waypoint.mapY) || 50 };
      return {
        x: Number(clamp(mapped.x, 2, 98).toFixed(2)),
        y: Number(clamp(mapped.y, 2, 98).toFixed(2)),
        longitude: Number.isFinite(longitude) ? longitude : undefined,
        latitude: Number.isFinite(latitude) ? latitude : undefined,
        label: waypoint.label || (index === 0 ? "起飞点" : `观察点 ${index}`),
        index: index + 1,
      };
    })
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (points.length < 2) {
    setRouteHistoryBanner("历史航线数据不完整，已保留默认航线草稿，请重新核对。", "lookup-failed");
    return false;
  }
  routePoints = points;
  routeHistorySourceTaskId = data.source === "history" ? data.sourceTaskId || data.latest.taskId : "";
  routeHistorySourceRouteId = data.latest.id || "";
  routeHistoryVersion = Number(data.latest.version || 0);
  applyRouteHistoryParameters(data.latest.parameters || {});
  const versionPill = document.querySelector("#route-version-pill");
  if (versionPill) {
    versionPill.textContent =
      data.source === "history"
        ? `巡检 · 沿用 ${data.sourceTaskId || data.latest.taskId} 历史 V${routeHistoryVersion}`
        : `巡检 · 历史航线 V${routeHistoryVersion}`;
  }
  setRouteHistoryBanner(
    data.source === "history"
      ? `已自动载入同区域巡检任务 ${data.sourceTaskId || data.latest.taskId} 曾经保存的航线 V${routeHistoryVersion}，飞手核对航点与参数后即可保存沿用。`
      : `已自动载入本任务曾经保存的航线 V${routeHistoryVersion}，飞手核对航点与参数后即可保存沿用。`,
    "history-loaded",
  );
  renderRouteOverlay();
  return true;
}

export function getRouteContextMeta() {
  return {
    taskId: routeTaskContextId,
    taskTag: routeTaskIsRecheck ? "复检" : "巡检",
    sourceTaskId: routeHistorySourceTaskId,
    sourceRouteId: routeHistorySourceRouteId,
  };
}

export function markRouteSaved(route) {
  if (!route) return;
  routeHistorySourceRouteId = route.id || routeHistorySourceRouteId;
  routeHistoryVersion = Number(route.version || routeHistoryVersion || 0);
  routeHistoryLoadedForTaskId = routeTaskContextId;
  const versionPill = document.querySelector("#route-version-pill");
  if (versionPill) {
    versionPill.textContent = routeTaskIsRecheck
      ? `复检 · 新航线 V${routeHistoryVersion}`
      : `巡检 · 已保存 V${routeHistoryVersion}`;
  }
}

export function mountFieldPage(pageId, { toast }) {
  if (pageId === "field-tasks") {
    document.querySelectorAll("[data-field-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        const kind = button.dataset.fieldTab;
        document.querySelectorAll("[data-field-tab]").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");
        document.querySelectorAll("#field-task-grid [data-kind]").forEach((item) => {
          item.classList.toggle("hidden", kind !== "all" && item.dataset.kind !== kind);
        });
      });
    });
  }

  if (pageId === "field-rectification-records") {
    const rows = document.querySelector("#rectification-record-rows");
    const keyword = document.querySelector("[data-rectification-record-keyword]");
    const status = document.querySelector("[data-rectification-record-status]");
    const date = document.querySelector("[data-rectification-record-date]");
    const count = document.querySelector("[data-rectification-record-count]");
    if (!rows || !keyword || !status || !date) return;
    let timer = null;
    const paint = () => {
      rectificationRecordState.keyword = keyword.value.trim();
      rectificationRecordState.status = status.value || "";
      rectificationRecordState.date = date.value || "";
      rows.innerHTML = rectificationRecordRowsMarkup();
      if (count) count.textContent = `共 ${filteredRectificationRecords().length} 项`;
    };
    keyword.addEventListener("input", () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 220);
    });
    keyword.addEventListener("keydown", (event) => {
      if (event.key === "Enter") paint();
    });
    status.addEventListener("change", paint);
    date.addEventListener("change", paint);
    date.addEventListener("input", paint);
    document.querySelector('[data-action="search-rectification-records"]')?.addEventListener("click", paint);
    document.querySelector('[data-action="reset-rectification-records"]')?.addEventListener("click", () => {
      rectificationRecordState.keyword = "";
      rectificationRecordState.status = "";
      rectificationRecordState.date = "";
      keyword.value = "";
      status.value = "";
      date.value = "";
      paint();
    });
  }

  if (pageId === "field-route") {
    const map = document.querySelector("#route-map");
    const mapCanvas = map?.querySelector(".demo-map");
    renderRouteOverlay();

    mapCanvas?.addEventListener("click", (event) => {
      const rect = mapCanvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * 100;
      const y = ((event.clientY - rect.top) / rect.height) * 100;
      if (x < 2 || x > 98 || y < 2 || y > 98) return;
      const coordinate = coordinateAtMapPoint(routeProjection, x, y);
      routePoints.push({
        x: Number(x.toFixed(2)),
        y: Number(y.toFixed(2)),
        ...coordinate,
        label: `观察点 ${routePoints.length + 1}`,
        index: routePoints.length + 1,
      });
      renderRouteOverlay();
      toast(`已添加第 ${routePoints.length} 个航点`, "info");
    });

    const bindRange = (id, outputId, suffix) => {
      const input = document.querySelector(`#${id}`);
      const output = document.querySelector(`#${outputId}`);
      input?.addEventListener("input", () => {
        if (output) output.textContent = `${input.value}${suffix}`;
      });
    };

    bindRange("altitude-range", "altitude-value", " m");
    bindRange("speed-range", "speed-value", " m/s");
    bindRange("hover-range", "hover-value", " s");

    if (
      !routeTaskIsRecheck &&
      routeTaskContextId &&
      routeHistoryLoadedForTaskId !== routeTaskContextId
    ) {
      const taskId = routeTaskContextId;
      routeHistoryLoadedForTaskId = taskId;
      api
        .getRoutePlans(taskId)
        .then((data) => {
          if (routeTaskContextId !== taskId) return;
          applyRouteHistoryData(data);
        })
        .catch((error) => {
          if (routeTaskContextId !== taskId) return;
          setRouteHistoryBanner(
            `历史航线加载失败：${error.message || "请稍后重试"}；当前保留默认航线草稿。`,
            "lookup-failed",
          );
        });
    }
  }
}

export function clearRoutePoints() {
  routePoints = [];
  renderRouteOverlay();
}

export function getRouteDraft() {
  return {
    waypoints: routePoints.map((point, index) => ({
      sequence: index + 1,
      longitude: Number(point.longitude),
      latitude: Number(point.latitude),
      mapX: point.x,
      mapY: point.y,
      label: point.label,
      action:
        index === 0
          ? "TAKE_OFF"
          : index === routePoints.length - 1
            ? "RETURN_HOME"
            : "TAKE_PHOTO",
    })),
    parameters: {
      altitude: Number(document.querySelector("#altitude-range")?.value || 25),
      speed: Number(document.querySelector("#speed-range")?.value || 4.5),
      hover: Number(document.querySelector("#hover-range")?.value || 3),
    },
  };
}

export function resetRoutePoints() {
  routePoints = defaultTaskRoute(routeProjection);
  renderRouteOverlay();
}

export function renderRouteValidation(validation) {
  const heading = document.querySelector("#check-count");
  const results = document.querySelector("#route-validation-results");
  if (heading) {
    heading.textContent = validation.valid
      ? "基础校验通过"
      : `${validation.issues.length} 项待处理`;
    heading.className = validation.valid
      ? "status-pill status-green"
      : "status-pill status-red";
  }
  if (results) {
    const passed = validation.valid
      ? '<div class="check-item"><i class="check-icon">✓</i>航点数量、经纬度、高度、速度与航段距离均符合准则</div>'
      : validation.issues
        .map((issue) => `<div class="check-item error"><i class="check-icon">×</i>${escapeHtml(issue)}</div>`)
        .join("");
    const warnings = validation.warnings
      .map((warning) => `<div class="check-item warn"><i class="check-icon">!</i>${escapeHtml(warning)}</div>`)
      .join("");
    results.innerHTML = `${passed}${warnings}`;
  }
}
