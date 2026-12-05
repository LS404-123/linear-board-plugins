import React from 'react';
import type { WorkflowStateType } from '../shared.js';

export function StateIcon({
  type,
  color,
  size = 14,
}: {
  type: WorkflowStateType;
  color: string;
  size?: number;
}) {
  if (type === 'completed') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill={color} />
        <path
          d="M5.2 8.1L7.1 10L10.9 6.2"
          stroke="#ffffff"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (type === 'canceled') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" fill={color} fillOpacity="0.14" stroke={color} strokeWidth="1.4" />
        <path
          d="M5.7 5.7L10.3 10.3M10.3 5.7L5.7 10.3"
          stroke={color}
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (type === 'started') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.2" stroke={color} strokeWidth="1.5" />
        <path d="M8 3.6A4.4 4.4 0 0 1 8 12.4Z" fill={color} />
      </svg>
    );
  }

  if (type === 'backlog' || type === 'triage') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle
          cx="8"
          cy="8"
          r="6.2"
          stroke={color}
          strokeWidth="1.5"
          strokeDasharray="2.2 2.2"
        />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" stroke={color} strokeWidth="1.5" />
    </svg>
  );
}

export function PriorityIcon({
  priority,
  size = 13,
}: {
  priority: number;
  size?: number;
}) {
  if (priority === 1) {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-label="Urgent">
        <rect x="1.5" y="1.5" width="13" height="13" rx="3.2" fill="#E5484D" />
        <path d="M8 4.6V8.6" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="8" cy="11.2" r="0.95" fill="#fff" />
      </svg>
    );
  }

  const bars = priority === 2 ? 3 : priority === 3 ? 2 : priority === 4 ? 1 : 0;
  const activeColor =
    priority === 2 ? '#F76B15' : priority === 3 ? '#E5A000' : 'var(--text-secondary)';
  const mutedColor = 'var(--border-secondary)';

  if (bars === 0) {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-label="No priority">
        <path
          d="M3 8H5M7 8H9M11 8H13"
          stroke="var(--text-tertiary)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-label={`Priority ${priority}`}>
      <rect x="2.2" y="9" width="2.5" height="4.5" rx="0.8" fill={bars >= 1 ? activeColor : mutedColor} />
      <rect x="6.75" y="6" width="2.5" height="7.5" rx="0.8" fill={bars >= 2 ? activeColor : mutedColor} />
      <rect x="11.3" y="3" width="2.5" height="10.5" rx="0.8" fill={bars >= 3 ? activeColor : mutedColor} />
    </svg>
  );
}

export function SubIssueRingIcon({
  completed,
  total,
  size = 13,
}: {
  completed: number;
  total: number;
  size?: number;
}) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const r = 4.6;
  const circ = 2 * Math.PI * r;
  const dash = ratio * circ;

  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r={r}
        stroke="var(--border-secondary)"
        strokeWidth="2"
      />
      {ratio > 0 && (
        <circle
          cx="8"
          cy="8"
          r={r}
          stroke="var(--accent)"
          strokeWidth="2"
          strokeDasharray={`${dash} ${circ}`}
          strokeLinecap="round"
          transform="rotate(-90 8 8)"
        />
      )}
    </svg>
  );
}

export function UnassignedIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle
        cx="8"
        cy="8"
        r="6.2"
        stroke="var(--text-tertiary)"
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeDasharray="2 2"
      />
      <circle cx="8" cy="6.4" r="1.7" stroke="var(--text-tertiary)" strokeOpacity="0.65" strokeWidth="1.1" />
      <path
        d="M5.1 11.7C5.7 10.3 6.8 9.7 8 9.7C9.2 9.7 10.3 10.3 10.9 11.7"
        stroke="var(--text-tertiary)"
        strokeOpacity="0.65"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}
