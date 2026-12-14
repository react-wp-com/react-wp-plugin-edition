import { useEffect } from 'react';
import { settingInfoById } from './settingsInfo';
import infoStyles from '../components/settings/SettingInfo.module.css';

/**
 * Jumping to a setting from the admin search. Opening its screen re-creates the screen, so the request lives
 * here, outside every component, and is picked up once the screen has drawn the setting's ⓘ button.
 */
let pending: { id: string; at: number } | null = null;
const EVENT = 'rwp-admin-reveal';

/** Outlines an element for a moment and moves focus to its field. */
export function flashElement(target: HTMLElement) {
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.add(infoStyles.found);
  window.setTimeout(() => target.classList.remove(infoStyles.found), 2600);
  const field = target.matches('input, select, textarea') ? target : target.querySelector<HTMLElement>('input, select, textarea');
  field?.focus({ preventScroll: true });
}

/** Asks the admin to scroll to a setting (by its ⓘ id) as soon as the screen showing it is drawn. */
export function requestReveal(settingId: string) {
  pending = { id: settingId, at: Date.now() };
  window.dispatchEvent(new Event(EVENT));
}

/**
 * Mounted once, in the admin layout. `location` changes with the screen; panels load their data first, so the
 * ⓘ button can take a moment to appear and the lookup retries for five seconds.
 */
export function useAdminReveal(location: string) {
  useEffect(() => {
    let timer = 0;
    const start = () => {
      window.clearInterval(timer);
      const request = pending;
      if (!request || Date.now() - request.at > 10_000) return;
      let tries = 0;
      timer = window.setInterval(() => {
        tries += 1;
        const entry = settingInfoById(request.id);
        const button = document.querySelector<HTMLElement>(`[data-setting-id="${request.id}"]`);
        const legend = entry
          ? Array.from(document.querySelectorAll('legend')).find((item) => item.textContent?.replace(/\s*i$/, '').trim() === entry.group)
          : undefined;
        const target = button?.closest<HTMLElement>('label, fieldset, details') || legend?.closest('fieldset') || null;
        if (target || tries > 50) {
          window.clearInterval(timer);
          if (pending === request) pending = null;
          if (target) flashElement(target);
        }
      }, 100);
    };
    start();
    window.addEventListener(EVENT, start);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(EVENT, start);
    };
  }, [location]);
}
