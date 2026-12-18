/** Avatar initials for the account control; purely presentational. */
export function accountInitials(username: string | null | undefined): string {
  const trimmed = username?.trim();

  if (!trimmed) {
    return 'М';
  }

  const parts = trimmed.split(/[._\-\s]+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toLocaleUpperCase('ru-RU');
  }

  return (parts[0] ?? trimmed).slice(0, 2).toLocaleUpperCase('ru-RU');
}
