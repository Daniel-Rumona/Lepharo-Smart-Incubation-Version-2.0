import { guideTarget, type PageGuideRegistration } from '@/components/guide-me'

/** Guide Me tours for the HSE Incidents workspace. */
export const INCIDENT_GUIDES: PageGuideRegistration = {
    pageId: 'hse-incidents',
    pageTitle: 'Incidents',
    guides: [
        {
            id: 'hse-incidents-overview',
            title: 'Quick tour',
            description: 'How the Incidents page is laid out: the period, the totals, the SME list and one SME’s safety record.',
            kind: 'page',
            order: 1,
            steps: [
                {
                    element: '.workspace-dashboard-filter',
                    skipMissingElement: true,
                    popover: {
                        title: 'Reporting period',
                        description: 'Every figure on the page is for the period chosen here. Reports are monthly, so a period counts each month it touches, up to this month. It is shared with the HSE dashboard.',
                        side: 'bottom',
                        align: 'end'
                    }
                },
                {
                    element: guideTarget('incident-metrics'),
                    popover: {
                        title: 'Incident totals',
                        description: 'The period’s incidents across the SMEs in the list: lost time injuries and fatalities, medical treatment and first aid cases, near misses and property damage. Zero incidents and Not reported count SMEs; select one to filter the list.',
                        side: 'bottom',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-filter-bar'),
                    popover: {
                        title: 'Find an SME',
                        description: 'The strip splits the SMEs into those with incidents, with zero incidents and those that have not reported every month. Search by name or sector, or open Filters for sector, risk assessment and training.',
                        side: 'bottom',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-list'),
                    popover: {
                        title: 'The SMEs',
                        description: 'Each row shows the SME’s incidents for the period (for example “1 LTI · 2 FAC”) and its status. Sort by most serious, not reported first or name.',
                        side: 'right',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-detail'),
                    skipMissingElement: true,
                    popover: {
                        title: 'The SME’s safety record',
                        description: 'Its incidents month by month, its baseline risk assessment and its OHS statutory training, each on its own tab.',
                        side: 'left',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-overview-action'),
                    popover: {
                        title: 'Overview',
                        description: 'Charts for the programme: incidents by month, risk assessments by sector and statutory training done.',
                        side: 'bottom',
                        align: 'end'
                    }
                },
                {
                    element: guideTarget('incident-export-action'),
                    popover: {
                        title: 'Export',
                        description: 'Download the list as a spreadsheet for the HSE monthly report, with every indicator, the risk assessment and each training.',
                        side: 'bottom',
                        align: 'end'
                    }
                }
            ]
        },
        {
            id: 'record-monthly-incidents',
            title: 'Record a month’s incidents',
            description: 'Capture an SME’s incident statistics for a month, or mark it as zero incidents.',
            kind: 'task',
            order: 2,
            steps: [
                {
                    element: guideTarget('record-incident-action'),
                    advanceOnClick: true,
                    popover: {
                        title: 'Record incidents',
                        description: 'Open the monthly incident form.',
                        side: 'bottom',
                        align: 'end',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-form-sme'),
                    waitForElement: 5000,
                    popover: {
                        title: 'SME and month',
                        description: 'Choose the SME and the month. If that month was already recorded, its figures load so you can correct them.',
                        side: 'bottom',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-form-zero'),
                    waitForElement: 3000,
                    popover: {
                        title: 'Zero incidents',
                        description: 'Tick this when the SME had no incidents that month. It still counts as reported.',
                        side: 'bottom',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-form-indicators'),
                    waitForElement: 3000,
                    popover: {
                        title: 'The indicators',
                        description: 'Fatalities, lost time injuries (LTI), medical treatment cases (MTC), first aid cases (FAC), near misses and property damage. Hover a label for what it measures.',
                        side: 'top',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-form-notes'),
                    waitForElement: 3000,
                    popover: {
                        title: 'Notes',
                        description: 'Say what happened and the corrective action taken.',
                        side: 'top',
                        align: 'start'
                    }
                },
                {
                    element: '.guide-record-incident-submit',
                    waitForElement: 3000,
                    popover: {
                        title: 'Save',
                        description: 'The month appears on the SME’s record and in the totals straight away.',
                        side: 'top',
                        align: 'end'
                    }
                }
            ]
        },
        {
            id: 'review-sme-incidents',
            title: 'Review an SME’s months',
            description: 'See which months an SME has reported and correct or fill in a month.',
            kind: 'task',
            order: 3,
            steps: [
                {
                    element: guideTarget('incident-view-action'),
                    advanceOnClick: true,
                    popover: {
                        title: 'Open an SME',
                        description: 'Select an SME in the list.',
                        side: 'right',
                        align: 'center',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-summary'),
                    waitForElement: 5000,
                    popover: {
                        title: 'The period',
                        description: 'Its incidents in the period and how many of the period’s months it has reported.',
                        side: 'bottom',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-history'),
                    waitForElement: 3000,
                    popover: {
                        title: 'Month by month',
                        description: 'The last twelve months. Not reported months have a Record button; recorded ones have Edit.',
                        side: 'left',
                        align: 'start'
                    }
                }
            ]
        },
        {
            id: 'update-risk-assessment',
            title: 'Update a risk assessment',
            description: 'Set the SME’s baseline risk assessment sector and mark the assessment done.',
            kind: 'task',
            order: 4,
            steps: [
                {
                    element: guideTarget('incident-view-action'),
                    advanceOnClick: true,
                    popover: {
                        title: 'Open an SME',
                        description: 'Select an SME in the list.',
                        side: 'right',
                        align: 'center',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-risk-tab'),
                    waitForElement: 5000,
                    advanceOnClick: true,
                    popover: {
                        title: 'Risk assessment',
                        description: 'Open the Risk assessment tab.',
                        side: 'bottom',
                        align: 'center',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-risk-panel'),
                    waitForElement: 3000,
                    popover: {
                        title: 'Sector and status',
                        description: 'The sector starts from the SME’s profile; change it if it belongs in another of the sixteen baseline risk assessments. Tick Assessment done and set the date it was done. Changes save as you make them.',
                        side: 'left',
                        align: 'start'
                    }
                }
            ]
        },
        {
            id: 'record-statutory-training',
            title: 'Record statutory training',
            description: 'Mark which OHS statutory trainings an SME has done.',
            kind: 'task',
            order: 5,
            steps: [
                {
                    element: guideTarget('incident-view-action'),
                    advanceOnClick: true,
                    popover: {
                        title: 'Open an SME',
                        description: 'Select an SME in the list.',
                        side: 'right',
                        align: 'center',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-training-tab'),
                    waitForElement: 5000,
                    advanceOnClick: true,
                    popover: {
                        title: 'Training',
                        description: 'Open the Training tab.',
                        side: 'bottom',
                        align: 'center',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-training-panel'),
                    waitForElement: 3000,
                    popover: {
                        title: 'The six trainings',
                        description: 'Legal liability, hazard identification and risk assessment, safety principles, fire fighting, first aid and HSE rep training. Switch each to Done once completed; changes save as you make them.',
                        side: 'left',
                        align: 'start'
                    }
                }
            ]
        },
        {
            id: 'hse-incidents-overview-charts',
            title: 'See the programme overview',
            description: 'Charts for incidents by month, risk assessments by sector and statutory training.',
            kind: 'task',
            order: 6,
            steps: [
                {
                    element: guideTarget('incident-overview-action'),
                    advanceOnClick: true,
                    popover: {
                        title: 'Overview',
                        description: 'Open the overview.',
                        side: 'bottom',
                        align: 'end',
                        showButtons: ['close']
                    }
                },
                {
                    element: guideTarget('incident-overview-trend'),
                    waitForElement: 5000,
                    popover: {
                        title: 'Incidents by month',
                        description: 'Twelve months of incidents, stacked by indicator, for the SMEs your filters leave.',
                        side: 'bottom',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-overview-sectors'),
                    waitForElement: 3000,
                    popover: {
                        title: 'Risk assessments by sector',
                        description: 'How many SMEs in each of the sixteen sectors have had their baseline risk assessment.',
                        side: 'right',
                        align: 'start'
                    }
                },
                {
                    element: guideTarget('incident-overview-training'),
                    waitForElement: 3000,
                    popover: {
                        title: 'Statutory training',
                        description: 'Done and not done for each of the six trainings.',
                        side: 'left',
                        align: 'start'
                    }
                }
            ]
        }
    ]
}
