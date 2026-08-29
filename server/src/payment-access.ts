export function canAccessMembershipSubscription(roles: readonly string[]): boolean {
  return roles.length > 0;
}
