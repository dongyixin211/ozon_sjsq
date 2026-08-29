import { describe, expect, it } from 'vitest';
import { canAccessPage, isMembershipRequiredPage, PAGE_FEATURE_MAP } from './featurePermissions';

describe('featurePermissions', () => {
  it('limits GPT image generation to beta and admin features', () => {
    expect(PAGE_FEATURE_MAP.materialAiImage).toBe('ai.image_generation');
    expect(canAccessPage(new Set(['ai.image_generation']), 'materialAiImage')).toBe(true);
    expect(canAccessPage(new Set(['gallery.upload']), 'materialAiImage')).toBe(false);
    expect(canAccessPage(new Set(['*']), 'materialAiImage')).toBe(true);
  });

  it('allows every signed-in role to open membership subscription', () => {
    expect(PAGE_FEATURE_MAP.license).toBeUndefined();
    expect(canAccessPage(new Set(['membership.subscription']), 'license', 'admin')).toBe(true);
    expect(canAccessPage(new Set(['membership.subscription']), 'license', 'beta')).toBe(true);
    expect(canAccessPage(new Set(['membership.subscription']), 'license', 'member')).toBe(true);
    expect(canAccessPage(new Set(), 'license', 'member')).toBe(true);

  });
});


describe('membership-gated workspace pages', () => {
  it('keeps business pages visible before membership but protects subscription page separately', () => {
    expect(isMembershipRequiredPage('dashboard')).toBe(true);
    expect(isMembershipRequiredPage('materialAiImage')).toBe(true);
    expect(isMembershipRequiredPage('license')).toBe(false);
    expect(canAccessPage(new Set(), 'materialAiImage', 'member', false)).toBe(true);
  });
});
