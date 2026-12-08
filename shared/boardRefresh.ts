interface BoardPage {
  issues: { id: string }[];
  hasNextPage: boolean;
  endCursor?: string | null;
  needsAuth?: boolean;
}

export function startBoardAutoRefresh(refresh: () => void) {
  const timer = setInterval(refresh, 60_000);
  return () => clearInterval(timer);
}

export async function fetchBoardPages<Page extends BoardPage>(
  fetchPage: (after?: string) => Promise<Page>,
  after?: string,
  minimumIssues = 0,
): Promise<Page> {
  let page = await fetchPage(after);
  if (page.issues.length >= minimumIssues) return page;

  const issues = new Map(page.issues.map((issue) => [issue.id, issue]));
  const visited = new Set([after]);
  while (issues.size < minimumIssues && page.hasNextPage && page.endCursor && !visited.has(page.endCursor)) {
    visited.add(page.endCursor);
    page = await fetchPage(page.endCursor);
    if (page.needsAuth) return page;
    for (const issue of page.issues) {
      if (!issues.has(issue.id)) issues.set(issue.id, issue);
    }
  }
  return { ...page, issues: [...issues.values()] };
}
