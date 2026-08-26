const MEMBERSHIP_SUBSCRIPTION_ROLES = new Set(["admin", "beta"]);

export function canAccessMembershipSubscription(roles: readonly string[]): boolean {
  return roles.some((role) => MEMBERSHIP_SUBSCRIPTION_ROLES.has(role));
}
