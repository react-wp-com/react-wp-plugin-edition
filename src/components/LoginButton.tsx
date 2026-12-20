import { useEffect, useState, type ReactNode } from 'react';
import { client } from '../lib/db';
import { loginHref, signOutAndRedirect } from '../lib/account';
import styles from './LoginButton.module.css';

interface LoginButtonProps {
  label?: string;
  variant?: 'button' | 'link';
  /** Extra classes, and icons drawn before the label (the header's action buttons). */
  className?: string;
  loginIcon?: ReactNode;
  logoutIcon?: ReactNode;
}

/** Backs both the navbar auth controls and the [rwp_login] shortcode. */
export default function LoginButton({ label, variant = 'button', className: extra, loginIcon, logoutIcon }: LoginButtonProps) {
  const [email, setEmail] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let mounted = true;
    const supabase = client;
    supabase.auth.getSession()
      .then(({ data }) => {
        if (!mounted) return;
        setEmail(data.session?.user.email || null);
        setReady(true);
      })
      .catch(() => { if (mounted) setReady(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) setEmail(session?.user.email || null);
    });
    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  if (!ready) return null;

  const className = [variant === 'link' ? styles.link : styles.button, extra].filter(Boolean).join(' ');

  if (email) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => void signOutAndRedirect()}
      >
        {logoutIcon}<span className="rwpt-action-label">{label || 'Log out'}</span>
      </button>
    );
  }

  return <a className={className} href={loginHref()}>{loginIcon}<span className="rwpt-action-label">{label || 'Log in'}</span></a>;
}
