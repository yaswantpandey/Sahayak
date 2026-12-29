import test from 'node:test';
import assert from 'node:assert/strict';
import { isHostedProtectedPath, safeHostedReturnPath } from './hostedRoutes.ts';

test('hosted account routes require a verified session', () => {
  for (const path of ['/dashboard', '/profile', '/settings']) {
    assert.equal(isHostedProtectedPath(path), true);
    assert.equal(safeHostedReturnPath(path), path);
  }
  for (const path of ['/login', '/', '//evil.example', 'https://evil.example', '/admin']) {
    assert.equal(isHostedProtectedPath(path), false);
    assert.equal(safeHostedReturnPath(path), '/dashboard');
  }
});
