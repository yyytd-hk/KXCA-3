import { escapeHtml } from "./ui.js";

export function navigationPages(meta) {
  return meta.nav.flatMap((item) => item.children || [item]);
}

export function activeNavigation(meta, pageId) {
  return meta.nav.find((item) => item.id === pageId || item.children?.some((child) => child.id === pageId));
}

export function taskHandoff(task) {
  const status = task.status || "待确认";
  const owner = task.owner || "待分配";
  if (status === "已完成" || status === "已关闭") return { stage: status, owner, action: "查看采集记录", next: "受理部门 · 审理并连接下一节点" };
  if (status === "待受理") return { stage: status, owner: "受理部门", action: "对紧急任务优先审理并决定是否立案", next: "派遣部门 · 整改调度" };
  if (status === "待下发" || (status === "待飞手规划" && owner === "待分配")) return { stage: "待下发", owner: "派遣部门", action: "明确巡检区域、周期与拍摄要求并下发", next: "飞手 · 任务池接单" };
  if (status === "待接单") return { stage: status, owner: "巡检飞手 · 待接单", action: "接收巡检任务", next: "接单飞手 · 规划航线" };
  if (status === "待飞手规划") return { stage: status, owner, action: "规划航线与采集方案", next: "当前飞手 · 执行采集" };
  if (["待执行", "执行中", "飞行中", "采集中"].includes(status)) return { stage: status, owner, action: "按要求采集并回传现场资料", next: "受理部门 · 审理" };
  return { stage: status, owner, action: "核对任务状态与处理要求", next: "待明确后续安排" };
}

export function workOrderHandoff(order) {
  const stage = order.status || "待确认";
  const assignee = [order.department, order.owner].filter(Boolean).join(" · ") || "责任部门 · 待分配";
  if (order.column === "closed" || stage === "已关闭") return { stage, owner: "已完成流转", action: "查看处置记录与验收结论", next: "已归档" };
  if (stage === "待结项") return { stage, owner: "派遣部门", action: "复核受理合格结果并执行结项", next: "结项归档；如不认可可退回受理重新检查" };
  if (stage === "待受理复核") return { stage, owner: "受理部门", action: "核对派遣退回意见，重新判断合格/不合格/存疑", next: "派遣部门 / 飞手 / 整改部门" };
  if (stage === "待管理确认") return { stage, owner: "总监督部门 · 复核 S0 结果", action: "审核并确认结项或退回", next: "受理部门与派遣部门归档处理结果" };
  if (stage === "待无人机复检") return { stage, owner: "受理部门 · 直接联系飞手复检", action: "受理部门直接发起飞手复检任务", next: "飞手回传复检影像 → 受理部门审理" };
  if (stage === "现场复核中") return { stage, owner: "受理部门", action: "受理部门直接联系飞手或现场核实", next: "合格结项；不合格继续整改" };
  if (order.column === "review") return { stage, owner: "受理部门 · 整改结果回流", action: "核验整改视频并判断合格 / 不合格 / 存疑", next: "合格 → 派遣结项；存疑 → 受理直接联系飞手复检；不合格 → 退回整改" };
  if (order.column === "todo") return { stage, owner: assignee, action: "本部门整改人员接收工单并开展整改", next: "本部门整改人员 · 上传整改视频至受理" };
  if (order.column === "doing") return { stage, owner: assignee, action: stage.includes("退回") ? "按受理退回意见补充整改与视频" : "完成整改并上传整改后视频", next: "受理部门 · 整改结果回流" };
  return { stage, owner: assignee, action: "查看工单处理要求", next: "待明确后续安排" };
}

export function handoffMarkup(info) {
  return `<dl class="handoff-strip" aria-label="当前处理责任">${[["当前阶段", info.stage], ["当前负责人", info.owner], ["待办动作", info.action], ["下一接收人 / 去向", info.next]].map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;
}
