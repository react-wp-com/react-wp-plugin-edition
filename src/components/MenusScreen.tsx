import MenuManager from './MenuManager';
import styles from './SiteSettings.module.css';

/** Appearance → Menus. */
export default function MenusScreen() {
  return (
    <section className={styles.container} aria-labelledby="menus-screen-heading">
      <div className={styles.pageIntro}>
        <h2 id="menus-screen-heading">Menus</h2>
        <p>Create and arrange the links shown on your public website.</p>
      </div>

      <MenuManager />
    </section>
  );
}
