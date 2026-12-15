// Chart images for the MOV engagement tracker in the PDF report, in the same
// Lepharo styling as the programme report charts.

import type Highcharts from 'highcharts'
import { renderHighchartsToPngDataUrl } from '@/utils/reportChartRenderer'
import { BRAND, STATUS, brandBase, categoryAxis, valueAxis, valueLabels } from '@/utils/consolidatedReportCharts'
import type { MovTrackerData } from '@/utils/movEngagementTracker'
import { seriesColors, STATUS_COLORS } from '@/lib/reportTemplates/lepharoBrand'

const cap = (s: string, max = 34) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

const barChart = (categories: string[], series: Highcharts.SeriesOptionsType[]): Highcharts.Options => ({
    ...brandBase,
    chart: { ...brandBase.chart, type: 'bar' },
    legend: { ...(brandBase.legend as any), enabled: series.length > 1 },
    xAxis: categoryAxis(categories.map(c => cap(c))),
    yAxis: valueAxis(),
    plotOptions: {
        bar: { borderWidth: 0, groupPadding: 0.12, pointPadding: 0.04 },
        series: { dataLabels: valueLabels }
    },
    series
})

const heightFor = (rows: number, perRow = 34) => Math.max(260, Math.min(720, 90 + rows * perRow))

export type MovTrackerChartImages = {
    byDepartment: { png: string; width: number; height: number }
    byRegion: { png: string; width: number; height: number }
    comparison?: { png: string; width: number; height: number }
    /** Interventions recorded vs MOVs sent, by department (when given). */
    recordedVsSent?: { png: string; width: number; height: number }
}

export async function renderMovTrackerCharts(
    t: MovTrackerData,
    gap?: { labels: string[]; series: { name: string; values: number[] }[] }
): Promise<MovTrackerChartImages> {
    const deptRows = t.departments
    const regionRows = t.regions.filter(r => (t.byRegion[r]?.received || 0) > 0)
    const width = 860

    const byDeptOptions = barChart(deptRows, [
        { type: 'bar', name: 'Approved MOVs', color: STATUS.done, data: deptRows.map(d => t.byDepartment[d]?.approved || 0) }
    ])
    const byRegionOptions = barChart(regionRows, [
        { type: 'bar', name: 'Approved MOVs', color: STATUS.done, data: regionRows.map(r => t.byRegion[r]?.approved || 0) }
    ])

    const dh = heightFor(deptRows.length)
    const rh = heightFor(regionRows.length, 40)
    const jobs: Promise<string>[] = [
        renderHighchartsToPngDataUrl(byDeptOptions, { width, height: dh }),
        renderHighchartsToPngDataUrl(byRegionOptions, { width, height: rh })
    ]

    const cmp = t.comparison
    let ch = 0
    if (cmp?.hasData) {
        const cmpOptions: Highcharts.Options = {
            ...brandBase,
            chart: { ...brandBase.chart, type: 'column' },
            xAxis: categoryAxis(deptRows.map(d => cap(d, 22))),
            yAxis: valueAxis(),
            plotOptions: {
                column: { borderWidth: 0, groupPadding: 0.12, pointPadding: 0.04 },
                series: { dataLabels: valueLabels }
            },
            series: [
                { type: 'column', name: cmp.label, color: '#' + STATUS_COLORS.neutral, data: deptRows.map(d => cmp.byDepartment[d]?.approved || 0) },
                { type: 'column', name: t.periodLabel, color: STATUS.done, data: deptRows.map(d => t.byDepartment[d]?.approved || 0) }
            ]
        }
        ch = 460
        jobs.push(renderHighchartsToPngDataUrl(cmpOptions, { width, height: ch }))
    }

    // Recorded (blue), captured (amber), sent (green): status colours by series name.
    const gh = gap?.labels.length ? heightFor(gap.labels.length, 22 + gap.series.length * 14) : 0
    const gapColors = gap ? seriesColors(gap.series.map(s => s.name)) : []
    const gapJob = gap?.labels.length
        ? renderHighchartsToPngDataUrl(
              barChart(
                  gap.labels,
                  gap.series.map((s, i) => ({ type: 'bar' as const, name: s.name, color: `#${gapColors[i]}`, data: s.values }))
              ),
              { width, height: gh }
          )
        : Promise.resolve('')

    const [[deptPng, regionPng, cmpPng], gapPng] = await Promise.all([Promise.all(jobs), gapJob])
    return {
        byDepartment: { png: deptPng, width, height: dh },
        byRegion: { png: regionPng, width, height: rh },
        ...(cmpPng ? { comparison: { png: cmpPng, width, height: ch } } : {}),
        ...(gapPng ? { recordedVsSent: { png: gapPng, width, height: gh } } : {})
    }
}
