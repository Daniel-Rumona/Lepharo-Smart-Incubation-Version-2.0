import Highcharts from "highcharts"
import type { ReportChartImage } from "@/utils/monthlyReportDocx"
import { renderHighchartsToPngDataUrl } from "@/utils/reportChartRenderer"
import { STATUS_COLORS } from "@/lib/reportTemplates/lepharoBrand"

type DeptPoint = {
  dept: string

  // Plan-side totals (from applications.interventions.required)
  required: number

  // Completion proxy (MOV / proof / confirmed / completed)
  completed: number

  // Workload in selected period (from assignedInterventions statuses in-range)
  assigned: number
  inProgress: number
  completedPeriod: number
}

type BuildParams = {
  periodLabel: string
  programName: string
  points: DeptPoint[]

  overall: {
    required: number
    completed: number
    pending: number
  }
}

const capLabel = (s: string, max = 32) =>
  s.length > max ? s.slice(0, max - 3) + "..." : s



// Lepharo look for the report charts (Word, PDF and PowerPoint exports).
// The report headings already name each chart, so the images carry no title.
export const BRAND = {
  maroon: "#7C1518",
  accent: "#DE2126",
  muted: "#B9A3A4",
  remaining: "#EAD9D9",
  ink: "#1F2128",
  slate: "#54595F",
  line: "#EAEAEA",
  font: "Arial, Helvetica, sans-serif",
}

// Status colours (green done, amber under way, blue assigned) shared with the report templates.
export const STATUS = {
  done: `#${STATUS_COLORS.done}`,
  active: `#${STATUS_COLORS.active}`,
  assigned: `#${STATUS_COLORS.assigned}`,
  problem: `#${STATUS_COLORS.problem}`,
}

export const brandBase: Highcharts.Options = {
  chart: { style: { fontFamily: BRAND.font }, spacing: [12, 16, 12, 12] },
  title: { text: undefined },
  subtitle: { text: undefined },
  credits: { enabled: false },
  legend: {
    align: "center",
    verticalAlign: "bottom",
    itemStyle: { color: BRAND.slate, fontWeight: "600", fontSize: "13px" },
  },
}

export const categoryAxis = (categories: string[]): Highcharts.XAxisOptions => ({
  categories,
  title: { text: undefined },
  lineColor: BRAND.line,
  tickLength: 0,
  labels: { style: { color: BRAND.slate, fontSize: "12px" } },
})

export const valueAxis = (extra: Highcharts.YAxisOptions = {}): Highcharts.YAxisOptions => ({
  min: 0,
  allowDecimals: false,
  title: { text: undefined },
  gridLineColor: BRAND.line,
  labels: { style: { color: "#7A7A7A", fontSize: "11px" } },
  ...extra,
})

export const valueLabels = {
  enabled: true,
  style: { textOutline: "none", fontWeight: "700", color: BRAND.ink, fontSize: "11px" },
}

export async function buildMeProgramDeptCharts(
  params: BuildParams
): Promise<ReportChartImage[]> {
  const { points, overall } = params

  // 0) Completion status for the period: completed vs outstanding interventions.
  // Figures appear on the slices, in the legend and as the total in the middle,
  // so they survive however the chart is scaled into a document.
  const total = (overall.completed || 0) + (overall.pending || 0)
  const overallDonutOptions: Highcharts.Options = {
    ...brandBase,
    chart: { ...brandBase.chart, type: "pie" },
    title: {
      text: `<span style="font-size:30px;font-weight:700;color:${BRAND.ink}">${total.toLocaleString("en-ZA")}</span><br/><span style="font-size:13px;color:${BRAND.slate}">interventions</span>`,
      align: "center",
      verticalAlign: "middle",
      y: -10,
      style: { fontFamily: BRAND.font },
    },
    legend: {
      ...(brandBase.legend as any),
      enabled: true,
      labelFormat: "{name}: {y} ({percentage:.0f}%)",
    },
    plotOptions: {
      pie: {
        innerSize: "62%",
        borderWidth: 2,
        borderColor: "#ffffff",
        showInLegend: true,
        dataLabels: [
          {
            enabled: true,
            distance: 18,
            format: "<b>{point.y}</b> ({point.percentage:.0f}%)",
            style: { textOutline: "none", color: BRAND.ink, fontSize: "14px", fontWeight: "400" },
            connectorColor: BRAND.muted,
          },
        ] as any,
      },
    },
    series: [
      {
        type: "pie",
        name: "Interventions",
        data: [
          { name: "Completed", y: overall.completed || 0, color: STATUS.done },
          { name: "Outstanding", y: overall.pending || 0, color: STATUS.active },
        ],
      },
    ],
  }

  // 1) Workload for the period, stacked by status. Departments with no work in
  // the period are left out (including "No department recorded" when it is 0).
  const workloadRows = points
    .map(p => ({ ...p, total: (p.assigned || 0) + (p.inProgress || 0) + (p.completedPeriod || 0) }))
    .filter(p => p.total > 0)
    .sort((a, b) => b.total - a.total)
  const workloadOptions: Highcharts.Options = {
    ...brandBase,
    chart: { ...brandBase.chart, type: "bar" },
    xAxis: categoryAxis(workloadRows.map(p => capLabel(p.dept || "No department recorded", 32))),
    yAxis: valueAxis({
      stackLabels: { enabled: true, style: { fontWeight: "700", textOutline: "none", color: BRAND.ink } },
    }),
    plotOptions: {
      bar: { borderWidth: 0, groupPadding: 0.1 },
      series: {
        stacking: "normal",
        dataLabels: {
          enabled: true,
          filter: { property: "y", operator: ">", value: 0 },
          style: { textOutline: "none", color: "#ffffff", fontSize: "10px", fontWeight: "600" },
        },
      },
    },
    series: [
      { type: "bar", name: "Assigned", color: STATUS.assigned, data: workloadRows.map(p => p.assigned || 0) },
      { type: "bar", name: "In Progress", color: STATUS.active, data: workloadRows.map(p => p.inProgress || 0) },
      { type: "bar", name: "Completed", color: STATUS.done, data: workloadRows.map(p => p.completedPeriod || 0) },
    ],
  }
  const workloadHeight = Math.max(300, Math.min(620, 110 + workloadRows.length * 44))

  const [donutPng, workloadPng] = await Promise.all([
    renderHighchartsToPngDataUrl(overallDonutOptions, { width: 860, height: 440 }),
    workloadRows.length
      ? renderHighchartsToPngDataUrl(workloadOptions, { width: 860, height: workloadHeight })
      : Promise.resolve(""),
  ])

  const charts: ReportChartImage[] = [
    {
      key: "confirmation",
      title: "3.3.1 Completion Status",
      pngDataUrl: donutPng,
      caption: "Interventions in the period: completed (evidence or confirmation) vs outstanding.",
      width: 620,
      height: 317,
    },
  ]
  if (workloadPng)
    charts.push({
      key: "workload",
      title: "3.3.2 Department Workload",
      pngDataUrl: workloadPng,
      caption: "Interventions in the period by status, by delivering department (M&E excluded).",
      width: 620,
      height: Math.round((workloadHeight / 860) * 620),
    })
  return charts
}
