import {
  BoardFilters,
  BoardPayload,
  LinearComment,
  LinearIssueDetail,
  LinearIssueSummary,
  LinearLabel,
  LinearTeam,
  LinearUser,
  sortStates,
} from './shared.js';

const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql';
const REQUEST_TIMEOUT_MS = 20_000;
const METADATA_TTL_MS = 5 * 60_000;

const ISSUE_CORE_FIELDS = `
  id
  identifier
  title
  priority
  priorityLabel
  url
  createdAt
  updatedAt
  dueDate
  state {
    id
    name
    color
    type
  }
  assignee {
    id
    name
    displayName
    avatarUrl
  }
  project {
    id
    name
    color
  }
  cycle {
    id
    number
    name
  }
  parent {
    id
    identifier
    title
  }
  labels(first: 8) {
    nodes {
      id
      name
      color
    }
  }
`;

const ISSUE_SUMMARY_FIELDS = `
  ${ISSUE_CORE_FIELDS}
  children(first: 15) {
    nodes {
      id
      state {
        type
      }
    }
  }
`;

type RawIssueSummary = Omit<LinearIssueSummary, 'labels' | 'subIssueStats'> & {
  labels?: { nodes: LinearLabel[] };
  children?: { nodes: Array<{ id: string; state?: { type?: string } }> };
};

function normalizeIssueSummary(raw: RawIssueSummary): LinearIssueSummary {
  const { children, labels, ...rest } = raw;
  const childNodes = children?.nodes ?? [];
  const subIssueStats =
    childNodes.length > 0
      ? {
          total: childNodes.length,
          completed: childNodes.filter(
            (c) => c.state?.type === 'completed' || c.state?.type === 'canceled',
          ).length,
        }
      : undefined;

  return {
    ...rest,
    subIssueStats,
    labels: labels?.nodes ?? [],
  };
}

export class LinearAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinearAuthError';
  }
}

export function resolveApiKey(rawKey = process.env.LINEAR_API_KEY): string | null {
  const trimmed = rawKey?.trim();
  if (!trimmed || trimmed === '${LINEAR_API_KEY}') {
    return null;
  }
  return trimmed;
}

