import { useEffect, useSyncExternalStore } from 'react';
import { client } from './db';
import { fetchProfile } from './profiles';
import { cardImageUrl } from './postCardImage';

/**
 * The signed-in person's own profile picture, shared by everything that shows it (the admin toolbar, the admin header, the
 * account page), so choosing another one on the Profile screen changes all of them at once. Read from their profile once per page
 * load and per account; '' when there is none.
 */
let avatar = '';
let owner: string | null = null;
let watching = false;
const listeners = new Set<() => void>();

const publish = (value: string) => {
  if (value === avatar) return;
  avatar = value;
  listeners.forEach((listener) => listener());
};

const readFor = (userId: string | null) => {
  if (userId === owner) return;
  owner = userId;
  publish('');
  if (!userId) return;
  fetchProfile(userId)
    .then((profile) => { if (owner === userId) publish(cardImageUrl(profile?.avatar_url)); })
    // A picture is decoration: without it the initial is shown. The next account change or page load asks again.
    .catch(() => { if (owner === userId) owner = null; });
};

/** Called by the Profile screen after the database accepted a new picture (or none). */
export const setViewerAvatar = (userId: string, url: string | null | undefined) => {
  owner = userId;
  publish(cardImageUrl(url));
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useViewerAvatar = (): string => {
  const url = useSyncExternalStore(subscribe, () => avatar, () => '');
  useEffect(() => {
    if (watching) return;
    watching = true;
    client.auth.getSession().then(({ data }) => readFor(data.session?.user.id ?? null)).catch(() => { watching = false; });
    client.auth.onAuthStateChange((_event, session) => {
      // Outside the callback: a query made inside it waits for the auth lock the callback itself holds.
      setTimeout(() => readFor(session?.user.id ?? null), 0);
    });
  }, []);
  return url;
};
