export type WorkflowStateType =
  | 'triage'
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'completed'
  | 'canceled';

export interface LinearUser {
  id: string;
  name: string;
  displayName: string;
  email?: string | null;
  avatarUrl?: string | null;
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
}

export interface LinearState {
  id: string;
  name: string;
  color: string;
  type: WorkflowStateType;
  position: number;
}

export interface LinearLabel {
  id: string;
  name: string;
  color: string;
}

export interface LinearProject {
  id: string;
  name: string;
  state: string;
  color?: string | null;
}

export interface LinearCycle {
  id: string;
  number: number;
  name?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
}

export interface LinearIssueSummary {
  id: string;
  identifier: string;
  title: string;
  priority: number;
  priorityLabel: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  dueDate?: string | null;
  state: Pick<LinearState, 'id' | 'name' | 'color' | 'type'>;
  assignee?: Pick<LinearUser, 'id' | 'name' | 'displayName' | 'avatarUrl'> | null;
  project?: Pick<LinearProject, 'id' | 'name' | 'color'> | null;
  cycle?: Pick<LinearCycle, 'id' | 'number' | 'name'> | null;
  parent?: { id: string; identifier: string; title: string } | null;
  subIssueStats?: { total: number; completed: number };
  labels: LinearLabel[];
}

export interface LinearComment {
  id: string;
  body: string;
  createdAt: string;
  user?: Pick<LinearUser, 'id' | 'name' | 'displayName'> | null;
}

export interface LinearIssueDetail extends LinearIssueSummary {
  description?: string | null;
  estimate?: number | null;
  team: LinearTeam;
  parent?: { id: string; identifier: string; title: string } | null;
  children: Array<{
    id: string;
    identifier: string;
    title: string;
    priority: number;
    state: Pick<LinearState, 'id' | 'name' | 'color' | 'type'>;
  }>;
  comments: LinearComment[];
}

export interface BoardFilters {
  teamId?: string;
  projectId?: string;
  cycleId?: string;
  assigneeId?: string | null;
  stateId?: string;
  labelId?: string;
  priority?: number;
  query?: string;
  includeCompleted?: boolean;
  hideSubIssues?: boolean;
}

export interface BoardPayload {
  needsAuth?: boolean;
  authError?: string;
  viewer?: LinearUser;
  teams: LinearTeam[];
  activeTeamId?: string;
  states: LinearState[];
  labels: LinearLabel[];
  members: LinearUser[];
  projects: LinearProject[];
  cycles: LinearCycle[];
  issues: LinearIssueSummary[];
  hasNextPage: boolean;
  endCursor?: string | null;
  appliedFilters: BoardFilters;
}

export const STATE_TYPE_ORDER: Record<WorkflowStateType, number> = {
  triage: 0,
  backlog: 1,
  unstarted: 2,
  started: 3,
  completed: 4,
  canceled: 5,
};

export const PRIORITY_META: Record<
  number,
  { label: string; shortLabel: string; color: string }
> = {
  0: { label: 'No priority', shortLabel: 'None', color: 'var(--text-tertiary)' },
  1: { label: 'Urgent', shortLabel: 'Urgent', color: '#E5484D' },
  2: { label: 'High', shortLabel: 'High', color: '#F76B15' },
  3: { label: 'Medium', shortLabel: 'Medium', color: '#E5A000' },
  4: { label: 'Low', shortLabel: 'Low', color: '#6E7781' },
};

export function sortStates(states: LinearState[]): LinearState[] {
  return [...states].sort((a, b) => {
    const typeDiff =
      (STATE_TYPE_ORDER[a.type] ?? 99) - (STATE_TYPE_ORDER[b.type] ?? 99);
    if (typeDiff !== 0) return typeDiff;
    return a.position - b.position;
  });
}
export interface UpdateHostStatus {
  installed: boolean;
  version: string | null;
  repoVersion: string | null;
  outOfSync: boolean;
  pointsElsewhere?: boolean;
}

export interface UpdateStatus {
  supported: boolean;
  hasUpdate: boolean;
  repoDir: string | null;
  branch: string | null;
  currentVersion: string;
  remoteVersion: string | null;
  localCommit: string | null;
  remoteCommit: string | null;
  behindCount: number;
  aheadCount: number;
  latestSubject: string | null;
  isDirty: boolean;
  localOutOfSync: boolean;
  hosts: {
    antigravity: UpdateHostStatus;
    codex: UpdateHostStatus;
  };
  checkedAt: string;
  error?: string;
}

export interface UpdateApplyResult {
  ok: boolean;
  pulled: boolean;
  previousCommit: string | null;
  newCommit: string | null;
  updatedHosts: Array<'antigravity' | 'codex'>;
  skippedHosts: string[];
  antigravityRefreshed: boolean;
  needsReopen: boolean;
  message: string;
  status?: UpdateStatus;
}

export const BOARD_VERSION = '0.5.3';
