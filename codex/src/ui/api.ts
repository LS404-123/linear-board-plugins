import type { App } from '@modelcontextprotocol/ext-apps';

export function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /aborted|cancelled/i.test(err.message))
  );
}

export async function callStructuredTool<T>(
  app: App,
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const result = await app.callServerTool(
    { name, arguments: args },
    signal ? { signal } : undefined,
  );
  if (result.isError) {
    const text = result.content
      ?.map((block) => (block.type === 'text' ? block.text : ''))
      .filter(Boolean)
      .join(' ');
    throw new Error(text || `Tool "${name}" failed.`);
  }
  if (!result.structuredContent) {
    throw new Error(`Tool "${name}" returned no structuredContent.`);
  }
  return result.structuredContent as T;
}

export function getInitials(name?: string | null): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
}

export function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso;
  }
}
