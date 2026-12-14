import SiteSettingsPanel from './settings/SiteSettingsPanel';
import AccountsPanel from './settings/AccountsPanel';
import FloatingLoginPanel from './settings/FloatingLoginPanel';
import CookiePanel from './settings/CookiePanel';
import RolesPanel from './settings/RolesPanel';
import TranslationsPanel from './settings/TranslationsPanel';
import BackupPanel from './settings/BackupPanel';
import EmailsPanel from './settings/EmailsPanel';
import PreloaderPanel from './settings/PreloaderPanel';
import ResetSitePanel from './settings/ResetSitePanel';
import IntegrationsHub from './settings/IntegrationsHub';
import SecurityPanel, { isSecurityTab } from './settings/SecurityPanel';
import AppSettings, { isAppSettingsTab } from './AppSettings';
import type { SiteBranding } from '../lib/settings';
import { settingsTabById } from '../lib/settingsInfo/tabs';
import styles from './SiteSettings.module.css';

/**
 * Settings, with its sections chosen from the admin sidebar's submenu. The search box is in the admin layout
 * (AdminSearch), above every screen, and finishes a jump to a setting through `useAdminReveal`.
 */
export default function SiteSettings({ tab, onBrandingChange }: {
  tab: string;
  onBrandingChange?: (branding: SiteBranding) => void;
  /** Kept for callers that still pass it; navigation now happens in the admin search. */
  navigate?: (section: string, subsection?: string) => void;
}) {
  const info = settingsTabById(tab) || settingsTabById('site')!;
  const heading = info.label;
  const description = info.description;

  return (
    <section className={styles.container} aria-labelledby="settings-heading">
      <div className={styles.pageIntro}>
        <h2 id="settings-heading">{heading}</h2>
        <p>{description}</p>
      </div>

      {tab === 'accounts' ? <AccountsPanel />
        : tab === 'emails' ? <EmailsPanel />
        : tab === 'loading-screen' ? <PreloaderPanel />
        : tab === 'floating-login' ? <FloatingLoginPanel />
        : tab === 'cookies' ? <CookiePanel />
        : tab === 'roles' ? <RolesPanel />
        : tab === 'translations' ? <TranslationsPanel />
        : tab === 'backup' ? <BackupPanel />
          : tab === 'integrations' ? <IntegrationsHub />
          : tab === 'advanced' ? <ResetSitePanel />
            : isSecurityTab(tab) ? <SecurityPanel tab={tab} />
            // One AppSettings instance for its sections, so unsaved changes survive switching between them.
            : isAppSettingsTab(tab) ? <AppSettings tab={tab} />
              : <SiteSettingsPanel onBrandingChange={onBrandingChange} />}
    </section>
  );
}