type GraphQLFetcher = (
  query: string,
  variables?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

interface CachedTeamMeta {
  apiKey: string;
  expiresAt: number;
  states: BoardPayload['states'];
  labels: LinearLabel[];
  members: LinearUser[];
  projects: BoardPayload['projects'];
  cycles: BoardPayload['cycles'];
}

export function createLinearClient(
  apiKeyProvider: () => string | null = () => resolveApiKey(),
  endpoint = LINEAR_GRAPHQL_URL,
  fetchImpl: typeof fetch = fetch,
) {
  let bootstrapCache: {
    apiKey: string;
    expiresAt: number;
    viewer: LinearUser;
    teams: LinearTeam[];
  } | null = null;
  const teamMetaCache = new Map<string, CachedTeamMeta>();

  const graphql: GraphQLFetcher = async (query, variables = {}) => {
    const apiKey = apiKeyProvider();
    if (!apiKey) {
      throw new LinearAuthError(
        'Enter a Linear Personal API key in Linear Board Settings.',
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: apiKey,
        },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      });

      if (response.status === 401 || response.status === 403) {
        bootstrapCache = null;
        teamMetaCache.clear();
        throw new LinearAuthError(
          'Linear rejected the API key (401/403). Check it in Linear Board Settings.',
        );
      }

      const json = (await response.json()) as {
        data?: Record<string, unknown>;
        errors?: Array<{ message: string }>;
      };

      if (!response.ok) {
        const msg = json.errors?.[0]?.message || `HTTP ${response.status}`;
        throw new Error(`Linear API error: ${msg}`);
      }

      if (json.errors?.length) {
        const msg = json.errors.map((e) => e.message).join('; ');
        if (/authentication|unauthorized|invalid token/i.test(msg)) {
          bootstrapCache = null;
          teamMetaCache.clear();
          throw new LinearAuthError(msg);
        }
        throw new Error(msg);
      }

      return json.data ?? {};
    } finally {
      clearTimeout(timer);
    }
  };

  async function getBootstrap(forceRefresh = false): Promise<{
    apiKey: string;
    viewer: LinearUser;
    teams: LinearTeam[];
  }> {
    const apiKey = apiKeyProvider();
    if (!apiKey) {
      throw new LinearAuthError(
        'Enter a Linear Personal API key in Linear Board Settings.',
      );
    }

    const now = Date.now();
    if (
      !forceRefresh &&
      bootstrapCache &&
      bootstrapCache.apiKey === apiKey &&
      bootstrapCache.expiresAt > now
    ) {
      return {
        apiKey,
        viewer: bootstrapCache.viewer,
        teams: bootstrapCache.teams,
      };
    }

    const data = await graphql(`
      query Bootstrap {
        viewer {
          id
          name
          displayName
          email
          avatarUrl
        }
        teams(first: 50) {
          nodes {
            id
            key
            name
          }
        }
      }
    `);

    const viewer = data.viewer as LinearUser;
    const teams = ((data.teams as { nodes: LinearTeam[] })?.nodes ?? []).sort((a, b) =>
      a.key.localeCompare(b.key),
    );
    bootstrapCache = {
      apiKey,
      expiresAt: Date.now() + METADATA_TTL_MS,
      viewer,
      teams,
    };
    return { apiKey, viewer, teams };
  }

  function buildIssueFilter(
    teamId: string,
    filters: BoardFilters,
  ): Record<string, unknown> {
    const filter: Record<string, unknown> = {
      team: { id: { eq: teamId } },
    };

    if (!filters.includeCompleted || filters.stateId) {
      filter.state = {
        ...(filters.includeCompleted ? {} : { type: { nin: ['completed', 'canceled'] } }),
        ...(filters.stateId ? { id: { eq: filters.stateId } } : {}),
      };
    }
    if (filters.assigneeId === null) {
      filter.assignee = { null: true };
    } else if (filters.assigneeId) {
      filter.assignee = { id: { eq: filters.assigneeId } };
    }
    if (filters.labelId) {
      filter.labels = { some: { id: { eq: filters.labelId } } };
    }
    if (filters.projectId) {
      filter.project = { id: { eq: filters.projectId } };
    }
    if (filters.cycleId) {
      filter.cycle = { id: { eq: filters.cycleId } };
    }
    if (typeof filters.priority === 'number' && filters.priority >= 0) {
      filter.priority = { eq: filters.priority };
    }
    if (filters.hideSubIssues) {
      filter.parent = { null: true };
    }

    const q = filters.query?.trim();
    if (q) {
      const idMatch = q.match(/^[A-Za-z]+-(\d+)$/);
      if (idMatch) {
        filter.or = [
          { number: { eq: Number(idMatch[1]) } },
          { title: { containsIgnoreCase: q } },
        ];
      } else {
        filter.or = [
          { title: { containsIgnoreCase: q } },
          { description: { containsIgnoreCase: q } },
        ];
      }
    }

    return filter;
  }

  async function fetchTeamAndIssues(
    teamId: string,
    filter: Record<string, unknown>,
    pageSize: number,
    after: string | null,
    apiKey: string,
  ) {
    const data = await graphql(
      `
        query TeamBoard(
          $teamId: String!
          $filter: IssueFilter
          $first: Int!
          $after: String
        ) {
          team(id: $teamId) {
            states(first: 50) {
              nodes {
                id
                name
                color
                type
                position
              }
            }
            members(first: 100) {
              nodes {
                id
                name
                displayName
                email
                avatarUrl
              }
            }
            projects(first: 50) {
              nodes {
                id
                name
                state
                color
              }
            }
            cycles(first: 25) {
              nodes {
                id
                number
                name
                startsAt
                endsAt
                isActive
              }
            }
          }
          issueLabels(first: 150) {
            nodes {
              id
              name
              color
              team {
                id
              }
            }
          }
          issues(
            first: $first
            after: $after
            orderBy: updatedAt
            filter: $filter
          ) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              ${ISSUE_SUMMARY_FIELDS}
            }
          }
        }
      `,
      { teamId, filter, first: pageSize, after },
    );

    const teamData = data.team as {
      states: { nodes: BoardPayload['states'] };
      members: { nodes: LinearUser[] };
      projects: { nodes: BoardPayload['projects'] };
      cycles: { nodes: BoardPayload['cycles'] };
    };
    const labelsData = data.issueLabels as {
      nodes: Array<LinearLabel & { team?: { id: string } | null }>;
    };
    const issuesData = data.issues as {
      pageInfo: { hasNextPage: boolean; endCursor?: string | null };
      nodes: RawIssueSummary[];
    };

    const meta: CachedTeamMeta = {
      apiKey,
      expiresAt: Date.now() + METADATA_TTL_MS,
      states: sortStates(teamData?.states?.nodes ?? []),
      labels: (labelsData?.nodes ?? [])
        .filter((l) => !l.team || l.team.id === teamId)
        .map(({ id, name, color }) => ({ id, name, color }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      members: (teamData?.members?.nodes ?? []).sort((a, b) =>
        (a.displayName || a.name).localeCompare(b.displayName || b.name),
      ),
      projects: (teamData?.projects?.nodes ?? []).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
      cycles: (teamData?.cycles?.nodes ?? []).sort((a, b) => b.number - a.number),
    };
    teamMetaCache.set(teamId, meta);

    return { meta, issuesData };
  }

  async function fetchIssuesOnly(
    filter: Record<string, unknown>,
    pageSize: number,
    after: string | null,
  ) {
    const data = await graphql(
      `
        query IssuesOnly($filter: IssueFilter, $first: Int!, $after: String) {
          issues(
            first: $first
            after: $after
            orderBy: updatedAt
            filter: $filter
          ) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              ${ISSUE_SUMMARY_FIELDS}
            }
          }
        }
      `,
      { filter, first: pageSize, after },
    );

    return data.issues as {
      pageInfo: { hasNextPage: boolean; endCursor?: string | null };
      nodes: RawIssueSummary[];
    };
  }

  async function fetchBoard(
    input: BoardFilters & {
      team?: string;
      assignee?: string;
      after?: string;
      first?: number;
      forceRefresh?: boolean;
    } = {},
  ): Promise<BoardPayload> {
    try {
      const force = Boolean(input.forceRefresh);
      if (force) {
        teamMetaCache.clear();
      }

      const { apiKey, viewer, teams } = await getBootstrap(force);
      if (teams.length === 0) {
        return {
          viewer,
          teams: [],
          states: [],
          labels: [],
          members: [],
          projects: [],
          cycles: [],
          issues: [],
          hasNextPage: false,
          appliedFilters: {},
        };
      }

      let activeTeam = teams[0];
      const requestedTeam = input.teamId || input.team;
      if (requestedTeam) {
        const needle = requestedTeam.trim().toLowerCase();
        const found = teams.find(
          (t) =>
            t.id === requestedTeam ||
            t.key.toLowerCase() === needle ||
            t.name.toLowerCase() === needle,
        );
        if (found) activeTeam = found;
      }

      let assigneeId = input.assigneeId;
      if (assigneeId === undefined && input.assignee) {
        if (input.assignee.toLowerCase() === 'me') {
          assigneeId = viewer.id;
        } else if (input.assignee.toLowerCase() === 'all') {
          assigneeId = undefined;
        }
      }

      const appliedFilters: BoardFilters = {
        teamId: activeTeam.id,
        projectId: input.projectId || undefined,
        cycleId: input.cycleId || undefined,
        assigneeId,
        stateId: input.stateId || undefined,
        labelId: input.labelId || undefined,
        priority: input.priority,
        query: input.query?.trim() || undefined,
        includeCompleted: Boolean(input.includeCompleted),
        hideSubIssues: Boolean(input.hideSubIssues),
      };

      const filter = buildIssueFilter(activeTeam.id, appliedFilters);
      const pageSize = Math.min(Math.max(input.first ?? 80, 1), 100);
      const after = input.after ?? null;

      const cachedMeta = teamMetaCache.get(activeTeam.id);
      const isMetaValid =
        !force &&
        cachedMeta &&
        cachedMeta.apiKey === apiKey &&
        cachedMeta.expiresAt > Date.now();

      let meta: CachedTeamMeta;
      let issuesData: {
        pageInfo: { hasNextPage: boolean; endCursor?: string | null };
        nodes: RawIssueSummary[];
      };

      if (isMetaValid) {
        meta = cachedMeta;
        issuesData = await fetchIssuesOnly(filter, pageSize, after);
      } else {
        const res = await fetchTeamAndIssues(
          activeTeam.id,
          filter,
          pageSize,
          after,
          apiKey,
        );
        meta = res.meta;
        issuesData = res.issuesData;
      }

      return {
        viewer,
        teams,
        activeTeamId: activeTeam.id,
        states: meta.states,
        labels: meta.labels,
        members: meta.members,
        projects: meta.projects,
        cycles: meta.cycles,
        issues: (issuesData?.nodes ?? []).map(normalizeIssueSummary),
        hasNextPage: Boolean(issuesData?.pageInfo?.hasNextPage),
        endCursor: issuesData?.pageInfo?.endCursor ?? null,
        appliedFilters,
      };
    } catch (err) {
      if (err instanceof LinearAuthError) {
        return {
          needsAuth: true,
          authError: err.message,
          teams: [],
          states: [],
          labels: [],
          members: [],
          projects: [],
          cycles: [],
          issues: [],
          hasNextPage: false,
          appliedFilters: {},
        };
      }
      throw err;
    }
  }

  async function fetchIssueDetail(issueId: string): Promise<LinearIssueDetail> {
    const data = await graphql(
      `
        query IssueDetail($id: String!) {
          issue(id: $id) {
            ${ISSUE_CORE_FIELDS}
            description
            estimate
            team {
              id
              key
              name
            }
            children(first: 25) {
              nodes {
                id
                identifier
                title
                priority
                state {
                  id
                  name
                  color
                  type
                }
              }
            }
            comments(first: 50) {
              nodes {
                id
                body
                createdAt
                user {
                  id
                  name
                  displayName
                }
              }
            }
          }
        }
      `,
      { id: issueId },
    );

    const raw = data.issue as (RawIssueSummary & {
      description?: string | null;
      estimate?: number | null;
      team: LinearTeam;
      parent?: LinearIssueDetail['parent'];
      children?: { nodes: LinearIssueDetail['children'] };
      comments?: { nodes: LinearComment[] };
    }) | null;

    if (!raw) {
      throw new Error(`Issue not found: ${issueId}`);
    }

    return {
      ...normalizeIssueSummary(raw),
      description: raw.description ?? null,
      estimate: raw.estimate ?? null,
      team: raw.team,
      parent: raw.parent ?? null,
      children: raw.children?.nodes ?? [],
      comments: (raw.comments?.nodes ?? []).sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt),
      ),
    };
  }

  async function updateIssue(
    issueId: string,
    input: {
      title?: string;
      description?: string;
      stateId?: string;
      priority?: number;
      assigneeId?: string | null;
      projectId?: string | null;
      cycleId?: string | null;
      labelIds?: string[];
    },
  ): Promise<LinearIssueSummary> {
    const cleanInput: Record<string, unknown> = {};
    if (input.title !== undefined) cleanInput.title = input.title;
    if (input.description !== undefined) cleanInput.description = input.description;
    if (input.stateId !== undefined) cleanInput.stateId = input.stateId;
    if (input.priority !== undefined) cleanInput.priority = input.priority;
    if (input.assigneeId !== undefined) cleanInput.assigneeId = input.assigneeId;
    if (input.projectId !== undefined) cleanInput.projectId = input.projectId;
    if (input.cycleId !== undefined) cleanInput.cycleId = input.cycleId;
    if (input.labelIds !== undefined) cleanInput.labelIds = input.labelIds;

    const data = await graphql(
      `
        mutation UpdateIssue($id: String!, $input: IssueUpdateInput!) {
          issueUpdate(id: $id, input: $input) {
            success
            issue {
              ${ISSUE_SUMMARY_FIELDS}
            }
          }
        }
      `,
      { id: issueId, input: cleanInput },
    );

    const res = data.issueUpdate as {
      success: boolean;
      issue?: RawIssueSummary;
    };

    if (!res?.success || !res.issue) {
      throw new Error('Failed to update Linear issue.');
    }

    return normalizeIssueSummary(res.issue);
  }

  async function createIssue(input: {
    teamId: string;
    title: string;
    description?: string;
    stateId?: string;
    priority?: number;
    assigneeId?: string;
    projectId?: string;
    cycleId?: string;
    labelIds?: string[];
  }): Promise<LinearIssueSummary> {
    const cleanInput: Record<string, unknown> = {
      teamId: input.teamId,
      title: input.title,
    };
    if (input.description) cleanInput.description = input.description;
    if (input.stateId) cleanInput.stateId = input.stateId;
    if (typeof input.priority === 'number') cleanInput.priority = input.priority;
    if (input.assigneeId) cleanInput.assigneeId = input.assigneeId;
    if (input.projectId) cleanInput.projectId = input.projectId;
    if (input.cycleId) cleanInput.cycleId = input.cycleId;
    if (input.labelIds?.length) cleanInput.labelIds = input.labelIds;

    const data = await graphql(
      `
        mutation CreateIssue($input: IssueCreateInput!) {
          issueCreate(input: $input) {
            success
            issue {
              ${ISSUE_SUMMARY_FIELDS}
            }
          }
        }
      `,
      { input: cleanInput },
    );

    const res = data.issueCreate as {
      success: boolean;
      issue?: RawIssueSummary;
    };

    if (!res?.success || !res.issue) {
      throw new Error('Failed to create Linear issue.');
    }

    return normalizeIssueSummary(res.issue);
  }

  async function createComment(
    issueId: string,
    body: string,
  ): Promise<LinearComment> {
    const data = await graphql(
      `
        mutation CreateComment($input: CommentCreateInput!) {
          commentCreate(input: $input) {
            success
            comment {
              id
              body
              createdAt
              user {
                id
                name
                displayName
              }
            }
          }
        }
      `,
      { input: { issueId, body } },
    );

    const res = data.commentCreate as {
      success: boolean;
      comment?: LinearComment;
    };

    if (!res?.success || !res.comment) {
      throw new Error('Failed to post comment.');
    }

    return res.comment;
  }

  return {
    async checkConnection() {
      const { viewer } = await graphql('query CheckConnection { viewer { id } }');
      if (!viewer) throw new LinearAuthError('Linear did not accept this API key.');
    },
    fetchBoard,
    fetchIssueDetail,
    updateIssue,
    createIssue,
    createComment,
  };
}
