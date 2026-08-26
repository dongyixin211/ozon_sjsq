import { describe, expect, it } from 'vitest';
import { canAccessPage, PAGE_FEATURE_MAP } from './featurePermissions';

describe('featurePermissions', () => {
  it('limits GPT image generation to beta and admin features', () => {
    expect(PAGE_FEATURE_MAP.materialAiImage).toBe('ai.image_generation');
    expect(canAccessPage(new Set(['ai.image_generation']), 'materialAiImage')).toBe(true);
    expect(canAccessPage(new Set(['gallery.upload']), 'materialAiImage')).toBe(false);
    expect(canAccessPage(new Set(['*']), 'materialAiImage')).toBe(true);
  });

  it('limits membership subscription to the beta feature flag', () => {
    expect(PAGE_FEATURE_MAP.license).toBe('membership.subscription');
    expect(canAccessPage(new Set(['membership.subscription']), 'license', 'admin')).toBe(true);
    expect(canAccessPage(new Set(['membership.subscription']), 'license', 'beta')).toBe(true);
    expect(canAccessPage(new Set(['membership.subscription']), 'license', 'member')).toBe(false);
    expect(canAccessPage(new Set(['*']), 'license', 'member')).toBe(false);
    expect(canAccessPage(new Set(), 'license')).toBe(false);
  });
});
