export const HOSTED_PROTECTED_PATHS = ['/dashboard', '/profile', '/settings'] as const;
export type HostedProtectedPath = (typeof HOSTED_PROTECTED_PATHS)[number];

export function isHostedProtectedPath(path: string): path is HostedProtectedPath {
  return HOSTED_PROTECTED_PATHS.some((candidate) => candidate === path);
}

/** Only permit explicit internal destinations to avoid open redirects. */
export function safeHostedReturnPath(path: string | null): HostedProtectedPath {
  return path && isHostedProtectedPath(path) ? path : '/dashboard';
}
