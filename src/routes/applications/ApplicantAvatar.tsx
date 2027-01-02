import React from 'react'
import { EntityAvatar } from '@/components/workspace'
import { photoOf } from '@/lib/smePhoto'
import { displayName, type Application } from './applicationData'


/** The applicant's logo or photo when one is stored, otherwise their initials. */
export const ApplicantAvatar: React.FC<{ app: Application; size?: number }> = ({ app, size = 36 }) => (
    <EntityAvatar name={displayName(app)} photo={photoOf(app as any)} size={size} />
)
